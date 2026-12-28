#!/usr/bin/env python3
"""eventmem embedding compatibility tests — ONNX dynamic IO, HTTP embeddings, vector guard, reembed.

Run directly:  python3 tests/test_embed_compat.py
"""

from __future__ import annotations

import importlib.machinery
import json
import logging
import math
import os
import shutil
import sys
import tempfile
import threading
import time
import traceback
import types
import struct
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    import numpy as np
except ImportError:  # CI installs PyYAML only; the pure-Python cases stay runnable
    np = None

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
CORE = REPO / "core"
if str(CORE) not in sys.path:
    sys.path.insert(0, str(CORE))

os.environ.setdefault("EVENTMEM_LANG", "zh")

from eventmem_core import CoreSettings, EmbeddingPolicy, EventMem, Store, apply  # noqa: E402
from eventmem_core import daemon as daemon_mod  # noqa: E402
from eventmem_core import embed as embed_mod  # noqa: E402
from eventmem_core import install as install_mod  # noqa: E402
from eventmem_core import recall as recall_mod  # noqa: E402
from eventmem_core.core import check_vector_compat  # noqa: E402

CASES: list = []
SKIPPED: set = set()


def _skip(name: str, why: str) -> None:
    SKIPPED.add(name)
    print(f"SKIP {name} ({why})")


def case(fn):
    CASES.append(fn)
    return fn


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)


def check_eq(got, want, msg):
    if got != want:
        raise AssertionError(f"{msg}: got {got!r}, want {want!r}")


class _FakeIO:
    def __init__(self, name, shape, typ="tensor(float)"):
        self.name = name
        self.shape = shape
        self.type = typ


class _FakeEncoded:
    def __init__(self, ids):
        self.ids = ids


class _fake_onnx_env:
    """Temporarily provide stub ``onnxruntime`` and ``tokenizers`` modules."""

    def __init__(self, session_factory):
        self.session_factory = session_factory
        self.prev_ort = None
        self.prev_tok = None

    def __enter__(self):
        self.prev_ort = sys.modules.get("onnxruntime")
        self.prev_tok = sys.modules.get("tokenizers")

        ort = types.ModuleType("onnxruntime")
        ort.__spec__ = importlib.machinery.ModuleSpec("onnxruntime", None)

        class SessionOptions:
            intra_op_num_threads = 1
            graph_optimization_level = None

        class GraphOptimizationLevel:
            ORT_ENABLE_ALL = 99

        ort.SessionOptions = SessionOptions
        ort.GraphOptimizationLevel = GraphOptimizationLevel
        ort.InferenceSession = self.session_factory

        tok_mod = types.ModuleType("tokenizers")
        tok_mod.__spec__ = importlib.machinery.ModuleSpec("tokenizers", None)

        class Tokenizer:
            def __init__(self, text_map=None):
                self.captured = []

            @classmethod
            def from_file(cls, _path):
                return cls()

            def encode(self, text):
                self.captured.append(text)
                return _FakeEncoded([101, 202, 303][: max(1, min(4, len(text.split())))])

        tok_mod.Tokenizer = Tokenizer

        sys.modules["onnxruntime"] = ort
        sys.modules["tokenizers"] = tok_mod
        return self

    def __exit__(self, *exc):
        if self.prev_ort is None:
            sys.modules.pop("onnxruntime", None)
        else:
            sys.modules["onnxruntime"] = self.prev_ort
        if self.prev_tok is None:
            sys.modules.pop("tokenizers", None)
        else:
            sys.modules["tokenizers"] = self.prev_tok
        return False


def _make_model_dir(root: Path, name: str = "m1", *, embed_json=None, config_json=None, pooling_json=None) -> Path:
    d = root / name
    d.mkdir(parents=True, exist_ok=True)
    (d / "model_int8.onnx").write_bytes(b"fake-onnx")
    (d / "tokenizer.json").write_text("{}", encoding="utf-8")
    if embed_json is not None:
        (d / "embed.json").write_text(json.dumps(embed_json), encoding="utf-8")
    if config_json is not None:
        (d / "config.json").write_text(json.dumps(config_json), encoding="utf-8")
    if pooling_json is not None:
        (d / "1_Pooling").mkdir(exist_ok=True)
        (d / "1_Pooling" / "config.json").write_text(json.dumps(pooling_json), encoding="utf-8")
    return d


# --------------------------------------------------------------------------- ONNX tests

@case
def test_onnx_3d_pooling_modes_and_dynamic_inputs():
    if np is None:
        _skip("test_onnx_3d_pooling_modes_and_dynamic_inputs", "numpy unavailable")
        return
    tmp = Path(tempfile.mkdtemp(prefix="eventmem-onnx-"))
    try:
        mdir = _make_model_dir(tmp, "qwen3")
        seen_feeds = []

        class FakeSession:
            def __init__(self, *_a, **_kw):
                pass

            def get_inputs(self):
                return [
                    _FakeIO("input_ids", ["b", "s"], "tensor(int32)"),
                    _FakeIO("attention_mask", ["b", "s"], "tensor(int32)"),
                    _FakeIO("token_type_ids", ["b", "s"], "tensor(int32)"),
                    _FakeIO("past_key_values.0.key", ["b", 4, "past_seq", 64], "tensor(float16)"),
                ]

            def get_outputs(self):
                return [_FakeIO("last_hidden_state", ["b", "s", 600], "tensor(float)")]

            def run(self, _names, feeds):
                seen_feeds.append(feeds)
                t = feeds["input_ids"].shape[1]
                arr = np.zeros((1, t, 600), dtype=np.float32)
                arr[0, 0, 0] = 3.0       # cls token -> axis 0
                arr[0, -1, 1] = 4.0      # last token -> axis 1
                if t >= 3:
                    arr[0, 1, 2] = 6.0   # middle token -> axis 2
                return [arr]

        with _fake_onnx_env(FakeSession):
            # last pooling + dim=512 truncation + normalize=True
            enc_last = embed_mod.Encoder(mdir, dim=512, policy=EmbeddingPolicy(pooling="last", normalize=True))
            vec = enc_last.encode("alpha beta gamma", is_query=True)
            assert vec is not None
            check_eq(vec.shape, (512,), "truncated to 512")
            check(math.isclose(float(np.linalg.norm(vec)), 1.0, rel_tol=1e-5), "L2 normalized")
            check(float(vec[1]) > 0.99, f"last pooling selected token -1: {vec[:4]}")
            f = seen_feeds[-1]
            check_eq(f["input_ids"].dtype, np.int32, "int32 ids honoured")
            check_eq(f["token_type_ids"].dtype, np.int32, "token_type_ids int32")
            check(np.all(f["token_type_ids"] == 0), "token_type_ids zeros")
            check_eq(f["past_key_values.0.key"].shape, (1, 4, 0, 64), "dynamic KV shape")
            check_eq(f["past_key_values.0.key"].dtype, np.float16, "float16 KV dtype")
            check("position_ids" not in f, "unused position_ids omitted")

            # cls pooling + dim=0 native + normalize=False
            enc_cls = embed_mod.Encoder(mdir, dim=0, policy=EmbeddingPolicy(dim=0, pooling="cls", normalize=False, query_prefix=""))
            vec_cls = enc_cls.encode("alpha beta gamma", is_query=True)
            assert vec_cls is not None
            check_eq(vec_cls.shape, (600,), "dim=0 keeps native 600")
            check_eq(enc_cls.actual_dim, 600, "actual_dim updated")
            check(math.isclose(float(vec_cls[0]), 3.0, rel_tol=1e-5), "cls unnormalized value preserved")

            # mean pooling
            enc_mean = embed_mod.Encoder(mdir, dim=0, policy=EmbeddingPolicy(dim=0, pooling="mean", normalize=False))
            vec_mean = enc_mean.encode("alpha beta gamma", is_query=False)
            assert vec_mean is not None
            check(math.isclose(float(vec_mean[0]), 1.0, rel_tol=1e-5), "mean pooling axis 0")
            check(math.isclose(float(vec_mean[1]), 4.0 / 3.0, rel_tol=1e-5), "mean pooling axis 1")
            check(math.isclose(float(vec_mean[2]), 2.0, rel_tol=1e-5), "mean pooling axis 2")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


@case
def test_onnx_2d_sentence_embedding_and_manifest_precedence():
    if np is None:
        _skip("test_onnx_2d_sentence_embedding_and_manifest_precedence", "numpy unavailable")
        return
    tmp = Path(tempfile.mkdtemp(prefix="eventmem-onnx2d-"))
    try:
        mdir = _make_model_dir(
            tmp,
            "harrier",
            embed_json={"query_prefix": "Query: ", "doc_prefix": "Doc: "},
            config_json={"hidden_size": 1024},
            pooling_json={"pooling_mode_mean_tokens": True, "word_embedding_dimension": 1024},
        )
        captured_texts = []

        class FakeSession2D:
            def __init__(self, *_a, **_kw):
                pass

            def get_inputs(self):
                return [
                    _FakeIO("input_ids", ["b", "s"], "tensor(int64)"),
                    _FakeIO("attention_mask", ["b", "s"], "tensor(int64)"),
                ]

            def get_outputs(self):
                return [
                    _FakeIO("token_embeddings", ["b", "s", 1024], "tensor(float)"),
                    _FakeIO("sentence_embedding", ["b", 1024], "tensor(float16)"),
                ]

            def run(self, _names, feeds):
                del feeds
                tok = sys.modules["tokenizers"]
                # Record last tokenized text via instance if desired; return 2D float16
                return [
                    np.zeros((1, 2, 1024), dtype=np.float32),
                    np.ones((1, 1024), dtype=np.float16) * 2.0,
                ]

        with _fake_onnx_env(FakeSession2D):
            orig_encode = sys.modules["tokenizers"].Tokenizer.encode

            def spy_encode(self, text):
                captured_texts.append(text)
                return orig_encode(self, text)

            sys.modules["tokenizers"].Tokenizer.encode = spy_encode

            settings = apply(CoreSettings(models_root=str(tmp)), {
                "embedding": {"backend": "onnx", "model": "harrier", "dim": 0}
            })
            enc = embed_mod.build_encoder(settings)
            check(isinstance(enc, embed_mod.Encoder), "build_encoder selects ONNX")
            check_eq(enc.actual_dim, 1024, "manifest hidden_size sets actual_dim before load")
            check_eq(enc.dim, 1024, "dim returns 1024 when policy dim=0")

            vec_q = enc.encode("hello", is_query=True)
            vec_d = enc.encode("world", is_query=False)
            assert vec_q is not None and vec_d is not None
            check_eq(vec_q.shape, (1024,), "2D sentence_embedding picked & native 1024 kept")
            check_eq(captured_texts, ["Query: hello", "Doc: world"], "manifest prefixes applied when policy is auto/empty")

            # Explicit policy prefix overrides manifest
            settings2 = apply(CoreSettings(models_root=str(tmp)), {
                "embedding": {"backend": "onnx", "model": "harrier", "dim": 0, "query_prefix": "", "doc_prefix": "X: "}
            })
            enc2 = embed_mod.build_encoder(settings2)
            captured_texts.clear()
            enc2.encode("hello", is_query=True)
            enc2.encode("world", is_query=False)
            check_eq(captured_texts, ["hello", "X: world"], "explicit prefixes win over manifest")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# --------------------------------------------------------------------------- OpenAI HTTP encoder

class _EmbedStubHandler(BaseHTTPRequestHandler):
    mode = "openai"
    calls = []

    def log_message(self, fmt, *args):
        return

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length)
        body = json.loads(raw.decode("utf-8")) if raw else {}
        self.__class__.calls.append({
            "path": self.path,
            "auth": self.headers.get("Authorization", ""),
            "body": body,
        })
        mode = self.__class__.mode
        if mode == "500":
            self.send_response(500)
            self.end_headers()
            self.wfile.write(b'{"error":"boom"}')
            return
        if mode == "malformed":
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'not-json')
            return
        if mode == "timeout":
            time.sleep(0.4)
            try:
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b'{"data":[{"embedding":[1,0,0,0]}]}')
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        if mode == "llamacpp":
            payload = [{"index": 0, "embedding": [[3.0, 4.0, 0.0, 0.0, 1.0, 1.0]]}]
        else:
            payload = {"data": [{"embedding": [3.0, 4.0, 0.0, 0.0, 1.0, 1.0]}]}
        out = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)


@case
def test_openai_embedding_encoder_http_and_failures():
    _EmbedStubHandler.calls = []
    _EmbedStubHandler.mode = "openai"
    srv = ThreadingHTTPServer(("127.0.0.1", 0), _EmbedStubHandler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        base = f"http://127.0.0.1:{port}"
        os.environ["EVENTMEM_TEST_EMB_KEY"] = "sk-emb"
        try:
            pol = EmbeddingPolicy(
                backend="openai",
                base_url=base,
                model="text-emb",
                dim=4,
                api_key_env="EVENTMEM_TEST_EMB_KEY",
                send_dimensions=False,
            )
            enc = embed_mod.build_encoder(CoreSettings(embedding=pol))
            check(isinstance(enc, embed_mod.OpenAIEmbeddingEncoder), "factory returns OpenAIEmbeddingEncoder")
            check(enc.available(), "available with base_url")
            vec = enc.encode("hello", is_query=True)
            assert vec is not None
            check_eq(len(vec), 4, "truncated to 4")
            check(math.isclose(float(vec[0]), 0.6, rel_tol=1e-5), "normalized [0.6, 0.8, 0, 0]")
            check("dimensions" not in _EmbedStubHandler.calls[-1]["body"], "dimensions omitted when send_dimensions=False")
            check_eq(_EmbedStubHandler.calls[-1]["auth"], "Bearer sk-emb", "bearer header sent")
            check_eq(_EmbedStubHandler.calls[-1]["body"]["input"], ["hello"], "default auto prefix sends raw text")

            # send_dimensions=True and llamacpp response shape
            _EmbedStubHandler.mode = "llamacpp"
            pol2 = EmbeddingPolicy(
                backend="openai",
                base_url=base,
                endpoint_path="/embedding",
                model="qwen3",
                dim=4,
                send_dimensions=True,
                normalize=False,
            )
            enc2 = embed_mod.OpenAIEmbeddingEncoder(pol2)
            vec2 = enc2.encode("hi", is_query=False)
            assert vec2 is not None
            check_eq(_EmbedStubHandler.calls[-1]["path"], "/embedding", "endpoint_path respected")
            check_eq(_EmbedStubHandler.calls[-1]["body"]["dimensions"], 4, "dimensions sent when enabled")
            check(math.isclose(float(vec2[0]), 3.0, rel_tol=1e-5), "unnormalized preserved")

            # Failure modes never raise and return None
            for mode in ("500", "malformed", "timeout"):
                _EmbedStubHandler.mode = mode
                pol_bad = EmbeddingPolicy(backend="openai", base_url=base, model="m", timeout=0.05)
                enc_bad = embed_mod.OpenAIEmbeddingEncoder(pol_bad)
                check_eq(enc_bad.encode("x"), None, f"{mode} returns None")
                check(bool(enc_bad.error), f"{mode} sets error: {enc_bad.error}")
        finally:
            os.environ.pop("EVENTMEM_TEST_EMB_KEY", None)
    finally:
        srv.shutdown()
        srv.server_close()


class _RedirectSourceHandler(BaseHTTPRequestHandler):
    target_url = ""
    calls = []

    def log_message(self, fmt, *args):
        return

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        self.rfile.read(length)
        self.__class__.calls.append({
            "path": self.path,
            "auth": self.headers.get("Authorization", ""),
        })
        self.send_response(302)
        self.send_header("Location", self.__class__.target_url)
        self.end_headers()


class _RedirectTargetHandler(BaseHTTPRequestHandler):
    calls = []

    def log_message(self, fmt, *args):
        return

    def _record(self):
        self.__class__.calls.append({
            "method": self.command,
            "path": self.path,
            "auth": self.headers.get("Authorization", ""),
        })
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'{"data":[{"embedding":[1,0,0,0]}]}')

    def do_GET(self):
        self._record()

    def do_POST(self):
        self._record()


@case
def test_openai_embedding_encoder_refuses_cross_origin_redirect():
    _RedirectSourceHandler.calls = []
    _RedirectTargetHandler.calls = []
    target = ThreadingHTTPServer(("127.0.0.1", 0), _RedirectTargetHandler)
    source = ThreadingHTTPServer(("127.0.0.1", 0), _RedirectSourceHandler)
    target_port = target.server_address[1]
    source_port = source.server_address[1]
    _RedirectSourceHandler.target_url = f"http://127.0.0.1:{target_port}/v1/embeddings"
    for srv in (target, source):
        threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        os.environ["EVENTMEM_TEST_EMB_KEY"] = "sk-redirect-must-not-leak"
        try:
            pol = EmbeddingPolicy(
                backend="openai",
                base_url=f"http://127.0.0.1:{source_port}",
                model="text-emb",
                dim=4,
                api_key_env="EVENTMEM_TEST_EMB_KEY",
                send_dimensions=False,
            )
            enc = embed_mod.OpenAIEmbeddingEncoder(pol)
            check_eq(enc.encode("secret", is_query=True), None,
                     "cross-origin redirect must fail closed")
            check_eq(enc.error, "HTTP 302", "302 is reported as an HTTP failure")
            check_eq(_RedirectTargetHandler.calls, [], "target origin must receive zero requests")
            check(len(_RedirectSourceHandler.calls) == 1, "source must receive exactly one request")
            check_eq(_RedirectSourceHandler.calls[0]["auth"],
                     "Bearer sk-redirect-must-not-leak", "source still receives the bearer")
        finally:
            os.environ.pop("EVENTMEM_TEST_EMB_KEY", None)
    finally:
        for srv in (target, source):
            srv.shutdown()
            srv.server_close()


# --------------------------------------------------------------------------- Guard, cache, reembed

class _SigEncoder:
    def __init__(self, dim: int, sig: str, *, fail_first: bool = False,
                 fail_all: bool = False, fail_at: int | None = None):
        self._dim = dim
        self._sig = sig
        self.fail_first = fail_first
        self.fail_all = fail_all
        self.fail_at = fail_at
        self.calls: list[tuple[str, bool]] = []
        self.error = "stub error" if (fail_first or fail_all or fail_at) else ""

    @property
    def dim(self):
        return self._dim

    @property
    def actual_dim(self):
        return self._dim

    @property
    def signature(self):
        return self._sig

    def available(self):
        return not self.fail_all

    def encode(self, text: str, is_query: bool = False):
        self.calls.append((text, is_query))
        if (self.fail_all or (self.fail_first and len(self.calls) == 1)
                or (self.fail_at is not None and len(self.calls) == self.fail_at)):
            return None
        # Deterministic vector tied to signature so two encoders with same dim produce different vecs
        val = 1.0 if "A" in self._sig else -1.0
        vec = [0.0] * self._dim
        vec[0] = val
        return vec if np is None else np.asarray(vec, dtype=np.float32)


@case
def test_recall_caches_keyed_by_signature():
    recall_mod.clear_vector_caches()
    enc_a = _SigEncoder(8, "sig-A")
    enc_b = _SigEncoder(8, "sig-B")
    va = recall_mod._name_vector(enc_a, "proj", 8)
    vb = recall_mod._name_vector(enc_b, "proj", 8)
    sa = recall_mod._summary_vector(enc_a, "proj", "sum", 8)
    sb = recall_mod._summary_vector(enc_b, "proj", "sum", 8)
    check(va[0] == 1.0 and vb[0] == -1.0, "same dim, different signature -> no cache collision for name")
    check(sa[0] == 1.0 and sb[0] == -1.0, "same dim, different signature -> no cache collision for summary")
    recall_mod.clear_vector_caches()


@case
def test_vector_guard_and_reembed_all():
    tmp = Path(tempfile.mkdtemp(prefix="eventmem-reembed-"))
    try:
        db = str(tmp / "events.db")
        front_root = tmp / "front"
        settings = CoreSettings(db_path=db, front_memory_root=str(front_root))

        enc_old = _SigEncoder(8, "sig-A")
        mem = EventMem(settings, encoder=enc_old)
        mem.add_project("alpha")
        front_root.mkdir(parents=True, exist_ok=True)
        (front_root / "projects" / "alpha").mkdir(parents=True, exist_ok=True)
        (front_root / "projects" / "alpha" / "summary.md").write_text("alpha project summary", encoding="utf-8")

        e1 = mem.add_event("决定", "first decision", project="alpha")
        e2 = mem.add_event("结果", "unfiled outcome")
        check_eq(mem.store.get_meta("embed_signature"), "sig-A", "first vector records signature")
        check_eq(mem.store.get_meta("embed_dim"), "8", "first vector records dimension")

        # Legacy DB compatibility: vectors present, no embed_signature -> OK if single dim == encoder dim, writes embed_dim
        compat = check_vector_compat(mem.store, enc_old, write_meta=True)
        check_eq(compat["status"], "ok", "legacy single-dim matches encoder")
        check_eq(mem.store.get_meta("embed_dim"), "8", "embed_dim recorded")

        # Dimension mismatch on compat check
        enc_new_16 = _SigEncoder(16, "sig-B")
        compat_bad = check_vector_compat(mem.store, enc_new_16)
        check_eq(compat_bad["status"], "mismatch", "8-d library vs 16-d encoder is mismatch")

        # add_event refuses wrong-length vectors and emits one deduplicated warning
        mem2 = EventMem(settings, encoder=enc_new_16)
        log_records = []

        class _Cap(logging.Handler):
            def emit(self, record):
                log_records.append(record.getMessage())

        core_logger = logging.getLogger("eventmem_core.core")
        cap = _Cap(level=logging.WARNING)
        core_logger.addHandler(cap)
        try:
            e3 = mem2.add_event("变更", "mismatched vec event 1", project="alpha")
            e4 = mem2.add_event("变更", "mismatched vec event 2", project="alpha")
        finally:
            core_logger.removeHandler(cap)
        check_eq(mem2.get_event(e3)["vec"], None, "wrong-dim vector dropped to None")
        check_eq(mem2.get_event(e4)["vec"], None, "second wrong-dim vector also dropped")
        check_eq(len([m for m in log_records if "skipping vector" in m]), 1, "warning deduplicated")

        # Aborting reembed on first encode failure preserves existing vectors
        enc_fail = _SigEncoder(16, "sig-fail", fail_first=True)
        mem_fail = EventMem(settings, encoder=enc_fail)
        orig_v1 = mem_fail.get_event(e1)["vec"]
        fail_res = mem_fail.reembed_all()
        check_eq(fail_res["ok"], False, "first encode failure aborts")
        check_eq(mem_fail.get_event(e1)["vec"], orig_v1, "existing vector untouched on abort")

        # Full reembed_all succeeds, writes exact add_event payload, is_query=False, sets meta, warms summary
        enc_new_16.calls.clear()
        progress_seen = []
        res = mem2.reembed_all(on_progress=lambda d, t: progress_seen.append((d, t)))
        check_eq(res["ok"], True, f"reembed succeeded: {res}")
        check_eq(res["updated"], 4, "all 4 events re-embedded")
        check_eq(res["dim"], 16, "dim=16")
        check_eq(mem2.store.get_meta("embed_signature"), "sig-B", "embed_signature saved")
        check_eq(mem2.store.get_meta("embed_dim"), "16", "embed_dim saved")
        check(all(is_q is False for _txt, is_q in enc_new_16.calls), "reembed uses is_query=False")
        check_eq(enc_new_16.calls[0][0], "[alpha] 决定 first decision", "exact add_event payload format for project")
        check_eq(enc_new_16.calls[1][0], "[unfiled] 结果 unfiled outcome", "exact add_event payload format for unfiled")
        check_eq(len(mem2.get_event(e1)["vec"]), 16 * 4, "e1 updated to 16-d")
        check_eq(len(mem2.get_event(e3)["vec"]), 16 * 4, "e3 backfilled to 16-d")
        check(("sig-B", "alpha", "alpha project summary", 16) in recall_mod._SUMMARY_VECS,
              "project summary warmed into recall cache")
        check_eq(check_vector_compat(mem2.store, enc_new_16)["status"], "ok", "compat ok after reembed")

        # Same dim, different signature -> mismatch!
        enc_same_dim_diff_sig = _SigEncoder(16, "sig-C")
        check_eq(check_vector_compat(mem2.store, enc_same_dim_diff_sig)["status"], "mismatch",
                 "different signature with same dim is mismatch")

        # Same dim, different signature: add_event keeps the text but drops the vector.
        enc_same_dim_diff_sig_2 = _SigEncoder(16, "sig-D")
        mem_sig = EventMem(settings, encoder=enc_same_dim_diff_sig_2)
        e_sig = mem_sig.add_event("结果", "signature differs", project="alpha")
        check_eq(mem_sig.get_event(e_sig)["vec"], None, "same-dim signature mismatch drops vec")
        check_eq(mem_sig.get_event(e_sig)["text"], "signature differs", "event itself is still written")
        check_eq(mem_sig.store.get_meta("embed_signature"), "sig-B", "library signature not overwritten")

        # A later encode failure aborts the whole pass: no partial updates and no meta rewrite.
        before = {e: mem_sig.get_event(e)["vec"] for e in (e1, e2, e3, e4)}
        enc_partial = _SigEncoder(16, "sig-partial", fail_at=2)
        mem_partial = EventMem(settings, encoder=enc_partial)
        partial = mem_partial.reembed_all()
        check_eq(partial["ok"], False, "second-event encode failure aborts")
        check_eq(partial["skipped"], 1, "one skipped event")
        check_eq({e: mem_partial.get_event(e)["vec"] for e in (e1, e2, e3, e4)}, before,
                 "no partial vector updates after abort")
        check_eq(mem_partial.store.get_meta("embed_signature"), "sig-B",
                 "embed_signature untouched after abort")

        mem.close()
        mem2.close()
        mem_fail.close()
        mem_sig.close()
        mem_partial.close()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


@case
def test_daemon_health_models_and_reembed_job():
    tmp = Path(tempfile.mkdtemp(prefix="eventmem-daemon-emb-"))
    srv = ThreadingHTTPServer(("127.0.0.1", 0), _EmbedStubHandler)
    _EmbedStubHandler.mode = "openai"
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        db = str(tmp / "events.db")
        packs_dir = tmp / "backends"
        packs_dir.mkdir()
        # Seed a DB with 8-d vectors while daemon uses 4-d openai encoder -> mismatch
        with Store(db) as store:
            store.add_event("结果", "legacy vector", vec=struct.pack("<8f", *([1.0] * 8)))

        settings = apply(CoreSettings(db_path=db, models_root=str(tmp / "models")), {
            "embedding": {
                "backend": "openai",
                "base_url": f"http://127.0.0.1:{port}",
                "model": "test-emb",
                "dim": 4,
            }
        })
        d = daemon_mod.Daemon(settings, packs_root=str(packs_dir))
        dsrv = daemon_mod.make_server(d, "127.0.0.1", 0)
        dport = dsrv.server_address[1]
        dt = threading.Thread(target=dsrv.serve_forever, daemon=True)
        dt.start()
        try:
            def get_json(path):
                with urllib.request.urlopen(f"http://127.0.0.1:{dport}{path}", timeout=5) as r:
                    return r.status, json.loads(r.read().decode("utf-8"))

            def post_json(path, body=None):
                req = urllib.request.Request(
                    f"http://127.0.0.1:{dport}{path}",
                    data=json.dumps(body or {}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=5) as r:
                    return r.status, json.loads(r.read().decode("utf-8"))

            st, health = get_json("/api/health")
            check_eq(st, 200, "health 200")
            check_eq(health["capabilities"]["embedding"], True, "openai embedding capability true")
            check_eq(health["embedding"]["status"], "mismatch", "health reports vector mismatch")

            st, models = get_json("/api/models")
            check_eq(st, 200, "models 200")
            check_eq(models["embedding"]["status"], "mismatch", "models reports vector mismatch")

            st, accepted = post_json("/api/embed/reembed")
            check_eq(st, 202, "reembed accepted as job")
            for _ in range(50):
                _, job_data = get_json("/api/job")
                if job_data["job"]["state"] != "running":
                    break
                time.sleep(0.05)
            check_eq(job_data["job"]["state"], "done", f"reembed job done: {job_data}")
            check_eq(job_data["job"]["result"]["updated"], 1, "re-embedded 1 event")

            _, health2 = get_json("/api/health")
            check_eq(health2["embedding"]["status"], "ok", "health ok after reembed")

            # Also test CLI `install.main(["reembed", ...])`
            (tmp / "settings.yaml").write_text(
                f"embedding:\n  backend: openai\n  base_url: http://127.0.0.1:{port}\n  model: test-emb\n  dim: 4\n",
                encoding="utf-8",
            )
            rc = install_mod.main(["reembed", "--root", str(tmp), "--db", db])
            check_eq(rc, 0, "CLI reembed returns 0")
        finally:
            dsrv.shutdown()
            dsrv.server_close()
            d.close_mem()
    finally:
        srv.shutdown()
        srv.server_close()
        shutil.rmtree(tmp, ignore_errors=True)


def main() -> int:
    passed = failed = 0
    for fn in CASES:
        try:
            fn()
        except Exception:
            failed += 1
            print(f"FAIL {fn.__name__}")
            traceback.print_exc()
        else:
            if fn.__name__ in SKIPPED:
                continue
            passed += 1
            print(f"PASS {fn.__name__}")
    summary = f"PASS {passed} / FAIL {failed}"
    if SKIPPED:
        summary += f" / SKIP {len(SKIPPED)}"
    print(summary)
    return 1 if failed else 0



    def test_event_embed_text_language(self):
        from eventmem_core.core import EventMem
        zh = EventMem._event_embed_text('决定', '用纯向量', 'proj', user_cue='怎么选')
        en = EventMem._event_embed_text('decision', 'use vector', 'proj', user_cue='which', language='en')
        plain = EventMem._event_embed_text('结果', '完成', None, user_cue='', language='en')
        self.assertEqual(zh, '[proj] 决定 问：怎么选｜用纯向量')
        self.assertEqual(en, '[proj] decision Q: which | use vector')
        self.assertEqual(plain, '[unfiled] 结果 完成')

if __name__ == "__main__":
    sys.exit(main())
