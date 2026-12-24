"""Provider-only catalog copy: synchronization and hermetic subprocess tests."""
from __future__ import annotations

import importlib.util
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "tools" / "sync_hermes_core.py"
CATALOG = ROOT / "adapters" / "hermes-catalog" / "eventmem"
spec = importlib.util.spec_from_file_location("sync_hermes_catalog_test", SCRIPT)
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


class CatalogSyncTests(unittest.TestCase):
    def test_generated_files_match_canonical(self):
        self.assertEqual(sync.check(), [])
        self.assertFalse((CATALOG / "cli.py").exists())
        for forbidden in ("worker.py", "daemon.py", "install.py", "decision.py",
                          "packs.py", "runtime.py", "candidate_backfill.py", "ui_strings.py", "ui"):
            self.assertFalse((CATALOG / "eventmem_core" / forbidden).exists(), forbidden)

    def test_catalog_forget_with_front_memory_imports_cleanly(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            plugin_dir = root / "eventmem"
            shutil.copytree(CATALOG, plugin_dir,
                            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
            code = r'''
import sys

plugin_dir, db_path, front_root = sys.argv[1:4]
sys.path.insert(0, plugin_dir)

from eventmem_core.core import EventMem
from eventmem_core.settings import CoreSettings

class FakeEncoder:
    dim = 4
    def encode(self, text, is_query=False):
        return [1.0, 0.0, 0.0, 0.0]

settings = CoreSettings(db_path=db_path, front_memory_root=front_root, language="zh")
mem = EventMem(settings, encoder=FakeEncoder())
try:
    event_id = mem.add_event("决定", "catalog forget regression", ts=1000.0)
    assert mem.front.enabled
    assert mem.forget(event_id)
    assert mem.store.get_event(event_id) is None
finally:
    mem.close()
print("catalog forget ok")
'''
            result = subprocess.run(
                [sys.executable, "-I", "-B", "-c", code,
                 str(plugin_dir), str(root / "events.db"), str(root / "front")],
                cwd=root, capture_output=True, text=True, encoding="utf-8")
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn("catalog forget ok", result.stdout)

    def test_detects_missing_changed_extra_and_ignores_cache(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp) / "eventmem"
            sync.sync(dest)
            self.assertEqual(sync.check(dest), [])
            (dest / "plugin.yaml").write_text("maintained separately", encoding="utf-8")
            cache = dest / "eventmem_core" / "__pycache__"
            cache.mkdir()
            (cache / "test.pyc").write_bytes(b"cache")
            self.assertEqual(sync.check(dest), [])
            (dest / "host.py").unlink()
            (dest / "eventmem_core" / "store.py").write_text("drift", encoding="utf-8")
            (dest / "eventmem_core" / "unexpected.txt").write_text("extra", encoding="utf-8")
            (dest / "cli.py").write_text("extra", encoding="utf-8")
            problems = sync.check(dest)
            self.assertIn("missing: host.py", problems)
            self.assertIn("different: eventmem_core/store.py", problems)
            self.assertIn("extra: eventmem_core/unexpected.txt", problems)
            self.assertIn("extra: cli.py", problems)
            sync.sync(dest)
            self.assertEqual((dest / "plugin.yaml").read_text(encoding="utf-8"), "maintained separately")
            self.assertIn("extra: eventmem_core/unexpected.txt", sync.check(dest))
            self.assertIn("extra: cli.py", sync.check(dest))

    def test_security_transforms_do_not_mutate_canonical_sources(self):
        canonical_provider = (ROOT / "adapters" / "hermes" / "eventmem" / "provider.py").read_text(encoding="utf-8")
        canonical_adapter_settings = (ROOT / "adapters" / "hermes" / "eventmem" / "settings.py").read_text(encoding="utf-8")
        canonical_embed = (ROOT / "core" / "eventmem_core" / "embed.py").read_text(encoding="utf-8")
        canonical_settings = (ROOT / "core" / "eventmem_core" / "settings.py").read_text(encoding="utf-8")
        canonical_dream_llm = (ROOT / "core" / "eventmem_core" / "dream_llm.py").read_text(encoding="utf-8")
        self.assertIn("EVENTMEM_DAEMON_TOKEN_FILE", canonical_provider)
        self.assertIn("dict(os.environ)", canonical_provider)
        self.assertIn("_carry_provider_keys", canonical_adapter_settings)
        self.assertIn("provider.api_key_env", canonical_adapter_settings)
        self.assertIn("self._api_key", canonical_embed)
        self.assertIn("self._api_key_env", canonical_embed)
        self.assertIn('api_key: str = ""', canonical_settings)
        self.assertIn('api_key_env: str = ""', canonical_settings)
        self.assertIn("def _api_key(", canonical_dream_llm)
        self.assertIn("os.environ.get(env", canonical_dream_llm)

        catalog_provider = (CATALOG / "provider.py").read_text(encoding="utf-8")
        catalog_adapter_settings = (CATALOG / "settings.py").read_text(encoding="utf-8")
        catalog_embed = (CATALOG / "eventmem_core" / "embed.py").read_text(encoding="utf-8")
        catalog_settings = (CATALOG / "eventmem_core" / "settings.py").read_text(encoding="utf-8")
        catalog_dream_llm = (CATALOG / "eventmem_core" / "dream_llm.py").read_text(encoding="utf-8")
        self.assertNotIn("EVENTMEM_DAEMON_TOKEN_FILE", catalog_provider)
        self.assertNotIn("dict(os.environ)", catalog_provider)
        self.assertIn('get_secret("EVENTMEM_DAEMON_TOKEN")', catalog_provider)
        self.assertNotIn("api_key", catalog_adapter_settings)
        self.assertNotIn("_carry_provider_keys", catalog_adapter_settings)
        self.assertNotIn("api_key", catalog_embed)
        self.assertIn('get_secret("EVENTMEM_EMBEDDING_API_KEY")', catalog_embed)
        self.assertNotIn("api_key", catalog_settings)
        self.assertNotIn("api_key", catalog_dream_llm)
        self.assertIn("def _credential(", catalog_dream_llm)
        self.assertNotIn("os.environ", catalog_dream_llm)

    def test_sync_detects_drift_in_security_transformed_files(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp) / "eventmem"
            sync.sync(dest)
            self.assertEqual(sync.check(dest), [])
            expected = sync.expected_files()
            for rel, contents in expected.items():
                self.assertEqual((dest / rel).read_bytes(), contents)

            (dest / "provider.py").write_text("EVENTMEM_DAEMON_TOKEN_FILE\n", encoding="utf-8")
            (dest / "settings.py").write_text("api_key\n", encoding="utf-8")
            (dest / "eventmem_core" / "embed.py").write_text("self._api_key\n", encoding="utf-8")
            (dest / "eventmem_core" / "settings.py").write_text("api_key: str = ''\n", encoding="utf-8")
            (dest / "eventmem_core" / "dream_llm.py").write_text("_api_key\n", encoding="utf-8")
            problems = sync.check(dest)
            self.assertIn("different: provider.py", problems)
            self.assertIn("different: settings.py", problems)
            self.assertIn("different: eventmem_core/embed.py", problems)
            self.assertIn("different: eventmem_core/settings.py", problems)
            self.assertIn("different: eventmem_core/dream_llm.py", problems)

            sync.sync(dest)
            self.assertEqual(sync.check(dest), [])

    def test_sync_fails_loudly_on_unexpected_upstream_source_change(self):
        with tempfile.TemporaryDirectory() as temp:
            tmp = Path(temp)
            adapter_copy = tmp / "adapter"
            core_copy = tmp / "core"
            shutil.copytree(ROOT / "adapters" / "hermes" / "eventmem", adapter_copy,
                            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
            shutil.copytree(ROOT / "core" / "eventmem_core", core_copy,
                            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
            with patch.object(sync, "ADAPTER", adapter_copy), patch.object(sync, "CORE", core_copy):
                provider_src = adapter_copy / "provider.py"
                provider_src.write_text(
                    provider_src.read_text(encoding="utf-8").replace("def _daemon_token()", "def _changed_token()"),
                    encoding="utf-8",
                )
                with self.assertRaises(ValueError):
                    sync._adapter_content("provider.py")

                adapter_settings_src = adapter_copy / "settings.py"
                adapter_settings_src.write_text(
                    adapter_settings_src.read_text(encoding="utf-8").replace(
                        "def _carry_provider_keys(", "def _changed_carry_keys("),
                    encoding="utf-8",
                )
                with self.assertRaises(ValueError):
                    sync._adapter_content("settings.py")

                embed_src = core_copy / "embed.py"
                embed_src.write_text(
                    embed_src.read_text(encoding="utf-8").replace("def _key(self) -> str:", "def _changed_key(self) -> str:"),
                    encoding="utf-8",
                )
                with self.assertRaises(ValueError):
                    sync._core_content("embed.py")

                settings_src = core_copy / "settings.py"
                settings_src.write_text(
                    settings_src.read_text(encoding="utf-8").replace('api_key_env: str = ""', 'renamed_env: str = ""'),
                    encoding="utf-8",
                )
                with self.assertRaises(ValueError):
                    sync._core_content("settings.py")

                dream_src = core_copy / "dream_llm.py"
                dream_src.write_text(
                    dream_src.read_text(encoding="utf-8").replace(
                        "def _api_key(config: DreamingLLM) -> str:", "def _changed_key(config: DreamingLLM) -> str:"),
                    encoding="utf-8",
                )
                with self.assertRaises(ValueError):
                    sync._core_content("dream_llm.py")


class IsolatedCatalogTests(unittest.TestCase):
    def test_namespaced_copy_with_preloaded_external_core(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            copied = root / "plugins" / "eventmem"
            copied.parent.mkdir()
            shutil.copytree(CATALOG, copied, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
            stub = root / "_host_stub.py"
            shutil.copyfile(ROOT / "tests" / "_host_stub.py", stub)
            external = root / "external" / "eventmem_core"
            external.mkdir(parents=True)
            (external / "__init__.py").write_text("marker = 'external'\n", encoding="utf-8")
            home = root / "home"
            home.mkdir()
            code = r'''
import importlib, json, pathlib, sys, types
root = pathlib.Path(sys.argv[1]).resolve()
plugin_dir = root / "plugins" / "eventmem"
sys.path.insert(0, str(root))
sys.path.insert(0, str(root / "external"))
import _host_stub
_host_stub.install()
import eventmem_core as external
assert external.marker == "external"
parent = types.ModuleType("hermes_test_namespace")
parent.__path__ = [str(plugin_dir.parent)]
sys.modules[parent.__name__] = parent
pkg = importlib.import_module("hermes_test_namespace.eventmem")
private = importlib.import_module(pkg.__name__ + ".eventmem_core")
assert pathlib.Path(private.__file__).resolve().is_relative_to(plugin_dir.resolve())
assert sys.modules["eventmem_core"] is external
assert not any(str(root_repo) in str(pathlib.Path(p).resolve()) for p in sys.path if p for root_repo in [sys.argv[2]])
class Context:
    def register_memory_provider(self, provider): self.provider = provider
    def register_middleware(self, *args): raise AssertionError('unexpected middleware registration')
    def register_auxiliary_task(self, *args, **kwargs): raise AssertionError('unexpected auxiliary registration')
ctx = Context()
pkg.register(ctx)
assert not hasattr(pkg, 'on_tool_result')
# Two instances must resolve language from active profile context, not last initialized home.
settings_mod = importlib.import_module(pkg.__name__ + '.settings')
i18n = importlib.import_module(pkg.__name__ + '.eventmem_core.i18n')
import contextvars
home_scope = contextvars.ContextVar('test_home', default='A')
host_constants = types.ModuleType('hermes_constants')
host_constants.get_hermes_home = lambda: home_scope.get()
sys.modules['hermes_constants'] = host_constants
old_language = settings_mod.language
settings_mod.language = lambda home=None: {'A': 'zh', 'B': 'en'}.get(str(home), 'en')
settings_mod.install_language_provider('A')
assert i18n.tr('中文', 'English') == '中文'
settings_mod.install_language_provider('B')
assert i18n.tr('中文', 'English') == '中文'
token = home_scope.set('B')
assert i18n.tr('中文', 'English') == 'English'
home_scope.reset(token)
assert i18n.tr('中文', 'English') == '中文'
settings_mod.language = old_language
sys.modules.pop('hermes_constants')
provider = ctx.provider
assert provider.is_available()
provider.initialize("isolated-session", hermes_home=str(root / "home"))
response = json.loads(provider.handle_tool_call("evt_add", {"events": [{"kind": "结果", "text": "isolated cobalt memory"}]}))
assert response.get("count") == 1, response
id = response["events"][0]["id"]
expanded = json.loads(provider.handle_tool_call("expand", {"event_id": id}))
assert "isolated cobalt memory" in json.dumps(expanded, ensure_ascii=False), expanded
recall = provider.prefetch("isolated cobalt memory")
assert recall and "isolated cobalt memory" in recall, recall
# Exercise automatic extraction boundaries with an explicit fake host redactor.
provider_mod = importlib.import_module(pkg.__name__ + '.provider')
calls = []
def extract(question, answer, **kwargs):
    calls.append((question, answer))
    return [{'kind': '结果', 'text': 'result PRIVATESECRET'}]
provider_mod.extract_events = extract
provider.on_turn_start(1, 'question')
notices = []
original_note = provider._core.note_extract_failure
provider._core.note_extract_failure = lambda *args, **kwargs: notices.append((args, kwargs))
sys.modules['agent.redact'] = None   # exercise the missing-redactor branch even on a dev host
provider.sync_turn('ok', 'answer')
provider.sync_turn('question', '')
assert not notices, 'empty or trivial turns must not record a redactor failure'
provider.sync_turn('input PRIVATESECRET', 'answer PRIVATESECRET')
assert len(notices) == 1 and notices[0][0][:2] == ('call_failed', 'redactor unavailable')
provider._core.note_extract_failure = original_note
assert not calls, 'missing redactor must skip extraction'
redactor = types.ModuleType('agent.redact')
def scrub(text, *, force, redact_url_credentials):
    assert force and redact_url_credentials
    return text.replace('PRIVATESECRET', '[REDACTED]')
redactor.redact_sensitive_text = scrub
sys.modules['agent.redact'] = redactor
provider.sync_turn('input PRIVATESECRET', 'answer PRIVATESECRET')
assert calls == [('input [REDACTED]', 'answer [REDACTED]')], calls
recall = provider.prefetch('result REDACTED')
assert recall and 'result [REDACTED]' in recall and 'PRIVATESECRET' not in recall, recall
# Failure while redacting the second output must not persist the first.
def two_events(question, answer, **kwargs):
    return [{'kind': '结果', 'text': 'must not persist'}, {'kind': '结果', 'text': 'trigger failure'}]
provider_mod.extract_events = two_events
def failing_scrub(text, **kwargs):
    if text == 'trigger failure': raise ValueError('PRIVATESECRET exception')
    return text
redactor.redact_sensitive_text = failing_scrub
provider.sync_turn('another input', 'another answer')
assert provider.prefetch('must not persist') is None
# Failure messages must not retain raw exception or model output, including malformed types.
extract_mod = importlib.import_module(pkg.__name__ + '.extract')
def raising_llm(*args, **kwargs):
    raise RuntimeError('PRIVATESECRET exception')
extract_mod._aux_llm = raising_llm
try:
    extract_mod.extract_events('question', 'answer', kinds=('结果',))
    raise AssertionError('expected extraction error')
except extract_mod.ExtractError as exc:
    assert exc.reason == extract_mod.CALL_FAILED and exc.detail == '' and 'PRIVATESECRET' not in str(exc)
for raw in ('PRIVATESECRET invalid JSON', ['not', 'a', 'string']):
    extract_mod._aux_llm = lambda *a, **kw: types.SimpleNamespace(choices=[types.SimpleNamespace(message=types.SimpleNamespace(content=raw))])
    try:
        extract_mod.extract_events('question', 'answer', kinds=('结果',))
        raise AssertionError('expected malformed output error')
    except extract_mod.ExtractError as exc:
        assert exc.reason == extract_mod.UNPARSABLE and exc.detail == '' and 'PRIVATESECRET' not in str(exc)
provider.shutdown()
assert (root / "home" / "eventmem" / "events.db").exists()
assert sys.modules["eventmem_core"] is external
print("private core:", private.__file__)
print("external core:", external.__file__)
'''
            env = {k: v for k, v in os.environ.items() if k not in
                   {"PYTHONPATH", "PYTHONHOME", "EVENTMEM_MODELS_ROOT", "EVENTMEM_DB",
                    "EVENTMEM_LANG", "HERMES_HOME"}}
            env.update({"HERMES_HOME": str(home), "HOME": str(home), "USERPROFILE": str(home),
                        "PYTHONDONTWRITEBYTECODE": "1"})
            result = subprocess.run([sys.executable, "-I", "-B", "-c", code, str(root), str(ROOT)],
                                    cwd=root, env=env, capture_output=True, text=True, encoding="utf-8")
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn("private core:", result.stdout)
            self.assertIn("external core:", result.stdout)


def _run_isolated_catalog_script(script_body: str, extra_env: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    """Run *script_body* against an isolated copy of the catalog package in python -I -B."""
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        copied = root / "plugins" / "eventmem"
        copied.parent.mkdir()
        shutil.copytree(CATALOG, copied, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        shutil.copyfile(ROOT / "tests" / "_host_stub.py", root / "_host_stub.py")
        home = root / "home"
        home.mkdir()
        bootstrap = r'''
import contextvars, http.server, importlib, io, json, logging, os, pathlib, socket, subprocess, sys, threading, types
from unittest.mock import patch

root = pathlib.Path(sys.argv[1]).resolve()
plugin_dir = root / "plugins" / "eventmem"
sys.path.insert(0, str(root))
import _host_stub
_host_stub.install()

parent = types.ModuleType("hermes_sec_namespace")
parent.__path__ = [str(plugin_dir.parent)]
sys.modules[parent.__name__] = parent
pkg = importlib.import_module("hermes_sec_namespace.eventmem")
provider_mod = importlib.import_module(pkg.__name__ + ".provider")
settings_mod = importlib.import_module(pkg.__name__ + ".settings")
core_settings_mod = importlib.import_module(pkg.__name__ + ".eventmem_core.settings")
embed_mod = importlib.import_module(pkg.__name__ + ".eventmem_core.embed")

class _UnscopedError(RuntimeError):
    pass

_scope_var = contextvars.ContextVar("test_secret_scope", default=None)
_multiplex_var = contextvars.ContextVar("test_multiplex", default=False)

def _fake_get_secret(name, default=None):
    scope = _scope_var.get()
    if scope is not None:
        return scope.get(name, default)
    if _multiplex_var.get():
        raise _UnscopedError(f"missing scope for {name}; secret_marker=DO_NOT_LEAK_ERR")
    return default

def _install_secret_scope():
    mod = types.ModuleType("agent.secret_scope")
    mod.get_secret = _fake_get_secret
    mod.UnscopedSecretError = _UnscopedError
    sys.modules["agent.secret_scope"] = mod
    setattr(sys.modules["agent"], "secret_scope", mod)
    return mod

def _remove_secret_scope():
    sys.modules.pop("agent.secret_scope", None)
    if hasattr(sys.modules["agent"], "secret_scope"):
        delattr(sys.modules["agent"], "secret_scope")

class _CaptureLogs:
    def __init__(self):
        self.stream = io.StringIO()
        self.handler = logging.StreamHandler(self.stream)
        self.handler.setLevel(logging.DEBUG)
        self.target = logging.getLogger("hermes_sec_namespace")
        self.prev_level = self.target.level

    def __enter__(self):
        self.target.setLevel(logging.DEBUG)
        self.target.addHandler(self.handler)
        return self

    def __exit__(self, *args):
        self.target.removeHandler(self.handler)
        self.target.setLevel(self.prev_level)

    def text(self):
        return self.stream.getvalue()

class _StubServer:
    def __init__(self, handler):
        outer = self
        class _H(http.server.BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                return
            def do_GET(self):
                outer.calls.append(("GET", self.path, {k.lower(): v for k, v in self.headers.items()}, b""))
                result = handler("GET", self.path, self.headers, b"")
                if len(result) == 3:
                    status, payload, extra_headers = result
                else:
                    status, payload = result
                    extra_headers = {}
                raw = json.dumps(payload).encode("utf-8")
                self.send_response(status)
                for name, value in extra_headers.items():
                    self.send_header(name, value)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
            def do_POST(self):
                length = int(self.headers.get("Content-Length") or "0")
                body = self.rfile.read(length) if length else b""
                outer.calls.append(("POST", self.path, {k.lower(): v for k, v in self.headers.items()}, body))
                result = handler("POST", self.path, self.headers, body)
                if len(result) == 3:
                    status, payload, extra_headers = result
                else:
                    status, payload = result
                    extra_headers = {}
                raw = json.dumps(payload).encode("utf-8")
                self.send_response(status)
                for name, value in extra_headers.items():
                    self.send_header(name, value)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)
        self.calls = []
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _H)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *args):
        self.server.shutdown()
        self.server.server_close()
''' + "\n" + script_body
        stripped = {
            "PYTHONPATH", "PYTHONHOME", "PYTHONIOENCODING",
            "EVENTMEM_MODELS_ROOT", "EVENTMEM_DB",
            "EVENTMEM_LANG", "HERMES_HOME", "EVENTMEM_ROOT",
            "EVENTMEM_DAEMON_URL", "EVENTMEM_DAEMON_HOST", "EVENTMEM_DAEMON_PORT",
            "EVENTMEM_DAEMON_TOKEN", "EVENTMEM_DAEMON_TOKEN_FILE",
            "EVENTMEM_EMBEDDING_API_KEY", "EVENTMEM_NO_LOCAL_LAUNCH",
        }
        env = {k: v for k, v in os.environ.items() if k.upper() not in stripped}
        env.update({
            "HERMES_HOME": str(home),
            "HOME": str(home),
            "USERPROFILE": str(home),
            "PYTHONDONTWRITEBYTECODE": "1",
        })
        if extra_env:
            env.update(extra_env)
        return subprocess.run(
            [sys.executable, "-I", "-B", "-c", bootstrap, str(root)],
            cwd=root,
            env=env,
            capture_output=True,
            text=True,
            encoding="utf-8",
        )


class CatalogSecurityTests(unittest.TestCase):
    def test_catalog_settings_store_handles_dreaming_providers_without_key_fields(self):
        script = r'''
store = settings_mod.FileStore(str(root / "home"))
result = store.write({
    "dreaming": {
        "providers": [{"id": "p1", "name": "Local", "protocol": "openai-chat",
                       "base_url": "http://127.0.0.1:9/v1", "models": "m1"}],
        "llm": {"provider_id": "p1", "model": "m1"},
    }
})
assert [p.id for p in result.dreaming.providers] == ["p1"], result.dreaming
assert result.dreaming.llm.provider_id == "p1"
raw = pathlib.Path(store.path).read_text(encoding="utf-8")
assert "api_key" not in raw, raw
print("catalog settings write ok")
'''
        res = _run_isolated_catalog_script(script)
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        self.assertIn("catalog settings write ok", res.stdout)

    def test_multi_profile_secret_scope_and_ignores_decoy_env_file_and_config(self):
        script = r'''
_install_secret_scope()
decoy_file = root / "decoy.token"
decoy_file.write_text("DECOY_FILE_DAEMON_TOKEN\n", encoding="utf-8")

os.environ["EVENTMEM_DAEMON_TOKEN"] = "DECOY_ENV_DAEMON_TOKEN"
os.environ["EVENTMEM_DAEMON_TOKEN_FILE"] = str(decoy_file)
os.environ["EVENTMEM_EMBEDDING_API_KEY"] = "DECOY_ENV_EMB_KEY"
os.environ["DECOY_CUSTOM_EMB_ENV"] = "DECOY_CUSTOM_ENV_EMB_KEY"

def daemon_handler(method, path, headers, body):
    return 200, {"status": "ok", "service": "eventmem-daemon", "api": 1, "schema": 12}

def emb_handler(method, path, headers, body):
    return 200, {"data": [{"embedding": [1.0, 0.0, 0.0, 0.0]}]}

# EmbeddingPolicy must reject plaintext api_key and arbitrary api_key_env fields.
for bad_kw in ({"api_key": "DECOY_POLICY_KEY"}, {"api_key_env": "DECOY_CUSTOM_EMB_ENV"}):
    try:
        core_settings_mod.EmbeddingPolicy(**bad_kw)
        raise AssertionError(f"expected TypeError for {bad_kw}")
    except TypeError:
        pass

with _StubServer(daemon_handler) as daemon_srv, _StubServer(emb_handler) as emb_srv, _CaptureLogs() as logs:
    os.environ["EVENTMEM_DAEMON_URL"] = f"http://127.0.0.1:{daemon_srv.port}"
    emb_url = f"http://127.0.0.1:{emb_srv.port}"

    home_a = root / "home_a"
    home_b = root / "home_b"
    for h in (home_a, home_b):
        (h / "eventmem").mkdir(parents=True)
        # Legacy settings.yaml / config.yaml style dict with plaintext secrets must be ignored safely.
        (h / "config.yaml").write_text(
            "plugins:\n  entries:\n    eventmem:\n      settings:\n"
            "        embedding:\n"
            "          backend: openai\n"
            f"          base_url: {emb_url}\n"
            "          model: test-emb\n"
            "          dim: 4\n"
            "          api_key: DECOY_PLAINTEXT_API_KEY\n"
            "          api_key_env: DECOY_CUSTOM_EMB_ENV\n",
            encoding="utf-8",
        )

    # Also test direct build() with legacy section directly (independent of YAML parser).
    built = settings_mod.build(home_a, section={
        "embedding": {
            "backend": "openai",
            "base_url": emb_url,
            "model": "test-emb",
            "dim": 4,
            "api_key": "DECOY_PLAINTEXT_API_KEY",
            "api_key_env": "DECOY_CUSTOM_EMB_ENV",
        }
    })
    assert built.embedding.backend == "openai" and built.embedding.base_url == emb_url
    assert "api_key" not in core_settings_mod.describe(built)["embedding"]

    # Profile A
    tok_a = _scope_var.set({"EVENTMEM_DAEMON_TOKEN": "token-profile-A", "EVENTMEM_EMBEDDING_API_KEY": "emb-profile-A"})
    try:
        prov_a = pkg.EventMemProvider()
        prov_a._keepalive_interval = 60.0
        prov_a.initialize("sess-a", hermes_home=str(home_a))
        assert prov_a._daemon_ready.wait(timeout=2.0)
        res_a = json.loads(prov_a.handle_tool_call("evt_add", {"events": [{"kind": "结果", "text": "profile A cobalt"}]}))
        assert res_a["count"] == 1
        rec_a = prov_a.prefetch("profile A cobalt")
        assert rec_a and "profile A cobalt" in rec_a
    finally:
        _scope_var.reset(tok_a)

    # Profile B
    tok_b = _scope_var.set({"EVENTMEM_DAEMON_TOKEN": "token-profile-B", "EVENTMEM_EMBEDDING_API_KEY": "emb-profile-B"})
    try:
        prov_b = pkg.EventMemProvider()
        prov_b._keepalive_interval = 60.0
        prov_b.initialize("sess-b", hermes_home=str(home_b))
        assert prov_b._daemon_ready.wait(timeout=2.0)
        res_b = json.loads(prov_b.handle_tool_call("evt_add", {"events": [{"kind": "结果", "text": "profile B amber"}]}))
        assert res_b["count"] == 1
        rec_b = prov_b.prefetch("profile B amber")
        assert rec_b and "profile B amber" in rec_b
    finally:
        _scope_var.reset(tok_b)

    prov_a.shutdown()
    prov_b.shutdown()

daemon_auths = [hdrs.get("authorization") for _, _, hdrs, _ in daemon_srv.calls]
assert "Bearer token-profile-A" in daemon_auths, daemon_auths
assert "Bearer token-profile-B" in daemon_auths, daemon_auths

emb_auths = [hdrs.get("authorization") for _, _, hdrs, _ in emb_srv.calls]
assert "Bearer emb-profile-A" in emb_auths, emb_auths
assert "Bearer emb-profile-B" in emb_auths, emb_auths

for auth in daemon_auths + emb_auths:
    assert auth not in (
        "Bearer DECOY_FILE_DAEMON_TOKEN",
        "Bearer DECOY_ENV_DAEMON_TOKEN",
        "Bearer DECOY_ENV_EMB_KEY",
        "Bearer DECOY_CUSTOM_ENV_EMB_KEY",
        "Bearer DECOY_PLAINTEXT_API_KEY",
    ), auth

log_text = logs.text()
assert "embedding.api_key" in log_text and "embedding.api_key_env" in log_text, log_text
for secret in (
    "DECOY_PLAINTEXT_API_KEY",
    "DECOY_CUSTOM_ENV_EMB_KEY",
    "DECOY_FILE_DAEMON_TOKEN",
    "DECOY_ENV_DAEMON_TOKEN",
    "DECOY_ENV_EMB_KEY",
    "token-profile-A",
    "token-profile-B",
    "emb-profile-A",
    "emb-profile-B",
):
    assert secret not in log_text, f"secret {secret!r} leaked to logs: {log_text}"
'''
        res = _run_isolated_catalog_script(script)
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

    def test_unauthenticated_http_and_missing_secret_scope_never_fallback_or_leak_logs(self):
        script = r'''
decoy_file = root / "decoy.token"
decoy_file.write_text("DECOY_FILE_DAEMON_TOKEN\n", encoding="utf-8")

os.environ["EVENTMEM_DAEMON_TOKEN"] = "DECOY_ENV_DAEMON_TOKEN"
os.environ["EVENTMEM_DAEMON_TOKEN_FILE"] = str(decoy_file)
os.environ["EVENTMEM_EMBEDDING_API_KEY"] = "DECOY_ENV_EMB_KEY"

emb_mode = {"status": 200}

def daemon_handler(method, path, headers, body):
    return 200, {"status": "ok", "service": "eventmem-daemon", "api": 1, "schema": 12}

def emb_handler(method, path, headers, body):
    if emb_mode["status"] != 200:
        return emb_mode["status"], {"error": "server error"}
    return 200, {"data": [{"embedding": [0.6, 0.8, 0.0, 0.0]}]}

with _StubServer(daemon_handler) as daemon_srv, _StubServer(emb_handler) as emb_srv, _CaptureLogs() as logs:
    os.environ["EVENTMEM_DAEMON_URL"] = f"http://127.0.0.1:{daemon_srv.port}"
    emb_url = f"http://127.0.0.1:{emb_srv.port}"

    # Case A: an unavailable secret_scope is not an anonymous credential source.
    _remove_secret_scope()
    assert provider_mod._daemon_endpoint() is None
    pol = core_settings_mod.EmbeddingPolicy(backend="openai", base_url=emb_url, model="m", dim=4)
    enc = embed_mod.OpenAIEmbeddingEncoder(pol)
    assert enc.encode("hello", is_query=True) is None
    assert daemon_srv.calls == [] and emb_srv.calls == []

    prov = pkg.EventMemProvider(
        settings_loader=lambda h: core_settings_mod.CoreSettings(
            db_path=str(pathlib.Path(h) / "eventmem" / "events.db"),
            embedding=pol,
        )
    )
    prov.initialize("sess-no-scope-mod", hermes_home=str(root / "home"))
    assert prov._daemon_thread is None
    added = json.loads(prov.handle_tool_call("evt_add", {"events": [{"kind": "结果", "text": "local memory"}]}))
    assert added["count"] == 1
    assert "local memory" in (prov.prefetch("local memory") or "")
    prov.shutdown()
    assert daemon_srv.calls == [] and emb_srv.calls == []

    # Case B: an available empty scope permits explicitly configured anonymous services.
    _install_secret_scope()
    tok = _scope_var.set({})
    try:
        endpoint = provider_mod._daemon_endpoint()
        assert endpoint is not None
        assert provider_mod._probe_health(endpoint[0], headers=endpoint[3])[0] == "ok"
        assert enc._key() == ""
        vec2 = enc.encode("world", is_query=False)
        assert vec2 is not None and len(vec2) == 4
    finally:
        _scope_var.reset(tok)

    # Case C: HTTP error with credential in scope must never log the credential.
    emb_mode["status"] = 500
    tok2 = _scope_var.set({"EVENTMEM_EMBEDDING_API_KEY": "EMB_SECRET_MUST_NOT_LOG"})
    try:
        assert enc.encode("fail", is_query=True) is None
        assert enc.error == "HTTP 500"
    finally:
        _scope_var.reset(tok2)

assert daemon_srv.calls, "expected unauthenticated daemon health probe"
assert all("authorization" not in hdrs for _, _, hdrs, _ in daemon_srv.calls), daemon_srv.calls
# Only the empty-scope request is anonymous; Case C sends the scoped key.
assert len(emb_srv.calls) == 2, emb_srv.calls
assert "authorization" not in emb_srv.calls[0][2], emb_srv.calls[0]
assert emb_srv.calls[1][2].get("authorization") == "Bearer EMB_SECRET_MUST_NOT_LOG", emb_srv.calls[1]
assert "EMB_SECRET_MUST_NOT_LOG" not in logs.text()
assert "DECOY_ENV_EMB_KEY" not in logs.text()
assert "DECOY_ENV_DAEMON_TOKEN" not in logs.text()
assert "DECOY_FILE_DAEMON_TOKEN" not in logs.text()
'''
        res = _run_isolated_catalog_script(script)
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

    def test_multiplex_missing_scope_fails_closed_and_preserves_local_memory(self):
        script = r'''
_install_secret_scope()
decoy_file = root / "decoy.token"
decoy_file.write_text("DECOY_FILE_DAEMON_TOKEN\n", encoding="utf-8")

os.environ["EVENTMEM_DAEMON_TOKEN"] = "DECOY_ENV_DAEMON_TOKEN"
os.environ["EVENTMEM_DAEMON_TOKEN_FILE"] = str(decoy_file)
os.environ["EVENTMEM_EMBEDDING_API_KEY"] = "DECOY_ENV_EMB_KEY"

def fail_if_called(method, path, headers, body):
    return 200, {"status": "ok", "service": "eventmem-daemon", "api": 1, "schema": 12}

with _StubServer(fail_if_called) as daemon_srv, _StubServer(fail_if_called) as emb_srv, _CaptureLogs() as logs:
    os.environ["EVENTMEM_DAEMON_URL"] = f"http://127.0.0.1:{daemon_srv.port}"
    emb_url = f"http://127.0.0.1:{emb_srv.port}"
    pol = core_settings_mod.EmbeddingPolicy(backend="openai", base_url=emb_url, model="m", dim=4)

    spawns = []
    mtok = _multiplex_var.set(True)
    try:
        with patch.object(provider_mod, "_spawn_detached", side_effect=lambda *a, **kw: spawns.append((a, kw))):
            prov = pkg.EventMemProvider(
                settings_loader=lambda h: core_settings_mod.CoreSettings(
                    db_path=str(pathlib.Path(h) / "eventmem" / "events.db"),
                    embedding=pol,
                )
            )
            prov._keepalive_interval = 60.0
            prov.initialize("sess-unscoped", hermes_home=str(root / "home"))
            assert prov._daemon_thread is None, "daemon keepalive must not start on scope error"

            # Direct _daemon_endpoint() fails closed; direct enc._key() raises; encode() fails closed cleanly.
            assert provider_mod._daemon_endpoint() is None
            enc = embed_mod.OpenAIEmbeddingEncoder(pol)
            assert enc.encode("hello", is_query=True) is None

            # Non-authenticated local SQLite/FTS memory operations must remain fully functional.
            added = json.loads(prov.handle_tool_call("evt_add", {"events": [{"kind": "决定", "text": "fts fallback sapphire"}]}))
            assert added["count"] == 1
            eid = added["events"][0]["id"]
            expanded = json.loads(prov.handle_tool_call("expand", {"event_id": eid}))
            assert "fts fallback sapphire" in json.dumps(expanded, ensure_ascii=False)
            recalled = prov.prefetch("sapphire")
            assert recalled and "fts fallback sapphire" in recalled, recalled
            prov.shutdown()
    finally:
        _multiplex_var.reset(mtok)

assert daemon_srv.calls == [], f"daemon probed despite missing multiplex scope: {daemon_srv.calls}"
assert emb_srv.calls == [], f"embedding HTTP called despite missing multiplex scope: {emb_srv.calls}"
assert spawns == [], f"daemon spawned despite missing multiplex scope: {spawns}"
log_text = logs.text()
for forbidden in ("DECOY_ENV_DAEMON_TOKEN", "DECOY_FILE_DAEMON_TOKEN", "DECOY_ENV_EMB_KEY", "DO_NOT_LEAK_ERR"):
    assert forbidden not in log_text, f"{forbidden!r} leaked: {log_text}"
'''
        res = _run_isolated_catalog_script(script)
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

    def test_daemon_launch_filters_subprocess_env_cross_platform(self):
        script = r'''
_install_secret_scope()
em_root = root / "custom_em"
em_root.mkdir(parents=True)
launcher = em_root / ("daemon.cmd" if os.name == "nt" else "daemon.sh")
launcher.write_text("#!/bin/sh\n", encoding="utf-8")

profile_home = root / "profile_b"
profile_home.mkdir()

# Health probes are mocked below, so no actual listener or free-port race is needed.
free_port = 49152

# Non-secret OS/path/locale vars + sensitive secrets & arbitrary EVENTMEM_* vars.
os.environ.update({
    "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
    "LANG": "en_US.UTF-8",
    "LC_ALL": "C.UTF-8",
    "TZ": "UTC",
    "TMPDIR": str(root),
    "SSL_CERT_FILE": "/etc/ssl/certs/ca-certificates.crt",
    "SystemRoot": os.environ.get("SystemRoot") or os.environ.get("SYSTEMROOT") or r"C:\Windows",
    "ComSpec": os.environ.get("ComSpec") or os.environ.get("COMSPEC") or r"C:\Windows\System32\cmd.exe",
    "EVENTMEM_DAEMON_URL": f"http://127.0.0.1:{free_port}",
    "EVENTMEM_ROOT": str(em_root),
    "EVENTMEM_DAEMON_TOKEN": "SECRET_DAEMON_TOKEN",
    "EVENTMEM_DAEMON_TOKEN_FILE": "/tmp/secret-token-file",
    "EVENTMEM_EMBEDDING_API_KEY": "SECRET_EMB_KEY",
    "EVENTMEM_ARBITRARY_EXTRA": "SECRET_ARBITRARY_EVENTMEM",
    "OPENAI_API_KEY": "SECRET_OPENAI_KEY",
    "ANTHROPIC_API_KEY": "SECRET_ANTHROPIC_KEY",
    "AWS_SECRET_ACCESS_KEY": "SECRET_AWS_KEY",
    "OTHER_PROFILE_SECRET": "SECRET_OTHER_PROFILE",
    "PYTHONPATH": "/tmp/evil_pythonpath",
})

captured = []

def fake_popen(command, **kwargs):
    captured.append((command, kwargs))
    class _Proc:
        pid = 42424
    return _Proc()

def fake_health(*args, **kwargs):
    return ("ok", {}) if captured else ("unavailable", None)

tok = _scope_var.set({"EVENTMEM_DAEMON_TOKEN": "SECRET_SCOPE_TOKEN"})
try:
    with patch.object(subprocess, "Popen", side_effect=fake_popen), \
         patch.object(provider_mod, "_probe_health", side_effect=fake_health):
        prov = pkg.EventMemProvider(
            settings_loader=lambda h: core_settings_mod.CoreSettings(
                db_path=str(pathlib.Path(h) / "eventmem" / "events.db"),
            )
        )
        prov._keepalive_interval = 60.0
        prov._startup_poll_interval = 0.02
        prov._startup_timeout = 8.0
        prov.initialize("sess-launch", hermes_home=str(profile_home))
        assert prov._daemon_ready.wait(timeout=8.0)
        prov.shutdown()
finally:
    _scope_var.reset(tok)

assert len(captured) == 1, captured
child_env = captured[0][1]["env"]
assert child_env["EVENTMEM_ROOT"] == str(em_root.resolve())
assert child_env["HERMES_HOME"] == str(profile_home)
assert child_env["PYTHONIOENCODING"] == "utf-8"
child_names = {key.upper() for key in child_env}
for kept in ("PATH", "HOME", "LANG", "LC_ALL", "TZ", "TMPDIR", "SSL_CERT_FILE", "USERPROFILE", "SYSTEMROOT", "COMSPEC"):
    assert kept in child_names, f"expected non-secret env {kept} in {sorted(child_env)}"
for stripped in (
    "EVENTMEM_DAEMON_TOKEN",
    "EVENTMEM_DAEMON_TOKEN_FILE",
    "EVENTMEM_EMBEDDING_API_KEY",
    "EVENTMEM_ARBITRARY_EXTRA",
    "EVENTMEM_DAEMON_URL",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "AWS_SECRET_ACCESS_KEY",
    "OTHER_PROFILE_SECRET",
    "PYTHONPATH",
):
    assert stripped not in child_env, f"secret/unfiltered env {stripped} leaked into child env"

# Windows-specific casing & vars check in _build_daemon_env.
with patch.dict(os.environ, {
    "WINDIR": os.environ.get("WINDIR") or os.environ.get("SystemRoot") or os.environ.get("SYSTEMROOT") or r"C:\Windows",
    "APPDATA": r"C:\Users\u\AppData\Roaming",
    "LOCALAPPDATA": r"C:\Users\u\AppData\Local",
    "PATHEXT": ".COM;.EXE;.BAT;.CMD",
    "SECRET_WIN_KEY": "DO_NOT_PASS",
    "EVENTMEM_WIN_SECRET": "DO_NOT_PASS",
}, clear=False):
    win_env = provider_mod._build_daemon_env(pathlib.Path(r"C:\Users\u\.hermes\eventmem"), pathlib.Path(r"C:\Users\u\.hermes"))
    win_names = {key.upper() for key in win_env}
    for k in ("WINDIR", "APPDATA", "LOCALAPPDATA", "PATHEXT", "SYSTEMROOT", "COMSPEC"):
        assert k in win_names, k
    assert "SECRET_WIN_KEY" not in win_env
    assert "EVENTMEM_WIN_SECRET" not in win_env

# Enumerate names, but never read the values of unrelated environment entries.
from collections.abc import Mapping
class WatchedEnvironment(Mapping):
    def __init__(self):
        self.data = {"PATH": "safe-path", "OTHER_PROFILE_SECRET": "must-not-read"}
        self.reads = []
    def __iter__(self):
        return iter(self.data)
    def __len__(self):
        return len(self.data)
    def __getitem__(self, key):
        self.reads.append(key)
        if key == "OTHER_PROFILE_SECRET":
            raise AssertionError("read an unrelated environment value")
        return self.data[key]
watched = WatchedEnvironment()
with patch.object(provider_mod.os, "environ", watched):
    filtered = provider_mod._build_daemon_env(em_root, profile_home)
assert filtered["PATH"] == "safe-path"
assert "OTHER_PROFILE_SECRET" not in watched.reads
'''
        res = _run_isolated_catalog_script(script)
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

    def test_isolated_runner_pythonioencoding_and_relative_hermes_home(self):
        with patch.dict(os.environ, {"PYTHONIOENCODING": "cp1252"}, clear=False):
            default_res = _run_isolated_catalog_script(
                "assert os.environ.get('PYTHONIOENCODING') is None\n"
                "env = provider_mod._build_daemon_env(root / 'em', root / 'h')\n"
                "assert env['PYTHONIOENCODING'] == 'utf-8', env\n"
            )
            self.assertEqual(default_res.returncode, 0, default_res.stdout + default_res.stderr)

            custom_res = _run_isolated_catalog_script(
                "assert os.environ.get('PYTHONIOENCODING') == 'latin-1'\n"
                "env = provider_mod._build_daemon_env(root / 'em', root / 'h')\n"
                "assert env['PYTHONIOENCODING'] == 'latin-1', env\n",
                extra_env={"PYTHONIOENCODING": "latin-1"},
            )
            self.assertEqual(custom_res.returncode, 0, custom_res.stdout + custom_res.stderr)

        rel_script = r'''
rel_explicit = pathlib.Path("profiles/alpha")
expected_explicit = str((root / rel_explicit).resolve())
env_explicit = provider_mod._build_daemon_env(root / "daemon_root", rel_explicit)
assert env_explicit["HERMES_HOME"] == expected_explicit, (env_explicit["HERMES_HOME"], expected_explicit)
assert pathlib.Path(env_explicit["HERMES_HOME"]).is_absolute()

rel_env = "./profiles/beta"
expected_env = str((root / rel_env).resolve())
with patch.dict(os.environ, {"HERMES_HOME": rel_env}, clear=False):
    env_from_var = provider_mod._build_daemon_env(root / "daemon_root", None)
assert env_from_var["HERMES_HOME"] == expected_env, (env_from_var["HERMES_HOME"], expected_env)
assert pathlib.Path(env_from_var["HERMES_HOME"]).is_absolute()
'''
        rel_res = _run_isolated_catalog_script(rel_script)
        self.assertEqual(rel_res.returncode, 0, rel_res.stdout + rel_res.stderr)

    def test_health_probe_refuses_cross_origin_redirect_with_bearer(self):
        script = r'''
with _StubServer(lambda method, path, headers, body: (200, {"status": "ok"})) as target:
    target_url = f"http://127.0.0.1:{target.port}/api/health"
    def redirect(method, path, headers, body):
        return 302, {"error": "redirect"}, {"Location": target_url}
    with _StubServer(redirect) as source:
        kind, payload = provider_mod._probe_health(
            f"http://127.0.0.1:{source.port}/api/health",
            headers={"Authorization": "Bearer REDIRECT_MUST_NOT_LEAK"},
        )
        assert (kind, payload) == ("http", None), (kind, payload)
        assert target.calls == [], f"target origin received {target.calls!r}"
        assert len(source.calls) == 1, source.calls
        assert source.calls[0][2].get("authorization") == "Bearer REDIRECT_MUST_NOT_LEAK", source.calls
        assert all("authorization" not in call[2] for call in target.calls), target.calls
'''
        res = _run_isolated_catalog_script(script)
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

    def test_home_prefers_host_constant_and_falls_back_to_env(self):
        script = r'''
os.environ["HERMES_HOME"] = str(root / "env_home")
host_constants = types.ModuleType("hermes_constants")
host_constants.get_hermes_home = lambda: root / "constant_home"
sys.modules["hermes_constants"] = host_constants
assert settings_mod.hermes_home() == (root / "constant_home"), settings_mod.hermes_home()
assert provider_mod._resolve_eventmem_root() == (root / "constant_home" / "eventmem").resolve()
sys.modules.pop("hermes_constants")
assert settings_mod.hermes_home() == (root / "env_home"), settings_mod.hermes_home()
assert provider_mod._resolve_eventmem_root() == (root / "env_home" / "eventmem").resolve()
'''
        res = _run_isolated_catalog_script(script)
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

    def test_embedding_endpoint_validation_blocks_credentials_and_bad_urls(self):
        script = r'''
import urllib.request

_install_secret_scope()
base_valid = core_settings_mod.apply(
    core_settings_mod.CoreSettings(),
    {"embedding": {"backend": "openai", "base_url": "http://127.0.0.1:8080", "model": "safe-m"}},
    strict=True,
)
assert base_valid.embedding.backend == "openai"

# Legacy ONNX configuration remains unaffected.
onnx_ok = core_settings_mod.apply(
    core_settings_mod.CoreSettings(),
    {"embedding": {"backend": "onnx", "dim": 256}},
    strict=True,
)
assert onnx_ok.embedding.backend == "onnx" and onnx_ok.embedding.dim == 256

secret_markers = (
    "SECRET_USERINFO_PASS",
    "SECRET_USERINFO_TOKEN",
    "SECRET_QUERY_TOKEN",
    "SECRET_FRAG_TOKEN",
    "SECRET_CTRL_VAL",
    "SECRET_EP_QUERY",
)

invalid_cases = [
    ("https://user:SECRET_USERINFO_PASS@127.0.0.1:8080", "/v1/embeddings"),
    ("http://SECRET_USERINFO_TOKEN@127.0.0.1:8080", "/v1/embeddings"),
    ("http://@127.0.0.1:8080", "/v1/embeddings"),
    ("http://127.0.0.1:8080?api_key=SECRET_QUERY_TOKEN", "/v1/embeddings"),
    ("https://127.0.0.1:8080/v1?token=SECRET_QUERY_TOKEN", "/v1/embeddings"),
    ("http://127.0.0.1:8080?", "/v1/embeddings"),
    ("http://127.0.0.1:8080#SECRET_FRAG_TOKEN", "/v1/embeddings"),
    ("http://127.0.0.1:8080", "/v1/embeddings?api_key=SECRET_EP_QUERY"),
    ("http://127.0.0.1:8080", "embeddings?token=SECRET_EP_QUERY"),
    ("http://127.0.0.1:8080", "/v1/embeddings#SECRET_FRAG_TOKEN"),
    ("ftp://127.0.0.1:8080", "/v1/embeddings"),
    ("file:///etc/passwd", "/v1/embeddings"),
    ("http://", "/v1/embeddings"),
    ("http://127.0.0.1:0", "/v1/embeddings"),
    ("http://127.0.0.1:70000", "/v1/embeddings"),
    ("http://127.0.0.1:notaport", "/v1/embeddings"),
    ("http://127.0.0.1:", "/v1/embeddings"),
    ("http://127.0.0.1:8080\r\nX-Test: SECRET_CTRL_VAL", "/v1/embeddings"),
    ("http://127.0.0.1:8080\x00", "/v1/embeddings"),
    ("http://127.0.0.1:8080", "/v1/embeddings\nSECRET_CTRL_VAL"),
    ("http://127.0.0.1:8080", "/v1/embeddings\t"),
    ("http://127.0.0.1:8080", "https://evil.invalid/v1/embeddings"),
    ("http://127.0.0.1:8080", "//evil.invalid/v1/embeddings"),
    ("http://127.0.0.1:8080", ""),
]

def forbid_network(*args, **kwargs):
    raise AssertionError("unexpected network attempt")

with _CaptureLogs() as logs, \
     patch.object(urllib.request, "urlopen", side_effect=forbid_network), \
     patch.object(socket, "create_connection", side_effect=forbid_network):
    tok = _scope_var.set({"EVENTMEM_EMBEDDING_API_KEY": "SCOPED_KEY_SHOULD_NOT_BE_READ"})
    try:
        for bad_base, bad_ep in invalid_cases:
            warnings = []
            rejected = core_settings_mod.apply(
                base_valid,
                {"embedding": {"backend": "openai", "base_url": bad_base, "endpoint_path": bad_ep}},
                warn=warnings.append,
                strict=False,
            )
            assert rejected.embedding == base_valid.embedding, (bad_base, bad_ep, rejected.embedding)
            assert len(warnings) == 1, (bad_base, bad_ep, warnings)
            for marker in secret_markers:
                assert marker not in warnings[0], (marker, warnings[0])
                assert marker not in json.dumps(core_settings_mod.describe(rejected)), marker

            strict_warnings = []
            try:
                core_settings_mod.apply(
                    core_settings_mod.CoreSettings(),
                    {"embedding": {"backend": "openai", "base_url": bad_base, "endpoint_path": bad_ep}},
                    warn=strict_warnings.append,
                    strict=True,
                )
                raise AssertionError(f"expected strict apply rejection for {(bad_base, bad_ep)!r}")
            except ValueError as exc:
                for marker in secret_markers:
                    assert marker not in str(exc), (marker, str(exc))
                    assert all(marker not in w for w in strict_warnings), (marker, strict_warnings)

            # Direct EmbeddingPolicy construction bypasses settings.apply() and must still fail closed.
            direct_pol = core_settings_mod.EmbeddingPolicy(
                backend="openai", base_url=bad_base, endpoint_path=bad_ep, model="m", dim=4
            )
            for enc in (embed_mod.OpenAIEmbeddingEncoder(direct_pol), embed_mod.build_encoder(direct_pol)):
                assert not enc.available(), (bad_base, bad_ep)
                assert not enc.load(), (bad_base, bad_ep)
                assert enc.encode("hello", is_query=True) is None, (bad_base, bad_ep)
                enc.reset()
                assert not enc.available(), (bad_base, bad_ep)
                assert enc.encode("hello", is_query=False) is None, (bad_base, bad_ep)
                assert enc._base_url == "" and enc._endpoint_path == ""
                assert enc._policy.base_url == "" and enc._policy.endpoint_path == ""
                reason = enc.reason()
                assert reason and enc.error == reason
                sig = enc.signature
                for marker in secret_markers:
                    assert marker not in sig, (marker, sig)
                    assert marker not in reason, (marker, reason)
                    assert marker not in enc.error, (marker, enc.error)
    finally:
        _scope_var.reset(tok)

log_text = logs.text()
for marker in secret_markers + ("SCOPED_KEY_SHOULD_NOT_BE_READ",):
    assert marker not in log_text, (marker, log_text)
'''
        res = _run_isolated_catalog_script(script)
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)

    def test_embedding_malicious_exception_no_secret_leak_and_valid_endpoints(self):
        script = r'''
import urllib.request

_install_secret_scope()

def forbid_external_socket(*args, **kwargs):
    raise AssertionError(f"unexpected external network call: {args!r}")

# 1. Malicious exception from urlopen must log/store only exception type, never secret message text.
with _CaptureLogs() as logs, \
     patch.object(socket, "create_connection", side_effect=forbid_external_socket):
    pol = core_settings_mod.EmbeddingPolicy(
        backend="openai", base_url="https://api.example.invalid/proxy/", endpoint_path="v1/embeddings", model="m", dim=4
    )
    enc = embed_mod.OpenAIEmbeddingEncoder(pol)
    assert enc.available()
    assert enc.signature.startswith("openai:https://api.example.invalid/proxy/v1/embeddings:m:")
    tok = _scope_var.set({"EVENTMEM_EMBEDDING_API_KEY": "SCOPED_HTTPS_KEY"})
    try:
        with patch.object(
            embed_mod,
            "_open_embedding_request",
            side_effect=RuntimeError("Bearer MALICIOUS_EXC_SECRET https://u:MALICIOUS_PASS@api.example.invalid/?k=1"),
        ):
            assert enc.encode("hello", is_query=True) is None
            assert enc.error == "RuntimeError", enc.error
    finally:
        _scope_var.reset(tok)

    # 2. Valid HTTPS endpoint with relative endpoint_path (mocked urlopen, no external network).
    applied_https = core_settings_mod.apply(
        core_settings_mod.CoreSettings(),
        {"embedding": {
            "backend": "openai",
            "base_url": "https://api.example.invalid/proxy/",
            "endpoint_path": "v1/embeddings",
            "model": "m",
            "dim": 4,
        }},
        strict=True,
    )
    enc_https = embed_mod.build_encoder(applied_https)
    seen_reqs = []
    class _FakeResp:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def read(self): return json.dumps({"data": [{"embedding": [3.0, 4.0, 0.0, 0.0]}]}).encode("utf-8")
    def fake_urlopen(req, timeout=None):
        seen_reqs.append((req.full_url, dict(req.header_items())))
        return _FakeResp()
    tok2 = _scope_var.set({"EVENTMEM_EMBEDDING_API_KEY": "SCOPED_HTTPS_KEY"})
    try:
        with patch.object(embed_mod, "_open_embedding_request", side_effect=fake_urlopen):
            vec = enc_https.encode("hello https")
            assert vec is not None and len(vec) == 4
            assert abs(float(vec[0]) - 0.6) < 1e-5 and abs(float(vec[1]) - 0.8) < 1e-5
    finally:
        _scope_var.reset(tok2)
    assert seen_reqs and seen_reqs[0][0] == "https://api.example.invalid/proxy/v1/embeddings", seen_reqs
    assert seen_reqs[0][1].get("Authorization") == "Bearer SCOPED_HTTPS_KEY", seen_reqs

    log_text = logs.text()
    for secret in ("MALICIOUS_EXC_SECRET", "MALICIOUS_PASS", "SCOPED_HTTPS_KEY"):
        assert secret not in log_text, (secret, log_text)
        assert secret not in enc.error, (secret, enc.error)

# 3. Valid local HTTP endpoint with relative endpoint_path & anonymous empty scope against local stub server.
def emb_handler(method, path, headers, body):
    return 200, {"data": [{"embedding": [0.0, 3.0, 4.0, 0.0]}]}

with _StubServer(emb_handler) as emb_srv:
    local_cfg = core_settings_mod.apply(
        core_settings_mod.CoreSettings(),
        {"embedding": {
            "backend": "openai",
            "base_url": f"http://127.0.0.1:{emb_srv.port}/",
            "endpoint_path": "custom/embeddings",
            "model": "local-m",
            "dim": 4,
        }},
        strict=True,
    )
    local_enc = embed_mod.build_encoder(local_cfg)
    assert local_enc.available()
    assert local_enc.signature.startswith(f"openai:http://127.0.0.1:{emb_srv.port}/custom/embeddings:local-m:")
    tok_empty = _scope_var.set({})
    try:
        vec_local = local_enc.encode("local relative endpoint", is_query=False)
        assert vec_local is not None and len(vec_local) == 4
        assert abs(float(vec_local[1]) - 0.6) < 1e-5 and abs(float(vec_local[2]) - 0.8) < 1e-5
    finally:
        _scope_var.reset(tok_empty)
    assert len(emb_srv.calls) == 1
    assert emb_srv.calls[0][1] == "/custom/embeddings", emb_srv.calls[0]
    assert "authorization" not in emb_srv.calls[0][2], emb_srv.calls[0]
'''
        res = _run_isolated_catalog_script(script)
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)


if __name__ == "__main__":
    unittest.main()
