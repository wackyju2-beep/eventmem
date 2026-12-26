#!/usr/bin/env python3
"""v0.7.0 M3 hardening: forget consistency, crash recovery, privacy and deep rollback."""

from __future__ import annotations

import dataclasses
import hashlib
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "core"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from eventmem_core.core import EventMem
from eventmem_core.daemon import Daemon, make_server
from eventmem_core.deep_dreaming import deep_engine
from eventmem_core.settings import CoreSettings, DreamingLLM, DreamingPolicy

from test_dreaming_m1 import FakeEncoder, ScriptedClient, policy  # noqa: E402
from test_dreaming_m2 import DeepFakeClient, policy as policy2  # noqa: E402

TOKEN = "dreaming-m3-token"


def _write_lf(path: Path, text: str) -> None:
    """Write Markdown fixtures with LF even on Windows (Path.write_text translates newlines)."""
    with path.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)


class DreamingM3Tests(unittest.TestCase):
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

    def context_path(self, project):
        return self.front / "projects" / project / "context.md"

    def claims_by_text(self, mem, project, file="context.md"):
        return {c["text"]: c for c in mem.store.dream_claim_list(
            scope=project, file=file)}

    def seed_claims(self, mem, project, texts, ts=1000.0):
        events, intents = [], []
        for i, text in enumerate(texts):
            eid = mem.add_event("决定", f"记录事实：{text}", ts=ts + i, project=project)
            events.append(eid)
            intents.append({"operation": "ADD", "file": "context.md", "section": "facts",
                            "text": text, "evidence": [eid], "reason": "seed"})
        result = mem.dreaming_engine(client=ScriptedClient([intents])).run_scope(
            project, "manual", now=ts + len(texts) + 1)
        self.assertEqual(result["status"], "ok", result)
        by_text = self.claims_by_text(mem, project)
        return events, [by_text[text] for text in texts]

    # ------------------------------------------------------------------ T10

    def test_t10_forget_removes_derived_markdown_and_scrubs_dream_artifacts(self):
        mem, _ = self.make_mem()
        eid = mem.add_event("决定", "秘密项目代号为蓝鲸", ts=1000.0)
        client = ScriptedClient([[
            {"operation": "ADD", "file": "user-preferences.md", "section": "preferences",
             "text": "用户偏好蓝鲸方案", "evidence": [eid], "reason": "明确偏好"},
        ]])
        result = mem.dreaming_engine(client=client).run_scope("*", "manual", now=1000.0)
        self.assertEqual(result["status"], "ok", result)
        self.assertIn("蓝鲸", self.prefs.read_text(encoding="utf-8"))

        self.assertTrue(mem.forget(eid))
        raw = self.prefs.read_text(encoding="utf-8")
        self.assertNotIn("蓝鲸", raw)
        self.assertEqual(mem.store.dream_claim_list(scope="*"), [])
        self.assertEqual(mem.store.dream_evidence_event(eid), [])
        db = mem.store._db
        for table in ("dream_claims", "dream_versions", "dream_evidence", "dream_changes",
                      "dream_runs", "dream_change_log", "dream_write_intents"):
            for row in db.execute(f"SELECT * FROM {table}").fetchall():
                blob = " ".join(str(x) for x in row)
                self.assertNotIn("蓝鲸", blob, f"{table}: {blob}")

    def test_t10_claim_with_other_evidence_survives_one_forget(self):
        mem, _ = self.make_mem()
        e1 = mem.add_event("决定", "以后都在本地运行模型", ts=1000.0)
        e2 = mem.add_event("决定", "再次确认本地运行模型", ts=1001.0)
        client = ScriptedClient([[
            {"operation": "ADD", "file": "user-preferences.md", "section": "preferences",
             "text": "用户偏好本地运行模型", "evidence": [e1, e2], "reason": "明确长期偏好"},
        ]])
        mem.dreaming_engine(client=client).run_scope("*", "manual", now=1000.0)
        claim = mem.store.dream_claim_list(scope="*")[0]
        self.assertTrue(mem.forget(e1))
        self.assertIn("- 用户偏好本地运行模型\n", self.prefs.read_text(encoding="utf-8"))
        self.assertIsNotNone(mem.store.dream_claim_get(claim["id"]))
        self.assertEqual([r["event_id"] for r in
                          mem.store.dream_evidence_claim(claim["id"])], [e2])

    def test_t10_forget_project_context_item(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        ids, _claims = self.seed_claims(mem, "alpha", ["唯一事实"])
        self.assertIn("- 唯一事实", self.context_path("alpha").read_text(encoding="utf-8"))
        self.assertTrue(mem.forget(ids[0]))
        self.assertNotIn("唯一事实", self.context_path("alpha").read_text(encoding="utf-8"))

    # ------------------------------------------------------------------ T13

    def _pending_intent(self, mem, *, scope="alpha", before="- 旧条目\n",
                        after="- 旧条目\n- 恢复条目\n", event_id=1):
        text = "恢复条目"
        ts = 1234.0
        plan = {"type": "ops", "ops": [
            {"op": "claim_insert", "fields": {
                "id": "clm_recover", "scope": scope, "project": scope,
                "file": "context.md", "section": "facts", "text": text,
                "text_sha": hashlib.sha256(text.encode()).hexdigest(),
                "status": "pending", "version": 1, "created_ts": ts,
                "updated_ts": ts, "confirmed_ts": None, "detached_ts": None,
                "last_run_id": None, "source": "dream"}},
            {"op": "version_add", "args": {
                "claim_id": "clm_recover", "version": 1, "text": text,
                "status": "pending", "created_ts": ts, "reason": "recovery",
                "base_version": None, "evidence": [event_id]}},
            {"op": "evidence_add", "args": {
                "claim_id": "clm_recover", "claim_version": 1, "event_id": event_id,
                "run_id": None, "ts": ts}},
        ]}
        return mem.store.dream_intent_add(
            ts=ts, kind="incremental", scope=scope, run_id=None,
            claim_id="clm_recover",
            files=[{"scope": scope, "file": "context.md", "before": before, "after": after}],
            plan=plan)

    def test_t13_startup_recovery_replays_pending_intent(self):
        mem, settings = self.make_mem()
        mem.add_project("alpha")
        eid = mem.add_event("决定", "可恢复事件", ts=1000.0, project="alpha")
        path = self.context_path("alpha")
        _write_lf(path, "- 旧条目\n")
        intent_id = self._pending_intent(mem, event_id=eid)
        _write_lf(path, "- 旧条目\n- 恢复条目\n")
        mem.store.close()

        recovered_mem = EventMem(settings, encoder=FakeEncoder())
        self.addCleanup(recovered_mem.close)
        intent = recovered_mem.store.dream_intent_get(intent_id)
        self.assertEqual(intent["status"], "committed", intent)
        self.assertIsNotNone(recovered_mem.store.dream_claim_get("clm_recover"))
        self.assertEqual(path.read_text(encoding="utf-8"), "- 旧条目\n- 恢复条目\n")

    def test_t13_deep_apply_recovery_replays_pending_intent(self):
        mem, settings = self.make_mem()
        mem.add_project("alpha")
        eid = mem.add_event("决定", "Deep 可恢复事件", ts=1000.0, project="alpha")
        path = self.context_path("alpha")
        _write_lf(path, "- 旧条目\n")
        intent_id = mem.store.dream_intent_add(
            ts=1300.0, kind="deep_apply", scope="alpha", run_id=None,
            claim_id="clm_deep_recover",
            files=[{"scope": "alpha", "file": "context.md", "before": "- 旧条目\n",
                    "after": "- 旧条目\n- Deep 恢复条目\n"}],
            plan={"type": "ops", "ops": [
                {"op": "claim_insert", "fields": {
                    "id": "clm_deep_recover", "scope": "alpha", "project": "alpha",
                    "file": "context.md", "section": "facts", "text": "Deep 恢复条目",
                    "text_sha": hashlib.sha256("Deep 恢复条目".encode()).hexdigest(),
                    "status": "deep_verified", "version": 1, "created_ts": 1300.0,
                    "updated_ts": 1300.0, "confirmed_ts": 1300.0, "detached_ts": None,
                    "last_run_id": None, "source": "deep"}},
                {"op": "evidence_add", "args": {
                    "claim_id": "clm_deep_recover", "claim_version": 1,
                    "event_id": eid, "run_id": None, "ts": 1300.0}},
            ]})
        _write_lf(path, "- 旧条目\n- Deep 恢复条目\n")
        mem.store.close()

        recovered = EventMem(settings, encoder=FakeEncoder())
        self.addCleanup(recovered.close)
        intent = recovered.store.dream_intent_get(intent_id)
        self.assertEqual(intent["status"], "committed", intent)
        claim = recovered.store.dream_claim_get("clm_deep_recover")
        self.assertIsNotNone(claim)
        self.assertEqual(claim["status"], "deep_verified")
        self.assertIn("Deep 恢复条目", path.read_text(encoding="utf-8"))

    def test_t13_recovery_conflict_marks_intent_without_overwriting_external_edit(self):
        mem, settings = self.make_mem()
        mem.add_project("alpha")
        eid = mem.add_event("决定", "冲突事件", ts=1000.0, project="alpha")
        path = self.context_path("alpha")
        _write_lf(path, "- 旧条目\n")
        intent_id = self._pending_intent(mem, event_id=eid)
        _write_lf(path, "- 外部手工修改\n")
        mem.store.close()

        recovered_mem = EventMem(settings, encoder=FakeEncoder())
        self.addCleanup(recovered_mem.close)
        intent = recovered_mem.store.dream_intent_get(intent_id)
        self.assertEqual(intent["status"], "conflict", intent)
        self.assertEqual(path.read_text(encoding="utf-8"), "- 外部手工修改\n")
        self.assertIsNone(recovered_mem.store.dream_claim_get("clm_recover"))

    # ------------------------------------------------------------------ T14

    def test_t14_duplicate_proposal_suppressed_and_rollback_idempotent(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        ids, claims = self.seed_claims(mem, "alpha", ["事实甲"])
        claim = claims[0]
        before_raw = self.context_path("alpha").read_text(encoding="utf-8")
        client = DeepFakeClient(stage_b=[{
            "verifications": [],
            "proposals": [
                {"operation": "ADD", "file": "context.md", "section": "facts",
                 "new_text": "事实甲", "support_event_ids": [ids[0]],
                 "reason": "重复添加", "confidence": 0.8},
                {"claim_id": claim["id"], "operation": "MODIFY",
                 "new_text": "事实甲 修订", "support_event_ids": [ids[0]],
                 "reason": "修订", "confidence": 0.9},
            ],
        }])
        engine = deep_engine(mem, client=client)
        run = engine.create_run({"current_project": "alpha", "mode": "all",
                                 "max_model_calls": 10, "max_tool_calls": 0})
        self.assertEqual(run["status"], "ok", run)
        self.assertTrue(run["detail"]["suppressed"], run["detail"])
        self.assertEqual(self.context_path("alpha").read_text(encoding="utf-8"), before_raw)

        applied = engine.apply(run["id"], {
            "idempotency_key": "t14-apply",
            "revision": 1,
            "decisions": [{"claim_id": claim["id"], "action": "accept"}],
        })
        self.assertEqual(applied["applied"], [claim["id"]])
        self.assertIn("- 事实甲 修订\n", self.context_path("alpha").read_text(encoding="utf-8"))

        body = {"idempotency_key": "t14-rollback"}
        rolled = engine.rollback(run["id"], body)
        self.assertEqual(rolled["rolled_back"], [claim["id"]])
        self.assertEqual(self.context_path("alpha").read_text(encoding="utf-8"), before_raw)
        self.assertEqual(self.claims_by_text(mem, "alpha")["事实甲"]["status"], "pending")
        replay = engine.rollback(run["id"], body)
        self.assertTrue(replay["idempotent"])
        self.assertEqual(self.context_path("alpha").read_text(encoding="utf-8"), before_raw)

    def test_t14_deep_add_apply_and_rollback_restores_candidate(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        ids, _claims = self.seed_claims(mem, "alpha", ["已有事实"])
        client = DeepFakeClient(stage_b=[{
            "verifications": [],
            "proposals": [{
                "operation": "ADD", "file": "context.md", "section": "facts",
                "new_text": "新增事实", "support_event_ids": [ids[0]],
                "reason": "新增", "confidence": 0.9,
            }],
        }])
        engine = deep_engine(mem, client=client)
        run = engine.create_run({"current_project": "alpha", "mode": "all",
                                 "max_model_calls": 10, "max_tool_calls": 0})
        self.assertEqual(run["status"], "ok", run)
        proposal = next(p for p in run["detail"]["proposals"]
                        if p.get("operation") == "add")
        cid = proposal["claim_id"]
        applied = engine.apply(run["id"], {
            "idempotency_key": "t14-add-apply", "revision": 1,
            "decisions": [{"claim_id": cid, "action": "accept"}],
        })
        self.assertIn(cid, applied["applied"])
        self.assertIn("- 新增事实\n", self.context_path("alpha").read_text(encoding="utf-8"))
        self.assertEqual(mem.store.dream_claim_get(cid)["status"], "human_confirmed")

        rolled = engine.rollback(run["id"], {"idempotency_key": "t14-add-rollback"})
        self.assertIn(cid, rolled["rolled_back"])
        self.assertNotIn("新增事实", self.context_path("alpha").read_text(encoding="utf-8"))
        self.assertEqual(mem.store.dream_claim_get(cid)["status"], "candidate")

    # ------------------------------------------------------------------ T15

    def test_t15_http_auth_csrf_and_response_redaction(self):
        mem, settings = self.make_mem()
        run_id = mem.store.dream_run_add(
            started_ts=1000.0, trigger="manual", scope="alpha",
            cursor_before=0, changes_count=1, kind="deep", status="ok")
        detail = {
            "scope": {"project": "alpha", "custom_prompt": "PRIVATE PROMPT"},
            "api_key": "sk-supersecret",
            "base_raw": "PRIVATE FILE SNAPSHOT",
            "error": "request failed: Bearer abcdef123456 sk-othersecret",
            "findings": [{"statement": "ok"}],
        }
        mem.store.dream_run_update(run_id, detail=detail, error=detail["error"])
        daemon = Daemon(settings, api_token=TOKEN)
        with patch.object(EventMem, "encoder", lambda self: FakeEncoder()):
            with make_server(daemon, "127.0.0.1", 0) as server:
                thread = threading.Thread(target=server.serve_forever,
                                          kwargs={"poll_interval": 0.05})
                thread.start()

                def request(path, method="GET", body=None, token=TOKEN, origin=None):
                    headers = {"Content-Type": "application/json"}
                    if token is not None:
                        headers["Authorization"] = f"Bearer {token}"
                    if origin is not None:
                        headers["Origin"] = origin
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
                    status, denied = request(f"/api/dream/runs/{run_id}", token=None)
                    self.assertEqual(status, 401)
                    self.assertIn("error", denied)
                    status, forged = request(
                        "/api/dream/claims/clm_missing/confirm", "POST", {},
                        origin="http://evil.example")
                    self.assertEqual(status, 403)
                    self.assertIn("error", forged)

                    status, run = request(f"/api/dream/runs/{run_id}")
                    self.assertEqual(status, 200, run)
                    blob = json.dumps(run, ensure_ascii=False)
                    for secret in ("sk-supersecret", "abcdef123456", "sk-othersecret",
                                   "PRIVATE PROMPT", "PRIVATE FILE SNAPSHOT"):
                        self.assertNotIn(secret, blob)
                    self.assertIn("[redacted]", blob)
                    self.assertNotIn("custom_prompt", json.dumps(run["detail"]))
                    self.assertNotIn("base_raw", json.dumps(run["detail"]))
                    secret_settings = dataclasses.replace(
                        settings,
                        dreaming=dataclasses.replace(
                            settings.dreaming,
                            llm=dataclasses.replace(settings.dreaming.llm,
                                                    api_key="sk-configsecret")),
                    )
                    probe = Daemon(secret_settings)
                    try:
                        config_blob = json.dumps(probe.config_view(), ensure_ascii=False)
                        self.assertNotIn("sk-configsecret", config_blob)
                        self.assertNotIn(
                            "api_key",
                            probe.config_view()["effective"]["dreaming"]["llm"])
                    finally:
                        probe.close_mem()
                finally:
                    server.shutdown()
                    thread.join()
                    daemon.close_mem()

    def test_t15_tools_are_scoped_to_current_project(self):
        mem, settings = self.make_mem()
        mem.add_project("alpha")
        mem.add_project("beta")
        eid = mem.add_event("决定", "alpha 私有事件", ts=1000.0, project="alpha")
        engine = mem.dreaming_engine(client=ScriptedClient([]))
        listed = engine._tool_dispatch("proj_list", {}, "alpha", None)
        by_name = {p["name"]: p for p in listed}
        self.assertEqual(set(by_name), {"alpha", "beta"})
        self.assertTrue(by_name["alpha"]["in_scope"])
        self.assertFalse(by_name["beta"]["in_scope"])
        ev = engine._tool_dispatch("read_evidence", {"event_id": eid}, "beta", None)
        self.assertTrue(ev["outside_scope"])
        self.assertTrue(ev["reference_only"])
        rp = engine._tool_dispatch("read_project", {"project": "beta"}, "alpha", None)
        self.assertTrue(rp["outside_scope"])
        self.assertTrue(rp["reference_only"])
        # Evidence/write guards remain strictly scoped.
        with self.assertRaises(Exception):
            engine._evidence_ids({"evidence": [eid]}, "beta", required=True)

    def test_daemon_dream_tick_async_lock_states(self):
        settings = CoreSettings(db_path=str(self.db), language="zh", dreaming=policy())
        daemon = Daemon(settings)
        self.addCleanup(daemon.close_mem)

        # Occupied lock: _dream_tick_async must return quietly, not call RLock.locked().
        daemon._dream_lock.acquire()
        try:
            daemon._dream_tick_async()
            self.assertIsNone(daemon._dream_thread)
        finally:
            daemon._dream_lock.release()

        # Free lock: one worker is started and runs the tick.
        started = threading.Event()

        def fake_tick():
            started.set()
            return {"ok": True}

        with patch.object(daemon, "dream_tick", fake_tick):
            daemon._dream_tick_async()
            thread = daemon._dream_thread
            self.assertIsNotNone(thread)
            self.assertTrue(started.wait(2.0))
            thread.join(2.0)
            self.assertFalse(thread.is_alive())

    def test_daemon_loop_survives_dream_tick_dispatch_exception(self):
        settings = CoreSettings(db_path=str(self.db), language="zh", dreaming=policy())
        daemon = Daemon(settings)
        self.addCleanup(daemon.close_mem)
        calls = []

        def boom():
            calls.append(1)
            daemon._stop.set()
            raise RuntimeError("dreaming dispatch boom")

        with patch.object(daemon, "_dream_tick_async", boom):
            daemon.loop(poll=0.05)
        self.assertEqual(calls, [1])

    def test_config_view_preserves_custom_prompt_and_runs_still_redact(self):
        base = policy()
        dreaming = dataclasses.replace(
            base, custom_prompt="保留偏好说明",
            llm=dataclasses.replace(base.llm, api_key="sk-configsecret"),
        )
        mem, settings = self.make_mem(dreaming=dreaming)

        class FakeStore:
            path = str(self.root / "settings.yaml")

            def read(self):
                return {"dreaming": {
                    "custom_prompt": "保留偏好说明",
                    "llm": {"api_key": "sk-overridesecret"},
                }}

            def write(self, mapping):
                raise AssertionError("config_view must not write")

        daemon = Daemon(settings, settings_store=FakeStore())
        self.addCleanup(daemon.close_mem)
        view = daemon.config_view()
        self.assertEqual(view["effective"]["dreaming"]["custom_prompt"], "保留偏好说明")
        self.assertEqual(view["overrides"]["dreaming"]["custom_prompt"], "保留偏好说明")
        config_blob = json.dumps(view, ensure_ascii=False)
        for secret in ("sk-configsecret", "sk-overridesecret"):
            self.assertNotIn(secret, config_blob)
        self.assertNotIn("api_key", view["effective"]["dreaming"]["llm"])

        run_id = mem.store.dream_run_add(
            started_ts=1000.0, trigger="manual", scope="alpha",
            cursor_before=0, changes_count=1, kind="deep", status="ok")
        detail = {
            "scope": {"custom_prompt": "运行里的私密提示"},
            "api_key": "sk-runsecret",
            "base_raw": "PRIVATE RUN SNAPSHOT",
            "messages": [{"role": "user", "content": "private"}],
            "prompt": "private prompt",
            "findings": [{"statement": "ok"}],
        }
        mem.store.dream_run_update(run_id, detail=detail)
        status, payload = daemon.dream_route("GET", ["runs", str(run_id)])
        self.assertEqual(status, 200, payload)
        run_blob = json.dumps(payload, ensure_ascii=False)
        for secret in ("运行里的私密提示", "sk-runsecret", "PRIVATE RUN SNAPSHOT",
                       "private prompt", "private"):
            self.assertNotIn(secret, run_blob)
        for key in ("custom_prompt", "base_raw", "messages"):
            self.assertNotIn(key, json.dumps(payload.get("detail"), ensure_ascii=False))

    # ------------------------------------------------------------------ T16

    def test_t16_m3_forget_triggers_without_configured_llm(self):
        mem, _ = self.make_mem(dreaming=DreamingPolicy(enabled=False))
        eid = mem.add_event("决定", "关闭 dreaming 后仍可遗忘", ts=1000.0)
        self.assertTrue(mem.forget(eid))
        self.assertEqual(mem.recall("遗忘"), "")
        self.assertFalse(mem.dreaming_engine(client=None).status()["enabled"])


if __name__ == "__main__":
    unittest.main()
