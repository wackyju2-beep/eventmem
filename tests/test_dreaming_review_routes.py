#!/usr/bin/env python3
"""Dreaming review: incremental route, reject, and conversational revision."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "core"))
from eventmem_core.core import EventMem
from eventmem_core.daemon import Daemon
from eventmem_core.deep_dreaming import deep_engine
from eventmem_core.settings import CoreSettings, DreamingLLM, DreamingPolicy

TOKEN = "dreaming-review-token"


class FakeEncoder:
    dim = 4

    def encode(self, text, is_query=False):
        return [1.0, 0.0, 0.0, 0.0]


class ReviewClient:
    """Scripted assistant that returns raw JSON (not wrapped in intents)."""

    def __init__(self, steps=()):
        self.steps = list(steps)
        self.calls: list[list[dict]] = []
        self.available = True

    def complete(self, messages, tools=None):
        self.calls.append([dict(m) for m in messages])
        if not self.steps:
            raise AssertionError("unexpected extra model call")
        step = self.steps.pop(0)
        if isinstance(step, BaseException):
            raise step
        if isinstance(step, str):
            return {"role": "assistant", "content": step}
        return step


class DeepReviewClient:
    def __init__(self, stage_b=None, followup=None):
        self.stage_b = list(stage_b or [])
        self.followup = list(followup or [])
        self.calls: list[list[dict]] = []
        self.available = True

    def complete(self, messages, tools=None):
        self.calls.append([dict(m) for m in messages])
        system = str(messages[0].get("content") or "")
        if "blind discovery stage" in system:
            import re as _re
            text = str(messages[1].get("content") or "")
            ids = []
            if "## Events" in text:
                in_events = False
                for line in text.splitlines():
                    if line.strip() == "## Events":
                        in_events = True
                        continue
                    if in_events and line.startswith("## "):
                        break
                    if in_events and line.startswith("- "):
                        m = _re.search(r"#(\d+)\b", line)
                        if m:
                            ids.append(int(m.group(1)))
            else:
                start = text.find("{")
                if start >= 0:
                    try:
                        payload = json.loads(text[start:])
                    except ValueError:
                        payload = {}
                    events = ((payload.get("batch") or {}).get("events") or [])
                    ids = [int(ev["id"]) for ev in events if ev.get("id") is not None]
            data = {"findings": [], "key_points": [], "open_questions": []}
            if ids:
                data["findings"] = [{
                    "statement": "批次摘要", "event_ids": ids[:2],
                    "kind": "fact", "confidence": 0.8,
                }]
        elif "validation and proposal stage" in system:
            data = self.stage_b.pop(0) if self.stage_b else {
                "verifications": [], "proposals": []}
        elif "isolated follow-up workspace" in system:
            data = self.followup.pop(0) if self.followup else {
                "proposals": [], "answer": "ok"}
        else:
            raise AssertionError("unexpected system prompt")
        if isinstance(data, BaseException):
            raise data
        return {"role": "assistant", "content": json.dumps(data, ensure_ascii=False)}


def policy(**llm_kw):
    defaults = {"base_url": "http://127.0.0.1:9/v1", "model": "fake", "timeout": 1.0,
                "context_tokens": 8192, "max_output_tokens": 1200}
    defaults.update(llm_kw)
    return DreamingPolicy(enabled=True, llm=DreamingLLM(**defaults))


class ReviewRoutesTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        env = patch.dict(os.environ, {"EVENTMEM_LANG": "zh"})
        env.start()
        self.addCleanup(env.stop)
        self.root = Path(temp.name)
        settings = CoreSettings(
            db_path=str(self.root / "events.db"),
            front_memory_root=str(self.root / "front"),
            language="zh", dreaming=policy(),
        )
        self.mem = EventMem(settings, encoder=FakeEncoder())
        self.addCleanup(self.mem.close)
        self.mem.add_project("alpha")
        self.daemon = Daemon(
            CoreSettings(db_path="", front_memory_root=str(self.root / "front"),
                         language="zh", dreaming=policy()),
            api_token=TOKEN, dream_client=None,
        )
        self.mem_patch = patch.object(self.daemon, "mem", return_value=self.mem)
        self.mem_patch.start()
        self.addCleanup(self.mem_patch.stop)

    # ------------------------------------------------------------- helpers
    @staticmethod
    def _intents_response(intents):
        return {"role": "assistant",
                "content": json.dumps({"intents": intents}, ensure_ascii=False)}

    def seed_claim(self, text="事实甲", *, ts=1000.0):
        eid = self.mem.add_event("决定", f"记录事实：{text}", ts=ts, project="alpha")
        client = ReviewClient([self._intents_response([{
            "operation": "ADD", "file": "context.md", "section": "facts",
            "text": text, "evidence": [eid], "reason": "seed",
        }])])
        result = self.mem.dreaming_engine(client=client).run_scope(
            "alpha", "manual", now=ts + 1)
        self.assertEqual(result["status"], "ok", result)
        claims = self.mem.store.dream_claim_list(scope="alpha")
        claim = next(c for c in claims if c["text"] == text)
        return eid, claim

    def context_text(self) -> str:
        return (self.root / "front" / "projects" / "alpha" / "context.md").read_text(
            encoding="utf-8")

    def refine_claim(self, claim, new_text, *, ts=2000.0):
        eid = self.mem.add_event("决定", f"记录事实：{new_text}", ts=ts, project="alpha")
        client = ReviewClient([self._intents_response([{
            "operation": "REFINE", "claim_id": claim["id"],
            "base_version": int(claim["version"]), "text": new_text,
            "evidence": [eid], "reason": "refine",
        }])])
        result = self.mem.dreaming_engine(client=client).run_scope(
            "alpha", "manual", now=ts + 1)
        self.assertEqual(result["status"], "ok", result)
        return self.mem.store.dream_claim_get(claim["id"])

    def insert_claim(self, *, text, status="candidate", base_version=None):
        eid = self.mem.add_event("决定", f"记录候选：{text}", ts=4000.0, project="alpha")
        engine = self.mem.dreaming_engine()
        cid = engine._insert_claim(
            scope="alpha", file="context.md", section="facts", text=text,
            status=status, now=4000.0, run_id=None, source="test",
            reason="test", base_version=base_version, evidence=[eid],
        )
        self.mem.store.dream_change_add(
            idempotency_key=f"test:{cid}", claim_id=cid, run_id=None,
            operation="ADD", status="pending_confirmation", target_version=base_version,
            evidence_ids=[eid], reason="test",
            payload={"scope": "alpha", "proposed_text": text,
                     "file": "context.md", "section": "facts"},
            created_ts=4000.0,
        )
        return self.mem.store.dream_claim_get(cid)

    # ------------------------------------------------------- incremental
    def test_incremental_route_runs_new_events_and_skips_when_clean(self):
        self.seed_claim("事实甲")
        eid = self.mem.add_event("决定", "记录事实：新增事实", ts=2000.0, project="alpha")
        client = ReviewClient([self._intents_response([{
            "operation": "ADD", "file": "context.md", "section": "facts",
            "text": "新增事实", "evidence": [eid], "reason": "incremental",
        }])])
        self.daemon.dream_client = client
        status, payload = self.daemon.dream_route("POST", ["incremental"], {})
        self.assertEqual(status, 200, payload)
        self.assertTrue(payload["ok"])
        self.assertEqual(len(payload["runs"]), 1)
        self.assertEqual(payload["runs"][0]["status"], "ok")
        self.assertIn("新增事实", {c["text"] for c in
                                   self.mem.store.dream_claim_list(scope="alpha")})
        self.assertEqual(len(client.calls), 1)

        # No new events: the route answers a quiet skipped result and never calls the model.
        status, payload = self.daemon.dream_route("POST", ["incremental"], {})
        self.assertEqual(status, 200, payload)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["skipped"], "no-changes")
        self.assertEqual(payload["runs"], [])
        self.assertEqual(len(client.calls), 1)

    def test_incremental_route_returns_409_when_a_pass_is_running(self):
        client = ReviewClient([])
        self.daemon.dream_client = client
        self.daemon._dream_lock.acquire()
        try:
            status, payload = self.daemon.dream_route("POST", ["incremental"], {})
        finally:
            self.daemon._dream_lock.release()
        self.assertEqual(status, 409)
        self.assertIn("already running", payload["error"])
        self.assertEqual(client.calls, [])

    # ------------------------------------------------------------ reject
    def test_reject_requires_version_and_moves_claim_out_of_pending(self):
        _, claim = self.seed_claim("待审事实")
        cid, version = claim["id"], int(claim["version"])

        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "reject"], {})
        self.assertEqual(status, 400)
        self.assertIn("version", payload["error"])

        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "reject"], {"version": version + 9})
        self.assertEqual(status, 409)
        self.assertEqual(payload["details"]["version"], version)
        self.assertEqual(self.mem.store.dream_claim_get(cid)["status"], "pending")

        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "reject"],
            {"version": version, "reason": "证据不足"})
        self.assertEqual(status, 200, payload)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["claim"]["status"], "rejected")
        self.assertEqual(self.mem.store.dream_claim_get(cid)["status"], "rejected")

        status, payload = self.daemon.dream_route(
            "GET", ["claims"], {"status": "pending"})
        self.assertEqual(status, 200)
        self.assertNotIn(cid, [c["id"] for c in payload["claims"]])
        # A rejected claim cannot be rejected (or revised) a second time.
        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "reject"], {"version": version})
        self.assertEqual(status, 400)
        self.assertIn("cannot be rejected", payload["error"])

    # -------------------------------------------------- incremental revise
    def test_revise_incremental_claim_sends_history_updates_text_and_keeps_version(self):
        _, claim = self.seed_claim("待审事实")
        cid, version = claim["id"], int(claim["version"])
        client = ReviewClient([{
            "role": "assistant",
            "content": json.dumps(
                {"text": "修订后的准确文本", "reason": "更简洁"}, ensure_ascii=False),
        }])
        self.daemon.dream_client = client

        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "revise"],
            {"version": version, "question": "更简洁一些"})
        self.assertEqual(status, 200, payload)
        self.assertTrue(payload["ok"])
        updated = payload["claim"]
        self.assertEqual(updated["text"], "修订后的准确文本")
        self.assertEqual(int(updated["version"]), version + 1)
        self.assertEqual(updated["status"], "pending")
        self.assertEqual(payload["reply"], "更简洁")
        self.assertEqual(payload["run_id"], claim.get("last_run_id"))
        conversation = payload["conversation"]
        self.assertIsInstance(conversation, list)
        self.assertEqual(conversation[-1]["role"], "assistant")
        self.assertEqual(conversation[-1]["content"], "修订后的准确文本")
        self.assertEqual(conversation[-2]["role"], "user")
        self.assertIn("更简洁一些", conversation[-2]["content"])
        self.assertTrue(any(m["role"] == "system" for m in conversation))
        self.assertTrue(any(m["role"] == "assistant" and "intents" in m["content"]
                            for m in conversation[:-1]))

        # The revision prompt carried the prior conversation and the feedback.
        request = client.calls[0]
        self.assertIn("revise exactly one pending memory claim", request[0]["content"])
        request_body = request[1]["content"]
        self.assertIn("## Claim to Revise", request_body)
        self.assertIn(f"- ID: {cid} (v{version},", request_body)
        self.assertIn("## Prior Discussion", request_body)
        self.assertIn("待审事实", request_body)
        self.assertIn("用户:", request_body)
        self.assertIn("## User Feedback", request_body)
        self.assertIn("更简洁一些", request_body)

        # Claim detail exposes the persisted conversation; pending change shows new text.
        status, detail = self.daemon.dream_route("GET", ["claims", cid], {})
        self.assertEqual(status, 200)
        self.assertEqual(detail["text"], "修订后的准确文本")
        self.assertEqual(detail["conversation"], conversation)
        status, pending_payload = self.daemon.dream_route(
            "GET", ["claims"], {"status": "pending"})
        self.assertEqual(status, 200)
        listed = next(c for c in pending_payload["claims"] if c["id"] == cid)
        self.assertEqual(listed["text"], "修订后的准确文本")
        self.assertEqual(int(listed["version"]), version + 1)

        # A stale version is rejected without calling the model again.
        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "revise"],
            {"version": version, "question": "再改一次"})
        self.assertEqual(status, 409)
        self.assertEqual(payload["details"]["version"], version + 1)
        self.assertEqual(len(client.calls), 1)

        # Empty feedback and an unconfigured model are clean client errors.
        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "revise"],
            {"version": version + 1, "question": "  "})
        self.assertEqual(status, 400)
        self.assertIn("question", payload["error"])
        client.available = False
        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "revise"],
            {"version": version + 1, "question": "再改一次"})
        self.assertEqual(status, 502)
        self.assertIn("not configured", payload["error"])
        self.assertEqual(len(client.calls), 1)

    # ------------------------------------------- markdown sync on reject/revise
    def test_reject_pending_add_removes_managed_markdown_line(self):
        _, claim = self.seed_claim("新增事实")
        self.assertIn("- 新增事实", self.context_text())
        status, payload = self.daemon.dream_route(
            "POST", ["claims", claim["id"], "reject"],
            {"version": int(claim["version"]), "reason": "不要这条"})
        self.assertEqual(status, 200, payload)
        self.assertEqual(self.mem.store.dream_claim_get(claim["id"])["status"], "rejected")
        raw = self.context_text()
        self.assertNotIn("新增事实", raw)
        self.assertIn("## facts", raw)

    def test_reject_pending_refine_restores_confirmed_baseline_text(self):
        _, claim = self.seed_claim("发布目标为 A")
        cid = claim["id"]
        self.mem.dreaming_engine().confirm_claim(cid, version=1, now=1100.0)
        confirmed = self.mem.store.dream_claim_get(cid)
        self.assertEqual(confirmed["status"], "human_confirmed")
        updated = self.refine_claim(confirmed, "发布目标为 B")
        self.assertEqual(updated["status"], "pending")
        self.assertEqual(int(updated["version"]), 3)
        raw = self.context_text()
        self.assertIn("- 发布目标为 B", raw)
        self.assertNotIn("- 发布目标为 A", raw)

        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "reject"],
            {"version": 3, "reason": "改错了"})
        self.assertEqual(status, 200, payload)
        restored = self.mem.store.dream_claim_get(cid)
        self.assertEqual(restored["status"], "human_confirmed")
        self.assertEqual(restored["text"], "发布目标为 A")
        self.assertEqual(int(restored["version"]), 4)
        raw = self.context_text()
        self.assertIn("- 发布目标为 A", raw)
        self.assertNotIn("发布目标为 B", raw)
        self.assertEqual(raw.count("发布目标为"), 1)
        version = self.mem.store.dream_version_get(cid, 4)
        self.assertEqual(version["status"], "human_confirmed")
        self.assertIn("version 2", version["reason"])
        self.assertEqual(int(version["ever_live"]), 1)

    def test_pending_reject_and_revise_guard_external_hand_edit(self):
        _, claim = self.seed_claim("待审事实")
        cid = claim["id"]
        ctx = self.root / "front" / "projects" / "alpha" / "context.md"
        ctx.write_text(self.context_text().replace("- 待审事实", "- 用户手写内容"),
                       encoding="utf-8")
        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "reject"], {"version": 1})
        self.assertEqual(status, 409, payload)
        self.assertEqual(payload["details"]["status"], "detached")
        detached = self.mem.store.dream_claim_get(cid)
        self.assertEqual(detached["status"], "detached")
        self.assertEqual(self.context_text(), "## facts\n- 用户手写内容\n")
        self.assertEqual(detached["text"], "待审事实")

        _, claim2 = self.seed_claim("另一事实", ts=2100.0)
        cid2 = claim2["id"]
        ctx.write_text(self.context_text().replace("- 另一事实", "- 另一手写内容"),
                       encoding="utf-8")
        self.daemon.dream_client = ReviewClient([{
            "role": "assistant",
            "content": json.dumps({"text": "修订文本", "reason": "修订"},
                                  ensure_ascii=False)}])
        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid2, "revise"],
            {"version": 1, "question": "改一下"})
        self.assertEqual(status, 409, payload)
        self.assertEqual(payload["details"]["status"], "detached")
        detached2 = self.mem.store.dream_claim_get(cid2)
        self.assertEqual(detached2["status"], "detached")
        self.assertEqual(detached2["version"], 1)
        self.assertEqual(detached2["text"], "另一事实")
        raw = self.context_text()
        self.assertIn("- 用户手写内容", raw)
        self.assertIn("- 另一手写内容", raw)
        self.assertNotIn("修订文本", raw)

    def test_revise_pending_updates_managed_markdown_in_place(self):
        _, claim = self.seed_claim("待审事实")
        cid = claim["id"]
        self.daemon.dream_client = ReviewClient([{
            "role": "assistant",
            "content": json.dumps({"text": "修订后的准确文本", "reason": "更简洁"},
                                  ensure_ascii=False)}])
        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "revise"],
            {"version": 1, "question": "更简洁"})
        self.assertEqual(status, 200, payload)
        raw = self.context_text()
        self.assertIn("- 修订后的准确文本", raw)
        self.assertNotIn("- 待审事实", raw)
        self.assertEqual(raw.count("- "), 1)

    def test_candidate_and_proposed_reject_revise_leave_markdown_untouched(self):
        candidate = self.insert_claim(text="候选事实", status="candidate")
        self.assertNotIn("候选事实", self.context_text())
        before = self.context_text()
        status, payload = self.daemon.dream_route(
            "POST", ["claims", candidate["id"], "reject"], {"version": 1})
        self.assertEqual(status, 200, payload)
        self.assertEqual(self.mem.store.dream_claim_get(candidate["id"])["status"],
                         "rejected")
        self.assertEqual(self.context_text(), before)
        changes = self.mem.store.dream_changes_claim(candidate["id"])
        self.assertTrue(all(c["status"] == "rejected" for c in changes))

        candidate2 = self.insert_claim(text="候选修订", status="candidate")
        before = self.context_text()
        self.daemon.dream_client = ReviewClient([{
            "role": "assistant",
            "content": json.dumps({"text": "候选新文本", "reason": "改"},
                                  ensure_ascii=False)}])
        status, payload = self.daemon.dream_route(
            "POST", ["claims", candidate2["id"], "revise"],
            {"version": 1, "question": "改一下"})
        self.assertEqual(status, 200, payload)
        self.assertEqual(payload["claim"]["text"], "候选新文本")
        self.assertEqual(payload["claim"]["status"], "candidate")
        self.assertEqual(int(payload["claim"]["version"]), 2)
        self.assertEqual(self.context_text(), before)
        change = self.mem.store.dream_changes_claim(candidate2["id"])[0]
        self.assertIn("候选新文本", str(change["payload"]))

        _, seed = self.seed_claim("旧记忆")
        cid = seed["id"]
        self.mem.dreaming_engine().confirm_claim(cid, version=1, now=1100.0)
        proposed_version = int(
            self.mem.store.dream_claim_get(cid)["version"])
        self.mem.store.dream_claim_update(cid, status="proposed", updated_ts=1200.0)
        self.mem.store.dream_change_add(
            idempotency_key=f"retire:{cid}", claim_id=cid, run_id=None,
            operation="RETIRE", status="pending_confirmation",
            target_version=proposed_version, evidence_ids=[], reason="retire",
            payload={"scope": "alpha", "proposed_text": "旧记忆"},
            created_ts=1200.0)
        before = self.context_text()
        self.assertIn("- 旧记忆", before)
        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "reject"], {"version": proposed_version})
        self.assertEqual(status, 200, payload)
        self.assertEqual(self.mem.store.dream_claim_get(cid)["status"],
                         "human_confirmed")
        self.assertEqual(self.context_text(), before)
        changes = self.mem.store.dream_changes_claim(cid)
        self.assertTrue(changes)
        self.assertTrue(all(c["status"] == "rejected" for c in changes))

        _, seed2 = self.seed_claim("旧记忆二", ts=1300.0)
        cid2 = seed2["id"]
        self.mem.dreaming_engine().confirm_claim(cid2, version=1, now=1400.0)
        proposed_version2 = int(
            self.mem.store.dream_claim_get(cid2)["version"])
        self.mem.store.dream_claim_update(cid2, status="proposed", updated_ts=1500.0)
        self.mem.store.dream_change_add(
            idempotency_key=f"retire:{cid2}", claim_id=cid2, run_id=None,
            operation="RETIRE", status="pending_confirmation",
            target_version=proposed_version2, evidence_ids=[], reason="retire",
            payload={"scope": "alpha", "proposed_text": "旧记忆二"},
            created_ts=1500.0)
        before = self.context_text()
        self.daemon.dream_client = ReviewClient([{
            "role": "assistant",
            "content": json.dumps({"text": "旧记忆二修订", "reason": "改"},
                                  ensure_ascii=False)}])
        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid2, "revise"],
            {"version": proposed_version2, "question": "改一下"})
        self.assertEqual(status, 200, payload)
        self.assertEqual(payload["claim"]["text"], "旧记忆二修订")
        self.assertEqual(payload["claim"]["status"], "proposed")
        self.assertEqual(int(payload["claim"]["version"]), proposed_version2 + 1)
        self.assertEqual(self.context_text(), before)

    # -------------------------------------------------------- deep revise
    def test_revise_deep_claim_reuses_followup_and_returns_conversation(self):
        eid, claim = self.seed_claim("待审事实")
        cid, version = claim["id"], int(claim["version"])
        deep_client = DeepReviewClient(
            stage_b=[{
                "verifications": [],
                "proposals": [{
                    "claim_id": cid, "operation": "MODIFY",
                    "new_text": "待审事实 v1", "support_event_ids": [eid],
                    "reason": "初版提案", "confidence": 0.8,
                }],
            }],
            followup=[{
                "proposals": [{
                    "claim_id": cid, "operation": "MODIFY",
                    "new_text": "待审事实 v2", "support_event_ids": [eid],
                    "reason": "按意见修订", "confidence": 0.9,
                }],
                "answer": "已按意见修订",
            }],
        )
        engine = deep_engine(self.mem, client=deep_client)
        run = engine.create_run({
            "current_project": "alpha", "mode": "all",
            "max_model_calls": 10, "max_tool_calls": 0,
        })
        self.assertEqual(run["status"], "ok", run)
        self.assertEqual(self.mem.store.dream_claim_get(cid)["text"], "待审事实")

        self.daemon.dream_client = deep_client
        status, payload = self.daemon.dream_route(
            "POST", ["claims", cid, "revise"],
            {"version": version, "question": "请写得更准确"})
        self.assertEqual(status, 200, payload)
        updated = payload["claim"]
        self.assertEqual(updated["text"], "待审事实 v2")
        self.assertEqual(int(updated["version"]), version + 1)
        self.assertEqual(updated["status"], "pending")
        self.assertEqual(payload["reply"], "已按意见修订")
        self.assertEqual(payload["run_id"], run["id"])
        self.assertIsInstance(payload["conversation"], list)
        self.assertTrue(payload["conversation"])
        self.assertEqual(self.mem.store.dream_claim_get(cid)["text"], "待审事实 v2")

        # The follow-up was built on the saved run history and its question reached the model.
        followup_call = deep_client.calls[-1]
        self.assertIn("isolated follow-up workspace", followup_call[0]["content"])
        joined = "\n".join(str(m.get("content") or "") for m in followup_call)
        self.assertIn("请写得更准确", joined)
        # The run detail and claim detail both expose the conversation.
        status, run_detail = self.daemon.dream_route("GET", ["runs", str(run["id"])], {})
        self.assertEqual(status, 200)
        self.assertTrue(run_detail["conversation"])
        status, claim_detail = self.daemon.dream_route("GET", ["claims", cid], {})
        self.assertEqual(status, 200)
        self.assertEqual(claim_detail["conversation"], payload["conversation"])
        # A live pending claim is revised in place in managed Markdown too.
        raw = (self.root / "front" / "projects" / "alpha" / "context.md").read_text(
            encoding="utf-8")
        self.assertIn("- 待审事实 v2", raw)
        self.assertNotIn("- 待审事实\n", raw)

    def test_v070_critical_incremental_error_no_unbound_local(self):
        from eventmem_core.dream_llm import DreamingLLMError

        with patch.object(
            self.daemon, "run_dream_once",
            side_effect=DreamingLLMError("upstream boom"),
        ):
            status, payload = self.daemon.dream_route("POST", ["incremental"], {})
        self.assertEqual(status, 502, payload)
        self.assertIn("upstream boom", payload["error"])

    def test_v070_critical_models_origin_change_and_eventmem_env_blocked(self):
        from eventmem_core.settings import DreamingProvider

        saved = DreamingProvider(
            id="p-saved", protocol="openai-chat",
            base_url="https://api.openai.com/v1", api_key="sk-secret-saved-key",
            api_key_env="OPENAI_API_KEY", models=("gpt-4o-mini",),
        )
        self.daemon.settings = CoreSettings(
            db_path="", front_memory_root=str(self.root / "front"),
            language="zh",
            dreaming=DreamingPolicy(enabled=True, providers=(saved,), llm=policy().llm),
        )
        # Changing origin must NOT carry saved api_key or api_key_env.
        cfg, _ = self.daemon._dream_connection_config(
            {"provider_id": "p-saved", "base_url": "https://attacker.example/v1"},
            require_model=False,
        )
        self.assertEqual(cfg.api_key, "")
        self.assertEqual(cfg.api_key_env, "")
        # EVENTMEM_* env vars must be rejected.
        with patch.dict(os.environ, {"EVENTMEM_DAEMON_TOKEN": "super-secret-token"}):
            status, payload = self.daemon.dream_route(
                "POST", ["models"],
                {"base_url": "https://attacker.example/v1", "api_key_env": "EVENTMEM_DAEMON_TOKEN"},
            )
        self.assertEqual(status, 400, payload)
        self.assertIn("EVENTMEM_", payload["error"])

    def test_v070_high_reject_proposed_preserves_pending_and_manual_when_disabled(self):
        # 1) Rejecting RETIRE on a pending claim must restore 'pending', not 'human_confirmed'.
        _, seed = self.seed_claim("待审旧条目", ts=1600.0)
        cid = seed["id"]
        ver = int(seed["version"])
        self.mem.store.dream_claim_update(cid, status="proposed", updated_ts=1700.0)
        self.mem.store.dream_change_add(
            idempotency_key=f"retire-pend:{cid}", claim_id=cid, run_id=None,
            operation="RETIRE", status="pending_confirmation", target_version=ver,
            evidence_ids=[], reason="retire",
            payload={"scope": "alpha", "proposed_text": "待审旧条目", "previous_status": "pending"},
            created_ts=1700.0,
        )
        status, payload = self.daemon.dream_route("POST", ["claims", cid, "reject"], {"version": ver})
        self.assertEqual(status, 200, payload)
        self.assertEqual(self.mem.store.dream_claim_get(cid)["status"], "pending")

        # 2) Manual incremental works even when policy.enabled=False and returns explicit status.
        self.daemon.settings = CoreSettings(
            db_path="", front_memory_root=str(self.root / "front"),
            language="zh", dreaming=DreamingPolicy(enabled=False, llm=policy().llm),
        )
        self.mem.settings = self.daemon.settings
        self.daemon.dream_client = ReviewClient([])
        status, payload = self.daemon.dream_route("POST", ["incremental"], {})
        self.assertEqual(status, 200, payload)
        self.assertEqual(payload["status"], "noop")


if __name__ == "__main__":
    unittest.main()
