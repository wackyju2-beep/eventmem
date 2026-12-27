#!/usr/bin/env python3
"""v0.7.0 M2 Deep Dreaming: staged review, follow-up, conflicts and budgets."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "core"))
from eventmem_core.core import EventMem
from eventmem_core.daemon import Daemon, make_server
from eventmem_core.deep_dreaming import DreamConflictError, deep_engine
from eventmem_core.settings import CoreSettings, DreamingLLM, DreamingPolicy

TOKEN = "dreaming-m2-token"


class FakeEncoder:
    dim = 4

    def encode(self, text, is_query=False):
        return [1.0, 0.0, 0.0, 0.0]


class ScriptedClient:
    def __init__(self, steps):
        self.steps = list(steps)

    def complete(self, messages, tools=None):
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
            return {"role": "assistant",
                    "content": json.dumps({"intents": step}, ensure_ascii=False)}
        return step


def _payload_from_user(content):
    import re as _re
    text = str(content or "")
    if "## Events" in text:
        events = []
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
                    events.append({"id": int(m.group(1)), "text": line})
        return {"batch": {"events": events}}
    if "### Batch " in text:
        batches = []
        cur = None
        for line in text.splitlines():
            if line.startswith("### Batch "):
                cur = {"findings": []}
                batches.append(cur)
                continue
            if cur is not None and line.startswith("- ["):
                end = line.find("] ")
                meta = line[3:end] if end > 3 else ""
                stmt = line[end + 2:].strip() if end > 3 else line[2:].strip()
                eids = [int(x) for x in _re.findall(r"#(\d+)", meta)]
                cur["findings"].append({"statement": stmt, "event_ids": eids})
        return {"batches": batches}
    if "## Current Front Memory & Claims" in text or "## Stage A Findings" in text:
        findings = []
        claims = []
        section = ""
        for line in text.splitlines():
            if line.startswith("## Stage A Findings"):
                section = "findings"
                continue
            if line.startswith("## Current Front Memory & Claims"):
                section = "claims"
                continue
            if line.startswith("## "):
                section = ""
                continue
            if section == "findings" and line.startswith("- ["):
                end = line.find("] ")
                meta = line[3:end] if end > 3 else ""
                stmt = line[end + 2:].strip() if end > 3 else line[2:].strip()
                parts = [p.strip() for p in meta.split("|")]
                fid = parts[0] if parts else ""
                eids = [int(x) for x in _re.findall(r"#(\d+)", meta)]
                findings.append({"id": fid, "statement": stmt, "event_ids": eids})
            elif section == "claims" and line.startswith("- [clm_"):
                end = line.find("] ")
                meta = line[3:end] if end > 3 else ""
                body = line[end + 2:].strip() if end > 3 else ""
                parts = [p.strip() for p in meta.split("|")]
                cid = parts[0] if parts else ""
                ver = 1
                status = ""
                eids = []
                for p in parts[1:]:
                    if p.startswith("v") and p[1:].isdigit():
                        ver = int(p[1:])
                    elif p.startswith("ev:"):
                        eids = [int(x) for x in _re.findall(r"#(\d+)", p)]
                    elif p and p != "read-only":
                        status = p
                claims.append({
                    "claim_id": cid, "version": ver, "status": status,
                    "evidence": eids, "text": body,
                })
        return {"findings": findings, "claims": claims}
    idx = text.find("{")
    if idx < 0:
        return {}
    try:
        return json.loads(text[idx:])
    except ValueError:
        return {}


class DeepFakeClient:
    def __init__(self, stage_b=None, followup=None, stage_a=None):
        self.stage_b = list(stage_b or [])
        self.followup = list(followup or [])
        self.stage_a = stage_a
        self.calls = []
        self.available = True

    def complete(self, messages, tools=None):
        self.calls.append([dict(m) for m in messages])
        system = str(messages[0].get("content") or "")
        if "blind discovery stage" in system:
            if callable(self.stage_a):
                data = self.stage_a(messages, tools)
            elif self.stage_a is not None:
                data = self.stage_a
            else:
                payload = _payload_from_user(messages[1].get("content"))
                events = ((payload.get("batch") or {}).get("events") or [])
                ids = [int(ev["id"]) for ev in events if ev.get("id") is not None]
                findings = []
                if ids:
                    findings.append({"statement": "batch 摘要", "event_ids": ids[:2],
                                     "kind": "fact", "confidence": 0.8})
                data = {"findings": findings, "key_points": [], "open_questions": []}
        elif "validation and proposal stage" in system:
            if not self.stage_b:
                data = {"verifications": [], "proposals": []}
            else:
                data = self.stage_b.pop(0)
        elif "isolated follow-up workspace" in system:
            if not self.followup:
                data = {"proposals": [], "answer": "ok"}
            else:
                data = self.followup.pop(0)
        else:
            raise AssertionError("unexpected system prompt")
        if isinstance(data, BaseException):
            raise data
        if callable(data):
            data = data(messages, tools)
        return {"role": "assistant", "content": json.dumps(data, ensure_ascii=False)}


def policy(**llm_kw):
    # Preserve the old small-window defaults for boundary/batching fixtures;
    # the modern 262144/32768 defaults are covered by test_dreaming_llm.py.
    defaults = {"base_url": "http://127.0.0.1:9/v1", "model": "fake", "timeout": 1.0,
                "context_tokens": 8192, "max_output_tokens": 1200}
    defaults.update(llm_kw)
    return DreamingPolicy(enabled=True, llm=DreamingLLM(**defaults))


class DreamingM2Tests(unittest.TestCase):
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
        events = []
        intents = []
        for i, text in enumerate(texts):
            eid = mem.add_event("决定", f"记录事实：{text}", ts=ts + i, project=project)
            events.append(eid)
            intents.append({"operation": "ADD", "file": "context.md", "section": "facts",
                            "text": text, "evidence": [eid], "reason": "seed"})
        result = mem.dreaming_engine(client=ScriptedClient([intents])).run_scope(
            project, "manual", now=ts + len(texts) + 1)
        self.assertEqual(result["status"], "ok", result)
        by_text = self.claims_by_text(mem, project)
        claims = [by_text[text] for text in texts]
        return events, claims

    def refine_claim(self, mem, project, claim, new_text, evidence_text, ts):
        eid = mem.add_event("决定", evidence_text, ts=ts, project=project)
        intents = [{"operation": "REFINE", "claim_id": claim["id"],
                    "base_version": claim["version"], "text": new_text,
                    "evidence": [eid], "reason": "incremental"}]
        result = mem.dreaming_engine(client=ScriptedClient([intents])).run_scope(
            project, "manual", now=ts)
        self.assertEqual(result["status"], "ok", result)
        return eid

    # ------------------------------------------------------------------ T05

    def test_t05_deep_run_verifies_and_keeps_modifications_as_reviewed_proposals(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        (ids, claims) = self.seed_claims(mem, "alpha", ["事实甲", "事实乙", "事实丙"])
        a, b, c = claims
        self.assertTrue(all(cl["status"] == "pending" for cl in claims))
        before_raw = self.context_path("alpha").read_text(encoding="utf-8")
        client = DeepFakeClient(stage_b=[{
            "verifications": [
                {"claim_id": a["id"], "base_version": a["version"],
                 "reason": "有充分证据", "event_ids": [ids[0]]},
            ],
            "proposals": [
                {"claim_id": b["id"], "operation": "MODIFY", "new_text": "事实乙（修正）",
                 "support_event_ids": [ids[1]], "reason": "修正", "confidence": 0.9},
            ],
        }])
        engine = deep_engine(mem, client=client)
        run = engine.create_run({"current_project": "alpha", "mode": "all",
                                 "max_model_calls": 10, "max_tool_calls": 0})
        self.assertEqual(run["status"], "ok", run)
        detail = run["detail"]
        self.assertEqual(len(detail["verifications"]), 1)
        self.assertEqual(detail["verifications"][0]["status"], "applied")
        self.assertEqual(detail["proposals"][0]["status"], "open")
        self.assertFalse(detail["proposals"][0]["auto_commit"])

        after = self.claims_by_text(mem, "alpha")
        self.assertEqual(after[a["text"]]["status"], "deep_verified")
        self.assertEqual(after[b["text"]]["status"], "pending")
        self.assertEqual(after[b["text"]]["text"], "事实乙")
        self.assertEqual(after[b["text"]]["version"], b["version"])
        self.assertEqual(after[c["text"]]["status"], "pending")
        self.assertEqual(self.context_path("alpha").read_text(encoding="utf-8"),
                         before_raw)

        result = engine.apply(run["id"], {
            "idempotency_key": "t05-reject-b",
            "revision": 1,
            "decisions": [{"claim_id": b["id"], "action": "reject"}],
        })
        self.assertEqual(result["rejected"], [b["id"]])
        self.assertEqual(result["applied"], [])
        final = self.claims_by_text(mem, "alpha")
        self.assertEqual(final["事实乙"]["status"], "pending")
        self.assertEqual(final["事实乙"]["version"], b["version"])
        self.assertEqual(self.context_path("alpha").read_text(encoding="utf-8"),
                         before_raw)

    # ------------------------------------------------------------------ T06

    def test_t06_followup_revisions_apply_edit_reject_and_idempotency(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        ids, claims = self.seed_claims(mem, "alpha", ["条目一", "条目二", "条目三"])
        a, b, c = claims
        initial = []
        for claim, new_text, eid in (
            (a, "条目一 v1", ids[0]), (b, "条目二 v1", ids[1]), (c, "条目三 v1", ids[2]),
        ):
            initial.append({"claim_id": claim["id"], "operation": "MODIFY",
                            "new_text": new_text, "support_event_ids": [eid],
                            "reason": "初版提案", "confidence": 0.8})
        followup_props = []
        for claim, new_text, eid in (
            (a, "条目一 v2", ids[0]), (b, "条目二 v2", ids[1]), (c, "条目三 v2", ids[2]),
        ):
            followup_props.append({"claim_id": claim["id"], "operation": "MODIFY",
                                   "new_text": new_text, "support_event_ids": [eid],
                                   "reason": "追问修订", "confidence": 0.9})
        client = DeepFakeClient(
            stage_b=[{"verifications": [], "proposals": initial}],
            followup=[{"proposals": followup_props, "answer": "已修订"}],
        )
        engine = deep_engine(mem, client=client)
        run = engine.create_run({"current_project": "alpha", "mode": "all",
                                 "max_model_calls": 10, "max_tool_calls": 0})
        self.assertEqual(run["status"], "ok", run)
        before_followup = self.context_path("alpha").read_text(encoding="utf-8")
        followed = engine.followup(run["id"], {"question": "请核对这三条"})
        detail = followed["detail"]
        self.assertEqual(detail["revision"], 2)
        self.assertEqual(self.context_path("alpha").read_text(encoding="utf-8"),
                         before_followup)
        old_open = [p for p in detail["proposals"] if p["revision"] == 1]
        new_open = [p for p in detail["proposals"] if p["revision"] == 2]
        self.assertTrue(all(p["status"] == "superseded" for p in old_open))
        self.assertTrue(all(p["status"] == "open" for p in new_open))

        # Revision 1 is stale after follow-up.
        with self.assertRaises(DreamConflictError):
            engine.apply(run["id"], {
                "idempotency_key": "stale-rev1",
                "revision": 1,
                "decisions": [{"claim_id": a["id"], "action": "accept"}],
            })

        body = {
            "idempotency_key": "t06-apply",
            "revision": 2,
            "decisions": [
                {"claim_id": a["id"], "action": "edit", "text": "条目一 人工修订"},
                {"claim_id": b["id"], "action": "reject"},
                {"claim_id": c["id"], "action": "accept"},
            ],
        }
        applied = engine.apply(run["id"], body)
        self.assertEqual(applied["applied"], [a["id"], c["id"]])
        self.assertEqual(applied["rejected"], [b["id"]])
        raw = self.context_path("alpha").read_text(encoding="utf-8")
        self.assertIn("- 条目一 人工修订\n", raw)
        self.assertIn("- 条目二\n", raw)
        self.assertIn("- 条目三 v2\n", raw)
        self.assertNotIn("条目二 v2", raw)
        after = self.claims_by_text(mem, "alpha")
        self.assertEqual(after["条目一 人工修订"]["status"], "human_confirmed")
        self.assertEqual(after["条目二"]["status"], "pending")
        self.assertEqual(after["条目三 v2"]["status"], "human_confirmed")
        version_after = self.context_path("alpha").stat().st_mtime_ns
        replay = engine.apply(run["id"], body)
        self.assertTrue(replay.get("idempotent"))
        self.assertEqual(self.context_path("alpha").read_text(encoding="utf-8"), raw)
        self.assertEqual(self.context_path("alpha").stat().st_mtime_ns, version_after)

    # ------------------------------------------------------------------ T07

    def test_t07_stale_baseline_conflicts_preserve_new_version_and_external_edit(self):
        # Part 1: incremental commit during Stage B.
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        ids, claims = self.seed_claims(mem, "alpha", ["事实甲", "事实乙"])
        a, b = claims
        for n in (2, 3):
            b = mem.store.dream_claim_get(b["id"])
            self.refine_claim(mem, "alpha", b, f"事实乙 v{n}",
                              f"补充证据 {n}", 1000.0 + 10 * n)
        b = mem.store.dream_claim_get(b["id"])
        self.assertEqual(b["version"], 3)
        self.assertEqual(b["status"], "pending")

        def mutate_during_stage_b(messages, tools):
            current = self.claims_by_text(mem, "alpha")["事实乙 v3"]
            self.refine_claim(mem, "alpha", current, "事实乙 v4",
                              "并发新增证据", 2000.0)
            return {
                "verifications": [
                    {"claim_id": b["id"], "base_version": 3,
                     "reason": "基于 v3 的验证", "event_ids": [ids[1]]},
                ],
                "proposals": [],
            }

        client = DeepFakeClient(stage_b=[mutate_during_stage_b])
        engine = deep_engine(mem, client=client)
        run = engine.create_run({"current_project": "alpha", "mode": "all",
                                 "max_model_calls": 10, "max_tool_calls": 0})
        self.assertEqual(run["status"], "ok", run)
        detail = run["detail"]
        current = self.claims_by_text(mem, "alpha")["事实乙 v4"]
        self.assertEqual(current["status"], "pending")
        self.assertEqual(current["version"], 4)
        self.assertIn("- 事实乙 v4\n", self.context_path("alpha").read_text(encoding="utf-8"))
        self.assertNotIn("- 事实乙 v3\n", self.context_path("alpha").read_text(encoding="utf-8"))
        conflicts = detail["verification_conflicts"]
        self.assertTrue(any(c.get("claim_id") == b["id"] and c.get("latest_diff")
                            for c in conflicts), conflicts)

        # Part 2: external manual edit while Stage B is running.
        mem2, _ = self.make_mem(db=self.root / "t07b.db",
                                front=self.root / "front-t07b")
        mem2.add_project("beta")
        ids2, claims2 = self.seed_claims(mem2, "beta", ["条目甲", "条目乙"])
        a2, b2 = claims2
        path = self.root / "front-t07b" / "projects" / "beta" / "context.md"

        def manual_edit_during_stage_b(messages, tools):
            raw = path.read_text(encoding="utf-8")
            path.write_text(raw.replace("- 条目甲\n", "- 条目甲 手工修改\n"),
                            encoding="utf-8")
            return {
                "verifications": [],
                "proposals": [
                    {"claim_id": a2["id"], "operation": "MODIFY",
                     "new_text": "条目甲 自动修改", "support_event_ids": [ids2[0]],
                     "reason": "基于旧文", "confidence": 0.9},
                ],
            }

        engine2 = deep_engine(
            mem2,
            client=DeepFakeClient(stage_b=[manual_edit_during_stage_b]))
        run2 = engine2.create_run({"current_project": "beta", "mode": "all",
                                   "max_model_calls": 10, "max_tool_calls": 0})
        self.assertEqual(run2["status"], "ok", run2)
        raw2 = path.read_text(encoding="utf-8")
        self.assertIn("- 条目甲 手工修改\n", raw2)
        self.assertNotIn("条目甲 自动修改", raw2)
        self.assertEqual(engine2.get_run(run2["id"])["detail"]["proposals"], [])
        self.assertTrue(any("手工修改" in str(c.get("latest_diff") or "")
                            for c in run2["detail"]["conflicts"]),
                        run2["detail"]["conflicts"])

    # ------------------------------------------------------------------ T11

    def test_t11_full_context_and_budget_interruption_with_resume(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        for i in range(1200):
            mem.add_event("结果", f"合成事件 {i:04d}", ts=1000.0 + i, project="alpha")
        client = DeepFakeClient()
        engine = deep_engine(mem, client=client)

        full = engine.create_run({
            "current_project": "alpha", "mode": "all",
            "context_tokens": 200000, "max_output_tokens": 256,
            "max_model_calls": 20, "max_tool_calls": 0,
        })
        self.assertEqual(full["status"], "ok", full)
        fd = full["detail"]
        self.assertEqual(fd["events_total"], 1200)
        self.assertEqual(fd["events_read"], 1200)
        self.assertEqual(fd["events_unread"], 0)
        self.assertEqual(len(fd["batches"]), 1)
        self.assertTrue(fd["stage_a_complete"])
        self.assertTrue(fd["stage_b_done"])
        self.assertEqual(fd["model_calls_total"], 2)

        partial_client = DeepFakeClient()
        engine = deep_engine(mem, client=partial_client)
        partial = engine.create_run({
            "current_project": "alpha", "mode": "all",
            "context_tokens": 4096, "max_output_tokens": 256,
            "max_model_calls": 2, "max_tool_calls": 0,
        })
        self.assertEqual(partial["status"], "partial", partial)
        pd = partial["detail"]
        self.assertGreater(len(pd["batches"]), 2)
        self.assertEqual(pd["events_total"], 1200)
        self.assertLess(pd["events_read"], 1200)
        self.assertGreater(pd["events_read"], 0)
        self.assertEqual(pd["events_unread"], 1200 - pd["events_read"])
        self.assertEqual(pd["batch_index"], 2)
        self.assertFalse(pd["stage_a_complete"])
        self.assertEqual(pd["model_calls_total"], 2)
        self.assertTrue(pd.get("budget_exhausted"))
        self.assertNotEqual(pd.get("stage"), "done")

        resumed = engine.resume_run(partial["id"], body={"max_model_calls": 100})
        self.assertEqual(resumed["status"], "ok", resumed)
        rd = resumed["detail"]
        self.assertEqual(rd["events_read"], 1200)
        self.assertEqual(rd["events_unread"], 0)
        self.assertTrue(rd["stage_a_complete"])
        self.assertTrue(rd["stage_b_done"])
        # All Stage A batches, one cross-batch synthesis call, and Stage B.
        self.assertEqual(rd["model_calls_total"], len(rd["batches"]) + 2)

    # ------------------------------------------------------------------ T14

    def test_t14_rejected_and_restored_proposals_not_repeated_and_noop_is_quiet(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        ids, claims = self.seed_claims(mem, "alpha", ["待改条目", "恢复条目"])
        a, b = claims
        proposal = {
            "claim_id": a["id"], "operation": "MODIFY",
            "new_text": "待改条目 新版", "support_event_ids": [ids[0]],
            "reason": "建议修改", "confidence": 0.9,
        }
        engine = deep_engine(
            mem,
            client=DeepFakeClient(stage_b=[
                {"verifications": [], "proposals": [proposal]},
                {"verifications": [], "proposals": [proposal]},
            ]))
        run = engine.create_run({"current_project": "alpha", "mode": "all",
                                 "max_model_calls": 10, "max_tool_calls": 0})
        self.assertEqual(run["status"], "ok", run)
        engine.apply(run["id"], {
            "idempotency_key": "t14-reject-a",
            "revision": 1,
            "decisions": [{"claim_id": a["id"], "action": "reject"}],
        })
        rerun = engine.create_run({"current_project": "alpha", "mode": "all",
                                   "max_model_calls": 10, "max_tool_calls": 0})
        self.assertEqual(rerun["status"], "ok", rerun)
        self.assertEqual(rerun["detail"]["proposals"], [])
        self.assertTrue(any(s.get("claim_id") == a["id"]
                            for s in rerun["detail"].get("suppressed") or []))

        # Restore previous confirmed version after a pending incremental edit whose
        # evidence is then reused by a deep proposal.
        b_claim = self.claims_by_text(mem, "alpha")["恢复条目"]
        engine.confirm_claim(b_claim["id"])
        confirmed = self.claims_by_text(mem, "alpha")["恢复条目"]
        ev = self.refine_claim(mem, "alpha", confirmed, "恢复条目 临时修改",
                               "新证据用于后续提议", 3000.0)
        engine.restore_claim(b_claim["id"], version=2)
        restored = self.claims_by_text(mem, "alpha")["恢复条目"]
        self.assertEqual(restored["text"], "恢复条目")
        self.assertEqual(restored["status"], "human_confirmed")
        restore_proposal = {
            "claim_id": b_claim["id"], "operation": "MODIFY",
            "new_text": "恢复条目 又改", "support_event_ids": [ev],
            "reason": "复用旧证据", "confidence": 0.8,
        }
        engine.client.stage_b = [{"verifications": [], "proposals": [restore_proposal]}]
        restored_run = engine.create_run({"current_project": "alpha", "mode": "all",
                                          "max_model_calls": 10, "max_tool_calls": 0})
        self.assertEqual(restored_run["status"], "ok", restored_run)
        self.assertEqual(restored_run["detail"]["proposals"], [])
        self.assertTrue(any(s.get("claim_id") == b_claim["id"]
                            for s in restored_run["detail"].get("suppressed") or []))

        # No substantive changes: run completes and leaves documents untouched.
        files = [self.context_path("alpha"), self.prefs]
        if not self.prefs.exists():
            self.prefs.parent.mkdir(parents=True, exist_ok=True)
            self.prefs.write_text("# 偏好\n\n- 保留\n", encoding="utf-8")
        before = {p: (p.read_bytes(), p.stat().st_mtime_ns) for p in files}
        noop_client = DeepFakeClient(stage_b=[{"verifications": [], "proposals": []}])
        noop_engine = deep_engine(mem, client=noop_client)
        noop = noop_engine.create_run({"current_project": "alpha", "mode": "all",
                                       "max_model_calls": 10, "max_tool_calls": 0})
        self.assertEqual(noop["status"], "ok", noop)
        self.assertEqual(noop["detail"]["proposals"], [])
        self.assertEqual(noop["detail"]["verifications"], [])
        for p in files:
            self.assertEqual((p.read_bytes(), p.stat().st_mtime_ns), before[p])

    # ------------------------------------------------------- control-plane API

    def test_api_estimate_create_get_apply_and_rollback(self):
        mem, settings = self.make_mem()
        mem.add_project("alpha")
        ids, claims = self.seed_claims(mem, "alpha", ["接口条目"])
        claim = claims[0]
        mem.close()
        fake = DeepFakeClient(stage_b=[{
            "verifications": [],
            "proposals": [{
                "claim_id": claim["id"], "operation": "MODIFY",
                "new_text": "接口条目 修订", "support_event_ids": [ids[0]],
                "reason": "API 测试", "confidence": 0.9,
            }],
        }])
        daemon = Daemon(settings, api_token=TOKEN, dream_client=fake)
        encoder_patch = patch.object(EventMem, "encoder", lambda self: FakeEncoder())
        encoder_patch.start()
        self.addCleanup(encoder_patch.stop)
        server = make_server(daemon, "127.0.0.1", 0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(lambda: (server.shutdown(), thread.join(), daemon.close_mem()))

        def request(path, method="GET", body=None):
            data = json.dumps(body or {}).encode("utf-8") if method != "GET" else None
            req = Request(f"http://127.0.0.1:{server.server_port}{path}",
                          data=data, method=method,
                          headers={"Authorization": f"Bearer {TOKEN}",
                                   "Content-Type": "application/json"})
            try:
                with urlopen(req, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode("utf-8"))
            except HTTPError as exc:
                return exc.code, json.loads(exc.read().decode("utf-8"))

        status, est = request("/api/dream/estimate", "POST",
                              {"current_project": "alpha", "mode": "all"})
        self.assertEqual(status, 200, est)
        self.assertEqual(est["events_count"], 1)
        status, run = request("/api/dream/runs", "POST",
                             {"current_project": "alpha", "mode": "all", "max_model_calls": 4})
        self.assertEqual(status, 200, run)
        run_id = run["id"]
        status, listed = request("/api/dream/runs")
        self.assertEqual(status, 200)
        self.assertTrue(any(r["id"] == run_id for r in listed["runs"]))
        status, fetched = request(f"/api/dream/runs/{run_id}")
        self.assertEqual(status, 200, fetched)
        status, applied = request(f"/api/dream/runs/{run_id}/apply", "POST", {
            "idempotency_key": "api-apply-1", "revision": 1,
            "decisions": [{"claim_id": claim["id"], "action": "accept"}],
        })
        self.assertEqual(status, 200, applied)
        self.assertEqual(applied["applied"], [claim["id"]])
        self.assertIn("- 接口条目 修订\n",
                      self.context_path("alpha").read_text(encoding="utf-8"))
        status, rolled = request(f"/api/dream/runs/{run_id}/rollback", "POST",
                                 {"idempotency_key": "api-rollback-1"})
        self.assertEqual(status, 200, rolled)
        self.assertIn("- 接口条目\n",
                      self.context_path("alpha").read_text(encoding="utf-8"))
        # Stale revision / missing key / auth errors use existing JSON error format.
        status, err = request(f"/api/dream/runs/{run_id}/apply", "POST",
                              {"revision": 1, "decisions": []})
        self.assertEqual(status, 400, err)
        self.assertIn("error", err)
        req = Request(f"http://127.0.0.1:{server.server_port}/api/dream/runs",
                      method="GET")
        with self.assertRaises(HTTPError) as ctx:
            urlopen(req, timeout=5)
        self.assertEqual(ctx.exception.code, 401)

    def test_api_claims_status_and_query_filters(self):
        mem, settings = self.make_mem()
        mem.add_project("alpha")
        _, claims = self.seed_claims(mem, "alpha", ["队列条目"])
        claim = claims[0]
        mem.close()
        daemon = Daemon(settings, api_token=TOKEN)
        encoder_patch = patch.object(EventMem, "encoder", lambda self: FakeEncoder())
        encoder_patch.start()
        self.addCleanup(encoder_patch.stop)
        server = make_server(daemon, "127.0.0.1", 0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(lambda: (server.shutdown(), thread.join(), daemon.close_mem()))

        def get(path):
            req = Request(f"http://127.0.0.1:{server.server_port}{path}",
                          headers={"Authorization": f"Bearer {TOKEN}"})
            try:
                with urlopen(req, timeout=5) as resp:
                    return resp.status, json.loads(resp.read().decode("utf-8"))
            except HTTPError as exc:
                return exc.code, json.loads(exc.read().decode("utf-8"))

        status, listed = get("/api/dream/claims")
        self.assertEqual(status, 200, listed)
        self.assertTrue(any(c["id"] == claim["id"] for c in listed["claims"]))
        status, filtered = get("/api/dream/claims?status=detached")
        self.assertEqual(status, 200, filtered)
        self.assertFalse(any(c["id"] == claim["id"] for c in filtered["claims"]))
        status, pending = get("/api/dream/claims?status=pending&project=alpha")
        self.assertEqual(status, 200, pending)
        self.assertTrue(any(c["id"] == claim["id"] for c in pending["claims"]))
        status, detail = get(f"/api/dream/claims/{claim['id']}")
        self.assertEqual(status, 200, detail)
        self.assertEqual(detail["id"], claim["id"])
        self.assertIn("versions", detail)
        status, ops = get("/api/dream/status")
        self.assertEqual(status, 200, ops)
        self.assertIn("enabled", ops)
        self.assertIn("llm_configured", ops)
        self.assertIsInstance(ops["scopes"], list)

    def test_clean_markdown_prompts_and_admission_rules(self):
        import re as _re
        from eventmem_core.deep_dreaming import STAGE_A_SYSTEM, STAGE_B_SYSTEM

        self.assertIn("on-demand", STAGE_A_SYSTEM)
        self.assertIn("open_questions", STAGE_A_SYSTEM)
        self.assertIn("Front memory admission standard", STAGE_B_SYSTEM)
        self.assertIn("one-off subtask outcomes", STAGE_B_SYSTEM)

        mem, _ = self.make_mem()
        mem.add_project("alpha")
        e1 = mem.add_event("决定", "统一使用 UTF-8 LF", project="alpha", ts=1700000000.0)
        e2 = mem.add_event("变更", "补充 LF 校验脚本", project="alpha", ts=1700086400.0)
        e3 = mem.add_event("结果", "独立的新事件没有被已有 claim 引用", project="alpha", ts=1700172800.0)
        mem.store.add_edge(e2, e1, "细化", 1.0, "human")
        self.seed_claims(mem, "alpha", ["旧规则"], ts=1700000000.0)
        existing = self.claims_by_text(mem, "alpha")["旧规则"]
        # Confirm baseline matches current text -> Stage B must NOT duplicate last_confirmed.
        mem.dreaming_engine().confirm_claim(existing["id"], now=1700001000.0)
        existing = self.claims_by_text(mem, "alpha")["旧规则"]
        # Also create a pending claim whose text diverged from its confirmed baseline.
        self.refine_claim(mem, "alpha", existing, "旧规则 临时改写", "新证据", 1700090000.0)

        client = DeepFakeClient(stage_a={
            "findings": [{
                "statement": "独立跨任务发现", "event_ids": [e3],
                "kind": "pattern", "confidence": 0.9,
            }],
            "key_points": [],
            "open_questions": [],
        })
        engine = deep_engine(mem, client=client)
        run = engine.create_run({"current_project": "alpha", "mode": "all",
                                 "context_tokens": 8192, "max_model_calls": 10})
        self.assertEqual(run["status"], "ok", run.get("error"))

        stage_a_calls = [c for c in client.calls if "blind discovery stage" in c[0]["content"]]
        stage_b_calls = [c for c in client.calls if "validation and proposal stage" in c[0]["content"]]
        self.assertEqual(len(stage_a_calls), 1)
        # Orphan finding and existing claim fit together -> must stay in 1 Stage B batch!
        self.assertEqual(len(stage_b_calls), 1)

        a_user = stage_a_calls[0][1]["content"]
        self.assertIn("## Events", a_user)
        self.assertRegex(a_user, r"\[\d{4}-\d{2}-\d{2}\]")
        self.assertIsNone(_re.search(r"1700000000\.\d+", a_user))
        self.assertNotIn("context_tokens", a_user)
        self.assertNotIn("max_model_calls", a_user)
        self.assertNotIn('"viewpoint": "unknown"', a_user)
        # Relation pointer stays compact without copying neighbor event body.
        self.assertIn(f"#{e2}", a_user)
        self.assertEqual(a_user.count("统一使用 UTF-8 LF"), 1)

        b_user = stage_b_calls[0][1]["content"]
        self.assertIn("## Stage A Findings", b_user)
        self.assertIn("## Current Front Memory & Claims", b_user)
        self.assertNotIn("context_tokens", b_user)
        # Diverged pending claim shows last_confirmed once, and current text once.
        self.assertEqual(b_user.count("旧规则 临时改写"), 1)
        self.assertIn("last_confirmed", b_user)
        self.assertEqual(b_user.count("独立跨任务发现"), 1)
        # Stage A finding evidence is pre-attached under ## Cited Evidence.
        self.assertIn("## Cited Evidence", b_user)
        self.assertIn("独立的新事件没有被已有 claim 引用", b_user)

    def test_deep_add_reuses_existing_heading_and_rejects_unknown_section(self):
        mem, _ = self.make_mem()
        mem.add_project("alpha")
        e1 = mem.add_event("决定", "统一交付到指定目录", project="alpha", ts=1700000000.0)
        mem.add_project("beta")
        e2 = mem.add_event("结果", "无关外部事件", project="beta", ts=1700000001.0)
        mem.front.write_context("alpha", "# 项目基本信息\n\n- 现有规则\n")

        # 1. Existing heading "项目基本信息" succeeds and inserts directly under it.
        client = DeepFakeClient(
            stage_a={"findings": [{"statement": "交付路径规则", "event_ids": [e1],
                                   "kind": "fact", "confidence": 0.9}],
                     "key_points": [], "open_questions": []},
            stage_b=[{"verifications": [], "proposals": [{
                "claim_id": None, "operation": "ADD", "file": "context.md",
                "section": "项目基本信息", "new_text": "成品统一放到 output/ 目录",
                "reason": "复用现有中文标题", "support_event_ids": [e1], "confidence": 0.9,
            }]}],
        )
        engine = deep_engine(mem, client=client)
        run = engine.create_run({"current_project": "alpha", "mode": "all",
                                 "context_tokens": 8192, "max_model_calls": 10})
        self.assertEqual(run["status"], "ok", run.get("error"))
        prop = run["detail"]["proposals"][0]
        engine.apply(run["id"], {"revision": 1, "idempotency_key": "reuse-heading-1",
                                 "decisions": [{"claim_id": prop["claim_id"], "action": "accept"}]})
        updated = self.context_path("alpha").read_text(encoding="utf-8")
        self.assertIn("# 项目基本信息\n\n- 现有规则\n- 成品统一放到 output/ 目录", updated)
        self.assertNotIn("## facts", updated)
        self.assertNotIn("## context", updated)

        # 2. Bogus non-existent section is still rejected.
        bad_client = DeepFakeClient(
            stage_b=[{"verifications": [], "proposals": [{
                "claim_id": None, "operation": "ADD", "file": "context.md",
                "section": "不存在的分区", "new_text": "非法条目",
                "reason": "test", "support_event_ids": [e1], "confidence": 0.9,
            }]}],
        )
        bad_run = deep_engine(mem, client=bad_client).create_run(
            {"current_project": "alpha", "mode": "all",
             "context_tokens": 8192, "max_model_calls": 10})
        self.assertNotEqual(bad_run["status"], "ok")
        self.assertIn("existing document heading", str(bad_run.get("error") or ""))

        # 3. Cross-project finding event must NOT leak into ## Cited Evidence.
        iso_client = DeepFakeClient(
            stage_a={"findings": [{"statement": "跨项目测试", "event_ids": [e1],
                                   "kind": "fact", "confidence": 0.8}],
                     "key_points": [], "open_questions": []},
        )
        # Inject unreadable event_id directly into _stage_b_messages to verify filter.
        ctx, _base = deep_engine(mem, client=iso_client)._build_stage_context(
            {"project": "alpha", "mode": "all", "modifiable_targets": ["project:alpha"],
             "cross_project_read": False, "allow_global_prefs": False},
            {"event_ids": [e1], "findings": [], "open_questions": []},
        )
        msgs = deep_engine(mem, client=iso_client)._stage_b_messages(
            {"project": "alpha", "mode": "all", "modifiable_targets": ["project:alpha"],
             "cross_project_read": False, "allow_global_prefs": False},
            ctx, [], [{"id": "f0", "statement": "probe", "event_ids": [e1, e2],
                       "kind": "fact", "confidence": 0.9}],
        )
        self.assertIn("统一交付到指定目录", msgs[1]["content"])
        self.assertNotIn("无关外部事件", msgs[1]["content"])


    def test_summary_heading_stripped_and_validation_retries_once(self):
        from eventmem_core.dreaming import _clean_summary
        from eventmem_core.front_memory import FrontMemory

        # Leading markdown heading should be stripped before length check.
        body_text = "x" * (FrontMemory.MAX_SUMMARY_CHARS - 10)
        cleaned = _clean_summary(f"# Project Summary\n\n{body_text}")
        self.assertEqual(cleaned, body_text)
        self.assertLessEqual(len(cleaned), FrontMemory.MAX_SUMMARY_CHARS)

        mem, _ = self.make_mem()
        mem.add_project("summ")
        eid = mem.add_event("决定", "明确项目目标与交付标准", ts=2000.0, project="summ")
        too_long = "# Summary\n\n" + ("a" * (FrontMemory.MAX_SUMMARY_CHARS + 30))
        concise = "简洁单行项目简介"
        client = ScriptedClient([
            [{"operation": "EDIT_DOC", "file": "summary.md", "content": too_long,
              "evidence": [eid], "reason": "initial"}],
            [{"operation": "EDIT_DOC", "file": "summary.md", "content": concise,
              "evidence": [eid], "reason": "shortened"}],
        ])
        result = mem.dreaming_engine(client=client).run_scope("summ", "manual", now=2001.0)
        self.assertEqual(result["status"], "ok", result)
        self.assertEqual(result["model_calls"], 2)
        summary_path = self.front / "projects" / "summ" / "summary.md"
        self.assertEqual(summary_path.read_text(encoding="utf-8").strip(), concise)


if __name__ == "__main__":
    unittest.main()
