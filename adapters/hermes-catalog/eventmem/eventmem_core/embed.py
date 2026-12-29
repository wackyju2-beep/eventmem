"""eventmem.embed — 事件向量编码器（ONNX 本地实现 + OpenAI 兼容 HTTP 实现 + 假实现）。

真实路径：
1. 本地 ONNX（默认 Qwen3-Embedding-0.6B ONNX int8，也支持 Harrier / BGE / E5 等任意
   ONNX 句向量模型；可通过 ``embed.json`` / ``config.json`` / ``1_Pooling/config.json``
   提供默认 pooling、前缀、输出张量名，显式配置优先）。
2. OpenAI 兼容 HTTP（``/v1/embeddings`` 或 llama.cpp ``/embedding``）。

``dim == 0`` 表示保留模型原生维度（不截断）；``dim > 0`` 时做 MRL 前缀截断并在
``normalize=True`` 时重新 L2 归一化。

硬约束：``encode()`` 永不抛异常。模型缺失、运行时缺失、网络异常或空输入一律返回
``None``，由 recall 降级成纯 FTS。
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import logging
import math
import os
import threading
import urllib.error
import urllib.request
from urllib.parse import urljoin, urlsplit
from dataclasses import replace
from pathlib import Path
from typing import Any

from .settings import EmbeddingPolicy, validate_openai_endpoint

try:  # numpy 不是硬依赖：没有它时真实 ONNX 编码器禁用、假编码器与 HTTP 编码器可走纯 Python
    import numpy as _np
except Exception:  # noqa: BLE001
    _np = None

logger = logging.getLogger(__name__)


def _origin(url: str) -> tuple[str, str, int] | None:
    """Return ``(scheme, host, effective_port)``; ``None`` for an unparsable URL."""
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return None
    scheme = parts.scheme.lower()
    host = (parts.hostname or "").lower()
    if port is None:
        port = {"http": 80, "https": 443}.get(scheme, -1)
    return scheme, host, port


class _SameOriginRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Follow redirects only when the origin is unchanged.

    ``urllib`` keeps request headers across redirects, including ``Authorization``.
    A 30x from an authenticated endpoint must therefore never be allowed to move the
    request to another scheme, host, or port.
    """

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urljoin(req.full_url, newurl)
        source_origin = _origin(req.full_url)
        target_origin = _origin(target)
        if source_origin is None or target_origin is None or source_origin != target_origin:
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open_embedding_request(req: urllib.request.Request, timeout: float):
    opener = urllib.request.build_opener(_SameOriginRedirectHandler())
    return opener.open(req, timeout=timeout)


DEFAULT_DIM = 512
THREADS = 4
MODEL_FILES = ("model_int8.onnx", "model_quantized.onnx", "model.onnx")
INSTRUCTION = "Given a search query, retrieve relevant memories from past conversations: "

__all__ = [
    "DEFAULT_DIM",
    "THREADS",
    "MODEL_FILES",
    "INSTRUCTION",
    "Encoder",
    "OpenAIEmbeddingEncoder",
    "FakeEncoder",
    "build_encoder",
]


def _models_root() -> Path:
    """Where the ONNX model lives, when the host says nothing.

    ``EVENTMEM_MODELS_ROOT`` wins.  Otherwise ``$HERMES_HOME/eventmem/models`` — the model
    belongs to eventmem and must not live inside another plugin's directory (deleting
    ``localmem`` once took the encoder with it, silently).  The legacy
    ``$HERMES_HOME/localmem/models`` is only used when the new path is absent.
    """
    explicit = os.environ.get("EVENTMEM_MODELS_ROOT")
    if explicit:
        return Path(explicit).expanduser()
    home = Path(os.environ.get("HERMES_HOME") or (Path.home() / ".hermes"))
    own = home / "eventmem" / "models"
    if own.is_dir():
        return own
    legacy = home / "localmem" / "models"
    return legacy if legacy.is_dir() else own


def _missing_runtime() -> str:
    """Name of the first missing optional runtime, or ``""`` when all are importable."""
    for name in ("numpy", "onnxruntime", "tokenizers"):
        try:
            if importlib.util.find_spec(name) is None:
                return name
        except (ImportError, ValueError):
            return name
    return ""


def _finish(values: list[float], *, normalize: bool = True):
    """Optional L2 normalization; returns float32 ndarray when numpy is available."""
    if not values or not all(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
                           for v in values):
        return None
    if normalize:
        norm = math.sqrt(sum(v * v for v in values))
        if not norm or not math.isfinite(norm):
            return None
        out = [float(v) / norm for v in values]
    else:
        out = [float(v) for v in values]
    if _np is not None:
        return _np.asarray(out, dtype=_np.float32)
    return out


def _prefix_marker(prefix: str) -> str:
    if not prefix:
        return "none"
    return hashlib.sha256(prefix.encode("utf-8")).hexdigest()[:12]


def _read_json(path: Path) -> dict[str, Any]:
    try:
        if not path.is_file():
            return {}
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def _load_manifest(model_dir: Path) -> dict[str, Any]:
    """Read optional directory manifests: ``embed.json`` -> ``config.json`` -> ``1_Pooling/config.json``."""
    embed_cfg = _read_json(model_dir / "embed.json")
    model_cfg = _read_json(model_dir / "config.json")
    pooling_cfg = _read_json(model_dir / "1_Pooling" / "config.json")

    manifest: dict[str, Any] = {}

    pooling = embed_cfg.get("pooling")
    if not isinstance(pooling, str) or pooling not in ("auto", "last", "mean", "cls", "none"):
        pooling = ""
        if pooling_cfg:
            if pooling_cfg.get("pooling_mode_lasttoken"):
                pooling = "last"
            elif pooling_cfg.get("pooling_mode_mean_tokens"):
                pooling = "mean"
            elif pooling_cfg.get("pooling_mode_cls_token"):
                pooling = "cls"
    if pooling and pooling != "auto":
        manifest["pooling"] = pooling

    output_name = embed_cfg.get("output_name")
    if isinstance(output_name, str) and output_name.strip():
        manifest["output_name"] = output_name.strip()

    if "query_prefix" in embed_cfg and isinstance(embed_cfg["query_prefix"], str):
        manifest["query_prefix"] = embed_cfg["query_prefix"]

    if "doc_prefix" in embed_cfg and isinstance(embed_cfg["doc_prefix"], str):
        manifest["doc_prefix"] = embed_cfg["doc_prefix"]

    for candidate in (
        embed_cfg.get("dim"),
        embed_cfg.get("hidden_size"),
        model_cfg.get("hidden_size"),
        model_cfg.get("dim"),
        pooling_cfg.get("word_embedding_dimension"),
    ):
        if isinstance(candidate, int) and not isinstance(candidate, bool) and candidate > 0:
            manifest["dim"] = candidate
            break

    if isinstance(model_cfg.get("num_key_value_heads"), int) and model_cfg["num_key_value_heads"] > 0:
        manifest["num_key_value_heads"] = model_cfg["num_key_value_heads"]
    if isinstance(model_cfg.get("hidden_size"), int) and isinstance(model_cfg.get("num_attention_heads"), int):
        if model_cfg["num_attention_heads"] > 0:
            manifest["head_dim"] = model_cfg["hidden_size"] // model_cfg["num_attention_heads"]

    return manifest


def _ort_numpy_dtype(ort_type: Any, default: Any) -> Any:
    if _np is None:
        return default
    t = str(ort_type or "").lower()
    if "int32" in t:
        return _np.int32
    if "int64" in t:
        return _np.int64
    if "float16" in t:
        return _np.float16
    if "float" in t:
        return _np.float32
    if "bool" in t:
        return _np.bool_
    return default


def _kv_shape(declared_shape: Any, manifest: dict[str, Any]) -> tuple[int, ...]:
    """Build an empty past_key_values shape (batch=1, seq=0) from ONNX input shape metadata."""
    if not isinstance(declared_shape, (list, tuple)) or not declared_shape:
        heads = int(manifest.get("num_key_value_heads") or 8)
        head_dim = int(manifest.get("head_dim") or 128)
        return (1, heads, 0, head_dim)
    if len(declared_shape) == 4:
        b = 1
        h = declared_shape[1] if isinstance(declared_shape[1], int) and declared_shape[1] > 0 else int(manifest.get("num_key_value_heads") or 8)
        s = 0
        d = declared_shape[3] if isinstance(declared_shape[3], int) and declared_shape[3] > 0 else int(manifest.get("head_dim") or 128)
        return (b, int(h), s, int(d))
    dims: list[int] = []
    for idx, item in enumerate(declared_shape):
        if idx == 0:
            dims.append(1)
        elif isinstance(item, str) and ("seq" in item.lower() or "past" in item.lower()):
            dims.append(0)
        elif isinstance(item, int) and item >= 0:
            dims.append(item)
        else:
            dims.append(0 if idx == len(declared_shape) - 2 else 1)
    return tuple(dims)


class Encoder:
    """ONNX 向量编码器（懒加载，兼容多种句向量模型，失败即降级）。"""

    def __init__(
        self,
        model_dir: str | Path | None = None,
        dim: int = DEFAULT_DIM,
        threads: int = THREADS,
        policy: EmbeddingPolicy | None = None,
    ) -> None:
        self._policy = policy
        raw_dim = policy.dim if policy is not None and dim == DEFAULT_DIM and policy.dim != DEFAULT_DIM else dim
        self._dim = max(0, int(raw_dim)) if raw_dim is not None else 0
        self._root = Path(model_dir).expanduser() if model_dir else None
        raw_threads = policy.threads if policy is not None and threads == THREADS else threads
        self._threads = max(1, int(raw_threads))
        self._model_name = (policy.model if policy is not None else "").strip()
        self._pooling_cfg = (policy.pooling if policy is not None else "auto").strip() or "auto"
        self._output_name_cfg = (policy.output_name if policy is not None else "").strip()
        self._query_prefix_cfg = policy.query_prefix if policy is not None else "auto"
        self._doc_prefix_cfg = policy.doc_prefix if policy is not None else ""
        self._normalize = bool(policy.normalize) if policy is not None else True

        self._dir: Path | None = None
        self._manifest: dict[str, Any] = {}
        self._resolved = False
        self._sess: Any = None
        self._tok: Any = None
        self._error = ""
        self._actual_dim = 0
        self._load_lock = threading.RLock()
        self._run_lock = threading.Lock()

    # -- discovery / lifecycle

    @staticmethod
    def _find(root: Path, model_name: str = "") -> Path | None:
        def ok(d: Path) -> bool:
            return (d / "tokenizer.json").is_file() and any(
                (d / name).is_file() for name in MODEL_FILES
            )

        try:
            if model_name:
                explicit = Path(model_name).expanduser()
                if explicit.is_dir() and ok(explicit):
                    return explicit
                candidate = root / model_name
                if candidate.is_dir() and ok(candidate):
                    return candidate
                if root.name == model_name and ok(root):
                    return root
                return None
            if ok(root):
                return root
            if not root.is_dir():
                return None
            for sub in sorted(p for p in root.iterdir() if p.is_dir()):
                if ok(sub):
                    return sub
        except OSError:
            return None
        return None

    def _resolve(self) -> Path | None:
        with self._load_lock:
            if not self._resolved:
                try:
                    self._dir = self._find(self._root or _models_root(), self._model_name)
                    if self._dir is not None:
                        self._manifest = _load_manifest(self._dir)
                        native = int(self._manifest.get("dim") or 0)
                        if native > 0 and self._actual_dim == 0:
                            self._actual_dim = min(self._dim, native) if self._dim > 0 else native
                        self._resolved = True
                except Exception as exc:  # noqa: BLE001
                    self._error = f"{type(exc).__name__}: {exc}"
            return self._dir

    def reset(self) -> None:
        """Drop the lazy session and rescan on the next use. In-flight calls keep their pair."""
        with self._load_lock:
            self._dir = self._sess = self._tok = None
            self._manifest = {}
            self._resolved = False
            self._actual_dim = 0
            self._error = ""

    def available(self) -> bool:
        """True only when numpy *and* the ONNX runtime are importable and the model resolves."""
        missing = _missing_runtime()
        if missing:
            self._error = f"{missing} missing"
            return False
        if _np is None:
            self._error = "numpy missing"
            return False
        if self._resolve() is None:
            if not self._error:
                self._error = f"model not found under {self._root or _models_root()}"
            return False
        return True

    def reason(self) -> str:
        """Why :meth:`available` is False (``""`` when it is True)."""
        if self.available():
            return ""
        return self._error or "encoder unavailable"

    def _effective_pooling(self) -> str:
        if self._pooling_cfg != "auto":
            return self._pooling_cfg
        return str(self._manifest.get("pooling") or "last")

    def _effective_output_name(self) -> str:
        if self._output_name_cfg:
            return self._output_name_cfg
        return str(self._manifest.get("output_name") or "")

    def _effective_query_prefix(self) -> str:
        if self._query_prefix_cfg == "auto":
            if "query_prefix" in self._manifest:
                return str(self._manifest["query_prefix"])
            return INSTRUCTION
        return self._query_prefix_cfg

    def _effective_doc_prefix(self) -> str:
        if self._doc_prefix_cfg == "":
            return str(self._manifest.get("doc_prefix") or "")
        return self._doc_prefix_cfg

    def load(self) -> bool:
        with self._load_lock:
            if self._sess is not None:
                return True
            if _np is None:
                self._error = "numpy missing"
                return False
            model_dir = self._resolve()
            if model_dir is None:
                if not self._error:
                    self._error = f"model not found under {self._root or _models_root()}"
                return False
            try:
                import onnxruntime as ort
                from tokenizers import Tokenizer

                model_file = next(
                    (model_dir / name for name in MODEL_FILES if (model_dir / name).is_file()), None
                )
                if model_file is None:
                    self._error = f"no onnx file in {model_dir}"
                    return False
                opts = ort.SessionOptions()
                opts.intra_op_num_threads = self._threads
                opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                self._sess = ort.InferenceSession(
                    str(model_file), opts, providers=["CPUExecutionProvider"]
                )
                self._tok = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
                try:
                    outputs = list(self._sess.get_outputs() or [])
                    idx = self._pick_output_index(outputs)
                    if idx is not None and 0 <= idx < len(outputs):
                        shape = getattr(outputs[idx], "shape", None)
                        if isinstance(shape, (list, tuple)) and shape:
                            last = shape[-1]
                            if isinstance(last, int) and last > 0:
                                self._actual_dim = min(self._dim, last) if self._dim > 0 else last
                except Exception:  # noqa: BLE001
                    pass
                logger.info("eventmem: encoder ready (%s)", model_file)
                return True
            except Exception as exc:  # noqa: BLE001 - 激活失败不能拖垮 agent
                self._error = f"{type(exc).__name__}: {exc}"
                self._sess = None
                self._tok = None
                logger.warning("eventmem: encoder load failed: %s", self._error)
                return False

    @property
    def dim(self) -> int:
        if self._dim > 0:
            return self._dim
        if self._actual_dim <= 0:
            self._resolve()
        return self._actual_dim

    @property
    def actual_dim(self) -> int:
        if self._actual_dim <= 0:
            self._resolve()
        return self._actual_dim

    @property
    def signature(self) -> str:
        model_dir = self._resolve()
        model_id = str(model_dir or self._root or self._model_name or "default")
        pooling = self._effective_pooling()
        qp = _prefix_marker(self._effective_query_prefix())
        dp = _prefix_marker(self._effective_doc_prefix())
        out = self._effective_output_name() or "-"
        return f"onnx:{model_id}:{pooling}:qp={qp}:dp={dp}:out={out}:norm={int(self._normalize)}:dim={self._dim}"

    @property
    def error(self) -> str:
        return self._error

    # -- helpers

    def _pick_output_index(self, outputs: list[Any]) -> int | None:
        if not outputs:
            return 0
        wanted = self._effective_output_name()
        if wanted:
            for idx, out in enumerate(outputs):
                if getattr(out, "name", "") == wanted:
                    return idx
            return None
        for idx, out in enumerate(outputs):
            name = str(getattr(out, "name", "") or "").lower()
            if "sentence_embedding" in name:
                return idx
        for idx, out in enumerate(outputs):
            name = str(getattr(out, "name", "") or "").lower()
            if "embeddings" in name:
                return idx
        return 0

    def _build_feeds(self, session: Any, ids: list[int]) -> dict[str, Any]:
        seq_len = len(ids)
        feeds: dict[str, Any] = {}
        for inp in session.get_inputs():
            name = str(getattr(inp, "name", "") or "")
            ort_type = getattr(inp, "type", "")
            if name == "input_ids":
                feeds[name] = _np.asarray([ids], dtype=_ort_numpy_dtype(ort_type, _np.int64))
            elif name == "attention_mask":
                feeds[name] = _np.ones((1, seq_len), dtype=_ort_numpy_dtype(ort_type, _np.int64))
            elif name == "position_ids":
                feeds[name] = _np.arange(seq_len, dtype=_ort_numpy_dtype(ort_type, _np.int64))[None, :]
            elif name == "token_type_ids":
                feeds[name] = _np.zeros((1, seq_len), dtype=_ort_numpy_dtype(ort_type, _np.int64))
            elif name.startswith("past_key_values."):
                shape = _kv_shape(getattr(inp, "shape", None), self._manifest)
                feeds[name] = _np.zeros(shape, dtype=_ort_numpy_dtype(ort_type, _np.float32))
        return feeds

    def _pool_output(self, raw_out: Any, feeds: dict[str, Any]) -> Any:
        arr = _np.asarray(raw_out, dtype=_np.float32)
        if arr.ndim == 2:
            if arr.shape[0] < 1:
                return None
            return arr[0]
        if arr.ndim == 3:
            if arr.shape[0] < 1 or arr.shape[1] < 1:
                return None
            pooling = self._effective_pooling()
            if pooling == "cls":
                return arr[0, 0, :]
            if pooling == "mean":
                mask = feeds.get("attention_mask")
                if mask is not None and getattr(mask, "shape", ())[:2] == arr.shape[:2]:
                    weights = _np.asarray(mask[0], dtype=_np.float32)[:, None]
                    denom = float(_np.sum(weights))
                    if denom <= 0 or not math.isfinite(denom):
                        return None
                    return _np.sum(arr[0] * weights, axis=0) / denom
                return _np.mean(arr[0], axis=0)
            if pooling == "none":
                if arr.shape[1] == 1:
                    return arr[0, 0, :]
                self._error = "3-D output cannot use pooling='none'"
                return None
            return arr[0, -1, :]
        if arr.ndim == 1:
            return arr
        return None

    # -- encode

    def encode(self, text: str, is_query: bool = False):
        """float32 / 可选 L2 归一化向量；任何失败返回 ``None``。"""
        try:
            if not isinstance(text, str) or not text.strip():
                return None
            with self._load_lock:
                if _np is None or not self.load():
                    return None
                session, tokenizer = self._sess, self._tok
            prefix = self._effective_query_prefix() if is_query else self._effective_doc_prefix()
            payload = (prefix + text) if prefix else text
            ids = list(tokenizer.encode(payload).ids)
            if not ids:
                return None
            feeds = self._build_feeds(session, ids)
            outputs = list(session.get_outputs() or [])
            pick_idx = self._pick_output_index(outputs)
            if pick_idx is None:
                self._error = f"output {self._effective_output_name()!r} not found"
                return None
            with self._run_lock:
                raw_outputs = session.run(None, feeds)
            if not raw_outputs or pick_idx >= len(raw_outputs):
                self._error = "onnx session returned empty output"
                return None
            vec = self._pool_output(raw_outputs[pick_idx], feeds)
            if vec is None or vec.size == 0:
                return None
            if self._dim > 0 and self._dim < vec.size:
                vec = vec[:self._dim]
            self._actual_dim = int(vec.size)
            if not _np.all(_np.isfinite(vec)):
                return None
            if not self._normalize:
                return vec.astype(_np.float32)
            norm = float(_np.linalg.norm(vec))
            if not norm or not math.isfinite(norm):
                return None
            return (vec / norm).astype(_np.float32)
        except Exception as exc:  # noqa: BLE001 - 调用方只看到 None
            self._error = f"{type(exc).__name__}: {exc}"
            logger.warning("eventmem: encode failed: %s", self._error)
            return None


class OpenAIEmbeddingEncoder:
    """OpenAI-compatible / llama.cpp HTTP embedding encoder (pure stdlib)."""

    def __init__(self, policy: EmbeddingPolicy) -> None:
        self._base_url = ""
        self._endpoint_path = ""
        self._validation_error = ""
        try:
            self._base_url, self._endpoint_path = validate_openai_endpoint(
                policy.base_url, policy.endpoint_path
            )
            self._policy = replace(policy, base_url=self._base_url, endpoint_path=self._endpoint_path)
        except ValueError as exc:
            self._base_url = ""
            self._endpoint_path = ""
            self._validation_error = str(exc) or "invalid embedding endpoint"
            self._policy = replace(policy, base_url="", endpoint_path="")
        self._model = str(policy.model or "").strip()
        self._dim = max(0, int(policy.dim))
        self._query_prefix = policy.query_prefix
        self._doc_prefix = policy.doc_prefix
        self._normalize = bool(policy.normalize)
        self._timeout = (
            float(policy.timeout)
            if policy.timeout and math.isfinite(policy.timeout) and policy.timeout > 0
            else 30.0
        )
        self._send_dimensions = bool(policy.send_dimensions)
        self._send_project_context = bool(getattr(policy, "send_project_context", False))
        self._error = self._validation_error
        self._actual_dim = 0

    def _key(self) -> str:
        from agent.secret_scope import get_secret
        raw = get_secret("EVENTMEM_EMBEDDING_API_KEY")
        return raw.strip() if isinstance(raw, str) else ""

    def _effective_query_prefix(self) -> str:
        if self._query_prefix == "auto":
            return ""
        return self._query_prefix

    def _effective_doc_prefix(self) -> str:
        return self._doc_prefix

    def available(self) -> bool:
        if self._validation_error:
            self._error = self._validation_error
            return False
        if not self._base_url:
            self._error = "base_url is empty"
            return False
        self._error = ""
        return True

    def reason(self) -> str:
        if self.available():
            return ""
        return self._error or "encoder unavailable"

    def load(self) -> bool:
        return self.available()

    def reset(self) -> None:
        self._error = self._validation_error
        self._actual_dim = 0

    @property
    def dim(self) -> int:
        return self._dim if self._dim > 0 else self._actual_dim

    @property
    def actual_dim(self) -> int:
        return self._actual_dim

    @property
    def is_remote(self) -> bool:
        return True

    @property
    def send_project_context(self) -> bool:
        return self._send_project_context

    @property
    def signature(self) -> str:
        qp = _prefix_marker(self._effective_query_prefix())
        dp = _prefix_marker(self._effective_doc_prefix())
        return (
            f"openai:{self._base_url}{self._endpoint_path}:{self._model}:"
            f"qp={qp}:dp={dp}:norm={int(self._normalize)}:dim={self._dim}"
        )

    @property
    def error(self) -> str:
        return self._error

    @staticmethod
    def _extract_vector(data: Any) -> list[float] | None:
        raw: Any = None
        if isinstance(data, dict):
            rows = data.get("data")
            if isinstance(rows, list) and rows and isinstance(rows[0], dict):
                raw = rows[0].get("embedding")
            elif "embedding" in data:
                raw = data.get("embedding")
            elif isinstance(data.get("embeddings"), list) and data["embeddings"]:
                raw = data["embeddings"][0]
        elif isinstance(data, list) and data:
            first = data[0]
            if isinstance(first, dict) and "embedding" in first:
                raw = first.get("embedding")
            elif isinstance(first, (int, float)):
                raw = data
        if isinstance(raw, list) and raw and isinstance(raw[0], list):
            raw = raw[0]
        if not isinstance(raw, list) or not raw:
            return None
        out: list[float] = []
        for x in raw:
            if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x):
                return None
            out.append(float(x))
        return out

    def encode(self, text: str, is_query: bool = False):
        try:
            if not isinstance(text, str) or not text.strip():
                return None
            if not self.available():
                return None
            prefix = self._effective_query_prefix() if is_query else self._effective_doc_prefix()
            payload_text = (prefix + text) if prefix else text
            body: dict[str, Any] = {"model": self._model, "input": [payload_text]}
            if self._send_dimensions and self._dim > 0:
                body["dimensions"] = self._dim
            headers = {"Content-Type": "application/json", "Accept": "application/json"}
            try:
                key = self._key()
            except Exception as exc:  # noqa: BLE001 - fail closed on secret-scope errors
                self._error = f"secret scope unavailable ({type(exc).__name__})"
                logger.warning("eventmem: HTTP embedding failed: %s", self._error)
                return None
            if key:
                headers["Authorization"] = f"Bearer {key}"
            req = urllib.request.Request(
                self._base_url + self._endpoint_path,
                data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                headers=headers,
                method="POST",
            )
            with _open_embedding_request(req, self._timeout) as resp:
                raw = resp.read()
            parsed = json.loads(raw.decode("utf-8"))
            vec = self._extract_vector(parsed)
            if not vec:
                self._error = "malformed embedding response"
                return None
            if self._dim > 0 and self._dim < len(vec):
                vec = vec[:self._dim]
            self._actual_dim = len(vec)
            result = _finish(vec, normalize=self._normalize)
            if result is None:
                self._error = "invalid embedding vector"
                return None
            self._error = ""
            return result
        except urllib.error.HTTPError as exc:
            self._error = f"HTTP {int(exc.code)}" if isinstance(exc.code, int) else "HTTPError"
            logger.warning("eventmem: HTTP embedding failed: %s", self._error)
            return None
        except Exception as exc:  # noqa: BLE001
            self._error = type(exc).__name__
            logger.warning("eventmem: HTTP embedding failed: %s", self._error)
            return None


def build_encoder(settings: Any = None):
    """Build the configured embedding encoder from CoreSettings or EmbeddingPolicy."""
    if isinstance(settings, EmbeddingPolicy):
        pol = settings
        models_root = None
    elif settings is not None and hasattr(settings, "embedding"):
        pol = settings.embedding
        models_root = getattr(settings, "models_root", "") or None
    else:
        pol = EmbeddingPolicy()
        models_root = getattr(settings, "models_root", "") or None if settings is not None else None

    if pol.backend == "openai":
        return OpenAIEmbeddingEncoder(pol)
    return Encoder(models_root, dim=pol.dim, threads=pol.threads, policy=pol)


class FakeEncoder:
    """测试用：字符 1/2/3-gram 稳定哈希到 dim 维，确定性、纯 Python、无依赖。

    用 blake2b 而不是内置 ``hash()``——后者按进程加盐，跑两次结果不同。
    """

    _WEIGHTS = ((1, 0.5), (2, 1.0), (3, 1.0))

    def __init__(self, dim: int = DEFAULT_DIM) -> None:
        self._dim = max(8, int(dim))

    @property
    def dim(self) -> int:
        return self._dim

    def encode(self, text: str, is_query: bool = False):
        if not isinstance(text, str):
            return None
        s = text.strip()
        if not s:
            return None
        vec = [0.0] * self._dim
        for n, weight in self._WEIGHTS:
            if len(s) < n:
                continue
            for i in range(len(s) - n + 1):
                gram = s[i:i + n].encode("utf-8")
                digest = hashlib.blake2b(gram, digest_size=8).digest()
                x = int.from_bytes(digest, "little")
                vec[x % self._dim] += weight if (x >> 63) & 1 else -weight
        return _finish(vec)
