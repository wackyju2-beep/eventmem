#!/usr/bin/env python3
"""v0.7.0 M1 Dreaming: incremental engine, managed Markdown, API and safety."""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "core"))
from eventmem_core.core import EventMem
from eventmem_core.daemon import Daemon, make_server
from eventmem_core.dream_llm import DreamingLLMError
from eventmem_core.dreaming import dream_engine
from eventmem_core.settings import CoreSettings, DreamingLLM, DreamingPolicy
from eventmem_core.schema import SCHEMA_VERSION

TOKEN = "dreaming-test-token"


class FakeEncoder:
    dim = 4

    def encode(self, text, is_query=False):
        return [1.0, 0.0, 0.0, 0.0]


class ScriptedClient:
    """Controllable fake LLM: each step is a message, a callable, or an exception."""

    def __init__(self, steps):
        self.steps = list(steps)
        self.messages = []
        self.available = True

    def complete(self, messages, tools=None):
        self.messages.append([dict(m) for m in messages])
        if not self.steps:
            raise AssertionError("unexpected extra model call")
        step = self.steps.pop(0)
        if isinstance(step, BaseException):
            raise step
        if callable(step):
            step = step(messages, tools)
        if isinstance(step, (list, dict)) and not (
            isinstance(step, dict) and "role" in step
        ):
            intents = step if isinstance(step, list) else step
            return {"role": "assistant",
                    "content": json.dumps({"intents": intents}, ensure_ascii=False)}
        return step


def tool_call(name, arguments=None, call_id="call_1"):
    return {
        "role": "assistant", "content": None,
        "tool_calls": [{
            "id": call_id, "type": "function",
            "function": {"name": name, "arguments": json.dumps(arguments or {})},
        }],
    }


def policy(**llm_kw):
    # Keep the historical small-window fixture so batching/token-boundary tests
    # exercise the same limits as before the 262144/32768 defaults landed.
    defaults = {"base_url": "http://127.0.0.1:9/v1", "model": "fake", "timeout": 1.0,
                "context_tokens": 8192, "max_output_tokens": 1200}
    defaults.update(llm_kw)
    return DreamingPolicy(enabled=True, llm=DreamingLLM(**defaults))


class DreamingM1Tests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        env = patch.dict(os.environ, {"EVENTMEM_LANG": "zh"})
        env.start()
        self.addCleanup(env.stop)
        self.root = Path(temp.name)
        self.db = self.root / "events.db"
        self.front = self.root / "front"
        self.prefs = self.front / "user-preferences.md"

    def make_mem(self, dreaming=None, db=None, front=None):
        settings = CoreSettings(
            db_path=str(db or self.db),
            front_memory_root=str(front or self.front),
            language="zh",
            dreaming=dreaming if dreaming is not None else policy(),
        )
        mem = EventMem(settings, encoder=FakeEncoder())
        self.addCleanup(mem.close)
        return mem, settings

    def project_file(self, name, file):
        return self.front / "projects" / name / file

    # ------------------------------------------------------------------ T01

    def test_t01_single_long_term_preference_idle_trigger(self):
        mem, _ = self.make_mem()
        eid = mem.add_event("决定", "以后都在本地运行模型", ts=1000.0)
        client = ScriptedClient([[
            {"operation": "ADD", "file": "user-preferences.md", "section": "preferences",
             "text": "用户偏好本地运行模型", "evidence": [eid], "reason": "明确长期偏好"},
        ]])
        engine = mem.dreaming_engine(client=client)
        result = engine.maybe_run(now=1000.0 + 61 * 60)
        self.assertEqual(result.get("ok"), True, result)
        run = result["runs"][0]
        self.assertEqual(run["status"], "ok")
        recorded = mem.store.dream_run_get(run["run_id"])
        self.assertEqual(recorded["trigger"], "idle")
        self.assertEqual(recorded["scope"], "*")

        raw = self.prefs.read_text(encoding="utf-8")
        self.assertIn("- 用户偏好本地运行模型\n", raw)
        claims = mem.store.dream_claim_list(scope="*")
        self.assertEqual(len(claims), 1)
        claim = claims[0]
        self.assertEqual(claim["status"], "pending")
        self.assertEqual(claim["text"], "用户偏好本地运行模型")
        self.assertEqual(claim["version"], 1)
        self.assertGreater(mem.store.dream_progress_get("*")["cursor"], 0)
        self.assertNotIn(claim["id"], raw)
        self.assertNotIn("pending", raw)
        self.assertIn("用户偏好本地运行模型", mem.front.system_prompt_block())
        self.assertIn("本地运行模型", mem.recall("本地运行模型"))

    # ------------------------------------------------------------------ T02

    def test_t02_pending_metadata_only_in_admin_api_and_plain_recall(self):
        mem, settings = self.make_mem()
        eid = mem.add_event("决定", "以后都用中文交流", ts=1000.0)
        client = ScriptedClient([[
            {"operation": "ADD", "file": "user-preferences.md", "section": "communication",
             "text": "用户偏好中文交流", "evidence": [eid], "reason": "明确偏好"},
        ]])
        result = mem.dreaming_engine(client=client).run_scope("*", "manual", now=1000.0)
        self.assertEqual(result["status"], "ok", result)
        claim = mem.store.dream_claim_list(scope="*")[0]
        self.assertEqual(claim["status"], "pending")

        raw = self.prefs.read_text(encoding="utf-8")
        for marker in (claim["id"], "pending", "human_confirmed", "deep_verified"):
            self.assertNotIn(marker, raw)
        prompt = mem.front.system_prompt_block()
        for marker in (claim["id"], "pending", "human_confirmed"):
            self.assertNotIn(marker, prompt)
        recalled = mem.recall("中文交流")
        self.assertIn("以后都用中文交流", recalled)
        for marker in (claim["id"], "pending", "human_confirmed"):
            self.assertNotIn(marker, recalled)

        daemon = Daemon(settings, api_token=TOKEN)
        with patch.object(EventMem, "encoder", lambda self: FakeEncoder()):
            with make_server(daemon, "127.0.0.1", 0) as server:
                thread = threading.Thread(target=server.serve_forever,
                                          kwargs={"poll_interval": 0.05})
                thread.start()

                def request(path, method="GET", body=None, token=TOKEN):
                    headers = {"Content-Type": "application/json"}
                    if token is not None:
                        headers["Authorization"] = f"Bearer {token}"
                    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
                    req = Request(f"http://127.0.0.1:{server.server_port}{path}",
                                  method=method, headers=headers, data=data)
                    try:
                        with urlopen(req, timeout=5) as response:
                            return response.status, json.load(response)
                    except HTTPError as exc:
                        with exc:
                            return exc.code, json.load(exc)

                try:
                    status, denied = request(f"/api/dream/claims/{claim['id']}", token=None)
                    self.assertEqual(status, 401)
                    self.assertIn("error", denied)

                    status, detail = request(f"/api/dream/claims/{claim['id']}")
                    self.assertEqual(status, 200, detail)
                    self.assertEqual(detail["status"], "pending")
                    self.assertEqual(detail["versions"][0]["text"], "用户偏好中文交流")
                    self.assertEqual(detail["evidence"][0]["event_id"], eid)

                    status, runs = request("/api/dream/runs")
                    self.assertEqual(status, 200, runs)
                    self.assertEqual(len(runs["runs"]), 1)
                    run_id = runs["runs"][0]["id"]
                    status, run = request(f"/api/dream/runs/{run_id}")
                    self.assertEqual(status, 200, run)
                    self.assertEqual(run["status"], "ok")

                    status, confirmed = request(
                        f"/api/dream/claims/{claim['id']}/confirm", "POST",
                        {"version": claim["version"]})
                    self.assertEqual(status, 200, confirmed)
                    self.assertEqual(confirmed["status"], "human_confirmed")
                    raw_after = self.prefs.read_text(encoding="utf-8")
                    self.assertEqual(raw_after, raw)
                    status, missing = request("/api/dream/claims/clm_missing")
                    self.assertEqual(status, 404)
                    self.assertIn("error", missing)
                finally:
                    server.shutdown()
                    thread.join()
                    daemon.close_mem()

    # ------------------------------------------------------------------ T03

    def test_t03_single_item_incremental_and_manual_edit_detaches(self):
        mem, _ = self.make_mem()
        original = "# 偏好\n\n- 偏好一\n- 偏好二\n- 偏好三\n- 偏好四\n- 偏好五\n"
        self.prefs.parent.mkdir(parents=True, exist_ok=True)
        self.prefs.write_text(original, encoding="utf-8")
        engine = mem.dreaming_engine(client=ScriptedClient([]))
        engine.reconcile("*", 1000.0)
        before_lines = original.splitlines(keepends=True)
        claims = {c["text"]: c for c in mem.store.dream_claim_list(scope="*")}
        self.assertEqual(len(claims), 5)
        self.assertTrue(all(c["status"] == "human_confirmed" and c["version"] == 1
                            for c in claims.values()))
        third = claims["偏好三"]
        others = {text: dict(c) for text, c in claims.items() if text != "偏好三"}

        eid = mem.add_event("决定", "纠正：这次只调整第三条偏好，偏好三改为新内容", ts=1001.0, session="s")
        client = ScriptedClient([[
            {"operation": "REFINE", "claim_id": third["id"], "base_version": 1,
             "text": "偏好三已更新", "evidence": [eid], "reason": "变更"},
        ]])
        result = mem.dreaming_engine(client=client).run_scope("*", "manual", now=1001.0)
        self.assertEqual(result["status"], "ok", result)
        after_lines = self.prefs.read_text(encoding="utf-8").splitlines(keepends=True)
        self.assertEqual(len(after_lines), len(before_lines))
        self.assertEqual(after_lines[:4], before_lines[:4])
        self.assertEqual(after_lines[4], "- 偏好三已更新\n")
        self.assertEqual(after_lines[5:], before_lines[5:])

        refreshed = {c["text"]: c for c in mem.store.dream_claim_list(scope="*")}
        new_third = refreshed["偏好三已更新"]
        self.assertEqual(new_third["id"], third["id"])
        self.assertEqual(new_third["status"], "pending")
        self.assertEqual(new_third["version"], 2)
        for text, snapshot in others.items():
            current = refreshed[text]
            self.assertEqual(current["status"], snapshot["status"])
            self.assertEqual(current["version"], snapshot["version"])
            self.assertEqual(current["text"], snapshot["text"])
            self.assertEqual(current["updated_ts"], snapshot["updated_ts"])

        # External manual edit: exact matching must detach old claim, never fuzzy-rebind.
        edited = self.prefs.read_text(encoding="utf-8").replace(
            "- 偏好二\n", "- 偏好二（手工改过）\n")
        self.prefs.write_text(edited, encoding="utf-8")
        eid2 = mem.add_event("决定", "记录另一件无关的事", ts=1002.0, session="s")
        client2 = ScriptedClient([[]])
        result2 = mem.dreaming_engine(client=client2).run_scope("*", "manual", now=1002.0)
        self.assertEqual(result2["status"], "ok", result2)
        all_claims = mem.store.dream_claim_list(scope="*")
        old_second = next(c for c in all_claims if c["id"] == claims["偏好二"]["id"])
        self.assertEqual(old_second["status"], "detached")
        edited_claims = [c for c in all_claims if c["text"] == "偏好二（手工改过）"]
        self.assertEqual(len(edited_claims), 1)
        self.assertEqual(edited_claims[0]["status"], "human_confirmed")
        self.assertEqual(edited_claims[0]["version"], 1)
        self.assertNotEqual(edited_claims[0]["id"], old_second["id"])
        self.assertEqual(self.prefs.read_text(encoding="utf-8"), edited)
        # Other entries remain untouched, including the pending one.
        by_id = {c["id"]: c for c in all_claims}
        self.assertEqual(by_id[third["id"]]["status"], "pending")
        for text in ("偏好一", "偏好四", "偏好五"):
            self.assertEqual(by_id[claims[text]["id"]]["status"], "human_confirmed")
            self.assertEqual(by_id[claims[text]["id"]]["version"], 1)

    # ------------------------------------------------------------------ T04

    def test_t04_two_refines_duplicate_evidence_and_no_self_verification(self):
        mem, _ = self.make_mem()
        e1 = mem.add_event("决定", "用户偏好原始做法", ts=1000.0, session="s")
        add_client = ScriptedClient([[
            {"operation": "ADD", "file": "user-preferences.md", "section": "preferences",
             "text": "原始偏好", "evidence": [e1], "reason": "初始偏好"},
        ]])
        result = mem.dreaming_engine(client=add_client).run_scope("*", "manual", now=1000.0)
        self.assertEqual(result["status"], "ok", result)
        claim = mem.store.dream_claim_list(scope="*")[0]
        cid = claim["id"]
        mem.dreaming_engine(client=ScriptedClient([])).confirm_claim(cid, now=1010.0)
        confirmed = mem.store.dream_claim_get(cid)
        self.assertEqual(confirmed["status"], "human_confirmed")
        baseline_version = confirmed["version"]
        self.assertEqual(baseline_version, 2)

        # First incremental modification: explicit correction allows overwriting confirmed.
        e2 = mem.add_event("变更", "纠正：改为主打本地运行", ts=2000.0, session="s")
        refine1 = ScriptedClient([[
            {"operation": "REFINE", "claim_id": cid, "base_version": baseline_version,
             "text": "第一版修改", "evidence": [e2], "reason": "纠正"},
        ]])
        r1 = mem.dreaming_engine(client=refine1).run_scope("*", "manual", now=2000.0)
        self.assertEqual(r1["status"], "ok", r1)
        cur = mem.store.dream_claim_get(cid)
        self.assertEqual(cur["status"], "pending")
        self.assertEqual(cur["version"], 3)
        self.assertEqual(cur["text"], "第一版修改")
        self.assertNotIn("human_confirmed", cur["status"])

        # Second incremental modification on top of pending.
        e3 = mem.add_event("变更", "纠正：继续改为主打离线运行", ts=3000.0, session="s")
        refine2 = ScriptedClient([[
            {"operation": "REFINE", "claim_id": cid, "base_version": 3,
             "text": "第二版修改", "evidence": [e3], "reason": "再次调整"},
        ]])
        r2 = mem.dreaming_engine(client=refine2).run_scope("*", "manual", now=3000.0)
        self.assertEqual(r2["status"], "ok", r2)
        cur = mem.store.dream_claim_get(cid)
        self.assertEqual(cur["status"], "pending")
        self.assertEqual(cur["version"], 4)
        self.assertEqual(cur["text"], "第二版修改")
        versions = mem.store.dream_versions(cid)
        self.assertEqual([v["status"] for v in versions], [
            "pending", "human_confirmed", "pending", "pending"])
        engine = mem.dreaming_engine(client=ScriptedClient([]))
        scope_claim = next(c for c in engine._scope_claims("*") if c["claim_id"] == cid)
        self.assertEqual(scope_claim["last_confirmed"],
                         {"version": baseline_version, "text": "原始偏好"})

        # REINFORCE while pending adds only independent deduplicated evidence and
        # never changes text/status/version (incremental cannot verify itself).
        e4 = mem.add_event("结果", "新增一条独立支持证据", ts=3500.0, session="s")
        reinforce_pending = ScriptedClient([[
            {"operation": "REINFORCE", "claim_id": cid, "base_version": 4,
             "evidence": [e4, e4], "reason": "支持"},
        ]])
        r3 = mem.dreaming_engine(client=reinforce_pending).run_scope("*", "manual", now=3500.0)
        self.assertEqual(r3["status"], "ok", r3)
        cur = mem.store.dream_claim_get(cid)
        self.assertEqual((cur["status"], cur["version"], cur["text"]), ("pending", 4, "第二版修改"))
        evidence = mem.store.dream_evidence_claim(cid)
        self.assertEqual([e["event_id"] for e in evidence if e["event_id"] == e4], [e4])

        # Human confirmation refreshes the confirmed baseline.
        engine.confirm_claim(cid, now=3600.0)
        confirmed2 = mem.store.dream_claim_get(cid)
        self.assertEqual(confirmed2["status"], "human_confirmed")
        self.assertEqual(confirmed2["version"], 5)
        self.assertEqual(confirmed2["text"], "第二版修改")

        # Repeating already-linked evidence changes nothing.
        e5 = mem.add_event("结果", "重复证据不应重复计数", ts=4000.0, session="s")
        reinforce_again = ScriptedClient([[
            {"operation": "REINFORCE", "claim_id": cid, "base_version": 5,
             "evidence": [e4, e4, e3], "reason": "重复"},
        ]])
        r4 = mem.dreaming_engine(client=reinforce_again).run_scope("*", "manual", now=4000.0)
        self.assertEqual(r4["status"], "ok", r4)
        detail = mem.store.dream_run_get(r4["run_id"])
        self.assertEqual(detail["detail"]["results"][0]["evidence_added"], 0)
        cur = mem.store.dream_claim_get(cid)
        self.assertEqual((cur["status"], cur["version"], cur["text"]),
                         ("human_confirmed", 5, "第二版修改"))
        evidence = mem.store.dream_evidence_claim(cid)
        self.assertEqual(len([e for e in evidence if e["event_id"] == e4]), 1)
        self.assertEqual(len([e for e in evidence if e["event_id"] == e3]), 1)

    # ------------------------------------------------------------------ T08

    def test_t08_project_scope_isolation_and_confirmed_global_guard(self):
        mem, _ = self.make_mem()
        mem.add_project("localproj")
        mem.add_project("remoteproj")
        self.prefs.parent.mkdir(parents=True, exist_ok=True)
        self.prefs.write_text("# 偏好\n\n- 用户偏好中文交流\n", encoding="utf-8")
        mem.dreaming_engine(client=ScriptedClient([])).reconcile("*", 1000.0)
        global_claim = mem.store.dream_claim_list(scope="*")[0]
        self.assertEqual(global_claim["status"], "human_confirmed")
        original_prefs = self.prefs.read_text(encoding="utf-8")

        e1 = mem.add_event("决定", "在本地项目里要求只用本地运行模型", ts=1001.0,
                           project="localproj", session="s")
        e2 = mem.add_event("决定", "这个本地项目继续只用本地运行", ts=1002.0,
                           project="localproj", session="s")
        local_client = ScriptedClient([[
            {"operation": "ADD", "file": "context.md", "section": "constraints",
             "text": "localproj 要求只本地运行", "evidence": [e1, e2], "reason": "项目内反复要求"},
        ]])
        r = mem.dreaming_engine(client=local_client).run_scope("localproj", "manual", now=1002.0)
        self.assertEqual(r["status"], "ok", r)
        self.assertIn("- localproj 要求只本地运行", self.project_file("localproj", "context.md").read_text(encoding="utf-8"))
        self.assertEqual(self.prefs.read_text(encoding="utf-8"), original_prefs)

        e3 = mem.add_event("决定", "remote 项目使用远程 API", ts=1010.0,
                           project="remoteproj", session="s")
        remote_client = ScriptedClient([[
            {"operation": "ADD", "file": "context.md", "section": "constraints",
             "text": "remoteproj 使用远程 API", "evidence": [e3], "reason": "项目内做法"},
        ]])
        r = mem.dreaming_engine(client=remote_client).run_scope("remoteproj", "manual", now=1010.0)
        self.assertEqual(r["status"], "ok", r)
        self.assertIn("- remoteproj 使用远程 API",
                      self.project_file("remoteproj", "context.md").read_text(encoding="utf-8"))
        self.assertEqual(self.prefs.read_text(encoding="utf-8"), original_prefs)
        # Project events are not promoted into global user-preferences claims.
        global_claims = mem.store.dream_claim_list(scope="*")
        self.assertEqual([c["id"] for c in global_claims], [global_claim["id"]])

        # Pure cross-project inference without correction cue: create candidate only.
        e4 = mem.add_event("结果", "两个项目做法不同：一个本地一个远程", ts=1020.0, session="s")

        def check_global_tool(messages, tools):
            return tool_call("list_events", {}, "call_scope")

        inference_client = ScriptedClient([
            check_global_tool,
            [{"operation": "REFINE", "claim_id": global_claim["id"], "base_version": 1,
              "text": "用户偏好本地运行", "evidence": [e4], "reason": "跨项目推断"}],
        ])
        r = mem.dreaming_engine(client=inference_client).run_scope("*", "manual", now=1020.0)
        self.assertEqual(r["status"], "ok", r)
        # The global tool result may only contain global event e4, never project events.
        tool_msg = next(m for m in inference_client.messages[1] if m.get("role") == "tool")
        listed = json.loads(tool_msg["content"])
        self.assertEqual([ev["id"] for ev in listed], [e4])
        self.assertEqual(self.prefs.read_text(encoding="utf-8"), original_prefs)
        unchanged = mem.store.dream_claim_get(global_claim["id"])
        self.assertEqual(unchanged["status"], "human_confirmed")
        self.assertEqual(unchanged["version"], 1)
        self.assertEqual(unchanged["text"], "用户偏好中文交流")
        candidates = [c for c in mem.store.dream_claim_list(scope="*", statuses=("candidate",))
                      if c["text"] == "用户偏好本地运行"]
        self.assertEqual(len(candidates), 1)
        self.assertEqual(mem.store.dream_changes_claim(candidates[0]["id"])[0]["status"],
                         "pending_confirmation")

        # Explicit user correction permits automatic update to pending.
        e5 = mem.add_event("变更", "纠正：我其实更喜欢远程 API，不是本地", ts=1030.0, session="s")
        correction_client = ScriptedClient([[
            {"operation": "REFINE", "claim_id": global_claim["id"], "base_version": 1,
             "text": "用户偏好远程 API", "evidence": [e5], "reason": "用户明确纠正"},
        ]])
        r = mem.dreaming_engine(client=correction_client).run_scope("*", "manual", now=1030.0)
        self.assertEqual(r["status"], "ok", r)
        updated = mem.store.dream_claim_get(global_claim["id"])
        self.assertEqual(updated["status"], "pending")
        self.assertEqual(updated["version"], 2)
        self.assertEqual(updated["text"], "用户偏好远程 API")
        self.assertEqual(self.prefs.read_text(encoding="utf-8"), "# 偏好\n\n- 用户偏好远程 API\n")
        # Unexplicit candidate stays candidate; nothing was silently auto-promoted.
        self.assertEqual(mem.store.dream_claim_get(candidates[0]["id"])["status"], "candidate")

    # ------------------------------------------------------------------ T09

    def test_t09_read_only_cross_time_retrieval_and_retire_needs_confirmation(self):
        mem, _ = self.make_mem()
        mem.add_project("proj9")
        mem.front.write_context("proj9", "# 项目信息\n\n- 项目使用 SQLite 存储\n")
        early = mem.add_event("决定", "早期记录：项目决定使用 SQLite 存储", ts=100.0,
                              project="proj9", session="s")
        mid = mem.add_event("结果", "中期记录：SQLite 存储运行稳定", ts=200.0,
                            project="proj9", session="s")
        late = mem.add_event("变更", "晚期记录：项目不再使用 SQLite，改为 PostgreSQL", ts=300.0,
                             project="proj9", session="s")
        engine = mem.dreaming_engine(client=ScriptedClient([]))
        engine.reconcile("proj9", 1000.0)
        claim = mem.store.dream_claim_list(scope="proj9")[0]
        self.assertEqual(claim["text"], "项目使用 SQLite 存储")
        self.assertEqual(claim["status"], "human_confirmed")

        first_step = {
            "role": "assistant", "content": None,
            "tool_calls": [
                {"id": "c1", "type": "function", "function": {
                    "name": "list_events", "arguments": json.dumps(
                        {"after_ts": 99, "before_ts": 199})}},
                {"id": "c2", "type": "function", "function": {
                    "name": "list_events", "arguments": json.dumps(
                        {"after_ts": 200, "before_ts": 299})}},
                {"id": "c3", "type": "function", "function": {
                    "name": "list_events", "arguments": json.dumps(
                        {"after_ts": 300, "before_ts": 399})}},
                {"id": "c4", "type": "function", "function": {
                    "name": "expand", "arguments": json.dumps({"event_id": late})}},
                {"id": "c5", "type": "function", "function": {
                    "name": "read_project", "arguments": json.dumps({"file": "context.md"})}},
                {"id": "c6", "type": "function", "function": {
                    "name": "read_evidence", "arguments": json.dumps({"claim_id": claim["id"]})}},
            ],
        }
        client = ScriptedClient([
            first_step,
            [{"operation": "RETIRE", "claim_id": claim["id"], "base_version": 1,
              "evidence": [late], "reason": "晚期证据显示已迁移"}],
        ])
        result = mem.dreaming_engine(client=client).run_scope("proj9", "manual", now=1000.0)
        self.assertEqual(result["status"], "ok", result)
        self.assertEqual(result["model_calls"], 2)
        self.assertEqual(result["tool_calls"], 6)
        tool_messages = [m for m in client.messages[1] if m.get("role") == "tool"]
        self.assertEqual(len(tool_messages), 6)
        outputs = [m["content"] for m in tool_messages]
        self.assertIn("早期记录", outputs[0])
        self.assertNotIn("中期记录", outputs[0])
        self.assertIn("中期记录", outputs[1])
        self.assertNotIn("晚期记录", outputs[1])
        self.assertIn("晚期记录", outputs[2])
        self.assertIn("晚期记录", outputs[3])
        self.assertIn("项目使用 SQLite 存储", outputs[4])
        self.assertEqual(json.loads(outputs[5])["claim_id"], claim["id"])

        # RETIRE is only a proposal: Markdown is untouched until confirmation.
        context_path = self.project_file("proj9", "context.md")
        before = context_path.read_text(encoding="utf-8")
        self.assertIn("- 项目使用 SQLite 存储", before)
        proposed = mem.store.dream_claim_get(claim["id"])
        self.assertEqual(proposed["status"], "proposed")
        changes = mem.store.dream_changes_claim(claim["id"])
        self.assertEqual(len(changes), 1)
        self.assertEqual(changes[0]["operation"], "RETIRE")
        self.assertEqual(changes[0]["status"], "pending_confirmation")
        self.assertEqual(context_path.read_text(encoding="utf-8"), before)

        confirmed = engine.confirm_claim(claim["id"], now=1010.0)
        self.assertEqual(confirmed["status"], "detached")
        self.assertNotIn("- 项目使用 SQLite 存储", context_path.read_text(encoding="utf-8"))
        self.assertEqual(mem.store.dream_change_get(changes[0]["id"])["status"], "applied")

    # ------------------------------------------------------------------ T13

    def test_t13_model_timeout_does_not_write_or_advance_cursor(self):
        mem, _ = self.make_mem()
        eid = mem.add_event("决定", "用户偏好本地运行模型", ts=1000.0, session="s")
        before = self.prefs.read_text(encoding="utf-8") if self.prefs.exists() else ""
        client = ScriptedClient([TimeoutError("model timed out")])
        result = mem.dreaming_engine(client=client).run_scope("*", "manual", now=1000.0)
        self.assertEqual(result["status"], "error")
        self.assertEqual(mem.store.dream_progress_get("*")["cursor"], 0)
        self.assertEqual(self.prefs.read_text(encoding="utf-8") if self.prefs.exists() else "", before)
        run = mem.store.dream_run_get(result["run_id"])
        self.assertEqual(run["status"], "error")
        self.assertIn("timed out", run["error"])
        self.assertEqual(mem.store.dream_claim_list(scope="*"), [])
        self.assertEqual(mem.store.dream_events(project="*")[0]["id"], eid)

    def test_t13_forged_or_out_of_scope_reference_rejected(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        mem.add_project("beta")
        mem.front.write_context("alpha", "# 信息\n\n- alpha 已有事实\n")
        engine = mem.dreaming_engine(client=ScriptedClient([]))
        engine.reconcile("alpha", 999.0)
        claim = mem.store.dream_claim_list(scope="alpha")[0]
        a = mem.add_event("决定", "alpha 事件", ts=1000.0, project="alpha", session="s")
        b = mem.add_event("决定", "beta 事件", ts=1001.0, project="beta", session="s")
        forged_batch = [
            {"operation": "ADD", "file": "context.md", "section": "facts",
             "text": "伪造证据写入", "evidence": [b], "reason": "伪造"},
        ]
        client = ScriptedClient([forged_batch, forged_batch])
        result = mem.dreaming_engine(client=client).run_scope("alpha", "manual", now=1001.0)
        self.assertEqual(result["status"], "error")
        self.assertIn("forged", result["error"])
        self.assertEqual(mem.store.dream_progress_get("alpha")["cursor"], 0)
        self.assertEqual(len(mem.store.dream_claim_list(scope="alpha")), 1)
        context_text = self.project_file("alpha", "context.md").read_text(encoding="utf-8")
        self.assertIn("- alpha 已有事实", context_text)
        self.assertNotIn("伪造证据写入", context_text)
        # A forged claim id / stale base_version is rejected too.
        engine.reconcile("alpha", 1001.0)
        mem.add_event("决定", "alpha 第二条", ts=1002.0, project="alpha", session="s")
        stale_batch = [
            {"operation": "REFINE", "claim_id": claim["id"], "base_version": 99,
             "text": "篡改内容", "evidence": [a], "reason": "过期版本"},
        ]
        stale = ScriptedClient([stale_batch, stale_batch])
        result2 = mem.dreaming_engine(client=stale).run_scope("alpha", "manual", now=1002.0)
        self.assertEqual(result2["status"], "error")
        self.assertIn("stale", result2["error"])
        self.assertEqual(mem.store.dream_claim_get(claim["id"])["version"], 1)

    def test_t13_tool_failure_does_not_write_or_advance_cursor(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        mem.add_project("beta")
        self.prefs.parent.mkdir(parents=True, exist_ok=True)
        self.prefs.write_text("# 偏好\n\n- 全局偏好样例\n", encoding="utf-8")
        mem.front.write_context("beta", "# beta\n\n- beta 上下文样例\n")
        mem.front.write_context("alpha", "# alpha\n\n- alpha 上下文样例\n")
        a = mem.add_event("决定", "alpha 事件", ts=1000.0, project="alpha", session="s")
        b = mem.add_event("决定", "beta 事件", ts=1001.0, project="beta", session="s")

        # 1. Cross-scope read-only reference succeeds with outside_scope/reference_only tags.
        client_ref = ScriptedClient([
            tool_call("expand", {"event_id": b}, "call_expand_b"),
            tool_call("read_project", {"project": "global"}, "call_read_global"),
            tool_call("read_project", {"project": "beta"}, "call_read_beta"),
            [{"operation": "ADD", "file": "context.md", "section": "facts",
              "text": "alpha 事实", "evidence": [a], "reason": "参考外部后仅引用本 scope 证据"}],
        ])
        result = mem.dreaming_engine(client=client_ref).run_scope("alpha", "manual", now=1002.0)
        self.assertEqual(result["status"], "ok", result)
        tool_msgs = {m["tool_call_id"]: json.loads(m["content"])
                     for m in client_ref.messages[-1] if m.get("role") == "tool"}
        self.assertTrue(tool_msgs["call_expand_b"]["outside_scope"])
        self.assertTrue(tool_msgs["call_expand_b"]["reference_only"])
        self.assertEqual(tool_msgs["call_read_global"]["file"], "user-preferences.md")
        self.assertTrue(tool_msgs["call_read_global"]["outside_scope"])
        self.assertTrue(tool_msgs["call_read_beta"]["outside_scope"])
        self.assertTrue(tool_msgs["call_read_beta"]["reference_only"])

        # 2. Citing an out-of-scope event as evidence is still rejected.
        mem.add_event("决定", "alpha 事件二", ts=1003.0, project="alpha", session="s")
        forge_batch = [{"operation": "ADD", "file": "context.md", "section": "facts",
                        "text": "越界引用", "evidence": [b], "reason": "不应通过"}]
        client_forge = ScriptedClient([forge_batch, forge_batch])
        result_forge = mem.dreaming_engine(client=client_forge).run_scope("alpha", "manual", now=1003.0)
        self.assertEqual(result_forge["status"], "error")
        self.assertIn("forged or outside scope", result_forge["error"])

        # 3. Global scope read_project accepts "global" (in_scope) and another project (reference_only).
        g1 = mem.add_event("决定", "全局事件", ts=1004.0, session="s")
        client_global = ScriptedClient([
            tool_call("read_project", {"project": "global"}, "call_g_self"),
            tool_call("read_project", {"project": "alpha"}, "call_g_alpha"),
            [],
        ])
        result_global = mem.dreaming_engine(client=client_global).run_scope("*", "manual", now=1004.0)
        self.assertEqual(result_global["status"], "ok", result_global)
        g_msgs = {m["tool_call_id"]: json.loads(m["content"])
                  for m in client_global.messages[-1] if m.get("role") == "tool"}
        self.assertTrue(g_msgs["call_g_self"]["in_scope"])
        self.assertNotIn("outside_scope", g_msgs["call_g_self"])
        self.assertFalse(g_msgs["call_g_alpha"]["in_scope"])
        self.assertTrue(g_msgs["call_g_alpha"]["outside_scope"])
        self.assertTrue(g_msgs["call_g_alpha"]["reference_only"])

        # 4. Recoverable tool input error returns {"error": ...} instead of aborting the run.
        client_err = ScriptedClient([
            tool_call("read_project", {"project": "nonexistent"}, "call_missing"),
            [],
        ])
        result_err = mem.dreaming_engine(client=client_err).run_scope("alpha", "manual", now=1005.0)
        self.assertEqual(result_err["status"], "ok", result_err)
        err_msg = next(json.loads(m["content"]) for m in client_err.messages[-1]
                       if m.get("role") == "tool" and m.get("tool_call_id") == "call_missing")
        self.assertIn("unknown project", err_msg["error"])

        # 5. Unknown tool still aborts safely and preserves the assistant tool call in conversation.
        mem.add_event("决定", "alpha 事件三", ts=1006.0, project="alpha", session="s")
        cursor_before = mem.store.dream_progress_get("alpha")["cursor"]
        client2 = ScriptedClient([tool_call("write_memory", {"text": "x"}, "call_unknown")])
        result2 = mem.dreaming_engine(client=client2).run_scope("alpha", "manual", now=1006.0)
        self.assertEqual(result2["status"], "error")
        self.assertIn("unknown dreaming tool", result2["error"])
        self.assertEqual(mem.store.dream_progress_get("alpha")["cursor"], cursor_before)
        run_row = mem.store.dream_run_get(result2["run_id"])
        conv = (run_row.get("detail") or {}).get("conversation") or []
        self.assertTrue(any(
            m.get("role") == "assistant"
            and any(tc.get("name") == "write_memory" for tc in (m.get("tool_calls") or []))
            for m in conv
        ))

    def test_t13_overlong_write_rejected_without_truncation(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        a = mem.add_event("决定", "alpha 需要长摘要测试", ts=1000.0, project="alpha", session="s")
        too_long = "超长摘要" * 100
        client = ScriptedClient([[
            {"operation": "ADD", "file": "summary.md", "section": "summary",
             "text": too_long, "evidence": [a], "reason": "超长"},
        ]])
        result = mem.dreaming_engine(client=client).run_scope("alpha", "manual", now=1000.0)
        self.assertEqual(result["status"], "error")
        self.assertEqual(mem.store.dream_progress_get("alpha")["cursor"], 0)
        self.assertEqual(mem.store.dream_claim_list(scope="alpha"), [])
        self.assertNotIn("超长摘要", self.project_file("alpha", "summary.md").read_text(encoding="utf-8"))
        # Oversized context is also rejected at write validation, never truncated.
        mem.add_event("决定", "alpha 需要超长上下文测试", ts=1001.0, project="alpha", session="s")
        huge = "上下文" * 200_001
        client2 = ScriptedClient([[
            {"operation": "ADD", "file": "context.md", "section": "context",
             "text": huge, "evidence": [a], "reason": "超长上下文"},
        ]])
        result2 = mem.dreaming_engine(client=client2).run_scope("alpha", "manual", now=1001.0)
        self.assertEqual(result2["status"], "error")
        self.assertEqual(mem.store.dream_progress_get("alpha")["cursor"], 0)
        self.assertEqual(self.project_file("alpha", "context.md").read_text(encoding="utf-8"), "")

    def test_t13_write_conflict_keeps_cursor_and_external_edit(self):
        mem, _ = self.make_mem()
        self.prefs.parent.mkdir(parents=True, exist_ok=True)
        self.prefs.write_text("- 原始条目\n", encoding="utf-8")
        engine = mem.dreaming_engine(client=ScriptedClient([]))
        engine.reconcile("*", 1000.0)
        claim = mem.store.dream_claim_list(scope="*")[0]
        eid = mem.add_event("决定", "纠正：改为新条目", ts=1001.0, session="s")

        def edit_during_model(messages, tools):
            self.prefs.write_text("- 手工编辑的新条目\n", encoding="utf-8")
            return {"role": "assistant", "content": json.dumps({"intents": [{
                "operation": "REFINE", "claim_id": claim["id"], "base_version": 1,
                "text": "模型想写的条目", "evidence": [eid], "reason": "冲突",
            }]}, ensure_ascii=False)}

        result = mem.dreaming_engine(client=ScriptedClient([edit_during_model])).run_scope(
            "*", "manual", now=1001.0)
        self.assertEqual(result["status"], "error")
        self.assertIn("cannot be modified", result["error"])
        self.assertEqual(mem.store.dream_progress_get("*")["cursor"], 0)
        self.assertEqual(self.prefs.read_text(encoding="utf-8"), "- 手工编辑的新条目\n")
        old = mem.store.dream_claim_get(claim["id"])
        self.assertEqual(old["status"], "detached")
        new = [c for c in mem.store.dream_claim_list(scope="*")
               if c["text"] == "手工编辑的新条目"]
        self.assertEqual(len(new), 1)
        self.assertEqual(new[0]["status"], "human_confirmed")

    def test_t13_batch_is_atomic_and_rejects_repeated_claim_target(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        context = self.project_file("alpha", "context.md")
        a = mem.add_event("决定", "alpha 第一条事实", ts=1000.0, project="alpha", session="s")
        b = mem.add_event("决定", "alpha 第二条事实", ts=1001.0, project="alpha", session="s")
        huge = "上下文" * 200_001
        failing = ScriptedClient([[
            {"operation": "ADD", "file": "context.md", "section": "context",
             "text": "应被回滚的条目", "evidence": [a], "reason": "ok"},
            {"operation": "ADD", "file": "context.md", "section": "context",
             "text": huge, "evidence": [b], "reason": "超长"},
        ]])
        result = mem.dreaming_engine(client=failing).run_scope("alpha", "manual", now=1001.0)
        self.assertEqual(result["status"], "error")
        self.assertEqual(mem.store.dream_progress_get("alpha")["cursor"], 0)
        self.assertEqual(mem.store.dream_claim_list(scope="alpha"), [])
        self.assertEqual(context.read_text(encoding="utf-8"), "")

        adding = ScriptedClient([[
            {"operation": "ADD", "file": "context.md", "section": "context",
             "text": "第一条事实", "evidence": [a, b], "reason": "ok"},
        ]])
        first = mem.dreaming_engine(client=adding).run_scope("alpha", "manual", now=1002.0)
        self.assertEqual(first["status"], "ok", first)
        cursor_after_first = mem.store.dream_progress_get("alpha")["cursor"]
        claim = mem.store.dream_claim_list(scope="alpha")[0]

        c = mem.add_event("决定", "alpha 再次补充", ts=1003.0, project="alpha", session="s")
        repeated_batch = [
            {"operation": "REFINE", "claim_id": claim["id"], "base_version": 1,
             "text": "第一次修改", "evidence": [c], "reason": "x"},
            {"operation": "REFINE", "claim_id": claim["id"], "base_version": 1,
             "text": "第二次修改", "evidence": [c], "reason": "y"},
        ]
        repeated = ScriptedClient([repeated_batch, repeated_batch])
        second = mem.dreaming_engine(client=repeated).run_scope("alpha", "manual", now=1003.0)
        self.assertEqual(second["status"], "error")
        self.assertIn("more than once", second["error"])
        self.assertEqual(mem.store.dream_progress_get("alpha")["cursor"], cursor_after_first)
        self.assertEqual(context.read_text(encoding="utf-8"), "- 第一条事实\n")
        self.assertEqual(mem.store.dream_claim_get(claim["id"])["version"], 1)

    # ------------------------------------------------------------------ T16

    def test_t16_old_database_upgrade_and_disabled_or_unconfigured_dreaming(self):
        legacy_db = self.root / "legacy.db"
        legacy_front = self.root / "legacy-front"
        store = __import__("eventmem_core.store", fromlist=["Store"]).Store(str(legacy_db))
        eid = store.add_event("决定", "旧库事件仍然可读", ts=100.0)
        store.close()
        conn = sqlite3.connect(str(legacy_db))
        for name, in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'dream_%'"):
            conn.execute(f'DROP TRIGGER "{name}"')
        for table, in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'dream_%'").fetchall():
            conn.execute(f'DROP TABLE "{table}"')
        conn.execute("ALTER TABLE events DROP COLUMN viewpoint")
        conn.execute("UPDATE meta SET value = '12' WHERE key = 'schema_version'")
        conn.commit()
        conn.close()

        # Upgrade old library with Dreaming disabled: legacy row/read/write/recall work.
        mem, settings = self.make_mem(
            DreamingPolicy(enabled=False),
            db=legacy_db, front=legacy_front)
        self.assertEqual(SCHEMA_VERSION, 17)
        conn = sqlite3.connect(str(legacy_db))
        self.assertEqual(conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()[0], str(SCHEMA_VERSION))
        self.assertIn("viewpoint", [r[1] for r in conn.execute("PRAGMA table_info(events)")])
        for table in ("dream_runs", "dream_progress", "dream_claims", "dream_versions",
                      "dream_evidence", "dream_changes"):
            self.assertIsNotNone(conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone())
        conn.close()
        self.assertEqual(mem.store.dream_event_viewpoint(eid), "unknown")
        from eventmem_core.settings import RecallPolicy
        fts_pol = RecallPolicy(rrf_fts_weight=0.3)
        self.assertIn("旧库事件仍然可读", mem.recall("旧库事件", policy=fts_pol))
        new_eid = mem.add_event("结果", "升级后新写入仍正常", ts=200.0)
        self.assertIn("升级后新写入仍正常", mem.recall("升级后", policy=fts_pol))
        mem.front.write_user("# 偏好\n\n- 升级后偏好仍可写\n")
        self.assertIn("升级后偏好仍可写", mem.front.system_prompt_block())
        client = ScriptedClient([[]])
        disabled = mem.dreaming_engine(client=client).maybe_run(now=10**9)
        self.assertEqual(disabled.get("skipped"), "disabled")
        self.assertEqual(mem.store.dream_runs(), [])
        self.assertEqual(mem.store.dream_progress_get("*")["cursor"], 0)

        # Dreaming enabled but no model configured: quietly skipped, normal paths intact.
        unconfigured = DreamingPolicy(enabled=True)
        mem2, _ = self.make_mem(unconfigured, db=legacy_db, front=legacy_front)
        mem2.add_event("决定", "无模型时继续写入事件", ts=300.0)
        result = mem2.dreaming_engine().maybe_run(now=10**9)
        self.assertEqual(result.get("skipped"), "llm-unavailable")
        self.assertEqual(mem2.store.dream_runs(), [])
        self.assertEqual(mem2.store.dream_progress_get("*")["cursor"], 0)
        self.assertIn("无模型时继续写入事件", mem2.recall("无模型"))
        self.assertIn("升级后偏好仍可写", mem2.front.system_prompt_block())
        self.assertIsNotNone(new_eid)

    def test_incremental_prompt_uses_clean_markdown_user_message(self):
        mem, _ = self.make_mem(DreamingPolicy(enabled=True))
        mem.add_project("alpha")
        mem.add_event("决定", "所有脚本使用 LF 换行", project="alpha", ts=1700000000.0)
        client = ScriptedClient([[]])
        res = mem.dreaming_engine(client=client).run_scope("alpha", "manual", now=1700000100.0)
        self.assertEqual(res["status"], "ok", res)
        sys_msg = client.messages[0][0]["content"]
        usr_msg = client.messages[0][1]["content"]
        self.assertIn("Front memory admission standard", sys_msg)
        self.assertNotIn("Unprocessed changes:", sys_msg)
        self.assertNotIn("Active/candidate claims:", sys_msg)
        self.assertIn("## Current Claims", usr_msg)
        self.assertIn("## Unprocessed Changes", usr_msg)
        self.assertIn("所有脚本使用 LF 换行", usr_msg)
        self.assertNotIn("1700000000", usr_msg)

    def test_incremental_add_reuses_existing_heading_and_rejects_bogus_section(self):
        mem, _ = self.make_mem(DreamingPolicy(enabled=True))
        mem.add_project("alpha")
        mem.front.write_context("alpha", "# 项目基本信息\n\n- 旧条目\n")
        e1 = mem.add_event("决定", "所有交付保留源文件", project="alpha", ts=1700000000.0)
        client = ScriptedClient([[{
            "operation": "ADD", "file": "context.md", "section": "项目基本信息",
            "text": "交付时同时保留源文件", "evidence": [e1], "reason": "复用现有标题",
        }]])
        res = mem.dreaming_engine(client=client).run_scope("alpha", "manual", now=1700000100.0)
        self.assertEqual(res["status"], "ok", res)
        text = self.project_file("alpha", "context.md").read_text(encoding="utf-8")
        self.assertIn("# 项目基本信息\n\n- 旧条目\n- 交付时同时保留源文件", text)
        self.assertNotIn("## context", text)

        e2 = mem.add_event("决定", "另一条事件", project="alpha", ts=1700000200.0)
        bad = ScriptedClient([[{
            "operation": "ADD", "file": "context.md", "section": "完全不存在",
            "text": "非法条目", "evidence": [e2], "reason": "bad",
        }]])
        bad_res = mem.dreaming_engine(client=bad).run_scope("alpha", "manual", now=1700000300.0)
        self.assertNotEqual(bad_res["status"], "ok")

    def test_forget_with_front_disabled_scrubs_changelog_and_evidence(self):
        mem, _ = self.make_mem(DreamingPolicy(enabled=False))
        mem.add_project("alpha")
        secret_text = "UNIQUE_FORGET_SECRET_TEXT_991"
        secret_cue = "UNIQUE_FORGET_USER_CUE_991"
        eid = mem.add_event("决定", secret_text, project="alpha", user_cue=secret_cue)
        mem.store._db.execute(
            "INSERT INTO dream_evidence(claim_id, claim_version, event_id, run_id, ts, relation) "
            "VALUES('c_orphan', 1, ?, NULL, 1700000000.0, 'support')",
            (eid,),
        )
        mem.store._db.commit()
        self.assertFalse(mem.forget(eid + 9999))
        self.assertTrue(mem.forget(eid))
        self.assertFalse(mem.forget(eid))
        ev_left = mem.store._db.execute(
            "SELECT count(*) FROM dream_evidence WHERE event_id = ?", (eid,)
        ).fetchone()[0]
        self.assertEqual(ev_left, 0)
        logs = mem.store._db.execute(
            "SELECT payload FROM dream_change_log WHERE event_id = ?", (eid,)
        ).fetchall()
        self.assertTrue(logs)
        for row in logs:
            self.assertNotIn(secret_text, str(row[0]))
            self.assertNotIn(secret_cue, str(row[0]))

    def test_dream_events_au_fires_on_user_cue_and_refreshes_old_v17_db(self):
        mem, _ = self.make_mem(DreamingPolicy(enabled=False))
        mem.add_project("alpha")
        eid = mem.add_event("决定", "initial text", project="alpha", user_cue="cue-1")
        before = mem.store._db.execute(
            "SELECT count(*) FROM dream_change_log WHERE event_id = ? AND kind = 'event_edit'",
            (eid,),
        ).fetchone()[0]
        mem.store.update_event(eid, user_cue="cue-2")
        after = mem.store._db.execute(
            "SELECT count(*) FROM dream_change_log WHERE event_id = ? AND kind = 'event_edit'",
            (eid,),
        ).fetchone()[0]
        self.assertEqual(after, before + 1)

        # Simulate an older v17 database whose dream_events_au lacked user_cue in UPDATE OF
        from eventmem_core.schema import ensure_schema
        with sqlite3.connect(mem.store.db_path) as conn:
            conn.execute("DROP TRIGGER IF EXISTS dream_events_au")
            conn.execute(
                "CREATE TRIGGER dream_events_au AFTER UPDATE OF text, kind, project_id, viewpoint ON events BEGIN "
                "INSERT INTO dream_change_log(ts, kind, event_id, project_id, payload) "
                "VALUES(0, 'event_edit', new.id, new.project_id, '{}'); END;"
            )
            conn.commit()
            ensure_schema(conn)
            sql = conn.execute(
                "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'dream_events_au'"
            ).fetchone()[0]
            self.assertIn("user_cue", sql.split("ON events", 1)[0])


    def test_v071_batch_thinking_blocks_and_max_tool_calls_zero(self):
        from dataclasses import replace
        from eventmem_core.dreaming import DreamingError
        mem, settings = self.make_mem(front=True)
        # M3: max_tool_calls=0 must raise instead of silently becoming 30
        pol = replace(settings.dreaming, llm=replace(settings.dreaming.llm, max_tool_calls=0))
        eng = mem.dreaming_engine()
        eng.policy = pol
        with self.assertRaises(DreamingError):
            eng._call_tools(
                [{"id": "c1", "name": "mem_recall", "arguments": "{}"}],
                "__user__", mem.new_recall_state(), {"tools": 0},
            )

    def test_edit_doc_context_confirm_reject_and_conflict(self):
        from eventmem_core.dreaming import DOC_SECTION, DreamConflictError
        mem, _settings = self.make_mem(front=True)
        mem.add_project("alpha")
        snap = mem.front.project_snapshot("alpha")
        mem.front.replace_project("alpha", context="## facts\n- old fact\n",
                                  expected_context=snap["context"])
        eid = mem.add_event("决定", "改用新架构 B", project="alpha")
        client = ScriptedClient([{"role": "assistant", "content": json.dumps({"intents": [{
            "operation": "EDIT_DOC",
            "file": "context.md",
            "content": "## facts\n- new architecture B\n",
            "evidence": [eid],
            "reason": "更新为新架构 B",
        }]}, ensure_ascii=False)}])
        res = dream_engine(mem, client=client).run_scope("alpha", "manual")
        self.assertEqual(res["status"], "ok", res)
        self.assertEqual(mem.front.project_snapshot("alpha")["context"], "## facts\n- new architecture B\n")
        claims = dream_engine(mem).list_claims(scope="alpha", statuses=["pending"])
        self.assertEqual(len(claims), 1)
        doc_claim = claims[0]
        self.assertEqual(doc_claim["section"], DOC_SECTION)
        self.assertTrue(doc_claim["doc_edit"])
        self.assertIn("-- old fact", doc_claim["diff"])
        self.assertIn("+- new architecture B", doc_claim["diff"])
        # Confirm keeps the updated document without rewriting
        confirmed = dream_engine(mem).confirm_claim(doc_claim["id"], version=doc_claim["version"])
        self.assertEqual(confirmed["status"], "human_confirmed")
        self.assertEqual(mem.front.project_snapshot("alpha")["context"], "## facts\n- new architecture B\n")
        # Second EDIT_DOC -> reject restores exact before_text
        eid2 = mem.add_event("决定", "改为架构 C", project="alpha")
        client2 = ScriptedClient([{"role": "assistant", "content": json.dumps({"intents": [{
            "operation": "EDIT_DOC",
            "file": "context.md",
            "content": "## facts\n- architecture C\n",
            "evidence": [eid2],
            "reason": "改为架构 C",
        }]}, ensure_ascii=False)}])
        res2 = dream_engine(mem, client=client2).run_scope("alpha", "manual")
        self.assertEqual(res2["status"], "ok", res2)
        c2 = dream_engine(mem).list_claims(scope="alpha", statuses=["pending"])[0]
        rejected = dream_engine(mem).reject_claim(c2["id"], version=c2["version"], reason="不需要")
        self.assertEqual(rejected["status"], "rejected")
        self.assertEqual(mem.front.project_snapshot("alpha")["context"], "## facts\n- new architecture B\n")
        # Third EDIT_DOC -> external edit causes conflict on reject
        eid3 = mem.add_event("决定", "改为架构 D", project="alpha")
        client3 = ScriptedClient([{"role": "assistant", "content": json.dumps({"intents": [{
            "operation": "EDIT_DOC",
            "file": "context.md",
            "content": "## facts\n- architecture D\n",
            "evidence": [eid3],
            "reason": "改为架构 D",
        }]}, ensure_ascii=False)}])
        res3 = dream_engine(mem, client=client3).run_scope("alpha", "manual")
        self.assertEqual(res3["status"], "ok", res3)
        c3 = dream_engine(mem).list_claims(scope="alpha", statuses=["pending"])[0]
        mem.front.replace_project("alpha", context="## facts\n- hand edited\n",
                                 expected_context="## facts\n- architecture D\n")
        with self.assertRaises(DreamConflictError):
            dream_engine(mem).reject_claim(c3["id"], version=c3["version"])
        self.assertEqual(mem.front.project_snapshot("alpha")["context"], "## facts\n- hand edited\n")

    def test_edit_doc_collapse_pending_and_noop(self):
        mem, _settings = self.make_mem(front=True)
        mem.add_project("alpha")
        snap = mem.front.project_snapshot("alpha")
        mem.front.replace_project("alpha", context="## facts\n- base\n",
                                  expected_context=snap["context"])
        eid1 = mem.add_event("决定", "第一步", project="alpha")
        client1 = ScriptedClient([{"role": "assistant", "content": json.dumps({"intents": [{
            "operation": "EDIT_DOC", "file": "context.md",
            "content": "## facts\n- step 1\n", "evidence": [eid1], "reason": "第一步",
        }]}, ensure_ascii=False)}])
        self.assertEqual(dream_engine(mem, client=client1).run_scope("alpha", "manual")["status"], "ok")
        eid2 = mem.add_event("决定", "第二步", project="alpha")
        client2 = ScriptedClient([{"role": "assistant", "content": json.dumps({"intents": [{
            "operation": "EDIT_DOC", "file": "context.md",
            "content": "## facts\n- step 2\n", "evidence": [eid2], "reason": "第二步",
        }]}, ensure_ascii=False)}])
        self.assertEqual(dream_engine(mem, client=client2).run_scope("alpha", "manual")["status"], "ok")
        pending = dream_engine(mem).list_claims(scope="alpha", statuses=["pending"])
        self.assertEqual(len(pending), 1)
        self.assertIn("-- base", pending[0]["diff"])
        self.assertIn("+- step 2", pending[0]["diff"])
        # Reject rolls back to original base
        dream_engine(mem).reject_claim(pending[0]["id"], version=pending[0]["version"])
        self.assertEqual(mem.front.project_snapshot("alpha")["context"], "## facts\n- base\n")
        # No-op EDIT_DOC produces zero claims
        eid3 = mem.add_event("结果", "无变化", project="alpha")
        client3 = ScriptedClient([{"role": "assistant", "content": json.dumps({"intents": [{
            "operation": "EDIT_DOC", "file": "context.md",
            "content": "## facts\n- base\n", "evidence": [eid3], "reason": "noop",
        }]}, ensure_ascii=False)}])
        res3 = dream_engine(mem, client=client3).run_scope("alpha", "manual")
        self.assertEqual(res3["status"], "ok")
        self.assertEqual(res3["applied"], 0)
        self.assertEqual(dream_engine(mem).list_claims(scope="alpha", statuses=["pending"]), [])

    def test_edit_doc_user_preferences_guard_and_forget(self):
        mem, _settings = self.make_mem(front=True)
        mem.front.replace_user("- 默认用中文\n", mem.front.user_snapshot()["text"])
        mem.dreaming_engine().reconcile("*", 1000)
        eid = mem.add_event("结果", "这次聊天提到了英文")
        client = ScriptedClient([{"role": "assistant", "content": json.dumps({"intents": [{
            "operation": "EDIT_DOC", "file": "user-preferences.md",
            "content": "- 默认用英文\n", "evidence": [eid], "reason": "改为英文",
        }]}, ensure_ascii=False)}])
        res = dream_engine(mem, client=client).run_scope("*", "manual")
        self.assertEqual(res["status"], "ok")
        # Must stay candidate without touching disk
        self.assertEqual(mem.front.user_snapshot()["text"], "- 默认用中文\n")
        cands = dream_engine(mem).list_claims(scope="*", statuses=["candidate"])
        self.assertEqual(len(cands), 1)
        # Reject discards candidate without touching disk
        dream_engine(mem).reject_claim(cands[0]["id"], version=cands[0]["version"])
        self.assertEqual(mem.front.user_snapshot()["text"], "- 默认用中文\n")
        # Promote another candidate via confirm
        eid2 = mem.add_event("结果", "用户提到偏好日语")
        client2 = ScriptedClient([{"role": "assistant", "content": json.dumps({"intents": [{
            "operation": "EDIT_DOC", "file": "user-preferences.md",
            "content": "- 默认用日语\n", "evidence": [eid2], "reason": "改为日语",
        }]}, ensure_ascii=False)}])
        dream_engine(mem, client=client2).run_scope("*", "manual")
        c2 = dream_engine(mem).list_claims(scope="*", statuses=["candidate"])[0]
        dream_engine(mem).confirm_claim(c2["id"], version=c2["version"])
        self.assertEqual(mem.front.user_snapshot()["text"], "- 默认用日语\n")
        # forget_event on an event cited by a DOC_SECTION claim succeeds cleanly
        self.assertTrue(mem.forget(eid2))

    def test_due_trigger_high_signal_and_prompt_budget(self):
        mem, _settings = self.make_mem(front=True)
        import time
        now = time.time() + 7200.0
        mem.add_project("cold")
        mem.add_project("warm")
        # Cold project (< 300 chars) triggers idle on routine 结果
        mem.add_event("结果", "初始化记录", project="cold")
        eng = dream_engine(mem)
        due_cold = eng.due_trigger("cold", now=now)
        self.assertIsNotNone(due_cold)
        self.assertEqual(due_cold["trigger"], "idle")
        # Saturated project (>= 300 chars) does NOT trigger idle on routine 结果 or keyword "不要"
        big_text = "## context\n" + ("- 稳定事实内容填充段落\n" * 30)
        mem.front.replace_project("warm", context=big_text,
                                  expected_context=mem.front.project_snapshot("warm")["context"])
        mem.add_event("结果", "不要把这个当成抢跑信号，也不是正式决定", project="warm")
        self.assertIsNone(eng.due_trigger("warm", now=now))
        # High-signal 决定 triggers change_factor shortening (24h * 0.7 = 16.8h), NOT immediate min_sec
        mem.add_event("决定", "统一报告模板为十段", project="warm")
        self.assertIsNone(eng.due_trigger("warm", now=now))
        # High-signal 教训 pulls effective wait down to min_sec (60m)
        mem.add_event("教训", "不要跳过校准步骤", project="warm")
        due_warm = eng.due_trigger("warm", now=now)
        self.assertIsNotNone(due_warm)
        self.assertEqual(due_warm["trigger"], "idle")
        # Prompt renders ## Current Documents and STRICT REPLACEMENT MODE when near capacity
        full_text = "- 规则条目\n" * 400
        rendered = eng._render_incremental_user(
            "warm", [], [], documents={"context.md": full_text})
        self.assertIn("## Current Documents", rendered)
        self.assertIn("STRICT REPLACEMENT MODE", rendered)

    def test_instant_range_fixed_and_scheduled_modes(self):
        import datetime, time
        from eventmem_core.dreaming import DreamingEngine
        from eventmem_core.settings import apply as apply_settings, DreamingPolicy

        # Range mode: change_factor & count_decay_factor
        mem, settings = self.make_mem(front=True)
        mem.add_project("proj")
        big_text = "## context\n" + ("- 稳定事实内容填充段落\n" * 30)
        mem.front.replace_project("proj", context=big_text,
                                  expected_context=mem.front.project_snapshot("proj")["context"])
        mem.settings = apply_settings(settings, {
            "dreaming": {
                "enabled": True,
                "schedule_mode": "instant",
                "instant_mode": "range",
                "idle_minutes": 60,
                "max_wait_hours": 10,
                "change_factor": 0.5,
                "count_decay_start": 2,
                "count_decay_factor": 0.5,
                "events_threshold": 30,
            }
        })
        mem.add_event("变更", "切换构建脚本", project="proj")
        mem.add_event("结果", "步骤2", project="proj")
        mem.add_event("结果", "步骤3", project="proj")
        # 10h * 0.5 (change) * 0.5^(3-2) = 2.5h
        eng = dream_engine(mem)
        changes = mem.store.dream_changes_since("proj", 0, limit=100)
        wait_sec, meta = eng._compute_instant_wait("proj", changes)
        self.assertTrue(meta["has_change"])
        self.assertFalse(meta["has_lesson"])
        self.assertAlmostEqual(wait_sec, 2.5 * 3600.0, places=1)
        # Fixed mode
        mem.settings = apply_settings(settings, {
            "dreaming": {
                "enabled": True,
                "schedule_mode": "instant",
                "instant_mode": "fixed",
                "idle_minutes": 30,
                "events_threshold": 30,
            }
        })
        eng_fixed = dream_engine(mem)
        self.assertIsNone(eng_fixed.due_trigger("proj", now=time.time() + 600.0))
        due_fixed = eng_fixed.due_trigger("proj", now=time.time() + 2000.0)
        self.assertIsNotNone(due_fixed)
        self.assertEqual(due_fixed["trigger"], "fixed")

        # Scheduled slot helper with include/exclude overrides
        # 2026-12-28 is a Monday (weekday=0)
        mon_before = datetime.datetime(2026, 12, 28, 3, 29).timestamp()
        mon_due = datetime.datetime(2026, 12, 28, 3, 30).timestamp()
        tue_due = datetime.datetime(2026, 12, 29, 3, 30).timestamp()
        self.assertIsNone(DreamingEngine.is_scheduled_slot_due(
            mon_before, (0,), "03:30", (), (), ""))
        self.assertEqual(DreamingEngine.is_scheduled_slot_due(
            mon_due, (0,), "03:30", (), (), ""), "2026-12-28 03:30")
        self.assertIsNone(DreamingEngine.is_scheduled_slot_due(
            mon_due, (0,), "03:30", (), (), "2026-12-28 03:30"))
        self.assertIsNone(DreamingEngine.is_scheduled_slot_due(
            mon_due, (0,), "03:30", (), ("2026-12-28",), ""))
        self.assertIsNone(DreamingEngine.is_scheduled_slot_due(
            tue_due, (0,), "03:30", (), (), ""))
        self.assertEqual(DreamingEngine.is_scheduled_slot_due(
            tue_due, (0,), "03:30", ("2026-12-29",), (), ""), "2026-12-29 03:30")

if __name__ == "__main__":
    unittest.main(verbosity=2)
