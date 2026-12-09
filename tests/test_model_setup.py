#!/usr/bin/env python3
"""Offline v0.6.1 model installation and daemon setup contract."""

from __future__ import annotations

import hashlib
import io
import json
import os
import sys
import tempfile
import threading
import unittest
import urllib.request
import zipfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "core"))

from eventmem_core import embed, install
from eventmem_core.daemon import Daemon, make_server
from eventmem_core.service_settings import SettingsFile


class Response(io.BytesIO):
    def __init__(self, data: bytes, *, offset: int = 0):
        super().__init__(data[offset:])
        self.status = 206 if offset else 200
        self.headers = {"Content-Length": str(len(data) - offset)}
        if offset:
            self.headers["Content-Range"] = f"bytes {offset}-{len(data) - 1}/{len(data)}"


class EmbeddingTests(unittest.TestCase):
    tokenizer = b"fixture tokenizer"
    graph = b"fixture ONNX content"

    def get_urlopen(self, urls, base, repo, graph_file, *, tamper=False):
        def urlopen(request, **_kwargs):
            url = request.full_url
            urls.append((url, request.get_header("Range")))
            files = {"tokenizer.json": self.tokenizer, graph_file: self.graph}
            if url == f"{base}/api/models/{repo}?blobs=true":
                siblings = [{"rfilename": name, "lfs": {"sha256": hashlib.sha256(data).hexdigest()}}
                            for name, data in files.items()]
                return Response(json.dumps({"siblings": siblings}).encode())
            for name, data in files.items():
                if url == f"{base}/{repo}/resolve/main/{name}?download=true":
                    offset = int((request.get_header("Range") or "bytes=0-")[6:-1])
                    return Response(b"wrong bytes" if tamper and name == graph_file else data, offset=offset)
            self.fail(f"unexpected URL: {url}")
        return urlopen

    def test_int8_is_verified_resumed_and_flattened(self):
        with tempfile.TemporaryDirectory() as root:
            paths = install.Paths(root)
            directory = paths.models / install.DEFAULT_EMBEDDING
            directory.mkdir(parents=True)
            (directory / "model_int8.onnx.part").write_bytes(self.graph[:7])
            repo = install.EMBEDDING_PRESETS[install.DEFAULT_EMBEDDING]["repo"]
            base = "https://mirror.invalid/hf"
            urls = []
            with patch.object(urllib.request, "urlopen", self.get_urlopen(urls, base, repo, "onnx/model_int8.onnx")):
                result = install.install_embedding(paths, endpoint=base + "/")
            self.assertEqual(result["dir"], str(directory))
            self.assertEqual((directory / "model_int8.onnx").read_bytes(), self.graph)
            self.assertEqual((directory / "tokenizer.json").read_bytes(), self.tokenizer)
            self.assertFalse((directory / "onnx").exists())
            self.assertEqual(urls[-1][1], "bytes=7-")
            self.assertTrue(all(url.startswith(base + "/") for url, _ in urls))

    def test_custom_repo_and_fallback_file_reject_bad_hash(self):
        with tempfile.TemporaryDirectory() as root:
            paths = install.Paths(root)
            base, repo = "https://from-environment.invalid", "owner/embedding"
            urls = []
            with patch.dict(os.environ, {"HF_ENDPOINT": base}), patch.object(
                urllib.request, "urlopen",
                self.get_urlopen(urls, base, repo, "onnx/model_quantized.onnx", tamper=True),
            ):
                with self.assertRaisesRegex(RuntimeError, "sha256"):
                    install.install_embedding(paths, repo=repo)
            directory = paths.models / install.DEFAULT_EMBEDDING
            self.assertFalse((directory / "model_int8.onnx").exists())
            self.assertFalse((directory / "model_int8.onnx.part").exists())
            self.assertEqual(urls[1][0], base + "/owner/embedding/resolve/main/tokenizer.json?download=true")

    def test_encoder_recovers_from_negative_resolution_and_reset(self):
        with tempfile.TemporaryDirectory() as root, patch.object(embed, "_missing_runtime", return_value=""), \
                patch.object(embed, "_np", object()):
            directory = Path(root) / install.DEFAULT_EMBEDDING
            encoder = embed.Encoder(root)
            self.assertFalse(encoder.available())
            directory.mkdir()
            (directory / "tokenizer.json").touch()
            (directory / "model_quantized.onnx").touch()
            encoder.reset()
            self.assertTrue(encoder.available())
            self.assertEqual(encoder._resolve(), directory)
            self.assertEqual(encoder.reason(), "")


class RuntimeTests(unittest.TestCase):
    def test_second_url_override_does_not_reuse_first_binary(self):
        with tempfile.TemporaryDirectory() as root:
            paths = install.Paths(root)
            urls = [f"https://{host}.invalid/llama.zip" for host in ("first", "second")]

            def download(url, dest, **_kwargs):
                dest.parent.mkdir(parents=True, exist_ok=True)
                with zipfile.ZipFile(dest, "w") as bundle:
                    bundle.writestr("llama-server", url)

            with patch.object(install, "download", side_effect=download) as mocked:
                first, second = (install.install_llama(paths, asset_url=url, hardware={"os": "fixture"})
                                 for url in urls)
                self.assertEqual(mocked.call_count, 2)
            self.assertNotEqual(first["binary"], second["binary"])
            self.assertEqual(Path(second["binary"]).read_text(), urls[1])


class DaemonSetupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store = SettingsFile(self.tmp.name)
        self.store.write({"decision": {"backends": ["first"], "timeout": 11}})
        self.daemon = Daemon(self.store.load(), settings_store=self.store)
        self.addCleanup(self.daemon.close_mem)
        self.server = make_server(self.daemon, "127.0.0.1", 0)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        deps = patch.multiple(embed, _missing_runtime=lambda: "", _np=object())
        deps.start()
        self.addCleanup(deps.stop)

    def request(self, path, body=None):
        url = f"http://127.0.0.1:{self.server.server_address[1]}{path}"
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, json.load(response)

    def install_and_join(self, body):
        status, accepted = self.request("/api/install", body)
        self.assertEqual(status, 202)
        self.assertEqual(accepted["job"]["state"], "running")
        self.daemon._job_thread.join(timeout=5)
        self.assertFalse(self.daemon._job_thread.is_alive())
        status, result = self.request("/api/job")
        self.assertEqual(status, 200)
        job = result["job"]
        self.assertEqual(job["state"], "done", job)
        return job

    @staticmethod
    def fake_embedding(paths, **_kwargs):
        directory = paths.models / install.DEFAULT_EMBEDDING
        directory.mkdir(parents=True, exist_ok=True)
        for filename in ("tokenizer.json", "model_int8.onnx"):
            (directory / filename).touch()
        return {"dir": str(directory)}

    def test_embedding_only_revives_resident_memory_and_status(self):
        mem = self.daemon.mem()
        self.assertIsNone(mem.encoder())
        self.assertFalse(self.request("/api/status")[1]["capabilities"]["embedding"])
        with patch.object(install, "install_embedding", side_effect=self.fake_embedding) as embedding, \
                patch.object(install, "install_llama") as runtime, patch.object(install, "install_model") as model:
            job = self.install_and_join({"mode": "embedding_only", "endpoint": "https://test.invalid"})
        self.assertEqual(embedding.call_args.kwargs["endpoint"], "https://test.invalid")
        runtime.assert_not_called()
        model.assert_not_called()
        self.assertEqual((job["step"], job["steps_total"]), (1, 1))
        self.assertIs(mem, self.daemon.mem())
        self.assertTrue(mem.encoder().available())
        self.assertTrue(self.request("/api/status")[1]["capabilities"]["embedding"])
        self.assertEqual(self.store.read()["decision"]["backends"], ["first"])

    def test_recommended_runs_three_stages_and_appends_once(self):
        stages = []

        def snapshot(label):
            job = self.request("/api/job")[1]["job"]
            stages.append((label, job["step"], job["steps_total"], job["phase"]))
            install._progress(label, 2, 3)

        def embedding(paths, **kwargs):
            self.assertEqual(kwargs["endpoint"], "https://hf.invalid")
            snapshot("embedding")
            return self.fake_embedding(paths)

        def runtime(_paths, **kwargs):
            self.assertEqual(kwargs["asset_url"], "https://runtime.invalid/archive.zip")
            self.assertTrue(self.request("/api/status")[1]["capabilities"]["embedding"])
            snapshot("llama.cpp")
            return {"binary": "fake"}

        def model(paths, repo, quant, **kwargs):
            self.assertEqual((repo, quant), (install.DEFAULT_REPO, install.DEFAULT_QUANT))
            self.assertEqual(kwargs["endpoint"], "https://hf.invalid")
            snapshot("decision")
            return {"path": str(paths.models / "lev-Q4_K_M.gguf")}

        with patch.multiple(install, install_embedding=embedding, install_llama=runtime, install_model=model):
            job = self.install_and_join({"mode": "recommended", "endpoint": "https://hf.invalid",
                                         "llama_url": "https://runtime.invalid/archive.zip"})
            config = Path(job["result"]["pack"])
            config.write_text(config.read_text(encoding="utf-8") + "# keep\n", encoding="utf-8")
            self.install_and_join({"mode": "recommended", "endpoint": "https://hf.invalid", "skip_llama": True})
        self.assertEqual(stages[:3], [(phase, i, 3, phase) for i, phase in
                                      enumerate(("embedding", "llama.cpp", "decision"), 1)])
        self.assertEqual((job["label"], job["done"], job["total"]), ("decision", 2, 3))
        self.assertEqual(self.store.read()["decision"], {"backends": ["first", "lev"], "timeout": 11})
        self.assertEqual(self.daemon.settings.decision.backends, ("first", "lev"))
        self.assertTrue(config.read_text(encoding="utf-8").endswith("# keep\n"))

    def test_decision_activation_can_be_disabled_and_legacy_default_is_unchanged(self):
        def model(paths, repo, quant, **kwargs):
            self.assertEqual((repo, quant, kwargs["endpoint"]), ("owner/model", "Q8_0", "https://hf.invalid"))
            return {"path": str(paths.models / "model-Q8_0.gguf")}

        options = {"repo": "owner/model", "quant": "Q8_0", "skip_llama": True, "endpoint": "https://hf.invalid"}
        with patch.object(install, "install_model", side_effect=model):
            self.install_and_join({**options, "mode": "decision", "name": "manual", "auto_activate": False})
            self.install_and_join({**options, "name": "legacy"})
            self.install_and_join({**options, "mode": "decision", "name": "active"})
        self.assertEqual(self.store.load().decision.backends, ("first", "active"))
        self.assertEqual({p.name for p in self.daemon.packs()}, {"legacy", "manual", "active"})

    def test_models_presets_and_template_pack(self):
        status, models = self.request("/api/models")
        self.assertEqual(status, 200)
        self.assertTrue({"root", "llama", "models", "backends", "embedding", "presets"} <= models.keys())
        self.assertTrue({"ready", "dir", "files", "reason"} <= models["embedding"].keys())
        self.assertFalse(models["embedding"]["ready"])
        self.assertEqual(set(models["presets"]), {"embedding", "decision", "external_templates", "mirrors"})
        self.assertGreaterEqual(len(models["presets"]["external_templates"]), 8)
        self.assertTrue({"lmstudio", "openai-compatible", "llama-logprobs", "openai-logprobs", "ollama-chat-json"}
                        <= set(models["presets"]["external_templates"]))
        status, result = self.request("/api/packs", {"name": "custom", "template": "openai-compatible",
            "base_url": "https://decision.invalid", "model": "provider/model:beta", "api_key_env": "JUDGE_KEY"})
        self.assertEqual(status, 200)
        self.assertTrue(result["pack"]["in_chain"])
        self.assertEqual(result["pack"]["protocol"], "openai-decisions")
        self.assertEqual(self.store.load().decision.backends, ("first", "custom"))
        self.assertEqual(self.daemon.find("custom").api_key_env, "JUDGE_KEY")


if __name__ == "__main__":
    unittest.main()
