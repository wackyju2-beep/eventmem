"""v0.7.0 M1 Dreaming: claims, managed Markdown sync, and Incremental engine.

The engine owns a deliberately small, read-only exploration loop around an
independent OpenAI-compatible chat model.  It never touches normal recall
rendering: review status and internal IDs live only in the database and in
the management API.
"""

from __future__ import annotations

import datetime
import difflib
import hashlib
import json
import os
import re
import threading
import time
import uuid
from contextlib import contextmanager, nullcontext
from pathlib import Path
from typing import Any, Iterable, Mapping, Optional

from .dream_llm import DreamingLLMError, create_client, message_tool_calls
from .front_memory import FrontConflict, FrontMemory
from .settings import DreamingPolicy, resolve_dreaming_llm

USER_FILE = "user-preferences.md"
SUMMARY_FILE = "summary.md"
CONTEXT_FILE = "context.md"
FILE_SECTIONS = {
    USER_FILE: ("preferences", "communication", "workflow", "other"),
    SUMMARY_FILE: ("summary",),
    CONTEXT_FILE: ("context", "facts", "decisions", "constraints", "open", "other"),
}
DOC_SECTION = "__doc__"
DEFAULT_SECTION = {USER_FILE: "preferences", CONTEXT_FILE: "context", SUMMARY_FILE: "summary"}
ACTIVE_STATUSES = ("pending", "human_confirmed", "deep_verified")
OPS = ("ADD", "REINFORCE", "REFINE", "SUPERSEDE", "CHALLENGE", "RETIRE", "EDIT_DOC")
COLD_DOC_CHARS = 300
TARGET_DOC_CHARS = {
    CONTEXT_FILE: 2400,
    USER_FILE: 3000,
    SUMMARY_FILE: FrontMemory.MAX_SUMMARY_CHARS,
}

_CORRECTION_CUES = (
    "纠正", "更正", "改回", "不是", "而是", "改为", "不再", "别再", "不要", "取消",
    "actually", "correction", "corrected", "instead", "no longer", "not ", "don't", "do not",
)
_LONG_TERM_CUES = (
    "以后", "今后", "永远", "持续", "所有项目", "一律", "默认",
    "from now", "always", "default", "all projects", "going forward",
)
_TEMPORARY_CUES = (
    "仅本次", "临时", "暂时", "演示", "这一次", "只此一次",
    "今天", "今日", "tonight", "today",
    "for now", "temporary", "temporarily", "this time", "just this once",
)


def _conversation_entry(message: Mapping[str, Any]) -> dict[str, Any]:
    """Normalize one model/tool message for the persisted conversation view."""
    role = str(message.get("role") or "assistant")
    content = message.get("content")
    if content is None:
        content_text = ""
    elif isinstance(content, str):
        content_text = content
    else:
        content_text = json.dumps(content, ensure_ascii=False)
    entry: dict[str, Any] = {"role": role, "content": content_text}
    if role == "assistant":
        reasoning = message.get("reasoning")
        if isinstance(reasoning, str) and reasoning:
            entry["reasoning"] = reasoning
        calls = message_tool_calls(message)
        if calls:
            entry["tool_calls"] = [
                {
                    "id": str(call.get("id") or ""),
                    "name": str(call.get("name") or ""),
                    "arguments": call.get("arguments")
                    if isinstance(call.get("arguments"), str)
                    else json.dumps(call.get("arguments") or {}, ensure_ascii=False),
                }
                for call in calls
            ]
    elif role == "tool":
        if message.get("name"):
            entry["name"] = str(message.get("name"))
        if message.get("tool_call_id"):
            entry["tool_call_id"] = str(message.get("tool_call_id"))
    return entry


def _conversation_entries(raw: Any) -> list[dict[str, Any]]:
    """Decode a stored conversation (JSON string or list) into normalized entries."""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (TypeError, ValueError):
            return []
    if not isinstance(raw, list):
        return []
    out: list[dict[str, Any]] = []
    for item in raw:
        if isinstance(item, Mapping):
            out.append(_conversation_entry(item))
    return out


def _conversation_history_text(entries: list[dict[str, Any]], limit: int = 12000) -> str:
    """Compact human-readable history used in focused revision prompts."""
    lines: list[str] = []
    for item in entries:
        role = str(item.get("role") or "")
        if role == "system":
            continue
        if role == "tool":
            continue
        label = {"user": "用户", "assistant": "助手"}.get(role, role or "消息")
        text = str(item.get("content") or "").strip()
        if item.get("tool_calls"):
            names = ", ".join(str(c.get("name") or "") for c in item["tool_calls"]
                              if isinstance(c, Mapping))
            text = (text + " " if text else "") + f"[调用工具: {names}]"
        if text:
            lines.append(f"{label}: {text}")
    joined = "\n".join(lines)
    return joined[-limit:] if len(joined) > limit else joined


class DreamingError(RuntimeError):
    """A run-level failure; the cursor must not advance."""


class _ToolInputError(DreamingError):
    """A recoverable parameter/lookup error returned to the model as tool output."""


class DreamConflictError(DreamingError):
    """A stale revision / baseline conflict; the caller must re-read first."""

    def __init__(self, message: str, *, latest_diff: str = "",
                 details: Optional[Mapping[str, Any]] = None) -> None:
        super().__init__(message)
        self.message = str(message)
        self.latest_diff = str(latest_diff or "")
        self.details = dict(details or {})


class DreamValidationError(DreamingError):
    """The model returned an invalid or unsafe intent; the cursor must not advance."""


def _sha(text: str) -> str:
    return hashlib.sha256(str(text).encode("utf-8")).hexdigest()


def _evidence_fp(ids: Iterable[Any]) -> str:
    return hashlib.sha256(json.dumps(sorted({int(x) for x in ids}),
                                     separators=(",", ":")).encode()).hexdigest()


def _change_payload(change: Mapping[str, Any]) -> dict[str, Any]:
    payload = change.get("payload") if isinstance(change, Mapping) else None
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except (TypeError, ValueError):
            payload = None
    return dict(payload) if isinstance(payload, Mapping) else {}


def _version_evidence_parts(version: Mapping[str, Any]) -> tuple[set[int], set[int]]:
    """Return (support_ids, oppose_ids) from a version's evidence JSON."""
    raw = version.get("evidence")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (TypeError, ValueError):
            raw = None
    support: set[int] = set()
    oppose: set[int] = set()
    if isinstance(raw, dict):
        oppose_keys = {"oppose", "oppose_ids", "oppose_event_ids", "challenge"}
        support_keys = {"support", "support_ids", "support_event_ids"}
        seen_named = False
        for key, value in raw.items():
            if key in support_keys or key in oppose_keys:
                seen_named = True
            if isinstance(value, (list, tuple)):
                for x in value:
                    try:
                        eid = int(x)
                    except (TypeError, ValueError):
                        continue
                    if key in oppose_keys:
                        oppose.add(eid)
                    else:
                        support.add(eid)
        if not seen_named:
            # Legacy dict shape: treat every value as supporting evidence.
            for value in raw.values():
                if isinstance(value, (list, tuple)):
                    for x in value:
                        try:
                            support.add(int(x))
                        except (TypeError, ValueError):
                            pass
    elif isinstance(raw, (list, tuple)):
        for x in raw:
            try:
                support.add(int(x))
            except (TypeError, ValueError):
                pass
    return support, oppose


def _version_evidence_ids(version: Mapping[str, Any]) -> list[int]:
    support, oppose = _version_evidence_parts(version)
    return sorted(support | oppose)


def _relations_evidence(relations: Mapping[int, str]) -> dict[str, list[int]]:
    """Serialize a relation map for ``dream_versions.evidence``."""
    support = sorted(int(eid) for eid, rel in relations.items()
                     if str(rel).lower() not in ("oppose", "challenge"))
    oppose = sorted(int(eid) for eid, rel in relations.items()
                    if str(rel).lower() in ("oppose", "challenge"))
    out: dict[str, list[int]] = {"support": support}
    if oppose:
        out["oppose"] = oppose
    return out


def _event_fp(event: Mapping[str, Any]) -> str:
    payload = {
        "id": event.get("id"), "text": event.get("text"), "kind": event.get("kind"),
        "ts": event.get("ts"), "project": event.get("project"),
        "viewpoint": event.get("viewpoint"),
    }
    return hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True,
                                     default=str).encode("utf-8")).hexdigest()


def _edges_fp(edges: Iterable[Mapping[str, Any]]) -> str:
    rows = sorted(
        (int(e.get("src", 0)), int(e.get("dst", 0)), str(e.get("rel", "")))
        for e in edges
    )
    return hashlib.sha256(json.dumps(rows, separators=(",", ":")).encode()).hexdigest()


def _est_tokens(text: Any) -> int:
    raw = text if isinstance(text, str) else json.dumps(text, ensure_ascii=False, default=str)
    return max(1, int(len(raw) / 2.5 + 0.999))


_TOOL_OUTPUT_CHARS = 6000


def _tool_content(result: Any) -> str:
    content = json.dumps(result, ensure_ascii=False, default=str)
    if len(content) > _TOOL_OUTPUT_CHARS:
        content = content[:_TOOL_OUTPUT_CHARS] + "…[truncated]"
    return content


def _clean_line(text: Any) -> str:
    return " ".join(str(text or "").replace("\r\n", "\n").replace("\r", "\n").split())


def _clean_summary(text: Any) -> str:
    raw = str(text or "").replace("\r\n", "\n").replace("\r", "\n")
    lines = [line.strip() for line in raw.splitlines() if line.strip()]
    while len(lines) > 1 and lines[0].startswith("#"):
        lines.pop(0)
    return _clean_line(" ".join(lines))


def _has_correction(events: Iterable[Mapping[str, Any]]) -> bool:
    for ev in events:
        viewpoint = str(ev.get("viewpoint") or "").strip().lower()
        if viewpoint in ("agent", "assistant", "observed"):
            continue
        text = str(ev.get("text") or "").lower()
        if any(cue in text for cue in _CORRECTION_CUES):
            return True
    return False


def _has_temporary_cue(events: Iterable[Mapping[str, Any]]) -> bool:
    for event in events:
        text = str(event.get("text") or "").lower()
        if any(cue in text for cue in _TEMPORARY_CUES):
            return True
    return False


def _is_explicit_user_preference(events: Iterable[Mapping[str, Any]]) -> bool:
    """A first-person, long-term user instruction can override a confirmed preference."""
    for event in events:
        if str(event.get("viewpoint") or "").strip().lower() != "user":
            continue
        text = str(event.get("text") or "").lower()
        if any(cue in text for cue in _TEMPORARY_CUES):
            continue
        if any(cue in text for cue in _LONG_TERM_CUES):
            return True
    return False


def _split_lines(raw: str) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for line in raw.splitlines(keepends=True):
        if line.endswith("\r\n"):
            out.append((line[:-2], "\r\n"))
        elif line.endswith("\n"):
            out.append((line[:-1], "\n"))
        elif line.endswith("\r"):
            out.append((line[:-1], "\r"))
        else:
            out.append((line, ""))
    return out


def _join_lines(lines: list[tuple[str, str]]) -> str:
    return "".join(content + ending for content, ending in lines)


def _heading_section(content: str, file: str) -> Optional[str]:
    m = re.match(r"^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$", content)
    if not m:
        return None
    raw = m.group(1).strip().lower()
    aliases = {
        "preferences": "preferences", "user preferences": "preferences", "偏好": "preferences",
        "communication": "communication", "沟通": "communication",
        "workflow": "workflow", "工作流": "workflow",
        "context": "context", "项目信息": "context",
        "facts": "facts", "事实": "facts",
        "decisions": "decisions", "决定": "decisions",
        "constraints": "constraints", "约束": "constraints",
        "open": "open", "待办": "open",
        "other": "other", "其他": "other",
        "summary": "summary", "摘要": "summary",
    }
    return aliases.get(raw, raw)


def _parse_items(raw: str, file: str) -> list[dict[str, Any]]:
    if file == SUMMARY_FILE:
        text = next((line.strip() for line in raw.splitlines() if line.strip()), "")
        return [{"section": "summary", "text": text, "line": None}] if text else []
    section = DEFAULT_SECTION[file]
    items: list[dict[str, Any]] = []
    for idx, (content, _ending) in enumerate(_split_lines(raw)):
        heading = _heading_section(content, file)
        if heading is not None:
            section = heading
            continue
        stripped = content.strip()
        if stripped.startswith("- "):
            text = stripped[2:].strip()
            if text:
                items.append({"section": section, "text": text, "line": idx})
    return items


def _summary_text(raw: str) -> str:
    return next((line.strip() for line in raw.splitlines() if line.strip()), "")


def _add_item_line(raw: str, file: str, section: str, text: str) -> str:
    if file == SUMMARY_FILE:
        trailing = "\r\n" if raw.endswith("\r\n") else ("\n" if raw.endswith("\n") or raw == "" else "")
        return text + trailing
    lines = _split_lines(raw)
    newline = "\n"
    if lines:
        for _c, ending in lines:
            if ending:
                newline = ending
                break
    target_section = section or DEFAULT_SECTION[file]
    # Locate an existing heading for the target section.  The implicit default
    # section at the top of a file is also a valid anchor when no heading uses
    # the same name.
    start = None
    end = len(lines)
    default_seen = target_section == DEFAULT_SECTION[file]
    if default_seen and not any(_heading_section(c, file) == target_section for c, _e in lines):
        start = 0
        for i, (content, _ending) in enumerate(lines):
            if _heading_section(content, file) is not None:
                end = i
                break
    else:
        for i, (content, _ending) in enumerate(lines):
            if _heading_section(content, file) == target_section:
                start = i + 1
                end = len(lines)
                for j in range(start, len(lines)):
                    if _heading_section(lines[j][0], file) is not None:
                        end = j
                        break
                break
    if start is None:
        # Append a new section heading.  Keep existing bytes untouched.
        if lines and not lines[-1][1]:
            lines[-1] = (lines[-1][0], newline)
        lines.append((f"## {target_section}", newline))
        lines.append((f"- {text}", newline))
        return _join_lines(lines)
    insert_at = start
    for i in range(start, end):
        if lines[i][0].strip().startswith("- "):
            insert_at = i + 1
    # If the target section was implicit and the file starts with headings, an
    # empty implicit section has start == end == 0; inserting there is correct.
    # The preceding line (and the new line at EOF) must end with a newline;
    # otherwise joining bare lines merges two list items into one line.
    if insert_at > 0 and not lines[insert_at - 1][1]:
        lines[insert_at - 1] = (lines[insert_at - 1][0], newline)
    lines.insert(insert_at, (f"- {text}", newline))
    return _join_lines(lines)


def _replace_item_line(raw: str, file: str, section: str, old_text: str, new_text: str) -> str:
    if file == SUMMARY_FILE:
        if _summary_text(raw) != old_text:
            raise FrontConflict({"file": file, "text": raw})
        trailing = "\r\n" if raw.endswith("\r\n") else ("\n" if raw.endswith("\n") or raw == "" else "")
        return new_text + trailing
    lines = _split_lines(raw)
    current = DEFAULT_SECTION[file]
    found = None
    for i, (content, _ending) in enumerate(lines):
        heading = _heading_section(content, file)
        if heading is not None:
            current = heading
            continue
        if section != "__doc__" and current != section:
            continue
        stripped = content.strip()
        if stripped == f"- {old_text}" or stripped[2:].strip() == old_text and stripped.startswith("- "):
            found = i
            break
    if found is None:
        raise FrontConflict({"file": file, "text": raw})
    content, ending = lines[found]
    prefix_len = len(content) - len(content.lstrip())
    prefix = content[:prefix_len]
    lines[found] = (f"{prefix}- {new_text}", ending)
    return _join_lines(lines)


def _remove_item_line(raw: str, file: str, section: str, text: str) -> str:
    if file == SUMMARY_FILE:
        if _summary_text(raw) != text:
            raise FrontConflict({"file": file, "text": raw})
        return ""
    lines = _split_lines(raw)
    current = DEFAULT_SECTION[file]
    for i, (content, _ending) in enumerate(lines):
        heading = _heading_section(content, file)
        if heading is not None:
            current = heading
            continue
        if current == section and content.strip().startswith("- ") and content.strip()[2:].strip() == text:
            del lines[i]
            return _join_lines(lines)
    raise FrontConflict({"file": file, "text": raw})


_READ_TOOLS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "mem_recall",
            "description": "Read-only memory recall for evidence exploration.",
            "parameters": {"type": "object", "properties": {
                "query": {"type": "string"},
                "budget_tokens": {"type": "integer"},
                "include_stale": {"type": "boolean"},
            }, "required": ["query"]},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "mem_neighbors",
            "description": "Read-only graph neighbours of one event.",
            "parameters": {"type": "object", "properties": {
                "event_id": {"type": "integer"},
                "rels": {"type": "array", "items": {"type": "string"}},
                "depth": {"type": "integer"},
            }, "required": ["event_id"]},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "expand",
            "description": "Read one event and its artifact text.",
            "parameters": {"type": "object", "properties": {"event_id": {"type": "integer"}},
                           "required": ["event_id"]},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "proj_list",
            "description": "List project names.",
            "parameters": {"type": "object", "properties": {}},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_events",
            "description": "List events in this scope, optionally after/before timestamps.",
            "parameters": {"type": "object", "properties": {
                "project": {"type": "string"},
                "after": {"type": "number"}, "before": {"type": "number"},
                "after_ts": {"type": "number"}, "before_ts": {"type": "number"},
                "limit": {"type": "integer"},
            }},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_project",
            "description": "Read managed front-memory (context.md/summary.md for a project, or user-preferences.md for '*' / 'global'). Outside-scope reads are reference-only.",
            "parameters": {"type": "object", "properties": {
                "project": {"type": "string"},
                "file": {"type": "string"},
            }},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_claims",
            "description": "Page active/candidate claims in this scope or another project (ids, file, section, text, status, version, evidence). Outside-scope claims are reference-only.",
            "parameters": {"type": "object", "properties": {
                "project": {"type": "string"},
                "offset": {"type": "integer"}, "limit": {"type": "integer"},
                "file": {"type": "string"}, "section": {"type": "string"},
            }},
        },
    },
    {
        "type": "function",
        "function": {
            "name": "read_evidence",
            "description": "Read evidence rows by event_id or claim_id.",
            "parameters": {"type": "object", "properties": {
                "event_id": {"type": "integer"}, "claim_id": {"type": "string"},
            }},
        },
    },
]


_REGISTRY_LOCK = threading.Lock()
_DREAM_LOCKS: dict[str, threading.RLock] = {}


def _dream_lock_for(store: Any) -> threading.RLock:
    path = getattr(store, "db_path", None) or getattr(store, "path", None)
    key = os.path.realpath(str(path)) if path else f"mem:{id(store)}"
    with _REGISTRY_LOCK:
        lock = _DREAM_LOCKS.get(key)
        if lock is None:
            lock = threading.RLock()
            _DREAM_LOCKS[key] = lock
        return lock


class DreamingEngine:
    def __init__(self, core: Any, *, client: Any = None):
        self.core = core
        self.store = core.store
        self.front: FrontMemory = core.front
        self.policy: DreamingPolicy = core.settings.dreaming
        self.client = client or create_client(resolve_dreaming_llm(self.policy, deep=False))
        self._lock = _dream_lock_for(self.store)

    # --------------------------------------------------------------- helpers

    def _client_available(self) -> bool:
        available = getattr(self.client, "available", None)
        if callable(available):
            try:
                return bool(available())
            except Exception:  # noqa: BLE001
                return False
        if available is not None:
            return bool(available)
        return self.client is not None

    @contextmanager
    def _locked_front(self):
        if not self.front.enabled:
            raise DreamingError("front memory is not configured")
        with self.front.root_lock():
            yield

    def _latest_diff(self, old_text: str, new_text: str) -> str:
        return "\n".join(difflib.unified_diff(
            old_text.splitlines(), new_text.splitlines(),
            fromfile="a/current", tofile="b/latest", lineterm="",
        ))

    def _files(self, scope: str) -> tuple[str, ...]:
        return (USER_FILE,) if scope == "*" else (SUMMARY_FILE, CONTEXT_FILE)

    def _read_raw(self, scope: str, file: str) -> str:
        if file == USER_FILE:
            return self.front.user_snapshot()["text"]
        snap = self.front.project_snapshot(scope)
        return snap["summary"] if file == SUMMARY_FILE else snap["context"]

    def _write_raw(self, scope: str, file: str, expected: str, new: str) -> None:
        if file == USER_FILE:
            self.front.replace_user(new, expected)
            return
        snap = self.front.project_snapshot(scope)
        if file == SUMMARY_FILE:
            if snap["summary"] != expected:
                raise FrontConflict(snap)
            self.front.replace_project(scope, summary=new, expected_summary=expected,
                                       expected_context=snap["context"],
                                       allow_empty_summary=(new == ""))
        else:
            if snap["context"] != expected:
                raise FrontConflict(snap)
            self.front.replace_project(scope, context=new, expected_context=expected,
                                       expected_summary=snap["summary"])

    def _validate_raw(self, scope: str, file: str, raw: str) -> None:
        if file == USER_FILE:
            self.front._validate_user(raw)  # noqa: SLF001 - shared validation contract
        elif file == SUMMARY_FILE:
            self.front._validate_summary(raw, allow_empty=(raw == ""))  # noqa: SLF001
        else:
            if len(raw) > FrontMemory.MAX_CONTEXT_FILE_CHARS:
                raise DreamValidationError("project context is too long")

    # ------------------------------------------------------- crash-safe intents

    def _execute_plan(self, plan: Mapping[str, Any], *, intent_id: Optional[int] = None) -> dict[str, Any]:
        kind = plan.get("type")
        if kind == "incremental":
            return self._exec_incremental_plans(
                list(plan.get("plans") or []), str(plan.get("scope") or ""),
                float(plan.get("now") or 0.0), plan.get("run_id"),
                plan.get("cursor_after"), plan.get("expected_cursor"),
            )
        if kind == "ops":
            return self._exec_ops(list(plan.get("ops") or []), intent_id=intent_id)
        raise DreamingError(f"unknown dreaming intent plan type: {kind!r}")

    def _exec_ops(self, ops: list[dict[str, Any]], *, intent_id: Optional[int] = None) -> dict[str, Any]:
        results: list[Any] = []
        for op in ops:
            kind = op.get("op")
            if kind == "claim_insert":
                self.store.dream_claim_insert(op["fields"])
                results.append(op["fields"].get("id"))
            elif kind == "claim_update":
                self.store.dream_claim_update(str(op["claim_id"]), **dict(op.get("fields") or {}))
            elif kind == "version_add":
                self.store.dream_version_add(**dict(op["args"]))
            elif kind == "version_update":
                self.store.dream_version_update(
                    str(op["claim_id"]), int(op["version"]), **dict(op.get("fields") or {}))
            elif kind == "evidence_add":
                self.store.dream_evidence_add(**dict(op["args"]))
            elif kind == "evidence_set_version":
                self.store.dream_evidence_set_version(
                    str(op["claim_id"]), int(op["version"]), op.get("event_ids"))
            elif kind == "evidence_sync":
                self.store.dream_evidence_sync(
                    str(op["claim_id"]), int(op["version"]),
                    dict(op.get("relations") or {}))
            elif kind == "change_add":
                cid = self.store.dream_change_add(**dict(op["args"]))
                results.append(cid)
            elif kind == "change_resolve":
                self.store.dream_change_resolve(int(op["change_id"]), str(op["status"]),
                                                ts=op.get("ts"))
            elif kind == "resolve_claim_changes":
                for change in self.store.dream_changes_claim(str(op["claim_id"])):
                    if change["status"] == "pending_confirmation":
                        self.store.dream_change_resolve(change["id"], str(op["status"]),
                                                        ts=op.get("ts"))
            elif kind == "run_update":
                self.store.dream_run_update(int(op["run_id"]), **dict(op.get("fields") or {}))
            elif kind == "event_forget":
                self.store.forget(int(op["event_id"]))
            elif kind == "forget_scrub":
                self.store.dream_forget_scrub(
                    int(op["event_id"]), list(op.get("forbidden_texts") or []),
                    list(op.get("delete_claim_ids") or []), now=float(op["now"]),
                    skip_intent_id=intent_id,
                    scrub_claim_ids=list(op.get("scrub_claim_ids") or []) or None,
                    scope=op.get("scope"),
                    project_id=op.get("project_id"),
                )
            else:
                raise DreamingError(f"unknown dreaming intent op: {kind!r}")
        return {"ops": len(ops), "results": results}

    def _execute_intent(self, *, kind: str, scope: str, files: list[dict[str, Any]],
                        plan: Mapping[str, Any], now: float, run_id: Optional[int] = None,
                        claim_id: Optional[str] = None) -> dict[str, Any]:
        """Write-ahead intent: intent row -> atomic Markdown replace -> one SQLite tx.

        A crash leaves a pending intent whose before/after fingerprints let startup
        recovery either finish the missing files + metadata or report a conflict
        without silently overwriting external edits.
        """
        intent_id = self.store.dream_intent_add(
            ts=now, kind=kind, scope=scope, run_id=run_id, claim_id=claim_id,
            files=files, plan=plan,
        )
        changed = [f for f in files if f.get("before") != f.get("after")]
        written: list[dict[str, Any]] = []
        try:
            for item in changed:
                self._write_raw(str(item["scope"]), str(item["file"]),
                                str(item["before"]), str(item["after"]))
                written.append(item)
        except BaseException as exc:
            for item in reversed(written):
                try:
                    self._write_raw(str(item["scope"]), str(item["file"]),
                                    str(item["after"]), str(item["before"]))
                except Exception:  # noqa: BLE001 - best effort rollback
                    pass
            try:
                self.store.dream_intent_update(
                    intent_id, status="conflict", updated_ts=time.time(),
                    error=f"markdown write failed: {type(exc).__name__}: {exc}",
                )
            except Exception:  # noqa: BLE001 - preserve original exception
                pass
            raise
        try:
            with self.store.dream_transaction():
                result = self._execute_plan(plan, intent_id=intent_id)
                self.store.dream_intent_update(
                    intent_id, status="committed", updated_ts=time.time(),
                    result=result, files=[],
                )
        except BaseException as exc:
            for item in reversed(written):
                try:
                    self._write_raw(str(item["scope"]), str(item["file"]),
                                    str(item["after"]), str(item["before"]))
                except Exception:  # noqa: BLE001
                    pass
            try:
                self.store.dream_intent_update(
                    intent_id, status="conflict", updated_ts=time.time(),
                    error=f"metadata commit failed: {type(exc).__name__}: {exc}",
                )
            except Exception:  # noqa: BLE001 - preserve original exception
                pass
            raise
        return result

    def _recover_locked(self) -> list[dict[str, Any]]:
        """Recover pending intents. Caller holds ``self._lock``."""
        recovered: list[dict[str, Any]] = []
        for intent in self.store.dream_intent_pending():
            iid = int(intent["id"])
            files = list(intent.get("files") or [])
            if files and not self.front.enabled:
                # Cannot inspect Markdown; leave the intent pending until front memory exists.
                continue
            try:
                with (self._locked_front() if files else nullcontext()):
                    states: list[str] = []
                    conflict_file: Optional[str] = None
                    for item in files:
                        current = self._read_raw(str(item["scope"]), str(item["file"]))
                        if current == item.get("after"):
                            states.append("after")
                        elif current == item.get("before"):
                            states.append("before")
                        else:
                            conflict_file = str(item["file"])
                            break
                    if conflict_file is not None:
                        self.store.dream_intent_update(
                            iid, status="conflict", updated_ts=time.time(),
                            error=f"recovery conflict: Markdown file {conflict_file} matches "
                                  "neither before nor after fingerprint",
                        )
                        recovered.append({"intent_id": iid, "status": "conflict",
                                  "scope": intent.get("scope")})
                        continue
                    try:
                        for item, state in zip(files, states):
                            if state == "before" and item.get("before") != item.get("after"):
                                self._write_raw(str(item["scope"]), str(item["file"]),
                                                str(item["before"]), str(item["after"]))
                        with self.store.dream_transaction():
                            result = self._execute_plan(intent.get("plan") or {}, intent_id=iid)
                            self.store.dream_intent_update(
                                iid, status="committed", updated_ts=time.time(),
                                result=result, files=[],
                            )
                        recovered.append({"intent_id": iid, "status": "committed",
                                  "scope": intent.get("scope")})
                    except Exception as exc:  # noqa: BLE001 - recovery must not corrupt files
                        for item in reversed(files):
                            if item.get("before") == item.get("after"):
                                continue
                            try:
                                current = self._read_raw(str(item["scope"]), str(item["file"]))
                                if current == item.get("after"):
                                    self._write_raw(str(item["scope"]), str(item["file"]),
                                                    str(item["after"]), str(item["before"]))
                            except Exception:  # noqa: BLE001
                                pass
                        self.store.dream_intent_update(
                            iid, status="conflict", updated_ts=time.time(),
                            error=f"recovery failed: {type(exc).__name__}: {exc}",
                        )
                        recovered.append({"intent_id": iid, "status": "conflict",
                                  "scope": intent.get("scope")})
            except DreamingError:
                # Front memory missing/unavailable: keep pending for a later attempt.
                continue
        return recovered

    def recover_pending_intents(self) -> list[dict[str, Any]]:
        with self._lock:
            return self._recover_locked()

    def forget_event(self, event_id: int, *, now: Optional[float] = None) -> bool:
        """Forget one event and every Markdown/dreaming artifact derived from it.

        Markdown edits and database cleanup share one write intent, so a crash at any
        point is either replayed from the recorded before/after fingerprints or left
        untouched.  Claims with other independent evidence survive; empty ones, and
        claims whose current text quotes the forgotten event, are removed entirely.
        """
        now = float(now if now is not None else time.time())
        try:
            eid = int(event_id)
        except (TypeError, ValueError):
            return False
        with self._lock:
            recovered = self._recover_locked()
            if any(r.get("status") == "conflict" for r in recovered):
                raise DreamingError("pending dreaming write intent conflict")
            event = self.store.get_event(eid)
            if event is None:
                return False
            forbidden: list[str] = []
            for value in (event.get("text"), event.get("user_cue")):
                if isinstance(value, str) and value and value not in forbidden:
                    forbidden.append(value)
            art_id = event.get("art_id")
            if art_id is not None:
                try:
                    art = self.store.get_artifact(int(art_id))
                except Exception:  # noqa: BLE001 - missing artifact is not fatal
                    art = None
                if isinstance(art, dict):
                    atext = art.get("text")
                    if isinstance(atext, str) and atext and atext not in forbidden:
                        forbidden.append(atext)

            with self._locked_front():
                all_claims = self.store.dream_claim_list()
                claim_by_id = {str(c["id"]): c for c in all_claims}
                linked = {str(r["claim_id"]) for r in self.store.dream_evidence_event(eid)
                          if str(r.get("claim_id") or "") in claim_by_id}
                linked.update(
                    str(v["claim_id"]) for v in self.store.dream_versions_all()
                    if str(v.get("claim_id") or "") in claim_by_id
                    and eid in _version_evidence_ids(v)
                )
                delete_ids: list[str] = []
                for cid in linked:
                    claim = claim_by_id[cid]
                    current_support = self._current_support_ids(claim)
                    remaining_support = [x for x in current_support if int(x) != eid]
                    if (eid in current_support and not remaining_support) or any(
                        t in str(claim.get("text") or "") for t in forbidden
                    ):
                        delete_ids.append(cid)
                delete_set = set(delete_ids)
                # Derived wording (a claim/version/proposal) can quote only a fragment
                # of the forgotten event, so scrub every text owned by a deleted claim.
                for cid in delete_set:
                    claim = claim_by_id.get(cid) or {}
                    ctext = str(claim.get("text") or "")
                    if ctext and ctext not in forbidden:
                        forbidden.append(ctext)
                    for version in self.store.dream_versions(cid):
                        vtext = str(version.get("text") or "")
                        if vtext and vtext not in forbidden:
                            forbidden.append(vtext)

                # Only documents containing a deleted or scrubbed claim's line are touched.
                # Manual entries elsewhere (even in the same file) stay byte-for-byte intact.
                scrub_set = linked - delete_set
                scrub_texts: dict[str, str] = {}
                for cid in scrub_set:
                    claim = claim_by_id.get(cid)
                    if not claim or claim.get("status") not in (*ACTIVE_STATUSES, "proposed"):
                        continue
                    old_text = str(claim.get("text") or "")
                    new_text = old_text
                    for needle in forbidden:
                        if needle and needle in new_text:
                            new_text = new_text.replace(needle, "[forgotten]")
                    if new_text != old_text:
                        scrub_texts[cid] = new_text
                files_to_read: set[tuple[str, str]] = set()
                for claim in all_claims:
                    cid = str(claim["id"])
                    if cid in delete_set or cid in scrub_texts:
                        files_to_read.add((str(claim["scope"]), str(claim["file"])))
                ev_project = event.get("project")
                if not files_to_read:
                    files_to_read = set()

                originals: dict[tuple[str, str], str] = {}
                working: dict[tuple[str, str], str] = {}
                for key in files_to_read:
                    scope_name, file_name = key
                    if scope_name != "*" and file_name == USER_FILE:
                        continue
                    if scope_name == "*" and file_name != USER_FILE:
                        continue
                    try:
                        raw = self._read_raw(scope_name, file_name)
                    except Exception:  # noqa: BLE001 - missing legacy files are skipped
                        continue
                    originals[key] = raw
                    working[key] = raw
                for claim in all_claims:
                    cid = str(claim["id"])
                    if claim.get("status") not in (*ACTIVE_STATUSES, "proposed"):
                        continue
                    key = (str(claim["scope"]), str(claim["file"]))
                    if key not in working:
                        continue
                    if claim.get("section") == DOC_SECTION:
                        continue
                    if cid in delete_set:
                        try:
                            working[key] = _remove_item_line(
                                working[key], str(claim["file"]), str(claim.get("section") or ""),
                                str(claim.get("text") or ""),
                            )
                        except FrontConflict:
                            pass
                    elif cid in scrub_texts:
                        try:
                            working[key] = _replace_item_line(
                                working[key], str(claim["file"]), str(claim.get("section") or ""),
                                str(claim.get("text") or ""), scrub_texts[cid],
                            )
                        except FrontConflict:
                            pass
                changed_files: list[dict[str, Any]] = []
                for key, after in working.items():
                    before = originals[key]
                    if after == before:
                        continue
                    scope_name, file_name = key
                    self._validate_raw(scope_name, file_name, after)
                    changed_files.append({"scope": scope_name, "file": file_name,
                                          "before": before, "after": after})
                ops = [
                    {"op": "event_forget", "event_id": eid},
                    {"op": "forget_scrub", "event_id": eid, "forbidden_texts": list(forbidden),
                     "delete_claim_ids": sorted(delete_set),
                     "scrub_claim_ids": sorted(linked - delete_set), "now": now,
                     "scope": str(ev_project) if ev_project is not None else "*",
                     "project_id": event.get("project_id")},
                ]
                self._execute_intent(
                    kind="forget", scope=str(ev_project or "*"), files=changed_files,
                    plan={"type": "ops", "ops": ops}, now=now,
                )
            self.store.wal_truncate()
        return True

    def _event_in_scope(self, event_id: int, scope: str) -> bool:
        try:
            event_id = int(event_id)
        except (TypeError, ValueError):
            return False
        if event_id <= 0:
            return False
        if not self.store.dream_event_in_project(event_id, scope):
            return False
        if scope == "*":
            ev = self.store.get_event(event_id)
            if ev is None:
                return False
            if ev.get("project_id") is not None:
                return False
            if ev.get("project"):
                return False
        return True

    def _version_evidence_relations(self, claim_id: str, version: int) -> dict[int, str]:
        """Map valid event IDs to ``support``/``oppose`` for one claim version.

        The version JSON is a legacy-compatible union of IDs; relation semantics
        come from current-version ``dream_evidence`` rows when present.
        """
        row = self.store.dream_version_get(claim_id, int(version))
        support, oppose = _version_evidence_parts(row or {})
        for r in self.store.dream_evidence_claim(claim_id):
            if int(r.get("claim_version") or 0) != int(version):
                continue
            eid = int(r["event_id"])
            rel = str(r.get("relation") or "support").lower()
            if rel in ("oppose", "challenge"):
                support.discard(eid)
                oppose.add(eid)
            else:
                oppose.discard(eid)
                support.add(eid)
        out = {eid: "support" for eid in support}
        out.update({eid: "oppose" for eid in oppose})
        return out

    def _current_evidence_ids(self, claim: Mapping[str, Any]) -> list[int]:
        cid = str(claim.get("id"))
        version = int(claim.get("version") or 1)
        return sorted(self._version_evidence_relations(cid, version))

    def _current_support_ids(self, claim: Mapping[str, Any]) -> list[int]:
        cid = str(claim.get("id"))
        version = int(claim.get("version") or 1)
        return sorted(eid for eid, rel in self._version_evidence_relations(cid, version).items()
                      if rel == "support")

    def _version_evidence(self, claim_id: str, version: int) -> list[int]:
        return sorted(self._version_evidence_relations(claim_id, int(version)))

    def _event_state_snapshot(self) -> dict[int, tuple[str, str]]:
        out: dict[int, tuple[str, str]] = {}
        for ev in self.store.iter_events():
            eid = int(ev["id"])
            edges = list(self.store.edges_into(eid)) + list(self.store.edges_from(eid))
            out[eid] = (_event_fp(ev), _edges_fp(edges))
        return out

    def _capture_event_state(self, snapshot: dict[int, tuple[str, str]],
                             event_ids: Iterable[Any]) -> None:
        """Lazily snapshot only events that actually enter the model context."""
        for raw in event_ids or ():
            try:
                eid = int(raw)
            except (TypeError, ValueError):
                continue
            if eid <= 0 or eid in snapshot:
                continue
            ev = self.store.get_event(eid)
            if ev is None:
                continue
            edges = list(self.store.edges_into(eid)) + list(self.store.edges_from(eid))
            snapshot[eid] = (_event_fp(ev), _edges_fp(edges))

    def _capture_tool_event_state(self, snapshot: dict[int, tuple[str, str]],
                                  result: Any) -> None:
        ids: set[int] = set()

        def walk(value: Any) -> None:
            if isinstance(value, Mapping):
                if "event_id" in value:
                    try:
                        ids.add(int(value["event_id"]))
                    except (TypeError, ValueError):
                        pass
                if "id" in value and ("text" in value or "kind" in value or "ts" in value):
                    try:
                        ids.add(int(value["id"]))
                    except (TypeError, ValueError):
                        pass
                for key in ("evidence", "support", "oppose", "event_ids"):
                    if isinstance(value.get(key), (list, tuple)):
                        walk(value.get(key))
                for child in value.values():
                    if isinstance(child, (dict, list, tuple)):
                        walk(child)
            elif isinstance(value, (list, tuple)):
                for child in value:
                    if isinstance(child, (int, float)) and not isinstance(child, bool):
                        ids.add(int(child))
                    elif isinstance(child, (dict, list, tuple)):
                        walk(child)
            elif isinstance(value, str):
                for match in re.findall(r"#(\d+)", value):
                    ids.add(int(match))

        walk(result)
        self._capture_event_state(snapshot, ids)

    def _check_event_state(self, snapshot: Mapping[int, tuple[str, str]],
                           event_ids: Iterable[int]) -> None:
        for raw in event_ids or ():
            try:
                eid = int(raw)
            except (TypeError, ValueError):
                raise DreamValidationError(f"invalid event id {raw!r}") from None
            if eid not in snapshot:
                raise DreamConflictError("evidence event was not available at run start")
            ev = self.store.get_event(eid)
            if ev is None:
                raise DreamConflictError("evidence event no longer exists")
            edges = list(self.store.edges_into(eid)) + list(self.store.edges_from(eid))
            if snapshot[eid] != (_event_fp(ev), _edges_fp(edges)):
                raise DreamConflictError("event changed while dreaming")

    # ------------------------------------------------------------- reconcile

    def reconcile(self, scope: str, now: float, run_id: Optional[int] = None) -> dict[str, int]:
        """Reconcile DB claims with the Markdown that is actually on disk.

        Exact (anchor, text) matching only.  A changed line becomes a new
        human_confirmed claim and the old claim is detached; no fuzzy rebinding.
        """
        counts = {"added": 0, "detached": 0}
        for file in self._files(scope):
            raw = self._read_raw(scope, file)
            items = _parse_items(raw, file)
            claims = self.store.dream_claim_list(scope=scope, file=file)
            doc_claims = [c for c in claims if c.get("section") == DOC_SECTION]
            for dclaim in doc_claims:
                if dclaim.get("status") == "pending":
                    _ch, payload = self._latest_doc_edit_change(str(dclaim["id"]))
                    after_sha = str(payload.get("after_sha") or "")
                    if after_sha and _sha(raw) != after_sha:
                        self.store.dream_claim_update(
                            str(dclaim["id"]), status="detached", detached_ts=now,
                            updated_ts=now, last_run_id=run_id)
                        counts["detached"] += 1
            unmatched = [
                c for c in claims
                if c.get("section") != DOC_SECTION and c["status"] in (*ACTIVE_STATUSES, "proposed")
            ]
            used: set[str] = set()
            for item in items:
                match = None
                for claim in unmatched:
                    if claim["id"] in used:
                        continue
                    if claim["section"] == item["section"] and claim["text"] == item["text"]:
                        match = claim
                        break
                if match is not None:
                    used.add(match["id"])
                    if match["text_sha"] != _sha(item["text"]):
                        self.store.dream_claim_update(match["id"], text_sha=_sha(item["text"]),
                                                      updated_ts=now)
                    continue
                claim_id = "clm_" + uuid.uuid4().hex[:12]
                project = None if scope == "*" else scope
                self.store.dream_claim_insert({
                    "id": claim_id, "scope": scope, "project": project, "file": file,
                    "section": item["section"], "text": item["text"], "text_sha": _sha(item["text"]),
                    "status": "human_confirmed", "version": 1, "created_ts": now,
                    "updated_ts": now, "confirmed_ts": now, "detached_ts": None,
                    "last_run_id": run_id, "source": "human_sync",
                })
                self.store.dream_version_add(claim_id, 1, item["text"], "human_confirmed",
                                             created_ts=now, run_id=run_id, reason="reconcile")
                counts["added"] += 1
            for claim in unmatched:
                if claim["id"] in used:
                    continue
                self.store.dream_claim_update(claim["id"], status="detached", detached_ts=now,
                                              updated_ts=now, last_run_id=run_id)
                counts["detached"] += 1
        return counts

    # --------------------------------------------------------------- tools

    @staticmethod
    def _normalize_project_arg(raw: Any, default_scope: str) -> str:
        if raw in (None, ""):
            return default_scope
        val = str(raw).strip()
        if val.lower() == "global":
            return "*"
        return val

    @staticmethod
    def _parse_positive_event_id(raw: Any) -> int:
        if isinstance(raw, bool) or not isinstance(raw, (int, float)):
            raise _ToolInputError("invalid event_id")
        eid = int(raw)
        if eid <= 0:
            raise _ToolInputError("invalid event_id")
        return eid

    def _tool_dispatch(self, name: str, args: Mapping[str, Any], scope: str,
                       state: Any) -> Any:
        if not isinstance(args, Mapping):
            raise DreamingError(f"tool {name} arguments must be an object")
        if name == "mem_recall":
            query = str(args.get("query") or "").strip()
            if not query:
                raise _ToolInputError("mem_recall requires query")
            budget = args.get("budget_tokens")
            budget = int(budget) if isinstance(budget, (int, float)) and not isinstance(budget, bool) else None
            rendered = self.core.recall(query, state=state, budget_tokens=budget,
                                       include_stale=bool(args.get("include_stale")))
            return self._annotate_recall_text(rendered, scope)
        if name in ("mem_neighbors", "neighbours"):
            eid = self._parse_positive_event_id(args.get("event_id"))
            rels = args.get("rels")
            depth = int(args.get("depth") or 1)
            rendered = self._annotate_recall_text(
                self.core.neighbours(eid, rels=rels, depth=max(1, min(3, depth))) or "", scope)
            if rendered and not self._event_in_scope(eid, scope):
                return f"[outside_scope: event #{eid} is reference_only; do not cite as evidence]\n{rendered}"
            return rendered
        if name == "expand":
            eid = self._parse_positive_event_id(args.get("event_id"))
            res = self.core.expand(eid)
            if res is None:
                return {"error": f"event #{eid} not found"}
            if isinstance(res, dict) and not self._event_in_scope(eid, scope):
                return {**res, "outside_scope": True, "reference_only": True}
            return res
        if name == "proj_list":
            return [{**p, "in_scope": (str(p.get("name")) == scope)}
                    for p in self.core.list_projects()]
        if name == "list_events":
            project = self._normalize_project_arg(args.get("project"), scope)
            if project != "*" and project not in set(self.core.project_names()):
                raise _ToolInputError(f"unknown project: {project}")
            after = args.get("after_ts", args.get("after"))
            before = args.get("before_ts", args.get("before"))
            limit = args.get("limit")
            limit = int(limit) if isinstance(limit, (int, float)) and not isinstance(limit, bool) else 100
            events = self.store.dream_events(project=project, after_ts=after, before_ts=before,
                                             limit=max(1, min(200, limit)))
            if project != scope:
                return [{**ev, "outside_scope": True, "reference_only": True} for ev in events]
            return events
        if name == "read_project":
            project = self._normalize_project_arg(args.get("project"), scope)
            in_scope = (project == scope)
            extra = {} if in_scope else {"outside_scope": True, "reference_only": True}
            if project == "*":
                file = str(args.get("file") or USER_FILE)
                if file not in (USER_FILE, "user-preferences"):
                    raise _ToolInputError("invalid global file")
                return {"project": "*", "file": USER_FILE,
                        "text": self.front.read_user_raw(), "in_scope": in_scope, **extra}
            if project not in set(self.core.project_names()):
                raise _ToolInputError(f"unknown project: {project}")
            file = str(args.get("file") or CONTEXT_FILE)
            if file in ("context", CONTEXT_FILE):
                return {"project": project, "file": CONTEXT_FILE,
                        "text": self.front.read_context_raw(project), "in_scope": in_scope, **extra}
            if file in ("summary", SUMMARY_FILE):
                return {"project": project, "file": SUMMARY_FILE,
                        "text": self.front.read_summary_raw(project), "in_scope": in_scope, **extra}
            raise _ToolInputError("invalid project file")
        if name == "list_claims":
            target_scope = self._normalize_project_arg(args.get("project"), scope)
            if target_scope != "*" and target_scope not in set(self.core.project_names()):
                raise _ToolInputError(f"unknown project: {target_scope}")
            offset = args.get("offset")
            offset = int(offset) if isinstance(offset, (int, float)) and not isinstance(offset, bool) else 0
            limit = args.get("limit")
            limit = int(limit) if isinstance(limit, (int, float)) and not isinstance(limit, bool) else 20
            offset = max(0, offset)
            limit = max(1, min(50, limit))
            file_filter = str(args.get("file") or "")
            section_filter = str(args.get("section") or "")
            items = self._scope_claims(target_scope)
            if file_filter:
                items = [c for c in items if str(c.get("file")) == file_filter]
            if section_filter:
                items = [c for c in items if str(c.get("section")) == section_filter]
            in_scope = (target_scope == scope)
            extra = {} if in_scope else {"outside_scope": True, "reference_only": True}
            return {"scope": target_scope, "in_scope": in_scope, **extra,
                    "total": len(items), "offset": offset,
                    "claims": items[offset:offset + limit]}
        if name == "read_evidence":
            if args.get("event_id") is not None:
                eid = self._parse_positive_event_id(args.get("event_id"))
                rows = list(self.store.dream_evidence_event(eid))
                if not self._event_in_scope(eid, scope):
                    return {"event_id": eid, "outside_scope": True,
                            "reference_only": True, "evidence": rows}
                return rows
            cid = args.get("claim_id")
            if not cid:
                raise _ToolInputError("read_evidence requires claim_id or event_id")
            claim = self.store.dream_claim_get(str(cid))
            if claim is None:
                raise _ToolInputError(f"claim not found: {cid}")
            evidence = list(self.store.dream_evidence_claim(str(cid)))
            in_scope = (claim["scope"] == scope)
            extra = {} if in_scope else {"outside_scope": True, "reference_only": True}
            return {"claim_id": str(cid), "scope": claim["scope"], "in_scope": in_scope,
                    **extra, "evidence": evidence}
        if name.upper() in OPS:
            raise _ToolInputError(
                f"{name} is a JSON intent operation, not a tool; "
                "return it inside the final JSON intents array"
            )
        raise DreamingError(f"unknown dreaming tool: {name}")

    def _annotate_recall_text(self, text: str, scope: str) -> str:
        """Keep all lines but mark lines citing event ids outside this dreaming scope."""
        if not text:
            return text
        out: list[str] = []
        for line in text.splitlines(keepends=True):
            ids = [int(x) for x in re.findall(r"#(\d+)", line)]
            if ids and not all(self._event_in_scope(i, scope) for i in ids):
                if line.endswith("\r\n"):
                    line = line[:-2] + " [outside_scope: reference_only]\r\n"
                elif line.endswith("\n"):
                    line = line[:-1] + " [outside_scope: reference_only]\n"
                else:
                    line = line + " [outside_scope: reference_only]"
            out.append(line)
        return "".join(out)

    def _call_tools(self, tool_calls: list[dict[str, Any]], scope: str, state: Any,
                    counter: dict[str, int],
                    event_snapshot: Optional[dict[int, tuple[str, str]]] = None
                    ) -> list[dict[str, Any]]:
        raw_limit = getattr(self.policy.llm, "max_tool_calls", 30)
        limit = 30 if raw_limit is None else max(0, int(raw_limit))
        messages: list[dict[str, Any]] = []
        for call in tool_calls:
            if counter["tools"] >= limit:
                raise DreamingError("dreaming tool call budget exceeded")
            counter["tools"] += 1
            raw_args = call.get("arguments")
            try:
                args = json.loads(raw_args) if isinstance(raw_args, str) else (raw_args or {})
            except (TypeError, ValueError) as exc:
                raise DreamingError("tool arguments are not valid JSON") from exc
            if not isinstance(args, dict):
                raise DreamingError("tool arguments must be an object")
            try:
                result = self._tool_dispatch(str(call.get("name") or ""), args, scope, state)
            except _ToolInputError as exc:
                messages.append({
                    "role": "tool",
                    "tool_call_id": str(call.get("id") or ""),
                    "name": str(call.get("name") or ""),
                    "content": _tool_content({"error": str(exc)}),
                })
                continue
            except DreamingError:
                raise
            except Exception as exc:  # noqa: BLE001 - a broken tool aborts the run safely
                raise DreamingError(f"tool {call.get('name')} failed: {type(exc).__name__}: {exc}") from exc
            if event_snapshot is not None:
                self._capture_tool_event_state(event_snapshot, result)
            messages.append({
                "role": "tool",
                "tool_call_id": str(call.get("id") or ""),
                "name": str(call.get("name") or ""),
                "content": _tool_content(result),
            })
        return messages

    # --------------------------------------------------------------- prompt

    def _scope_claims(self, scope: str) -> list[dict[str, Any]]:
        claims = self.store.dream_claim_list(scope=scope)
        out: list[dict[str, Any]] = []
        for claim in claims:
            if claim["status"] == "detached":
                continue
            versions = self.store.dream_versions(claim["id"])
            last_confirmed = next(
                (v for v in reversed(versions) if v.get("status") in ("human_confirmed", "deep_verified")),
                None,
            )
            item = {
                "claim_id": claim["id"], "file": claim["file"], "section": claim["section"],
                "text": claim["text"], "status": claim["status"], "version": claim["version"],
                "evidence": [e["event_id"] for e in self.store.dream_evidence_claim(claim["id"])],
            }
            if last_confirmed and last_confirmed.get("text") != claim["text"]:
                item["last_confirmed"] = {"version": last_confirmed["version"],
                                          "text": last_confirmed["text"]}
            out.append(item)
        return out

    def _relevant_claims(self, changes: list[dict[str, Any]],
                         claims: list[dict[str, Any]]) -> list[dict[str, Any]]:
        changed_ids: set[int] = set()
        for change in changes:
            try:
                changed_ids.add(int(change.get("event_id")))
            except (TypeError, ValueError):
                pass
        rendered_changes = json.dumps(
            [{k: v for k, v in change.items() if k not in ("payload",)} |
             {"payload": _change_payload(change)} for change in changes],
            ensure_ascii=False, default=str).lower()
        scoring: list[tuple[int, int, dict[str, Any]]] = []
        for index, claim in enumerate(claims):
            score = 0
            eids: set[int] = set()
            for raw in claim.get("evidence") or []:
                try:
                    eids.add(int(raw))
                except (TypeError, ValueError):
                    pass
            if eids & changed_ids:
                score += 10
            if claim.get("file") == USER_FILE and (_has_correction([{"text": rendered_changes}])
                                                   or "偏好" in rendered_changes or "喜欢" in rendered_changes
                                                   or "默认" in rendered_changes):
                score += 2
            text = str(claim.get("text") or "").lower()
            if text and (text in rendered_changes or (
                    len(text) >= 2 and any(text[i:i + 2] in rendered_changes
                                           for i in range(0, len(text) - 1)))):
                score += 1
            if score:
                scoring.append((score, -index, claim))
        scoring.sort(key=lambda item: (item[0], item[1]), reverse=True)
        return [claim for _score, _idx, claim in scoring]

    @staticmethod
    def _fmt_date(ts: Any) -> str:
        if ts is None or isinstance(ts, bool):
            return ""
        try:
            val = float(ts)
        except (TypeError, ValueError):
            return ""
        if val <= 0:
            return ""
        try:
            return datetime.datetime.fromtimestamp(val).strftime("%Y-%m-%d")
        except (OSError, OverflowError, ValueError):
            return ""

    @classmethod
    def _format_change_md(cls, change: Mapping[str, Any]) -> str:
        date_s = cls._fmt_date(change.get("ts"))
        prefix = f"[{date_s}] " if date_s else ""
        kind = str(change.get("kind") or "").strip()
        eid = change.get("event_id")
        payload = change.get("payload") if isinstance(change.get("payload"), Mapping) else {}
        if kind == "event_add":
            ev_kind = str(payload.get("kind") or "").strip()
            cue = " ".join(str(payload.get("user_cue") or "").split())
            text = str(payload.get("text") or "").strip().replace("\n", " ")
            body = f"问：{cue}｜{text}" if (cue and text) else (f"问：{cue}" if cue else text)
            vp = str(payload.get("viewpoint") or "").strip()
            vp_tag = f" [by:{vp}]" if vp and vp != "unknown" else ""
            id_s = f"#{int(eid)} " if eid is not None else ""
            k_s = f"({ev_kind}) " if ev_kind else ""
            return f"- {prefix}{id_s}{k_s}{body}{vp_tag}"
        if kind == "edge_insert":
            src = payload.get("src")
            dst = payload.get("dst")
            rel = str(payload.get("rel") or "").strip()
            if src is not None and dst is not None and rel:
                return f"- {prefix}edge #{int(src)} -[{rel}]-> #{int(dst)}"
        if kind == "event_forget" and eid is not None:
            return f"- {prefix}forgotten #{int(eid)}"
        if kind == "project_assign" and eid is not None:
            return f"- {prefix}assigned #{int(eid)} to scope"
        id_s = f"#{int(eid)} " if eid is not None else ""
        detail = json.dumps(payload, ensure_ascii=False, default=str) if payload else ""
        return f"- {prefix}{kind} {id_s}{detail}".rstrip()

    def _latest_doc_edit_change(self, claim_id: str) -> tuple[Optional[dict[str, Any]], dict[str, Any]]:
        changes = self.store.dream_changes_claim(claim_id)
        for change in reversed(changes):
            if str(change.get("operation") or "").upper() == "EDIT_DOC":
                return change, _change_payload(change)
        return None, {}

    @classmethod
    def _doc_budget_line(cls, file_name: str, raw: str) -> str:
        chars = len(raw.strip())
        target = int(TARGET_DOC_CHARS.get(file_name, 2400))
        if chars < COLD_DOC_CHARS:
            mode = "cold start — capture core rules, templates, and stable facts promptly"
        elif chars < int(target * 0.75):
            mode = "moderate — only add durable cross-task facts; prefer merging/condensing over duplicating"
        else:
            mode = (
                "near/at capacity — STRICT REPLACEMENT MODE: do NOT grow the document; "
                "new info must displace, merge, or condense existing text, or return {\"intents\": []}"
            )
        return f"### {file_name} ({chars} / {target} chars — {mode})"

    @classmethod
    def _render_incremental_user(cls, scope: str, changes: list[dict[str, Any]],
                                 claims: list[dict[str, Any]],
                                 index_claims: Optional[list[dict[str, Any]]] = None,
                                 documents: Optional[Mapping[str, str]] = None) -> str:
        scope_label = "global" if scope == "*" else scope
        lines: list[str] = [
            "Process the unprocessed changes below. Return ONLY JSON intents.",
            "",
            f"## Scope: {scope_label}",
        ]
        if documents is not None:
            lines.extend(["", "## Current Documents"])
            for file_name, raw in documents.items():
                text = str(raw or "")
                lines.append(cls._doc_budget_line(str(file_name), text))
                lines.append("```markdown")
                if text:
                    lines.append(text.rstrip("\n"))
                lines.append("```")
        lines.extend([
            "",
            "## Current Claims",
        ])
        if not claims:
            lines.append("*(none)*")
        else:
            grouped: dict[tuple[str, str], list[dict[str, Any]]] = {}
            for c in claims:
                key = (str(c.get("file") or ""), str(c.get("section") or ""))
                grouped.setdefault(key, []).append(c)
            for (file_name, section), items in grouped.items():
                lines.append(f"### {file_name} / {section}")
                for c in items:
                    cid = str(c.get("claim_id") or c.get("id") or "")
                    ver = c.get("version")
                    status = str(c.get("status") or "")
                    ev_ids = [f"#{int(x)}" for x in (c.get("evidence") or [])]
                    meta = [cid]
                    if ver is not None:
                        meta.append(f"v{int(ver)}")
                    if status:
                        meta.append(status)
                    if ev_ids:
                        meta.append("ev: " + ", ".join(ev_ids))
                    text = str(c.get("text") or "").strip().replace("\n", " ")
                    lines.append(f"- [{' | '.join(meta)}] {text}")
                    lc = c.get("last_confirmed")
                    if isinstance(lc, Mapping):
                        lc_text = str(lc.get("text") or "").strip().replace("\n", " ")
                        if lc_text and lc_text != text:
                            lines.append(f"  - last_confirmed (v{int(lc.get('version') or 0)}): {lc_text}")
        if index_claims:
            ids = ", ".join(str(c.get("claim_id")) for c in index_claims[:80])
            lines.extend([
                "",
                f"## More Claims (total {len(index_claims)}; call list_claims(offset, limit) for details)",
                ids,
            ])
        lines.extend(["", "## Unprocessed Changes"])
        if not changes:
            lines.append("*(none)*")
        else:
            for ch in changes:
                if isinstance(ch, Mapping):
                    lines.append(cls._format_change_md(ch))
        return "\n".join(lines)

    def _system_prompt(self, scope: str, changes: list[dict[str, Any]],
                       claims: list[dict[str, Any]],
                       index_claims: Optional[list[dict[str, Any]]] = None) -> str:
        files = self._files(scope)
        schema = self._files(scope)
        add_section = "preferences" if scope == "*" else "context"
        add_file = next((f for f in files if add_section in FILE_SECTIONS[f]), files[0])
        if add_section not in FILE_SECTIONS[add_file]:
            add_section = FILE_SECTIONS[add_file][0]
        examples = [
            {"operation": "EDIT_DOC", "file": add_file,
             "content": "# full updated markdown document", "evidence": [1],
             "reason": "why this update is worth front-memory space"},
            {"operation": "ADD", "file": add_file, "section": add_section,
             "text": "one-line belief", "evidence": [1], "reason": "why"},
            {"operation": "REINFORCE", "claim_id": "clm_...", "base_version": 1,
             "evidence": [2], "reason": "independent support"},
            {"operation": "REFINE", "claim_id": "clm_...", "base_version": 1,
             "text": "refined line", "evidence": [3], "reason": "why"},
            {"operation": "SUPERSEDE", "claim_id": "clm_...", "base_version": 1,
             "text": "replacement line", "evidence": [4], "reason": "why"},
            {"operation": "CHALLENGE", "claim_id": "clm_...", "base_version": 1,
             "evidence": [5], "reason": "why"},
            {"operation": "RETIRE", "claim_id": "clm_...", "base_version": 1,
             "evidence": [6], "reason": "why"},
        ]
        return (
            "You are eventmem's Dreaming Incremental engine. You may call the provided "
            "read-only memory tools to inspect evidence in the current scope, and you may also "
            "inspect other projects or user-preferences.md as read-only reference (for example, "
            "to understand cross-project edges or avoid duplicating global preferences). Anything "
            "marked outside_scope/reference_only is context only: do NOT copy it into this scope "
            "and do NOT cite it in evidence. You cannot write memory directly. When finished, "
            "return ONLY a JSON object "
            '{"intents": [...]} with zero or more intents.\n'
            f"Scope: {scope!r}. Managed files: {', '.join(schema)}. Allowed sections per file: "
            f"{json.dumps({f: list(FILE_SECTIONS[f]) for f in files})}.\n"
            "Front memory admission standard:\n"
            "- Managed Markdown files are concise, durable front memory injected into future "
            "sessions — NOT a log of every event. Specific task details stay in event recall.\n"
            "- Default to {\"intents\": []}. Routine troubleshooting, source-code symbols/function "
            "names, temporary scripts, and one-off task numbers stay in event recall.\n"
            "- Only edit when an event corrects/updates/retires an existing belief or establishes a "
            "reusable, cross-task project rule, template, pitfall, stable fact, or explicit user "
            "preference.\n"
            "- When a document truly needs an update, prefer EDIT_DOC with "
            "{\"operation\": \"EDIT_DOC\", \"file\": ..., \"content\": \"<full updated markdown>\", "
            "\"evidence\": [...], \"reason\": \"...\"}.\n"
            "- Respect the document budget shown under '## Current Documents': on saturated "
            "documents, merge/condense/remove stale details instead of expanding; if an update is "
            "not worth displacing existing space, return {\"intents\": []}.\n"
            "- Keep existing headings when possible; preserve unrelated durable facts verbatim.\n"
            f"- summary.md must be a single plain-text line (no markdown heading) of at most {FrontMemory.MAX_SUMMARY_CHARS} characters; keep it to one concise sentence.\n"
            "Mechanics:\n"
            "- EDIT_DOC must include a valid managed 'file', full 'content' string, non-empty "
            "in-scope 'evidence' event ids, and a concise 'reason'.\n"
            "- ADD must include a valid 'section' (an existing heading of the file or an allowed enum). "
            "Every modification of an existing "
            "claim must include its exact current 'base_version' and at least one event_id "
            "from this scope as evidence. Never invent event ids or claim ids. RETIRE is a "
            "proposed deletion and will not delete immediately. Human-confirmed preferences "
            "may only be overwritten automatically when new evidence contains an explicit "
            "user correction or a first-person long-term preference; otherwise propose a "
            "refinement/candidate.\n"
            f"Intent examples: {json.dumps(examples, ensure_ascii=False)}"
        )

    # ------------------------------------------------------------ parse/apply

    def _parse_intents(self, content: Any) -> list[dict[str, Any]]:
        if isinstance(content, dict) and "intents" in content:
            raw = content["intents"]
        elif isinstance(content, list):
            raw = content
        elif isinstance(content, str):
            text = content.strip()
            if text.startswith("```"):
                text = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", text)
                text = re.sub(r"\s*```$", "", text).strip()
            raw = None
            try:
                raw = json.loads(text)
            except ValueError:
                start = min([i for i in (text.find("{"), text.find("[")) if i >= 0], default=-1)
                if start < 0:
                    raise DreamingError("model response is not valid JSON")
                end = max(text.rfind("}"), text.rfind("]"))
                if end < start:
                    raise DreamingError("model response is not valid JSON")
                try:
                    raw = json.loads(text[start:end + 1])
                except ValueError as exc:
                    raise DreamingError("model response is not valid JSON") from exc
        else:
            raise DreamingError("model response must be JSON text")
        if isinstance(raw, dict) and "intents" in raw:
            raw = raw["intents"]
        elif isinstance(raw, dict) and "operation" in raw:
            raw = [raw]
        if not isinstance(raw, list) or any(not isinstance(x, dict) for x in raw):
            raise DreamingError("model response must contain an intents array")
        return raw

    def _evidence_ids(self, intent: Mapping[str, Any], scope: str, *, required: bool) -> list[int]:
        raw = intent.get("evidence")
        if raw is None:
            raw = intent.get("evidence_ids")
        if raw is None:
            raw = intent.get("event_ids")
        if raw is None:
            raw = []
        if not isinstance(raw, list):
            raw = [raw]
        ids: list[int] = []
        for item in raw:
            if isinstance(item, bool) or not isinstance(item, int):
                raise DreamValidationError("evidence must be event ids")
            if not self._event_in_scope(item, scope):
                raise DreamValidationError(f"event_id {item} is forged or outside scope")
            if item not in ids:
                ids.append(item)
        if required and not ids:
            raise DreamValidationError("intent must cite at least one evidence event")
        return ids

    def _validate_intents(self, intents: list[dict[str, Any]], scope: str) -> list[dict[str, Any]]:
        parsed: list[dict[str, Any]] = []
        touched_claims: set[str] = set()
        touched_doc_files: set[str] = set()
        for intent in intents:
            op = str(intent.get("operation") or "").upper()
            if op not in OPS:
                raise DreamValidationError(f"unsupported operation: {op or intent.get('operation')!r}")
            project = intent.get("project")
            if project not in (None, "") and str(project) != scope:
                raise DreamValidationError("intent target project is outside the dreaming scope")
            item: dict[str, Any] = {"operation": op, "reason": str(intent.get("reason") or "")}
            if op == "EDIT_DOC":
                file = str(intent.get("file") or intent.get("target") or "")
                file = {"preferences": USER_FILE, "context": CONTEXT_FILE, "summary": SUMMARY_FILE}.get(file, file)
                if file not in self._files(scope):
                    raise DreamValidationError("EDIT_DOC file is outside the dreaming scope")
                if file in touched_doc_files:
                    raise DreamValidationError("EDIT_DOC cannot target the same file more than once in one batch")
                touched_doc_files.add(file)
                raw_content = intent.get("content")
                if raw_content is None:
                    raw_content = intent.get("text")
                if not isinstance(raw_content, str):
                    raise DreamValidationError("EDIT_DOC requires a string content")
                content = raw_content.replace("\r\n", "\n").replace("\r", "\n")
                if file == SUMMARY_FILE:
                    content = _clean_summary(content)
                    if len(content) > FrontMemory.MAX_SUMMARY_CHARS:
                        raise DreamValidationError("summary is too long")
                evidence = self._evidence_ids(intent, scope, required=True)
                item.update({"file": file, "content": content, "evidence": evidence})
            elif op == "ADD":
                file = str(intent.get("file") or intent.get("target") or "")
                file = {"preferences": USER_FILE, "context": CONTEXT_FILE, "summary": SUMMARY_FILE}.get(file, file)
                if file not in self._files(scope):
                    raise DreamValidationError("ADD file is outside the dreaming scope")
                section = str(intent.get("section") or "").strip().lower()
                if file == SUMMARY_FILE:
                    if section != "summary":
                        raise DreamValidationError("ADD requires a valid section enum")
                else:
                    if section == "summary":
                        raise DreamValidationError("ADD requires a valid section enum")
                    existing_headings = {
                        h for line in self._read_raw(scope, file).splitlines()
                        if (h := _heading_section(line, file)) is not None
                    }
                    if section not in FILE_SECTIONS[file] and section not in existing_headings:
                        raise DreamValidationError("ADD requires a valid section enum")
                text = _clean_summary(intent.get("text")) if file == SUMMARY_FILE else _clean_line(intent.get("text"))
                if not text:
                    raise DreamValidationError("ADD requires non-empty text")
                if file != SUMMARY_FILE and "\n" in str(intent.get("text") or ""):
                    raise DreamValidationError("managed list entries must be single-line")
                if file == SUMMARY_FILE and (len(text) > FrontMemory.MAX_SUMMARY_CHARS):
                    raise DreamValidationError("summary is too long")
                item.update({"file": file, "section": section, "text": text,
                             "evidence": self._evidence_ids(intent, scope, required=True)})
            else:
                cid = intent.get("claim_id")
                if not cid:
                    raise DreamValidationError(f"{op} requires claim_id")
                claim = self.store.dream_claim_get(str(cid))
                if claim is None or claim["scope"] != scope:
                    raise DreamValidationError("claim is forged or outside scope")
                if claim["status"] not in ACTIVE_STATUSES:
                    raise DreamValidationError(f"claim status {claim['status']!r} cannot be modified")
                if claim["id"] in touched_claims:
                    raise DreamValidationError("claim cannot be targeted more than once in one batch")
                touched_claims.add(claim["id"])
                base_version = intent.get("base_version")
                if isinstance(base_version, bool) or not isinstance(base_version, int):
                    raise DreamValidationError(f"{op} requires integer base_version")
                if base_version != int(claim["version"]):
                    raise DreamValidationError("base_version is stale")
                evidence = self._evidence_ids(
                    intent, scope,
                    required=op in ("REINFORCE", "REFINE", "SUPERSEDE", "CHALLENGE", "RETIRE"),
                )
                item.update({"claim_id": claim["id"], "claim": claim, "base_version": base_version,
                             "evidence": evidence, "section": claim["section"], "file": claim["file"]})
                if op in ("REFINE", "SUPERSEDE", "CHALLENGE"):
                    text = _clean_summary(intent.get("text")) if claim["file"] == SUMMARY_FILE else _clean_line(intent.get("text"))
                    if op in ("REFINE", "SUPERSEDE") and not text:
                        raise DreamValidationError(f"{op} requires non-empty text")
                    if text and claim["file"] != SUMMARY_FILE and "\n" in str(intent.get("text") or ""):
                        raise DreamValidationError("managed list entries must be single-line")
                    if text and claim["file"] == SUMMARY_FILE and len(text) > FrontMemory.MAX_SUMMARY_CHARS:
                        raise DreamValidationError("summary is too long")
                    item["text"] = text or claim["text"]
            parsed.append(item)
        return parsed

    def _insert_claim(self, *, scope: str, file: str, section: str, text: str, status: str,
                      now: float, run_id: Optional[int], source: str,
                      reason: str, base_version: Optional[int], evidence: list[int],
                      claim_id: Optional[str] = None,
                      relations: Optional[Mapping[int, str]] = None) -> str:
        cid = claim_id or ("clm_" + uuid.uuid4().hex[:12])
        project = None if scope == "*" else scope
        self.store.dream_claim_insert({
            "id": cid, "scope": scope, "project": project, "file": file, "section": section,
            "text": text, "text_sha": _sha(text), "status": status, "version": 1,
            "created_ts": now, "updated_ts": now,
            "confirmed_ts": now if status in ("human_confirmed", "deep_verified") else None,
            "detached_ts": None, "last_run_id": run_id, "source": source,
        })
        rel_map = {int(k): str(v) for k, v in (relations or {}).items()}
        relation_map: dict[int, str] = {}
        for eid in evidence:
            rel = rel_map.get(int(eid), "support")
            relation_map[int(eid)] = "oppose" if rel in ("oppose", "challenge") else "support"
        self.store.dream_version_add(cid, 1, text, status, created_ts=now, run_id=run_id,
                                     reason=reason, base_version=base_version,
                                     evidence=_relations_evidence(relation_map),
                                     ever_live=status in ACTIVE_STATUSES)
        for eid, rel in sorted(relation_map.items()):
            self.store.dream_evidence_add(cid, 1, eid, run_id=run_id, ts=now, relation=rel)
        return cid

    def _apply_intents(self, intents: list[dict[str, Any]], scope: str, now: float,
                       run_id: int, *, snapshots: Optional[Mapping[str, str]] = None,
                       cursor_after: Optional[int] = None,
                       expected_cursor: Optional[int] = None,
                       event_snapshot: Optional[Mapping[int, tuple[str, str]]] = None
                       ) -> dict[str, Any]:
        # Reconcile once more under the lock so external edits made while the
        # model was thinking detach stale claims and invalidate stale versions.
        self.reconcile(scope, now, run_id)
        parsed = self._validate_intents(intents, scope)
        if event_snapshot is not None:
            checked: set[int] = set()
            for item in parsed:
                checked.update(int(x) for x in (item.get("evidence") or []))
                claim = item.get("claim")
                if claim is not None:
                    checked.update(self._current_evidence_ids(claim))
            self._check_event_state(event_snapshot, checked)
        originals: dict[str, str] = {}
        working: dict[str, str] = {}

        def raw_for(file: str) -> str:
            if file not in working:
                raw = self._read_raw(scope, file)
                originals[file] = raw
                working[file] = raw
            return working[file]

        # Stage every Markdown and database mutation in memory first so a
        # malformed intent, stale version or failed write cannot leave a
        # half-applied batch on disk.
        plans: list[dict[str, Any]] = []
        candidate_index: dict[tuple[str, str, str], dict[str, Any]] = {}
        for item in parsed:
            op = item["operation"]
            if op == "EDIT_DOC":
                file = item["file"]
                current_raw = raw_for(file)
                content = str(item["content"])
                if file == SUMMARY_FILE:
                    trailing = "\n" if current_raw.endswith("\n") or current_raw == "" else ""
                    new_raw = (content + trailing) if content else ""
                else:
                    new_raw = content if (not content or content.endswith("\n")) else (content + "\n")
                if new_raw.strip() == current_raw.strip():
                    continue
                diff = self._latest_diff(current_raw, new_raw)
                if not diff.strip():
                    continue
                self._validate_raw(scope, file, new_raw)
                evidence = item["evidence"]
                reason = str(item["reason"] or "").strip() or f"更新 {file}"
                restricted = False
                if file == USER_FILE:
                    has_confirmed = any(
                        c.get("status") == "human_confirmed"
                        for c in self.store.dream_claim_list(scope=scope, file=file)
                    )
                    restricted = bool(current_raw.strip() or has_confirmed)
                if restricted:
                    ev_events = []
                    for eid in evidence:
                        ev = self.store.get_event(eid)
                        if ev is not None:
                            ev_events.append(dict(ev, viewpoint=self.store.dream_event_viewpoint(int(eid))))
                    if _has_temporary_cue(ev_events) or not (
                            _has_correction(ev_events)
                            or _is_explicit_user_preference(ev_events)):
                        idem = "doc_candidate:" + hashlib.sha256(json.dumps(
                            [scope, file, _sha(current_raw), _sha(new_raw), sorted(evidence)],
                            ensure_ascii=False
                        ).encode("utf-8")).hexdigest()
                        plans.append({
                            "kind": "doc_candidate", "file": file, "cid": "clm_" + uuid.uuid4().hex[:12],
                            "before_text": current_raw, "after_text": new_raw,
                            "before_sha": _sha(current_raw), "after_sha": _sha(new_raw),
                            "diff": diff, "reason": reason, "evidence": evidence, "idem": idem,
                        })
                        continue
                working[file] = new_raw
                existing_pending = next(
                    (c for c in reversed(self.store.dream_claim_list(
                        scope=scope, file=file, statuses=("pending",)))
                     if c.get("section") == DOC_SECTION),
                    None,
                )
                if existing_pending is not None:
                    old_change, old_payload = self._latest_doc_edit_change(str(existing_pending["id"]))
                    orig_before_text = str(old_payload.get("before_text", current_raw))
                    orig_before_sha = str(old_payload.get("before_sha") or _sha(orig_before_text))
                    combined_diff = self._latest_diff(orig_before_text, new_raw)
                    idem = "doc_edit:" + hashlib.sha256(json.dumps(
                        [scope, file, str(existing_pending["id"]), int(existing_pending["version"]) + 1,
                         _sha(new_raw), sorted(evidence)],
                        ensure_ascii=False
                    ).encode("utf-8")).hexdigest()
                    plans.append({
                        "kind": "doc_edit_update", "file": file, "claim": existing_pending,
                        "cid": str(existing_pending["id"]),
                        "new_version": int(existing_pending["version"]) + 1,
                        "old_change_id": int(old_change["id"]) if old_change and old_change.get("status") == "pending_confirmation" else None,
                        "before_text": orig_before_text, "after_text": new_raw,
                        "before_sha": orig_before_sha, "after_sha": _sha(new_raw),
                        "diff": combined_diff, "reason": reason, "evidence": evidence, "idem": idem,
                    })
                else:
                    idem = "doc_edit:" + hashlib.sha256(json.dumps(
                        [scope, file, _sha(current_raw), _sha(new_raw), sorted(evidence)],
                        ensure_ascii=False
                    ).encode("utf-8")).hexdigest()
                    plans.append({
                        "kind": "doc_edit_add", "file": file, "cid": "clm_" + uuid.uuid4().hex[:12],
                        "before_text": current_raw, "after_text": new_raw,
                        "before_sha": _sha(current_raw), "after_sha": _sha(new_raw),
                        "diff": diff, "reason": reason, "evidence": evidence, "idem": idem,
                    })
                continue
            if op == "ADD":
                file = item["file"]
                current_raw = raw_for(file)
                if file == SUMMARY_FILE:
                    snap = snapshots.get(file) if snapshots is not None else current_raw
                    if snap is not None and current_raw != snap:
                        raise FrontConflict("front memory changed while dreaming")
                    if _summary_text(current_raw).strip():
                        raise DreamValidationError(
                            "summary ADD requires an empty summary; use REFINE")
                working[file] = _add_item_line(
                    current_raw, file, item["section"], item["text"])
                plans.append({
                    "kind": "add", "file": file, "section": item["section"],
                    "text": item["text"], "evidence": item["evidence"],
                    "reason": item["reason"], "cid": "clm_" + uuid.uuid4().hex[:12],
                })
                continue
            claim = item["claim"]
            cid = claim["id"]
            evidence = item["evidence"]
            if op == "REINFORCE":
                existing = {int(r["event_id"]) for r in self.store.dream_evidence_claim(cid)}
                plans.append({
                    "kind": "reinforce", "cid": cid, "status": claim["status"],
                    "base_version": int(claim["version"]),
                    "new_evidence": [eid for eid in evidence if eid not in existing],
                })
                continue
            if op == "RETIRE":
                # No silent delete: record a pending confirmation and leave the
                # Markdown line untouched until a human confirms.
                if claim["status"] == "proposed":
                    raise DreamValidationError("claim is already awaiting retirement confirmation")
                idem = "retire:" + hashlib.sha256(json.dumps(
                    [scope, cid, claim["version"], sorted(evidence)], ensure_ascii=False
                ).encode("utf-8")).hexdigest()
                plans.append({
                    "kind": "retire", "cid": cid, "claim": claim, "evidence": evidence,
                    "reason": item["reason"] or "RETIRE requested", "idem": idem,
                })
                continue
            if op == "CHALLENGE":
                idem = "challenge:" + hashlib.sha256(json.dumps(
                    [scope, cid, claim["version"], item["text"], sorted(evidence)],
                    ensure_ascii=False
                ).encode("utf-8")).hexdigest()
                plans.append({
                    "kind": "challenge", "cid": cid, "claim": claim, "evidence": evidence,
                    "reason": item["reason"], "text": item["text"], "idem": idem,
                })
                continue
            # REFINE / SUPERSEDE
            existing_evidence_ids = {
                int(row["event_id"]) for row in self.store.dream_evidence_claim(cid)
            }
            new_evidence_events = [
                self.store.get_event(eid) for eid in evidence
                if int(eid) not in existing_evidence_ids
            ]
            new_evidence_events = [
                dict(e, viewpoint=self.store.dream_event_viewpoint(int(e["id"])))
                for e in new_evidence_events if e is not None
            ]
            restricted = claim["file"] == USER_FILE and claim["status"] == "human_confirmed"
            temporary = _has_temporary_cue(new_evidence_events)
            if restricted and (temporary or not (
                    _has_correction(new_evidence_events)
                    or _is_explicit_user_preference(new_evidence_events))):
                key = (claim["file"], claim["section"], item["text"])
                record = candidate_index.get(key)
                if record is None:
                    existing_candidate = next(
                        (c for c in self.store.dream_claim_list(
                            scope=scope, file=claim["file"], statuses=("candidate",))
                         if c["section"] == claim["section"] and c["text"] == item["text"]),
                        None,
                    )
                    if existing_candidate is not None:
                        existing_change = next(
                            (c for c in self.store.dream_changes_claim(existing_candidate["id"])
                             if c["status"] == "pending_confirmation"), None)
                        record = {
                            "id": existing_candidate["id"], "new": False,
                            "change_id": existing_change["id"] if existing_change else None,
                        }
                    else:
                        record = {"id": "clm_" + uuid.uuid4().hex[:12], "new": True,
                                  "change_id": None}
                        idem = "candidate:" + hashlib.sha256(json.dumps(
                            [scope, cid, claim["version"], item["text"], sorted(evidence)],
                            ensure_ascii=False
                        ).encode("utf-8")).hexdigest()
                        candidate_index[key] = record
                        plans.append({
                            "kind": "candidate", "record": record, "claim": claim,
                            "op": op, "intent": item, "idem": idem,
                            "evidence": evidence,
                        })
                        continue
                    candidate_index[key] = record
                plans.append({
                    "kind": "candidate_reuse", "record": record, "claim": claim, "op": op,
                })
                continue
            file = claim["file"]
            working[file] = _replace_item_line(
                raw_for(file), file, claim["section"], claim["text"], item["text"])
            plans.append({
                "kind": "update", "claim": claim, "cid": cid, "op": op,
                "text": item["text"], "evidence": evidence, "reason": item["reason"],
                "new_version": int(claim["version"]) + 1,
            })

        # Validate every final file before touching disk or the database.
        for file, new_raw in working.items():
            self._validate_raw(scope, file, new_raw)

        files = [
            {"scope": scope, "file": file, "before": originals[file], "after": new_raw}
            for file, new_raw in working.items()
            if new_raw != originals[file]
        ]
        plan = {"type": "incremental", "plans": plans, "scope": scope, "now": now,
                "run_id": run_id, "cursor_after": cursor_after,
                "expected_cursor": expected_cursor}
        return self._execute_intent(
            kind="incremental", scope=scope, files=files, plan=plan, now=now, run_id=run_id,
        )

    def _exec_incremental_plans(self, plans: list[dict[str, Any]], scope: str, now: float,
                                run_id: Optional[int],
                                cursor_after: Optional[int] = None,
                                expected_cursor: Optional[int] = None) -> dict[str, Any]:
        if expected_cursor is not None:
            current_progress = self.store.dream_progress_get(scope)
            if int(current_progress["cursor"]) != int(expected_cursor):
                raise DreamConflictError("dreaming cursor advanced by another run")

        def check_claim_version(claim: Mapping[str, Any]) -> None:
            current = self.store.dream_claim_get(str(claim["id"]))
            if (current is None or int(current["version"]) != int(claim["version"])
                    or current["status"] != claim["status"]
                    or current["status"] not in ACTIVE_STATUSES):
                raise DreamValidationError("base_version is stale")

        applied = 0
        results: list[dict[str, Any]] = []
        try:
            for plan in plans:
                kind = plan["kind"]
                if kind == "doc_edit_add":
                    cid = plan["cid"]
                    self._insert_claim(
                        scope=scope, file=plan["file"], section=DOC_SECTION,
                        text=plan["reason"], status="pending", now=now, run_id=run_id,
                        source="dream_doc_edit", reason=plan["reason"], base_version=None,
                        evidence=plan["evidence"], claim_id=cid,
                    )
                    change_id = self.store.dream_change_add(
                        idempotency_key=plan["idem"], claim_id=cid, run_id=run_id,
                        operation="EDIT_DOC", status="pending_confirmation",
                        target_version=1, evidence_ids=plan["evidence"],
                        reason=plan["reason"],
                        payload={
                            "scope": scope, "file": plan["file"],
                            "before_text": plan["before_text"], "after_text": plan["after_text"],
                            "before_sha": plan["before_sha"], "after_sha": plan["after_sha"],
                            "diff": plan["diff"], "reason": plan["reason"],
                        },
                        created_ts=now,
                    )
                    results.append({"operation": "EDIT_DOC", "claim_id": cid,
                                    "status": "pending", "change_id": change_id})
                    applied += 1
                    continue
                if kind == "doc_edit_update":
                    claim = plan["claim"]
                    check_claim_version(claim)
                    cid = plan["cid"]
                    new_version = int(plan["new_version"])
                    merged_evidence = sorted(
                        {int(r["event_id"]) for r in self.store.dream_evidence_claim(cid)}
                        | {int(e) for e in plan["evidence"]}
                    )
                    update_relations = {int(e): "support" for e in merged_evidence}
                    self.store.dream_claim_update(
                        cid, text=plan["reason"], text_sha=_sha(plan["reason"]),
                        status="pending", version=new_version, updated_ts=now,
                        last_run_id=run_id,
                    )
                    self.store.dream_version_add(
                        cid, new_version, plan["reason"], "pending", created_ts=now,
                        run_id=run_id, reason=plan["reason"],
                        base_version=int(claim["version"]),
                        evidence=_relations_evidence(update_relations),
                    )
                    self.store.dream_evidence_sync(cid, new_version, update_relations)
                    if plan.get("old_change_id") is not None:
                        self.store.dream_change_resolve(
                            int(plan["old_change_id"]), "superseded", ts=now)
                    change_id = self.store.dream_change_add(
                        idempotency_key=plan["idem"], claim_id=cid, run_id=run_id,
                        operation="EDIT_DOC", status="pending_confirmation",
                        target_version=new_version, evidence_ids=merged_evidence,
                        reason=plan["reason"],
                        payload={
                            "scope": scope, "file": plan["file"],
                            "before_text": plan["before_text"], "after_text": plan["after_text"],
                            "before_sha": plan["before_sha"], "after_sha": plan["after_sha"],
                            "diff": plan["diff"], "reason": plan["reason"],
                        },
                        created_ts=now,
                    )
                    results.append({"operation": "EDIT_DOC", "claim_id": cid,
                                    "status": "pending", "version": new_version,
                                    "change_id": change_id})
                    applied += 1
                    continue
                if kind == "doc_candidate":
                    cid = plan["cid"]
                    self._insert_claim(
                        scope=scope, file=plan["file"], section=DOC_SECTION,
                        text=plan["reason"], status="candidate", now=now, run_id=run_id,
                        source="dream_doc_edit_candidate", reason=plan["reason"],
                        base_version=None, evidence=plan["evidence"], claim_id=cid,
                    )
                    change_id = self.store.dream_change_add(
                        idempotency_key=plan["idem"], claim_id=cid, run_id=run_id,
                        operation="EDIT_DOC", status="pending_confirmation",
                        target_version=1, evidence_ids=plan["evidence"],
                        reason=plan["reason"],
                        payload={
                            "scope": scope, "file": plan["file"],
                            "before_text": plan["before_text"], "after_text": plan["after_text"],
                            "before_sha": plan["before_sha"], "after_sha": plan["after_sha"],
                            "diff": plan["diff"], "reason": plan["reason"],
                        },
                        created_ts=now,
                    )
                    results.append({"operation": "EDIT_DOC", "claim_id": cid,
                                    "status": "candidate", "change_id": change_id})
                    applied += 1
                    continue
                if kind == "add":
                    self._insert_claim(
                        scope=scope, file=plan["file"], section=plan["section"],
                        text=plan["text"], status="pending", now=now, run_id=run_id,
                        source="dream", reason=plan["reason"], base_version=None,
                        evidence=plan["evidence"], claim_id=plan["cid"],
                    )
                    results.append({"operation": "ADD", "claim_id": plan["cid"],
                                    "status": "pending"})
                    applied += 1
                    continue
                if kind == "reinforce":
                    cid = plan["cid"]
                    check_claim_version({"id": cid, "version": plan["base_version"],
                                         "status": plan["status"]})
                    added = 0
                    for eid in plan["new_evidence"]:
                        if self.store.dream_evidence_add(
                            cid, plan["base_version"], eid, run_id=run_id,
                            ts=now, relation="support",
                        ):
                            added += 1
                    current = self.store.dream_claim_get(cid)
                    if current is not None:
                        self.store.dream_version_update(
                            cid, int(plan["base_version"]),
                            evidence=_relations_evidence(
                                self._version_evidence_relations(cid, int(plan["base_version"]))),
                        )
                    self.store.dream_claim_update(
                        cid, updated_ts=now, last_run_id=run_id)
                    results.append({"operation": "REINFORCE", "claim_id": cid,
                                    "status": plan["status"], "evidence_added": added})
                    applied += 1
                    continue
                if kind == "retire":
                    claim = plan["claim"]
                    check_claim_version(claim)
                    cid = plan["cid"]
                    change_id = self.store.dream_change_add(
                        idempotency_key=plan["idem"], claim_id=cid, run_id=run_id,
                        operation="RETIRE", status="pending_confirmation",
                        target_version=claim["version"], evidence_ids=plan["evidence"],
                        reason=plan["reason"],
                        payload={"scope": scope, "previous_status": claim["status"],
                                 "file": claim["file"], "section": claim["section"],
                                 "text": claim["text"]}, created_ts=now,
                    )
                    self.store.dream_claim_update(
                        cid, status="proposed", updated_ts=now, last_run_id=run_id)
                    results.append({"operation": "RETIRE", "claim_id": cid,
                                    "status": "proposed", "change_id": change_id})
                    applied += 1
                    continue
                if kind == "challenge":
                    claim = plan["claim"]
                    check_claim_version(claim)
                    cid = plan["cid"]
                    added = 0
                    for eid in plan["evidence"]:
                        if self.store.dream_evidence_add(
                            cid, claim["version"], eid, run_id=run_id, ts=now,
                            relation="challenge", upsert=True,
                        ):
                            added += 1
                    current = self.store.dream_claim_get(cid)
                    if current is not None:
                        self.store.dream_version_update(
                            cid, int(claim["version"]),
                            evidence=_relations_evidence(
                                self._version_evidence_relations(cid, int(claim["version"]))),
                        )
                    change_id = self.store.dream_change_add(
                        idempotency_key=plan["idem"], claim_id=cid, run_id=run_id,
                        operation="CHALLENGE", status="pending_confirmation",
                        target_version=claim["version"], evidence_ids=plan["evidence"],
                        reason=plan["reason"],
                        payload={"scope": scope, "proposed_text": plan["text"],
                                 "claim_text": claim["text"], "file": claim["file"],
                                 "section": claim["section"]}, created_ts=now,
                    )
                    results.append({"operation": "CHALLENGE", "claim_id": cid,
                                    "status": claim["status"], "change_id": change_id,
                                    "evidence_added": added})
                    applied += 1
                    continue
                if kind == "candidate":
                    claim = plan["claim"]
                    check_claim_version(claim)
                    item = plan["intent"]
                    record = plan["record"]
                    cid = record["id"]
                    self._insert_claim(
                        scope=scope, file=claim["file"], section=claim["section"],
                        text=item["text"], status="candidate", now=now, run_id=run_id,
                        source="dream_candidate", reason=item["reason"],
                        base_version=claim["version"], evidence=plan["evidence"],
                        claim_id=cid,
                    )
                    record["change_id"] = self.store.dream_change_add(
                        idempotency_key=plan["idem"], claim_id=cid, run_id=run_id,
                        operation=plan["op"], status="pending_confirmation",
                        target_version=claim["version"], evidence_ids=plan["evidence"],
                        reason=item["reason"] or "needs confirmation",
                        payload={"scope": scope, "target_claim_id": claim["id"],
                                 "target_version": int(claim["version"]),
                                 "target_text": str(claim.get("text") or ""),
                                 "proposed_text": item["text"], "file": claim["file"],
                                 "section": claim["section"]}, created_ts=now,
                    )
                    results.append({"operation": plan["op"], "claim_id": claim["id"],
                                    "candidate_id": cid, "status": "candidate",
                                    "change_id": record["change_id"]})
                    applied += 1
                    continue
                if kind == "candidate_reuse":
                    record = plan["record"]
                    results.append({"operation": plan["op"], "claim_id": plan["claim"]["id"],
                                    "candidate_id": record["id"], "status": "candidate",
                                    "change_id": record["change_id"]})
                    applied += 1
                    continue
                # kind == "update" (REFINE / SUPERSEDE)
                claim = plan["claim"]
                check_claim_version(claim)
                cid = plan["cid"]
                new_version = plan["new_version"]
                self.store.dream_claim_update(
                    cid, text=plan["text"], text_sha=_sha(plan["text"]), status="pending",
                    version=new_version, updated_ts=now, last_run_id=run_id,
                )
                update_relations = {int(e): "support" for e in plan["evidence"]}
                self.store.dream_version_add(
                    cid, new_version, plan["text"], "pending", created_ts=now,
                    run_id=run_id, reason=plan["reason"],
                    base_version=int(claim["version"]),
                    evidence=_relations_evidence(update_relations),
                )
                self.store.dream_evidence_sync(cid, new_version, update_relations)
                results.append({"operation": plan["op"], "claim_id": cid,
                                "status": "pending", "version": new_version})
                applied += 1
        except Exception:
            raise
        if cursor_after is not None:
            self.store.dream_progress_advance(scope, int(cursor_after), run_ts=now,
                                              pending_since=None)
        return {"applied": applied, "results": results}

    # ---------------------------------------------------------------- run

    def run_scope(self, scope: str, trigger: str = "manual", *, now: Optional[float] = None,
                  limit: int = 1000) -> dict[str, Any]:
        now = float(now if now is not None else time.time())
        with self._lock:
            recovered = self._recover_locked()
            if any(r.get("status") == "conflict" for r in recovered):
                return {"scope": scope, "status": "conflict",
                        "error": "pending dreaming write intent conflict"}
            progress = self.store.dream_progress_get(scope)
            cursor = int(progress["cursor"])
            changes = self.store.dream_changes_since(scope, cursor, limit=limit)
            if not changes:
                return {"skipped": "no-changes", "scope": scope}
            if not self._client_available():
                return {"skipped": "llm-unavailable", "scope": scope}
            if not self.front.enabled:
                return {"skipped": "front-memory-unavailable", "scope": scope}
            max_seq = max(int(c["seq"]) for c in changes)
            run_id = self.store.dream_run_add(
                started_ts=now, trigger=trigger, scope=scope, cursor_before=cursor,
                changes_count=len(changes),
            )
            try:
                with self._locked_front():
                    self.reconcile(scope, now, run_id)
                    snapshots = {file: self._read_raw(scope, file) for file in self._files(scope)}
            except Exception as exc:  # noqa: BLE001
                self._finish_run(run_id, now, "error", cursor, error=f"reconcile failed: {exc}")
                return {"scope": scope, "run_id": run_id, "status": "error", "error": str(exc)}
            claims = self._scope_claims(scope)
            event_snapshot: dict[int, tuple[str, str]] = {}
            counter = {"models": 0, "tools": 0}
            state = self.core.new_recall_state()
            conversation: list[dict[str, Any]] = []
            max_models = max(1, int(getattr(self.policy.llm, "max_model_calls", 10) or 10))
            final_message: Optional[dict[str, Any]] = None
            try:
                context_limit = int(self.policy.llm.context_tokens)
                max_output = int(self.policy.llm.max_output_tokens)
                # Reserve space for one complete read-only tool round and its result.
                tool_round_reserve = _est_tokens("x" * (_TOOL_OUTPUT_CHARS + 512)) + 80

                def _incremental_messages(subset: list[dict[str, Any]]):
                    if len(claims) <= 20:
                        full_claims = claims
                        index_claims: list[dict[str, Any]] = []
                    else:
                        relevant = self._relevant_claims(subset, claims)
                        full_claims = relevant[:12]
                        full_ids = {str(c.get("claim_id")) for c in full_claims}
                        index_claims = [c for c in claims
                                        if str(c.get("claim_id")) not in full_ids]
                    msgs = [
                        {"role": "system",
                         "content": self._system_prompt(scope, subset, full_claims,
                                                        index_claims=index_claims)},
                        {"role": "user",
                         "content": self._render_incremental_user(
                             scope, subset, full_claims, index_claims=index_claims,
                             documents={f: snapshots.get(f, "") for f in self._files(scope)})},
                    ]
                    return msgs, full_claims

                def _incremental_tokens(subset: list[dict[str, Any]]) -> int:
                    msgs, _full = _incremental_messages(subset)
                    return (_est_tokens(msgs) + _est_tokens(_READ_TOOLS) + max_output
                            + tool_round_reserve)

                if _incremental_tokens(changes[:1]) > context_limit:
                    raise DreamingError("dreaming context budget exceeded")
                if _incremental_tokens(changes) > context_limit:
                    lo, hi = 1, len(changes)
                    while lo < hi:
                        mid = (lo + hi + 1) // 2
                        if _incremental_tokens(changes[:mid]) <= context_limit:
                            lo = mid
                        else:
                            hi = mid - 1
                    changes = changes[:lo]
                messages, full_claims = _incremental_messages(changes)
                conversation = [_conversation_entry(m) for m in messages]
                self._capture_event_state(event_snapshot,
                                          [c.get("event_id") for c in changes])
                for claim in full_claims:
                    self._capture_event_state(event_snapshot, claim.get("evidence") or [])
                max_seq = max(int(c["seq"]) for c in changes)
                shrink_attempts = 0
                validation_retries = 0
                while True:
                    request_tokens = (_est_tokens(messages) + _est_tokens(_READ_TOOLS)
                                      + max_output)
                    if request_tokens > context_limit:
                        raise DreamingError("dreaming context budget exceeded")
                    if counter["models"] >= max_models:
                        raise DreamingError("dreaming model call budget exceeded")
                    counter["models"] += 1
                    message = self.client.complete(messages, tools=_READ_TOOLS)
                    if not isinstance(message, Mapping):
                        raise DreamingError("dreaming model returned a non-object message")
                    tool_calls = message_tool_calls(message)
                    if tool_calls:
                        conversation.append(_conversation_entry(message))
                        tool_messages = self._call_tools(
                            tool_calls, scope, state, counter,
                            event_snapshot=event_snapshot)
                        assistant_msg: dict[str, Any] = {
                            "role": "assistant",
                            "content": message.get("content"),
                            "tool_calls": message.get("tool_calls"),
                        }
                        if message.get("thinking_blocks"):
                            assistant_msg["thinking_blocks"] = message.get("thinking_blocks")
                        messages.append(assistant_msg)
                        messages.extend(tool_messages)
                        conversation.extend(_conversation_entry(m) for m in tool_messages)
                        if (_est_tokens(messages) + _est_tokens(_READ_TOOLS)
                                + max_output > context_limit):
                            shrink_attempts += 1
                            if shrink_attempts > 3 or len(changes) <= 1:
                                raise DreamingError("dreaming context budget exceeded")
                            changes = changes[:max(1, len(changes) // 2)]
                            messages, full_claims = _incremental_messages(changes)
                            conversation = [_conversation_entry(m) for m in messages]
                            self._capture_event_state(
                                event_snapshot, [c.get("event_id") for c in changes])
                            for claim in full_claims:
                                self._capture_event_state(
                                    event_snapshot, claim.get("evidence") or [])
                            max_seq = max(int(c["seq"]) for c in changes)
                            continue
                        continue
                    final_message = dict(message)
                    conversation.append(_conversation_entry(final_message))
                    try:
                        intents = self._parse_intents(final_message.get("content"))
                        self._validate_intents(intents, scope)
                    except DreamValidationError as exc:
                        if validation_retries < 1 and counter["models"] < max_models:
                            validation_retries += 1
                            assistant_msg = {
                                "role": "assistant",
                                "content": message.get("content"),
                            }
                            messages.append(assistant_msg)
                            nudge = {
                                "role": "user",
                                "content": (
                                    f"Your previous intents failed validation: {exc}. "
                                    f"Fix the issue (note: summary.md must be a single plain-text line "
                                    f"of at most {FrontMemory.MAX_SUMMARY_CHARS} characters with no markdown heading) "
                                    'and return ONLY a valid JSON object {"intents": [...]}.'
                                ),
                            }
                            messages.append(nudge)
                            conversation.append(_conversation_entry(nudge))
                            continue
                        raise
                    break
                cursor_after = max_seq
                with self._locked_front():
                    applied = self._apply_intents(
                        intents, scope, now, run_id, snapshots=snapshots,
                        cursor_after=cursor_after, expected_cursor=cursor,
                        event_snapshot=event_snapshot)
                self._finish_run(
                    run_id, now, "ok", cursor_after, model_calls=counter["models"],
                    tool_calls=counter["tools"], intent_count=len(intents),
                    applied_count=applied["applied"],
                    detail={"changes": [c["seq"] for c in changes],
                            "results": applied["results"],
                            "conversation": conversation},
                )
                return {"scope": scope, "run_id": run_id, "status": "ok",
                        "cursor_before": cursor, "cursor_after": cursor_after,
                        "model_calls": counter["models"], "tool_calls": counter["tools"],
                        "intents": len(intents), "applied": applied["applied"]}
            except FrontConflict as exc:
                self._finish_run(
                    run_id, now, "conflict", cursor, model_calls=counter["models"],
                    tool_calls=counter["tools"], error=f"front memory conflict: {exc}",
                    detail={"conversation": conversation},
                )
                return {"scope": scope, "run_id": run_id, "status": "conflict",
                        "error": f"front memory conflict: {exc}"}
            except (DreamingError, DreamingLLMError, DreamValidationError, TimeoutError) as exc:
                self._finish_run(
                    run_id, now, "error", cursor, model_calls=counter["models"],
                    tool_calls=counter["tools"], error=str(exc),
                    detail={"conversation": conversation},
                )
                return {"scope": scope, "run_id": run_id, "status": "error", "error": str(exc)}
            except Exception as exc:  # noqa: BLE001 - any failure keeps the cursor intact
                self._finish_run(
                    run_id, now, "error", cursor, model_calls=counter["models"],
                    tool_calls=counter["tools"], error=f"{type(exc).__name__}: {exc}",
                    detail={"conversation": conversation},
                )
                return {"scope": scope, "run_id": run_id, "status": "error",
                        "error": f"{type(exc).__name__}: {exc}"}

    def _finish_run(self, run_id: int, now: float, status: str, cursor_after: int, **fields: Any) -> None:
        payload = {"finished_ts": now, "status": status, "cursor_after": int(cursor_after), **fields}
        self.store.dream_run_update(run_id, **payload)

    # ---------------------------------------------------------- scheduling

    @staticmethod
    def is_scheduled_slot_due(
        now: float,
        weekdays: Iterable[int],
        at_hhmm: str,
        include_dates: Iterable[str] = (),
        exclude_dates: Iterable[str] = (),
        last_slot: str = "",
    ) -> Optional[str]:
        """Return ``'YYYY-MM-DD HH:MM'`` when a scheduled slot is active & due, else ``None``."""
        try:
            parts = str(at_hhmm or "").split(":")
            if len(parts) != 2:
                return None
            hh, mm = int(parts[0]), int(parts[1])
            if not (0 <= hh <= 23 and 0 <= mm <= 59):
                return None
        except (TypeError, ValueError):
            return None
        dt = datetime.datetime.fromtimestamp(float(now))
        date_str = dt.strftime("%Y-%m-%d")
        wd = dt.weekday()
        inc_set = {str(d).strip() for d in (include_dates or ()) if str(d).strip()}
        exc_set = {str(d).strip() for d in (exclude_dates or ()) if str(d).strip()}
        wd_set = {int(d) % 7 for d in (weekdays or ())}
        active = (date_str in inc_set) or (wd in wd_set and date_str not in exc_set)
        if not active:
            return None
        try:
            slot_ts = datetime.datetime(dt.year, dt.month, dt.day, hh, mm).timestamp()
        except ValueError:
            return None
        if float(now) < slot_ts:
            return None
        slot_key = f"{date_str} {hh:02d}:{mm:02d}"
        if str(last_slot or "") == slot_key:
            return None
        return slot_key

    def _compute_instant_wait(
        self, scope: str, changes: list[dict[str, Any]]
    ) -> tuple[float, dict[str, Any]]:
        """Compute effective wait seconds for instant range mode."""
        min_sec = max(0.0, float(self.policy.idle_minutes if self.policy.idle_minutes is not None else 60.0)) * 60.0
        max_sec = max(min_sec, float(self.policy.max_wait_hours if self.policy.max_wait_hours is not None else 24.0) * 3600.0)
        primary_file = USER_FILE if scope == "*" else CONTEXT_FILE
        if not self.front.enabled:
            is_cold = True
        else:
            try:
                is_cold = len(self._read_raw(scope, primary_file).strip()) < COLD_DOC_CHARS
            except Exception:  # noqa: BLE001
                is_cold = True
        has_lesson = any(
            c.get("kind") == "event_forget"
            or (c.get("kind") == "event_add"
                and str(_change_payload(c).get("kind") or "").strip() == "教训")
            for c in changes
        )
        has_change = any(
            c.get("kind") == "event_add"
            and str(_change_payload(c).get("kind") or "").strip() in ("变更", "决定")
            for c in changes
        )
        meta: dict[str, Any] = {
            "is_cold": is_cold,
            "has_lesson": has_lesson,
            "has_change": has_change,
        }
        if is_cold or has_lesson:
            return min_sec, meta
        effective_wait = max_sec
        if has_change:
            fac = float(getattr(self.policy, "change_factor", 0.7))
            effective_wait *= fac
        event_count = sum(1 for c in changes if c.get("kind") in ("event_add", "event_forget")) or len(changes)
        decay_start = max(1, int(getattr(self.policy, "count_decay_start", 5)))
        extra = max(0, event_count - decay_start)
        if extra > 0:
            decay_fac = float(getattr(self.policy, "count_decay_factor", 0.9))
            effective_wait *= decay_fac ** extra
        effective_wait = max(min_sec, min(max_sec, effective_wait))
        return effective_wait, meta

    def due_trigger(self, scope: str, *, now: Optional[float] = None) -> Optional[dict[str, Any]]:
        now = float(now if now is not None else time.time())
        progress = self.store.dream_progress_get(scope)
        changes = self.store.dream_changes_since(scope, int(progress["cursor"]), limit=100000)
        if not changes:
            return None
        sched_mode = str(getattr(self.policy, "schedule_mode", "instant") or "instant")
        if sched_mode == "scheduled":
            last_slot = str(self.store.get_meta("dream_sched_inc_last_slot") or "")
            slot_key = self.is_scheduled_slot_due(
                now,
                getattr(self.policy, "schedule_weekdays", (0, 1, 2, 3, 4, 5, 6)),
                str(getattr(self.policy, "schedule_at", "03:30") or "03:30"),
                getattr(self.policy, "schedule_include_dates", ()),
                getattr(self.policy, "schedule_exclude_dates", ()),
                last_slot,
            )
            if slot_key is None:
                return None
            try:
                hh, mm = [int(p) for p in slot_key.split(" ", 1)[1].split(":", 1)]
                dt = datetime.datetime.fromtimestamp(now)
                slot_ts = datetime.datetime(dt.year, dt.month, dt.day, hh, mm).timestamp()
                if float(progress.get("last_run_ts") or 0.0) >= slot_ts:
                    return None
            except (TypeError, ValueError, IndexError):
                pass
            return {"trigger": "scheduled", "slot": slot_key, "changes": len(changes),
                    "cursor": int(progress["cursor"])}

        latest = max(float(c["ts"]) for c in changes)
        oldest = min(float(c["ts"]) for c in changes)
        threshold = max(1, int(self.policy.events_threshold or 30))
        if len(changes) >= threshold:
            return {"trigger": "threshold", "changes": len(changes), "cursor": int(progress["cursor"])}

        instant_mode = str(getattr(self.policy, "instant_mode", "range") or "range")
        if instant_mode == "fixed":
            fixed_sec = max(0.0, float(self.policy.idle_minutes if self.policy.idle_minutes is not None else 60.0)) * 60.0
            if now - oldest >= fixed_sec:
                return {"trigger": "fixed", "changes": len(changes), "cursor": int(progress["cursor"]),
                        "effective_wait_seconds": fixed_sec}
            return None

        max_wait = max(
            max(0.0, float(self.policy.idle_minutes if self.policy.idle_minutes is not None else 60.0)) * 60.0,
            max(0.0, float(self.policy.max_wait_hours if self.policy.max_wait_hours is not None else 24.0)) * 3600.0,
        )
        if now - oldest >= max_wait:
            return {"trigger": "max_wait", "changes": len(changes), "cursor": int(progress["cursor"])}
        effective_wait, meta = self._compute_instant_wait(scope, changes)
        if now - latest >= effective_wait:
            return {
                "trigger": "idle",
                "changes": len(changes),
                "cursor": int(progress["cursor"]),
                "effective_wait_seconds": effective_wait,
                **meta,
            }
        return None

    def maybe_run(self, *, now: Optional[float] = None, force: bool = False) -> dict[str, Any]:
        now = float(now if now is not None else time.time())
        if not force and not self.policy.enabled:
            return {"skipped": "disabled", "runs": []}
        if not self._client_available():
            return {"skipped": "llm-unavailable", "runs": []}
        if not self.front.enabled:
            return {"skipped": "front-memory-unavailable", "runs": []}
        sched_slot: Optional[str] = None
        if not force and str(getattr(self.policy, "schedule_mode", "instant") or "instant") == "scheduled":
            last_slot = str(self.store.get_meta("dream_sched_inc_last_slot") or "")
            sched_slot = self.is_scheduled_slot_due(
                now,
                getattr(self.policy, "schedule_weekdays", (0, 1, 2, 3, 4, 5, 6)),
                str(getattr(self.policy, "schedule_at", "03:30") or "03:30"),
                getattr(self.policy, "schedule_include_dates", ()),
                getattr(self.policy, "schedule_exclude_dates", ()),
                last_slot,
            )
            if sched_slot is None:
                return {"ok": True, "runs": []}
        results: list[dict[str, Any]] = []
        scopes = [s["scope"] for s in self.store.dream_scopes()]
        for scope in scopes:
            due = self.due_trigger(scope, now=now)
            if due is None and not force:
                continue
            trigger = due["trigger"] if due else "manual"
            result = self.run_scope(scope, trigger, now=now)
            if result.get("skipped") not in ("no-changes", "llm-unavailable", "front-memory-unavailable"):
                results.append(result)
        if sched_slot is not None:
            self.store.set_meta("dream_sched_inc_last_slot", sched_slot)
        return {"ok": True, "runs": results}

    def run_once(self, *, trigger: str = "manual", scope: Optional[str] = None,
                 now: Optional[float] = None) -> dict[str, Any]:
        now = float(now if now is not None else time.time())
        if trigger != "manual" and not self.policy.enabled:
            return {"skipped": "disabled", "runs": []}
        if not self._client_available():
            return {"skipped": "llm-unavailable", "runs": []}
        if not self.front.enabled:
            return {"skipped": "front-memory-unavailable", "runs": []}
        if scope is not None:
            return self.run_scope(str(scope), trigger, now=now)
        return self.maybe_run(now=now, force=True)

    # ------------------------------------------------------- management API

    def get_claim(self, claim_id: str) -> Optional[dict[str, Any]]:
        claim = self.store.dream_claim_get(claim_id)
        if claim is None:
            return None
        out = dict(claim)
        out["versions"] = self.store.dream_versions(claim_id)
        out["evidence"] = self.store.dream_evidence_claim(claim_id)
        out["changes"] = self.store.dream_changes_claim(claim_id)
        if claim.get("section") == DOC_SECTION:
            _ch, payload = self._latest_doc_edit_change(claim_id)
            out["doc_edit"] = True
            out["diff"] = str(payload.get("diff") or "")
            out["reason"] = str(payload.get("reason") or "")
            out["before_chars"] = len(str(payload.get("before_text") or ""))
            out["after_chars"] = len(str(payload.get("after_text") or ""))
        out["claim"] = dict(claim)
        return out

    def list_claims(self, *, scope: Optional[str] = None,
                    statuses: Optional[list[str]] = None,
                    project: Optional[str] = None,
                    file: Optional[str] = None,
                    limit: int = 200) -> list[dict[str, Any]]:
        rows = self.store.dream_claim_list(
            scope=scope, file=file, statuses=statuses, project=project)
        out: list[dict[str, Any]] = []
        for row in rows[:max(1, min(500, int(limit or 200)))]:
            item = self.get_claim(row["id"])
            if item is not None:
                out.append(item)
        return out

    def status(self, *, now: Optional[float] = None) -> dict[str, Any]:
        """Incremental queue and claim summary used by the console."""
        now = float(now if now is not None else time.time())
        scopes: list[dict[str, Any]] = []
        for row in self.store.dream_scopes():
            scope = row["scope"]
            progress = self.store.dream_progress_get(scope)
            changes = self.store.dream_changes_since(
                scope, int(progress["cursor"]), limit=100000)
            due = self.due_trigger(scope, now=now) if changes else None
            scopes.append({
                "scope": scope,
                "cursor": int(progress["cursor"]),
                "pending_since": progress.get("pending_since"),
                "last_run_ts": progress.get("last_run_ts"),
                "pending_changes": len(changes),
                "oldest_change_ts": min((float(c["ts"]) for c in changes), default=None),
                "latest_change_ts": max((float(c["ts"]) for c in changes), default=None),
                "due": due,
                "pending_claims": len(self.store.dream_claim_list(
                    scope=scope, statuses=["pending"])),
                "candidate_claims": len(self.store.dream_claim_list(
                    scope=scope, statuses=["candidate"])),
                "proposed_claims": len(self.store.dream_claim_list(
                    scope=scope, statuses=["proposed"])),
            })
        return {
            "enabled": bool(self.policy.enabled),
            "llm_configured": self._client_available(),
            "scopes": scopes,
        }

    def confirm_claim(self, claim_id: str, *, version: Optional[int] = None,
                      now: Optional[float] = None) -> dict[str, Any]:
        now = float(now if now is not None else time.time())
        with self._lock:
            self._recover_locked()
            claim = self.store.dream_claim_get(claim_id)
            if claim is None:
                raise KeyError(claim_id)
            if version is not None and (isinstance(version, bool) or not isinstance(version, int)):
                raise DreamValidationError("version must be an integer")
            if version is not None and int(version) != int(claim["version"]):
                raise DreamConflictError("claim version is stale",
                                         details={"version": int(claim["version"])})
            status = claim["status"]
            scope = claim["scope"]
            if claim.get("section") == DOC_SECTION:
                _ch, payload = self._latest_doc_edit_change(claim_id)
                new_version = int(claim["version"]) + 1
                relations = self._version_evidence_relations(claim_id, int(claim["version"]))
                if status == "pending":
                    ops = [
                        {"op": "claim_update", "claim_id": claim_id, "fields": {
                            "status": "human_confirmed", "confirmed_ts": now,
                            "updated_ts": now, "version": new_version}},
                        {"op": "version_add", "args": {
                            "claim_id": claim_id, "version": new_version,
                            "text": claim["text"], "status": "human_confirmed",
                            "created_ts": now, "reason": "doc edit confirmed via API",
                            "base_version": int(claim["version"]),
                            "evidence": _relations_evidence(relations)}},
                        {"op": "evidence_sync", "claim_id": claim_id,
                         "version": new_version, "relations": relations},
                        {"op": "resolve_claim_changes", "claim_id": claim_id,
                         "status": "applied", "ts": now},
                    ]
                    self._execute_intent(
                        kind="confirm", scope=scope, files=[],
                        plan={"type": "ops", "ops": ops}, now=now, claim_id=claim_id,
                    )
                    return self.get_claim(claim_id) or {}
                if status == "candidate":
                    if not payload:
                        raise DreamValidationError("doc edit candidate has no payload")
                    before_sha = str(payload.get("before_sha") or "")
                    after_text = str(payload.get("after_text") or "")
                    with self._locked_front():
                        raw = self._read_raw(scope, claim["file"])
                        if before_sha and _sha(raw) != before_sha:
                            raise DreamConflictError(
                                "document changed since doc edit proposal",
                                latest_diff=self._latest_diff(str(payload.get("before_text") or ""), raw),
                                details={"file": claim["file"], "reason": "doc_changed"})
                        self._validate_raw(scope, claim["file"], after_text)
                        ops = [
                            {"op": "claim_update", "claim_id": claim_id, "fields": {
                                "status": "human_confirmed", "confirmed_ts": now,
                                "updated_ts": now, "version": new_version}},
                            {"op": "version_add", "args": {
                                "claim_id": claim_id, "version": new_version,
                                "text": claim["text"], "status": "human_confirmed",
                                "created_ts": now, "reason": "doc edit candidate promoted via API",
                                "base_version": int(claim["version"]),
                                "evidence": _relations_evidence(relations)}},
                            {"op": "evidence_sync", "claim_id": claim_id,
                             "version": new_version, "relations": relations},
                            {"op": "resolve_claim_changes", "claim_id": claim_id,
                             "status": "applied", "ts": now},
                        ]
                        files = ([{"scope": scope, "file": claim["file"],
                                   "before": raw, "after": after_text}]
                                 if after_text != raw else [])
                        self._execute_intent(
                            kind="confirm", scope=scope, files=files,
                            plan={"type": "ops", "ops": ops}, now=now, claim_id=claim_id,
                        )
                    return self.get_claim(claim_id) or {}
                raise DreamValidationError(f"claim status {status!r} cannot be confirmed")
            if status == "pending":
                new_version = int(claim["version"]) + 1
                relations = self._version_evidence_relations(claim_id, int(claim["version"]))
                ops = [
                    {"op": "claim_update", "claim_id": claim_id, "fields": {
                        "status": "human_confirmed", "confirmed_ts": now,
                        "updated_ts": now, "version": new_version}},
                    {"op": "version_add", "args": {
                        "claim_id": claim_id, "version": new_version,
                        "text": claim["text"], "status": "human_confirmed",
                        "created_ts": now, "reason": "confirmed via API",
                        "base_version": int(claim["version"]),
                        "evidence": _relations_evidence(relations)}},
                    {"op": "evidence_sync", "claim_id": claim_id,
                     "version": new_version, "relations": relations},
                ]
                self._execute_intent(
                    kind="confirm", scope=scope, files=[],
                    plan={"type": "ops", "ops": ops}, now=now, claim_id=claim_id,
                )
                return self.get_claim(claim_id) or {}
            if status == "candidate":
                with self._locked_front():
                    raw = self._read_raw(scope, claim["file"])
                    pending = [c for c in self.store.dream_changes_claim(claim_id)
                               if c["status"] == "pending_confirmation"]
                    change = next((c for c in reversed(pending)
                                   if _change_payload(c).get("target_claim_id")), None)
                    target = None
                    payload: dict[str, Any] = {}
                    if change is not None:
                        payload = _change_payload(change)
                        target_id = str(payload.get("target_claim_id") or "")
                        target = self.store.dream_claim_get(target_id) if target_id else None
                        if target_id:
                            if target is None:
                                raise DreamConflictError(
                                    "candidate target no longer exists",
                                    latest_diff="- target claim missing",
                                    details={"target_claim_id": target_id})
                            old_ver = payload.get("target_version")
                            if old_ver is None:
                                old_ver = change.get("target_version")
                            old_text = payload.get("target_text")
                            if ((old_ver is not None and int(target["version"]) != int(old_ver))
                                    or (old_text is not None
                                        and str(target.get("text") or "") != str(old_text))):
                                latest = (f"- {old_text}\n+ {target.get('text') or ''}"
                                          if old_text is not None else "")
                                raise DreamConflictError(
                                    "candidate target was updated since proposal",
                                    latest_diff=latest,
                                    details={"target_claim_id": target_id,
                                             "target_version": int(target["version"])})
                    if target is not None:
                        if claim["file"] == SUMMARY_FILE:
                            old_summary = _summary_text(raw)
                            if old_summary != str(target.get("text") or ""):
                                raise DreamConflictError(
                                    "candidate target text no longer matches the document",
                                    latest_diff=self._latest_diff(
                                        str(target.get("text") or ""), old_summary),
                                    details={"target_claim_id": str(target.get("id")),
                                             "reason": "anchor_missing"})
                        elif not (target.get("file") == claim.get("file")
                                  and target.get("section") == claim.get("section")
                                  and f"- {target.get('text')}" in raw):
                            raise DreamConflictError(
                                "candidate target text is no longer in the document",
                                latest_diff=self._latest_diff(
                                    str(target.get("text") or ""), raw),
                                details={"target_claim_id": str(target.get("id")),
                                         "reason": "anchor_missing"})
                        new_raw = _replace_item_line(
                            raw, claim["file"], claim["section"],
                            str(target["text"]), claim["text"])
                    else:
                        new_raw = _add_item_line(
                            raw, claim["file"], claim["section"], claim["text"])
                    self._validate_raw(scope, claim["file"], new_raw)
                    new_version = int(claim["version"]) + 1
                    relations = self._version_evidence_relations(
                        claim_id, int(claim["version"]))
                    ops = [
                        {"op": "claim_update", "claim_id": claim_id, "fields": {
                            "status": "human_confirmed", "confirmed_ts": now,
                            "updated_ts": now, "version": new_version}},
                        {"op": "version_add", "args": {
                            "claim_id": claim_id, "version": new_version,
                            "text": claim["text"], "status": "human_confirmed",
                            "created_ts": now,
                            "reason": "candidate promoted via API",
                            "base_version": int(claim["version"]),
                            "evidence": _relations_evidence(relations)}},
                        {"op": "evidence_sync", "claim_id": claim_id,
                         "version": new_version, "relations": relations},
                        {"op": "resolve_claim_changes", "claim_id": claim_id,
                         "status": "applied", "ts": now},
                    ]
                    if target is not None and target.get("id") != claim_id:
                        ops.insert(1, {"op": "claim_update",
                                       "claim_id": str(target["id"]), "fields": {
                                           "status": "detached", "detached_ts": now,
                                           "updated_ts": now}})
                    files = ([{"scope": scope, "file": claim["file"],
                               "before": raw, "after": new_raw}]
                             if new_raw != raw else [])
                    self._execute_intent(
                        kind="confirm", scope=scope, files=files,
                        plan={"type": "ops", "ops": ops}, now=now, claim_id=claim_id,
                    )
                return self.get_claim(claim_id) or {}
            if status == "proposed":
                changes = [c for c in self.store.dream_changes_claim(claim_id)
                           if c["status"] == "pending_confirmation"]
                retire = next((c for c in reversed(changes) if c["operation"] == "RETIRE"), None)
                if retire is None:
                    raise DreamValidationError("proposed claim has no pending RETIRE change")
                with self._locked_front():
                    raw = self._read_raw(scope, claim["file"])
                    try:
                        new_raw = _remove_item_line(raw, claim["file"], claim["section"], claim["text"])
                    except FrontConflict:
                        retire_payload = retire.get("payload")
                        if isinstance(retire_payload, str):
                            try:
                                retire_payload = json.loads(retire_payload)
                            except (TypeError, ValueError):
                                retire_payload = {}
                        prev_text = str((retire_payload or {}).get("proposed_text") or "")
                        if prev_text and prev_text != str(claim["text"]):
                            new_raw = _remove_item_line(raw, claim["file"], claim["section"], prev_text)
                        else:
                            raise
                    self._validate_raw(scope, claim["file"], new_raw)
                    ops = [
                        {"op": "claim_update", "claim_id": claim_id, "fields": {
                            "status": "detached", "detached_ts": now, "updated_ts": now}},
                        {"op": "change_resolve", "change_id": int(retire["id"]),
                         "status": "applied", "ts": now},
                    ]
                    files = ([{"scope": scope, "file": claim["file"],
                               "before": raw, "after": new_raw}]
                             if new_raw != raw else [])
                    self._execute_intent(
                        kind="confirm", scope=scope, files=files,
                        plan={"type": "ops", "ops": ops}, now=now, claim_id=claim_id,
                    )
                return self.get_claim(claim_id) or {}
            raise DreamValidationError(f"claim status {status!r} cannot be confirmed")

    # ------------------------------------------------- reject / revise

    def _action_claim(self, claim_id: str, version: Any) -> dict[str, Any]:
        self._recover_locked()
        claim = self.store.dream_claim_get(claim_id)
        if claim is None:
            raise KeyError(claim_id)
        if version is not None:
            if isinstance(version, bool) or not isinstance(version, int):
                raise DreamValidationError("version must be an integer")
            if int(version) != int(claim["version"]):
                raise DreamConflictError("claim version is stale",
                                         details={"version": int(claim["version"])})
        return claim

    def _claim_conversation(self, claim: Mapping[str, Any]) -> list[dict[str, Any]]:
        entries = _conversation_entries(claim.get("conversation"))
        if entries:
            return entries
        run_id = claim.get("last_run_id")
        if run_id is not None:
            run = self.store.dream_run_get(int(run_id))
            if run is not None:
                detail = run.get("detail") if isinstance(run.get("detail"), dict) else {}
                entries = _conversation_entries(detail.get("conversation"))
                if not entries:
                    entries = _conversation_entries(run.get("conversation"))
        return entries

    def _claim_evidence_summary(self, claim: Mapping[str, Any]) -> list[dict[str, Any]]:
        ids = []
        for item in self.store.dream_evidence_claim(str(claim["id"])):
            try:
                ids.append(int(item["event_id"]))
            except (KeyError, TypeError, ValueError):
                continue
        if not ids:
            return []
        events = self.store.get_events(sorted(set(ids)))
        out: list[dict[str, Any]] = []
        for event in events:
            if not isinstance(event, Mapping):
                continue
            out.append({
                "event_id": event.get("id"),
                "ts": event.get("ts"),
                "project": event.get("project"),
                "text": str(event.get("text") or "")[:600],
            })
        return out

    @staticmethod
    def _parse_revision_response(content: Any) -> dict[str, Any]:
        if isinstance(content, Mapping):
            return dict(content)
        if not isinstance(content, str):
            raise DreamingError("model response must be JSON text")
        text = content.strip()
        if text.startswith("```"):
            text = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", text)
            text = re.sub(r"\s*```$", "", text).strip()
        try:
            raw = json.loads(text)
        except ValueError:
            start = text.find("{")
            end = text.rfind("}")
            if start < 0 or end <= start:
                raise DreamingError("model response is not valid JSON")
            try:
                raw = json.loads(text[start:end + 1])
            except ValueError as exc:
                raise DreamingError("model response is not valid JSON") from exc
        if not isinstance(raw, Mapping):
            raise DreamingError("model response must be a JSON object")
        return dict(raw)

    def _detach_claim_on_conflict(self, claim: Mapping[str, Any], *, kind: str,
                                  now: float, reason: str) -> None:
        claim_id = str(claim["id"])
        ops = [
            {"op": "claim_update", "claim_id": claim_id, "fields": {
                "status": "detached", "detached_ts": now, "updated_ts": now}},
            {"op": "resolve_claim_changes", "claim_id": claim_id,
             "status": "rejected", "ts": now},
        ]
        self._execute_intent(
            kind=kind, scope=str(claim["scope"]), files=[],
            plan={"type": "ops", "ops": ops, "reason": reason},
            now=now, claim_id=claim_id,
        )

    def _front_edit_conflict(self, claim: Mapping[str, Any], *, kind: str,
                             now: float, reason: str) -> DreamConflictError:
        self._detach_claim_on_conflict(claim, kind=kind, now=now, reason=reason)
        return DreamConflictError(
            "managed Markdown no longer matches this claim; marked detached",
            details={
                "claim_id": str(claim["id"]), "status": "detached",
                "file": str(claim["file"]), "scope": str(claim["scope"]),
                "reason": reason,
            },
        )

    def _confirmed_baseline(self, claim: Mapping[str, Any], *,
                            include_current: bool = False) -> Optional[dict[str, Any]]:
        claim_id = str(claim["id"])
        current_version = int(claim["version"])
        for version in reversed(self.store.dream_versions(claim_id)):
            version_no = int(version["version"])
            if version_no > current_version or (not include_current and
                                                version_no == current_version):
                continue
            if str(version["status"]) not in ("human_confirmed", "deep_verified"):
                continue
            if not int(version.get("ever_live") or 0):
                continue
            if int(version.get("invalidated") or 0):
                continue
            return version
        return None

    def _record_claim_revision(self, claim: Mapping[str, Any], new_text: str, *,
                               conversation: list[dict[str, Any]], now: float,
                               reason: str, run_id: Optional[int] = None) -> dict[str, Any]:
        claim_id = str(claim["id"])
        scope = str(claim["scope"])
        file = str(claim["file"])
        old_version = int(claim["version"])
        new_version = old_version + 1
        status = str(claim["status"])
        relations = self._version_evidence_relations(claim_id, old_version)
        ops = [
            {"op": "claim_update", "claim_id": claim_id, "fields": {
                "text": new_text, "text_sha": _sha(new_text), "version": new_version,
                "updated_ts": now,
                "conversation": json.dumps(conversation, ensure_ascii=False)}},
            {"op": "version_add", "args": {
                "claim_id": claim_id, "version": new_version, "text": new_text,
                "status": status, "created_ts": now,
                "run_id": run_id if run_id is not None else claim.get("last_run_id"),
                "reason": reason, "base_version": old_version,
                "evidence": _relations_evidence(relations),
                "ever_live": int(status in ACTIVE_STATUSES)}},
            {"op": "evidence_sync", "claim_id": claim_id, "version": new_version,
             "relations": relations},
        ]
        with self._locked_front():
            files: list[dict[str, Any]] = []
            if status in ACTIVE_STATUSES:
                raw = self._read_raw(scope, file)
                try:
                    new_raw = _replace_item_line(raw, file, str(claim["section"]),
                                                 str(claim["text"]), new_text)
                except FrontConflict:
                    raise self._front_edit_conflict(
                        claim, kind="revise", now=now,
                        reason="external hand edit: exact claim line not found")
                self._validate_raw(scope, file, new_raw)
                if new_raw != raw:
                    files.append({"scope": scope, "file": file,
                                  "before": raw, "after": new_raw})
            try:
                self._execute_intent(kind="revise", scope=scope, files=files,
                                     plan={"type": "ops", "ops": ops}, now=now,
                                     run_id=run_id, claim_id=claim_id)
            except FrontConflict:
                raise self._front_edit_conflict(
                    claim, kind="revise", now=now,
                    reason="external hand edit during write")
        # Keep the proposed text shown in the pending change in sync with the claim.
        for change in self.store.dream_changes_claim(claim_id):
            if change["status"] != "pending_confirmation":
                continue
            payload = _change_payload(change)
            if isinstance(payload, dict) and "proposed_text" in payload:
                payload["proposed_text"] = new_text
                self.store.dream_change_payload_update(int(change["id"]), payload)
        return self.get_claim(claim_id) or {}

    def reject_claim(self, claim_id: str, *, version: Optional[int] = None,
                     reason: str = "", now: Optional[float] = None) -> dict[str, Any]:
        now = float(now if now is not None else time.time())
        with self._lock:
            claim = self._action_claim(claim_id, version)
            scope = str(claim["scope"])
            file = str(claim["file"])
            status = str(claim["status"])
            if status not in ("pending", "candidate", "proposed"):
                raise DreamValidationError(f"claim status {status!r} cannot be rejected")
            note = str(reason or "").strip()[:500]
            if claim.get("section") == DOC_SECTION:
                _ch, payload = self._latest_doc_edit_change(claim_id)
                if status == "pending":
                    after_sha = str(payload.get("after_sha") or "")
                    before_text = str(payload.get("before_text") or "")
                    with self._locked_front():
                        raw = self._read_raw(scope, file)
                        if after_sha and _sha(raw) != after_sha:
                            raise DreamConflictError(
                                "external hand edit: document changed since EDIT_DOC",
                                latest_diff=self._latest_diff(str(payload.get("after_text") or ""), raw),
                                details={"file": file, "reason": "doc_changed"})
                        self._validate_raw(scope, file, before_text)
                        files = ([{"scope": scope, "file": file, "before": raw, "after": before_text}]
                                 if before_text != raw else [])
                        ops = [
                            {"op": "claim_update", "claim_id": claim_id, "fields": {
                                "status": "rejected", "updated_ts": now}},
                            {"op": "resolve_claim_changes", "claim_id": claim_id,
                             "status": "rejected", "ts": now},
                        ]
                        self._execute_intent(
                            kind="reject", scope=scope, files=files,
                            plan={"type": "ops", "ops": ops, "reason": note},
                            now=now, claim_id=claim_id,
                        )
                else:
                    ops = [
                        {"op": "claim_update", "claim_id": claim_id, "fields": {
                            "status": "rejected", "updated_ts": now}},
                        {"op": "resolve_claim_changes", "claim_id": claim_id,
                         "status": "rejected", "ts": now},
                    ]
                    self._execute_intent(
                        kind="reject", scope=scope, files=[],
                        plan={"type": "ops", "ops": ops, "reason": note},
                        now=now, claim_id=claim_id,
                    )
                return self.get_claim(claim_id) or {}
            ops: list[dict[str, Any]] = []
            files: list[dict[str, Any]] = []
            if status == "pending":
                baseline = self._confirmed_baseline(claim)
                with self._locked_front():
                    raw = self._read_raw(scope, file)
                    self._validate_raw(scope, file, raw)
                    if baseline is None:
                        try:
                            new_raw = _remove_item_line(raw, file, str(claim["section"]),
                                                        str(claim["text"]))
                        except FrontConflict:
                            raise self._front_edit_conflict(
                                claim, kind="reject", now=now,
                                reason="external hand edit: exact claim line not found")
                        ops.append({"op": "claim_update", "claim_id": claim_id, "fields": {
                            "status": "rejected", "updated_ts": now}})
                    else:
                        restored_text = str(baseline["text"])
                        restored_status = str(baseline["status"])
                        try:
                            new_raw = _replace_item_line(
                                raw, file, str(claim["section"]),
                                str(claim["text"]), restored_text)
                        except FrontConflict:
                            raise self._front_edit_conflict(
                                claim, kind="reject", now=now,
                                reason="external hand edit: exact claim line not found")
                        restored_relations = self._version_evidence_relations(
                            claim_id, int(baseline["version"]))
                        rollback_version = int(claim["version"]) + 1
                        ops.extend([
                            {"op": "claim_update", "claim_id": claim_id, "fields": {
                                "text": restored_text, "text_sha": _sha(restored_text),
                                "status": restored_status, "version": rollback_version,
                                "updated_ts": now,
                                "confirmed_ts": claim.get("confirmed_ts") or now}},
                            {"op": "version_add", "args": {
                                "claim_id": claim_id, "version": rollback_version,
                                "text": restored_text, "status": restored_status,
                                "created_ts": now, "run_id": None,
                                "reason": (f"rejected via API: restored confirmed "
                                           f"version {int(baseline['version'])}")[:500],
                                "base_version": int(claim["version"]),
                                "evidence": _relations_evidence(restored_relations),
                                "ever_live": 1}},
                            {"op": "evidence_sync", "claim_id": claim_id,
                             "version": rollback_version,
                             "relations": restored_relations},
                        ])
                    if new_raw != raw:
                        files.append({"scope": scope, "file": file,
                                      "before": raw, "after": new_raw})
                    ops.append({"op": "resolve_claim_changes", "claim_id": claim_id,
                                "status": "rejected", "ts": now})
                    try:
                        self._execute_intent(
                            kind="reject", scope=scope, files=files,
                            plan={"type": "ops", "ops": ops, "reason": note},
                            now=now, claim_id=claim_id,
                        )
                    except FrontConflict:
                        raise self._front_edit_conflict(
                            claim, kind="reject", now=now,
                            reason="external hand edit during write")
            elif status == "proposed":
                changes = [c for c in self.store.dream_changes_claim(claim_id)
                           if c["status"] == "pending_confirmation"]
                retire = next((c for c in reversed(changes) if c["operation"] == "RETIRE"), None)
                prev_status = None
                if retire is not None:
                    rpayload = retire.get("payload")
                    if isinstance(rpayload, str):
                        try:
                            rpayload = json.loads(rpayload)
                        except (TypeError, ValueError):
                            rpayload = {}
                    if isinstance(rpayload, dict):
                        prev_status = rpayload.get("previous_status")
                if prev_status in ACTIVE_STATUSES:
                    restored_status = str(prev_status)
                else:
                    baseline = self._confirmed_baseline(claim, include_current=True)
                    if baseline is not None and int(baseline["version"]) == int(claim["version"]):
                        restored_status = str(baseline["status"])
                    else:
                        restored_status = "pending"
                ops = [
                    {"op": "claim_update", "claim_id": claim_id, "fields": {
                        "status": restored_status, "updated_ts": now}},
                    {"op": "resolve_claim_changes", "claim_id": claim_id,
                     "status": "rejected", "ts": now},
                ]
                self._execute_intent(
                    kind="reject", scope=scope, files=[],
                    plan={"type": "ops", "ops": ops, "reason": note},
                    now=now, claim_id=claim_id,
                )
            else:
                ops = [
                    {"op": "claim_update", "claim_id": claim_id, "fields": {
                        "status": "rejected", "updated_ts": now}},
                    {"op": "resolve_claim_changes", "claim_id": claim_id,
                     "status": "rejected", "ts": now},
                ]
                self._execute_intent(
                    kind="reject", scope=scope, files=[],
                    plan={"type": "ops", "ops": ops, "reason": note},
                    now=now, claim_id=claim_id,
                )
            return self.get_claim(claim_id) or {}

    def revise_claim(self, claim_id: str, body: Mapping[str, Any], *,
                     now: Optional[float] = None) -> dict[str, Any]:
        if not isinstance(body, Mapping):
            raise DreamValidationError("request body must be an object")
        question = str(body.get("question") or "").strip()
        if not question:
            raise DreamValidationError("question is required")
        if len(question) > 4000:
            raise DreamValidationError("question is too long")
        now = float(now if now is not None else time.time())
        with self._lock:
            claim = self._action_claim(claim_id, body.get("version"))
            status = claim["status"]
            if status not in ("pending", "candidate", "proposed"):
                raise DreamValidationError(f"claim status {status!r} cannot be revised")
            if not self._client_available():
                raise DreamingLLMError("dreaming model is not configured")
            prior = self._claim_conversation(claim)
            history = _conversation_history_text(prior)
            ev_lines: list[str] = []
            for ev in self._claim_evidence_summary(claim):
                if isinstance(ev, Mapping):
                    date_s = self._fmt_date(ev.get("ts"))
                    prefix = f"[{date_s}] " if date_s else ""
                    eid = ev.get("event_id", ev.get("id"))
                    id_s = f"#{int(eid)} " if eid is not None else ""
                    kind = f"({ev.get('kind')}) " if ev.get("kind") else ""
                    ev_lines.append(f"- {prefix}{id_s}{kind}{str(ev.get('text') or '').strip()}")
            user_lines = [
                "## Claim to Revise",
                f"- ID: {claim['id']} (v{int(claim['version'])}, {claim['status']})",
                f"- Target: {claim['scope']} / {claim['file']} / {claim['section']}",
                f"- Current text: {claim['text']}",
            ]
            if ev_lines:
                user_lines.extend(["", "## Cited Evidence", *ev_lines])
            if history:
                user_lines.extend(["", "## Prior Discussion", history])
            user_lines.extend(["", "## User Feedback", question])
            system = (
                "You revise exactly one pending memory claim for eventmem Dreaming. "
                "Use the conversation history and cited evidence; never invent facts or "
                "event ids. Follow the user's feedback and keep the claim a single, "
                "concise, self-contained statement in the same file/section. Return ONLY "
                'a JSON object {"text": "<revised claim>", "reason": "<short reason>"}.'
            )
            messages = [
                {"role": "system", "content": system},
                {"role": "user", "content": "\n".join(user_lines)},
            ]
            message = self.client.complete(messages)
            if not isinstance(message, Mapping):
                raise DreamingError("dreaming model returned a non-object message")
            data = self._parse_revision_response(message.get("content"))
            new_text = str(data.get("text") or data.get("new_text")
                           or data.get("revised_text") or "").strip()
            new_text = re.sub(r"\s+", " ", new_text).strip()
            if not new_text:
                raise DreamValidationError("model returned an empty revision")
            reply = str(data.get("reason") or "").strip() or "已按意见修订"
            conversation = list(prior)
            conversation.append({"role": "user", "content": question})
            sink: dict[str, Any] = {"role": "assistant", "content": new_text}
            if isinstance(message.get("reasoning"), str) and message["reasoning"]:
                sink["reasoning"] = str(message["reasoning"])
            conversation.append(sink)
            updated = self._record_claim_revision(
                claim, new_text, conversation=conversation, now=now,
                reason=f"revised via API: {reply}"[:500], run_id=claim.get("last_run_id"),
            )
            return {
                "claim": updated,
                "conversation": conversation,
                "reply": reply,
                "run_id": claim.get("last_run_id"),
            }

    def restore_claim(self, claim_id: str, *, version: Optional[int] = None,
                      now: Optional[float] = None) -> dict[str, Any]:
        now = float(now if now is not None else time.time())
        with self._lock:
            self._recover_locked()
            claim = self.store.dream_claim_get(claim_id)
            if claim is None:
                raise KeyError(claim_id)
            versions = self.store.dream_versions(claim_id)
            if not versions:
                raise DreamValidationError("claim has no versions to restore")
            target = None
            if version is not None:
                target = next((v for v in versions if int(v["version"]) == int(version)), None)
            else:
                confirmed = [v for v in versions if v["status"] in ("human_confirmed", "deep_verified")]
                if confirmed:
                    target = confirmed[-1]
                elif len(versions) > 1:
                    target = versions[-2]
            if target is None:
                raise DreamValidationError("no restorable version")
            if (int(target.get("ever_live") or 0) == 0
                    or int(target.get("invalidated") or 0) != 0
                    or str(target.get("status") or "") == "candidate"):
                raise DreamValidationError("target version is invalidated or never live")
            restored_text = str(target["text"])
            scope = claim["scope"]
            with self._locked_front():
                raw = self._read_raw(scope, claim["file"])
                if claim["file"] == SUMMARY_FILE:
                    if not _summary_text(raw):
                        new_raw = _add_item_line(raw, claim["file"], claim["section"], restored_text)
                    else:
                        new_raw = _replace_item_line(raw, claim["file"], claim["section"],
                                                     _summary_text(raw), restored_text)
                else:
                    section_has_claim = any(
                        str(it.get("section") or "") == str(claim["section"])
                        and str(it.get("text") or "") == str(claim["text"])
                        for it in _parse_items(raw, claim["file"])
                    )
                    if claim["status"] in ("detached", "candidate", "rejected") or not section_has_claim:
                        new_raw = _add_item_line(raw, claim["file"], claim["section"], restored_text)
                    else:
                        new_raw = _replace_item_line(raw, claim["file"], claim["section"],
                                                     claim["text"], restored_text)
                self._validate_raw(scope, claim["file"], new_raw)
                new_version = max(int(v["version"]) for v in versions) + 1
                discarded_ids = self._current_evidence_ids(claim)
                restored_relations = self._version_evidence_relations(
                    claim_id, int(target["version"]))
                evidence_ids = sorted(restored_relations)
                ops = [
                    {"op": "claim_update", "claim_id": claim_id, "fields": {
                        "text": restored_text, "text_sha": _sha(restored_text),
                        "status": "human_confirmed", "version": new_version,
                        "confirmed_ts": now, "updated_ts": now, "detached_ts": None}},
                    {"op": "version_add", "args": {
                        "claim_id": claim_id, "version": new_version,
                        "text": restored_text, "status": "human_confirmed",
                        "created_ts": now,
                        "reason": f"restored version {target['version']}",
                        "base_version": int(claim["version"]),
                        "evidence": _relations_evidence(restored_relations)}},
                    {"op": "evidence_sync", "claim_id": claim_id,
                     "version": new_version, "relations": restored_relations},
                    {"op": "change_add", "args": {
                        "idempotency_key": f"dream_restore:{claim_id}:{new_version}",
                        "claim_id": claim_id, "run_id": None, "operation": "deep_restore",
                        "status": "rejected", "target_version": new_version,
                        "evidence_ids": evidence_ids, "reason": "history restored",
                        "payload": {"restored_text_sha": _sha(restored_text),
                                    "evidence_fp": _evidence_fp(evidence_ids),
                                    "discarded_evidence_ids": discarded_ids,
                                    "restored_from": int(target["version"])},
                        "created_ts": now}},
                    {"op": "resolve_claim_changes", "claim_id": claim_id,
                     "status": "rejected", "ts": now},
                ]
                files = ([{"scope": scope, "file": claim["file"],
                           "before": raw, "after": new_raw}]
                         if new_raw != raw else [])
                self._execute_intent(
                    kind="restore", scope=scope, files=files,
                    plan={"type": "ops", "ops": ops}, now=now, claim_id=claim_id,
                )
            return self.get_claim(claim_id) or {}




def dream_engine(core: Any, *, client: Any = None) -> DreamingEngine:
    return DreamingEngine(core, client=client)
