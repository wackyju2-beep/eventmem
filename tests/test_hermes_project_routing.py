#!/usr/bin/env python3
"""Focused tests for Hermes project routing in extract.py, provider.py, and tools.py
(and their mirrors in adapters/hermes-catalog/eventmem).

Run directly: python3 tests/test_hermes_project_routing.py
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("EVENTMEM_LANG", "zh")

REPO = Path(__file__).resolve().parents[1]
CORE_DIR = REPO / "core"
ADAPTER_DIR = REPO / "adapters" / "hermes"
TESTS_DIR = REPO / "tests"
CATALOG_DIR = REPO / "adapters" / "hermes-catalog" / "eventmem"

for p in (str(CORE_DIR), str(ADAPTER_DIR), str(TESTS_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

import _host_stub  # noqa: E402

_host_stub.install()

from eventmem import EventMemProvider  # noqa: E402
from eventmem import extract as extract_mod  # noqa: E402
from eventmem import provider as provider_mod  # noqa: E402
from eventmem import tools as tools_mod  # noqa: E402
from eventmem_core import EventMem  # noqa: E402
from eventmem_core.i18n import set_language_provider  # noqa: E402
from eventmem_core.settings import CoreSettings, KINDS  # noqa: E402


class RoutingFakeStore:
    """Minimal store stub supporting projects, events, and session_project persistence."""

    def __init__(self) -> None:
        self.projects: dict[str, dict] = {
            "小主机": {"id": 1, "name": "小主机", "status": "active"},
            "项目B": {"id": 2, "name": "项目B", "status": "active"},
            "旧项目": {"id": 3, "name": "旧项目", "status": "archived"},
        }
        self.events: dict[int, dict] = {}
        self.session_projects: dict[str, str] = {}
        self.set_session_calls: list[tuple[str, str | None]] = []
        self.failures: list[dict] = []
        self._event_id = 100
        self._project_id = 10
        self.fail_on_texts: set[str] = set()

    def list_projects(self, include_archived: bool = False):
        rows = list(self.projects.values())
        if not include_archived:
            return [p for p in rows if p.get("status", "active") == "active"]
        return rows

    def get_project(self, name: str):
        return self.projects.get(name)

    def add_project(self, name: str) -> int:
        pid = self._project_id
        self._project_id += 1
        self.projects[name] = {"id": pid, "name": name, "status": "active"}
        return pid

    def get_session_project(self, session_id: str):
        val = self.session_projects.get(session_id)
        return {"project": val} if val else None

    def set_session_project(self, session_id: str, project: str | None) -> None:
        self.set_session_calls.append((session_id, project))
        if project:
            self.session_projects[session_id] = project
        else:
            self.session_projects.pop(session_id, None)

    def add_event(self, kind, text, *, ts=None, project=None, session=None,
                  src_msg=None, art_id=None, art_path=None, extra_projects=None,
                  agent=None, vec=None) -> int:
        if text in self.fail_on_texts:
            raise RuntimeError("simulated write failure")
        if project is not None and project not in self.projects:
            raise AssertionError(f"unknown project {project!r}")
        eid = self._event_id
        self._event_id += 1
        self.events[eid] = {
            "id": eid, "kind": kind, "text": text,
            "project": project, "session": session, "agent": agent,
        }
        return eid

    def add_extract_failure(self, reason, detail="", *, session=None, ts=None, keep=200):
        self.failures.append({"reason": reason, "detail": detail, "session": session})
        return len(self.failures)

    def close(self) -> None:
        pass


def make_provider(store=None, session="sess-1"):
    store = store if store is not None else RoutingFakeStore()
    st = CoreSettings(db_path=":memory:")
    core = EventMem(st, store=store, encoder=None, agent="hermes")
    core._encoder_dead = True
    provider = EventMemProvider()
    provider._core = core
    provider._settings = st
    provider._session_id = session
    provider._primary = True
    return provider, store, core


class aux_env:
    """Patch _aux_llm and agent.redact for extraction tests."""

    def __init__(self, response_text: str = '{"events":[]}') -> None:
        self.response_text = response_text
        self.calls: list[list[dict]] = []

    def __enter__(self):
        self._saved_llm = extract_mod._aux_llm
        redactor = types.ModuleType("agent.redact")
        redactor.redact_sensitive_text = lambda text, **kwargs: text
        self._redactor_patch = patch.dict(sys.modules, {"agent.redact": redactor})
        self._redactor_patch.start()

        def fake_llm(messages, **kwargs):
            self.calls.append(messages)
            return types.SimpleNamespace(choices=[types.SimpleNamespace(
                message=types.SimpleNamespace(content=self.response_text))])

        extract_mod._aux_llm = fake_llm
        return self

    def __exit__(self, *exc_info):
        extract_mod._aux_llm = self._saved_llm
        self._redactor_patch.stop()
        return False


class ExtractRoutingTests(unittest.TestCase):
    def setUp(self) -> None:
        set_language_provider(lambda: "zh")

    def test_parse_events_old_and_project_precedence(self):
        old = extract_mod.parse_events('{"events":[{"kind":"结果","text":"old"}]}', KINDS)
        self.assertEqual(old, [{"kind": "结果", "text": "old"}])

        propagated = extract_mod.parse_events(
            '{"project":"小主机","events":[{"kind":"结果","text":"a"},{"kind":"教训","text":"b","project":"unfiled"},{"kind":"变更","text":"c","project":"项目B"},{"kind":"尝试","text":"d","project":""}]}',
            KINDS,
            limit=5,
        )
        self.assertEqual(propagated, [
            {"kind": "结果", "text": "a", "project": "小主机"},
            {"kind": "教训", "text": "b", "project": "unfiled"},
            {"kind": "变更", "text": "c", "project": "项目B"},
            {"kind": "尝试", "text": "d"},
        ])

        top_unfiled = extract_mod.parse_events(
            '{"project":"unfiled","events":[{"kind":"结果","text":"a"},{"kind":"变更","text":"b","project":"小主机"}]}',
            KINDS,
        )
        self.assertEqual(top_unfiled, [
            {"kind": "结果", "text": "a", "project": "unfiled"},
            {"kind": "变更", "text": "b", "project": "小主机"},
        ])

    def test_extract_events_candidates_prompt_behavior(self):
        with aux_env('{"events":[]}') as env:
            extract_mod.extract_events("q", "a", kinds=KINDS)
            extract_mod.extract_events("q", "a", kinds=KINDS, candidates=[])
            extract_mod.extract_events("q", "a", kinds=KINDS, candidates=[{"name": ""}])

        self.assertEqual(len(env.calls), 3)
        for msgs in env.calls:
            self.assertNotIn("候选项目", msgs[1]["content"])
            self.assertNotIn("项目归属", msgs[0]["content"])

        cands = [
            {"name": "小主机", "summary": "家庭服务器部署"},
            {"name": "项目B", "summary": ""},
        ]
        with aux_env('{"project":"小主机","events":[{"kind":"结果","text":"done"}]}') as env:
            out = extract_mod.extract_events("q", "a", kinds=KINDS, candidates=cands)
        self.assertEqual(out, [{"kind": "结果", "text": "done", "project": "小主机"}])
        sys_msg = env.calls[0][0]["content"]
        usr_msg = env.calls[0][1]["content"]
        self.assertIn("unfiled", sys_msg)
        self.assertIn("严禁自造", sys_msg)
        self.assertIn("候选项目", usr_msg)
        self.assertIn("小主机：家庭服务器部署", usr_msg)
        self.assertIn("- 项目B", usr_msg)

        with patch.dict(os.environ, {"EVENTMEM_LANG": "en"}):
            with aux_env('{"project":"unfiled","events":[{"kind":"结果","text":"done"}]}') as env_en:
                extract_mod.extract_events("q", "a", kinds=KINDS, candidates=cands)
        sys_en = env_en.calls[0][0]["content"]
        usr_en = env_en.calls[0][1]["content"]
        self.assertIn("never invent project names", sys_en)
        self.assertIn("one-off", sys_en)
        self.assertIn("Candidate projects:", usr_en)
        self.assertIn("小主机: 家庭服务器部署", usr_en)


class ProviderSyncTurnRoutingTests(unittest.TestCase):
    def setUp(self) -> None:
        set_language_provider(lambda: "zh")

    def test_bound_session_skips_rank_and_candidates_and_writes_bound(self):
        provider, store, core = make_provider()
        provider._session_project = "小主机"
        rank_calls = []
        core.rank_projects = lambda *a, **kw: rank_calls.append((a, kw)) or [{"name": "项目B", "summary": "x"}]

        with aux_env('{"project":"项目B","events":[{"kind":"结果","text":"bound event","project":"unfiled"}]}') as env:
            provider.sync_turn("问题", "回答", session_id="sess-1")

        self.assertEqual(rank_calls, [])
        self.assertNotIn("候选项目", env.calls[0][1]["content"])
        ev = list(store.events.values())[0]
        self.assertEqual(ev["project"], "小主机")

    def test_bound_from_store_session_project_skips_rank(self):
        provider, store, core = make_provider()
        store.session_projects["hermes:sess-1"] = "项目B"
        rank_calls = []
        core.rank_projects = lambda *a, **kw: rank_calls.append((a, kw)) or []

        with aux_env('{"events":[{"kind":"结果","text":"from store bound"}]}'):
            provider.sync_turn("问题", "回答", session_id="sess-1")

        self.assertEqual(rank_calls, [])
        ev = list(store.events.values())[0]
        self.assertEqual(ev["project"], "项目B")

    def test_archived_session_project_is_rerouted(self):
        for source in ("memory", "store"):
            with self.subTest(source=source):
                provider, store, core = make_provider()
                if source == "memory":
                    provider._session_project = "旧项目"
                else:
                    store.session_projects["hermes:sess-1"] = "旧项目"
                rank_calls = []
                core.rank_projects = lambda *a, **kw: rank_calls.append((a, kw)) or [{"name": "小主机", "summary": "home"}]
                with aux_env('{"project":"小主机","events":[{"kind":"结果","text":"rerouted"}]}') as env:
                    provider.sync_turn("问题", "回答", session_id="sess-1")
                self.assertEqual(len(rank_calls), 1)
                self.assertIn("小主机：home", env.calls[0][1]["content"])
                self.assertEqual([event["project"] for event in store.events.values()], ["小主机"])
                self.assertEqual(provider._session_project, "小主机")
                self.assertEqual(store.session_projects["hermes:sess-1"], "小主机")

    def test_unbound_ranks_validates_and_binds_single_chosen_project(self):
        provider, store, core = make_provider()
        rank_calls = []

        def fake_rank(query, *, limit=5, policy=None):
            rank_calls.append((query, limit, policy))
            return [{"name": "小主机", "summary": "home server"}]

        core.rank_projects = fake_rank
        payload = '{"project":"小主机","events":[{"kind":"决定","text":"e1"},{"kind":"结果","text":"e2"}]}'
        with aux_env(payload) as env:
            provider.sync_turn("部署服务", "用 systemd", session_id="sess-1")

        self.assertEqual(len(rank_calls), 1)
        self.assertEqual(rank_calls[0][1], 5)
        self.assertIn("小主机：home server", env.calls[0][1]["content"])
        self.assertEqual([e["project"] for e in store.events.values()], ["小主机", "小主机"])
        self.assertEqual(provider._session_project, "小主机")
        self.assertEqual(store.session_projects.get("hermes:sess-1"), "小主机")

    def test_unbound_invalid_or_unfiled_or_missing_becomes_none_and_does_not_bind(self):
        provider, store, core = make_provider()
        core.rank_projects = lambda *a, **kw: [{"name": "小主机", "summary": "s"}]

        # Invented + archived + explicit unfiled + missing project
        for payload in (
            '{"project":"瞎编的项目","events":[{"kind":"结果","text":"invented"}]}',
            '{"project":"旧项目","events":[{"kind":"结果","text":"archived"}]}',
            '{"project":"unfiled","events":[{"kind":"结果","text":"u1"}]}',
            '{"events":[{"kind":"结果","text":"missing project"}]}',
        ):
            store.events.clear()
            with aux_env(payload):
                provider.sync_turn("问题", "回答", session_id="sess-1")
            ev = list(store.events.values())[0]
            self.assertIsNone(ev["project"])
            self.assertEqual(provider._session_project, "")
            self.assertEqual(store.session_projects, {})

    def test_unbound_mixed_projects_do_not_bind_session(self):
        provider, store, core = make_provider()
        core.rank_projects = lambda *a, **kw: [{"name": "小主机", "summary": "s"}]

        payload = '{"project":"小主机","events":[{"kind":"结果","text":"a"},{"kind":"结果","text":"b","project":"项目B"}]}'
        with aux_env(payload):
            provider.sync_turn("问题", "回答", session_id="sess-1")
        self.assertEqual([e["project"] for e in store.events.values()], ["小主机", "项目B"])
        self.assertEqual(provider._session_project, "")
        self.assertEqual(store.session_projects, {})

        store.events.clear()
        payload2 = '{"project":"小主机","events":[{"kind":"结果","text":"a"},{"kind":"结果","text":"b","project":"unfiled"}]}'
        with aux_env(payload2):
            provider.sync_turn("问题", "回答", session_id="sess-1")
        self.assertEqual([e["project"] for e in store.events.values()], ["小主机", None])
        self.assertEqual(provider._session_project, "")

    def test_unbound_chosen_uses_only_successfully_written_events(self):
        provider, store, core = make_provider()
        core.rank_projects = lambda *a, **kw: [{"name": "小主机", "summary": "s"}]
        store.fail_on_texts.add("will fail")

        payload = '{"events":[{"kind":"结果","text":"ok one","project":"小主机"},{"kind":"结果","text":"will fail","project":"项目B"}]}'
        with aux_env(payload):
            provider.sync_turn("问题", "回答", session_id="sess-1")
        self.assertEqual([e["project"] for e in store.events.values()], ["小主机"])
        self.assertEqual(provider._session_project, "小主机")
        self.assertEqual(store.session_projects.get("hermes:sess-1"), "小主机")

    def test_missing_model_project_from_mocked_extract_events(self):
        provider, store, _core = make_provider()
        with aux_env(), patch.object(provider_mod, "extract_events", return_value=[{"kind": "结果", "text": "no project key"}]):
            provider.sync_turn("问题", "回答", session_id="sess-1")
        ev = list(store.events.values())[0]
        self.assertIsNone(ev["project"])
        self.assertEqual(provider._session_project, "")


class ToolsUnfiledAndDescriptionTests(unittest.TestCase):
    def setUp(self) -> None:
        set_language_provider(lambda: "zh")

    def test_explicit_unfiled_clears_session_project_and_persists(self):
        for unfiled_val in ("unfiled", "", "未归类"):
            provider, store, _core = make_provider()
            provider._session_project = "小主机"
            store.session_projects["hermes:sess-1"] = "小主机"

            # Omitted project inherits sticky project.
            r1 = json.loads(provider.handle_tool_call("evt_add", {
                "events": [{"kind": "结果", "text": "inherit check"}],
            }))
            self.assertEqual(r1["events"][0]["project"], "小主机")

            # Whole batch explicitly unfiled clears session_project and persists None.
            r2 = json.loads(provider.handle_tool_call("evt_add", {
                "events": [{"kind": "教训", "text": "daily misc", "project": unfiled_val}],
            }))
            self.assertTrue(r2["ok"])
            self.assertEqual(r2["events"][0]["project"], "unfiled")
            self.assertEqual(provider._session_project, "")
            self.assertNotIn("hermes:sess-1", store.session_projects)
            self.assertEqual(store.set_session_calls[-1], ("hermes:sess-1", None))

            # Subsequent omitted project no longer inherits old project.
            r3 = json.loads(provider.handle_tool_call("evt_add", {
                "events": [{"kind": "结果", "text": "after clear"}],
            }))
            self.assertEqual(r3["events"][0]["project"], "unfiled")

    def test_mixed_batch_does_not_clear_session_project(self):
        provider, store, _core = make_provider()
        provider._session_project = "小主机"
        store.session_projects["hermes:sess-1"] = "小主机"

        res = json.loads(provider.handle_tool_call("evt_add", {
            "events": [
                {"kind": "结果", "text": "inherits"},
                {"kind": "教训", "text": "explicit unfiled", "project": "unfiled"},
            ],
        }))
        self.assertEqual([e["project"] for e in res["events"]], ["小主机", "unfiled"])
        self.assertEqual(provider._session_project, "小主机")
        self.assertEqual(store.session_projects.get("hermes:sess-1"), "小主机")

    def test_failed_explicit_unfiled_write_does_not_clear_session_project(self):
        provider, store, _core = make_provider()
        provider._session_project = "小主机"
        store.session_projects["hermes:sess-1"] = "小主机"
        store.fail_on_texts.add("boom")

        res = json.loads(provider.handle_tool_call("evt_add", {
            "events": [{"kind": "结果", "text": "boom", "project": "unfiled"}],
        }))
        self.assertIn("error", res)
        self.assertEqual(provider._session_project, "小主机")
        self.assertEqual(store.session_projects.get("hermes:sess-1"), "小主机")

    def test_tool_descriptions_include_unfiled_and_multiday_guidance(self):
        for lang, evt_token, proj_token in (
            ("zh", "跨多天", "跨多天"),
            ("en", "multiple days/sessions", "multiple days/sessions"),
        ):
            with patch.dict(os.environ, {"EVENTMEM_LANG": lang}):
                schemas = tools_mod.schemas(CoreSettings())
            evt_add = next(s for s in schemas if s["name"] == "evt_add")
            proj_add = next(s for s in schemas if s["name"] == "proj_add")
            proj_desc = evt_add["parameters"]["properties"]["events"]["items"]["properties"]["project"]["description"]
            self.assertIn("unfiled", proj_desc)
            self.assertIn(evt_token, proj_desc)
            self.assertIn("unfiled", proj_add["description"])
            self.assertIn(proj_token, proj_add["description"])


class CatalogMirrorRoutingTests(unittest.TestCase):
    def test_catalog_mirror_routing_and_security_boundary(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            copied = root / "plugins" / "eventmem"
            copied.parent.mkdir()
            shutil.copytree(CATALOG_DIR, copied, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
            shutil.copyfile(TESTS_DIR / "_host_stub.py", root / "_host_stub.py")
            home = root / "home"
            home.mkdir()

            script = r'''
import importlib, json, pathlib, sys, types

root = pathlib.Path(sys.argv[1]).resolve()
sys.path.insert(0, str(root))
import _host_stub
_host_stub.install()

parent = types.ModuleType("cat_ns")
parent.__path__ = [str(root / "plugins")]
sys.modules["cat_ns"] = parent
pkg = importlib.import_module("cat_ns.eventmem")
extract_mod = importlib.import_module("cat_ns.eventmem.extract")
provider_mod = importlib.import_module("cat_ns.eventmem.provider")
tools_mod = importlib.import_module("cat_ns.eventmem.tools")
i18n = importlib.import_module("cat_ns.eventmem.eventmem_core.i18n")
i18n.set_language_provider(lambda: "zh")

# 1. Tool descriptions present
schemas = tools_mod.schemas(provider_mod.CoreSettings())
proj_add = next(s for s in schemas if s["name"] == "proj_add")
assert "跨多天" in proj_add["description"]

# 2. Extract with candidates + parse precedence
calls = []
extract_mod._aux_llm = lambda msgs, **kw: (
    calls.append(msgs) or types.SimpleNamespace(
        choices=[types.SimpleNamespace(message=types.SimpleNamespace(
            content='{"project":"projA","events":[{"kind":"结果","text":"one"},{"kind":"教训","text":"two","project":"unfiled"}]}'
        ))]
    )
)
parsed = extract_mod.extract_events("q", "a", kinds=("结果", "教训"), candidates=[{"name": "projA", "summary": "sum"}])
assert parsed == [{"kind": "结果", "text": "one", "project": "projA"}, {"kind": "教训", "text": "two", "project": "unfiled"}]
assert "projA：sum" in calls[0][1]["content"]

# 3. Error redaction preserved
extract_mod._aux_llm = lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("SECRET_TOKEN"))
try:
    extract_mod.extract_events("q", "a", kinds=("结果",), candidates=[{"name": "projA"}])
    raise AssertionError("expected ExtractError")
except extract_mod.ExtractError as exc:
    assert exc.detail == "" and "SECRET_TOKEN" not in str(exc)

# 4. Provider sync_turn unbound -> rank_projects -> bind single valid project, then tools explicit unfiled clears
ctx = types.SimpleNamespace(register_memory_provider=lambda p: setattr(ctx, "provider", p))
pkg.register(ctx)
p = ctx.provider
p.initialize("s1", hermes_home=str(root / "home"))
p._core.add_project("projA")
p._core.rank_projects = lambda q, limit=5, policy=None: [{"name": "projA", "summary": "sum"}]

redactor = types.ModuleType("agent.redact")
redactor.redact_sensitive_text = lambda text, **kw: text
sys.modules["agent.redact"] = redactor
extract_mod._aux_llm = lambda msgs, **kw: types.SimpleNamespace(
    choices=[types.SimpleNamespace(message=types.SimpleNamespace(
        content='{"project":"projA","events":[{"kind":"结果","text":"auto bound"}]}'
    ))]
)
p.sync_turn("question", "answer", session_id="s1")
assert p._session_project == "projA"
assert p._core.session_project(p._sid("s1")) == "projA"

# Explicit unfiled via '' / '未归类' / 'unfiled' clears session_project and persists
res = json.loads(p.handle_tool_call("evt_add", {"events": [{"kind": "结果", "text": "misc", "project": "未归类"}]}))
assert res["events"][0]["project"] == "unfiled"
assert p._session_project == ""
assert p._core.session_project(p._sid("s1")) == ""
p.shutdown()
print("CATALOG_OK")
'''
            env = {k: v for k, v in os.environ.items() if k not in {"PYTHONPATH", "PYTHONHOME", "HERMES_HOME"}}
            env.update({"HERMES_HOME": str(home), "HOME": str(home), "USERPROFILE": str(home),
                        "PYTHONDONTWRITEBYTECODE": "1"})
            proc = subprocess.run(
                [sys.executable, "-I", "-B", "-c", script, str(root)],
                cwd=root, env=env, capture_output=True, text=True, encoding="utf-8",
            )
            self.assertEqual(proc.returncode, 0, proc.stdout + proc.stderr)
            self.assertIn("CATALOG_OK", proc.stdout)


if __name__ == "__main__":
    unittest.main()
