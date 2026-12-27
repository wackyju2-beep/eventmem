"""Deep Dreaming (v0.7.0 M2): two-stage, range-based, reviewable dreaming."""
from __future__ import annotations

import datetime
import difflib
import hashlib
import inspect
import json
import os
import re
import threading
import time
from typing import Any, Mapping, Optional

from .dream_llm import DreamingLLMError, create_client, message_tool_calls
from .settings import resolve_deep_run_llm, resolve_dreaming_llm
from .dreaming import (
    ACTIVE_STATUSES,
    CONTEXT_FILE,
    DreamConflictError,
    DreamValidationError,
    DreamingEngine,
    DreamingError,
    DEFAULT_SECTION,
    FrontConflict,
    SUMMARY_FILE,
    USER_FILE,
    _READ_TOOLS,
    _TOOL_OUTPUT_CHARS,
    _conversation_entries,
    _conversation_entry,
    _conversation_history_text,
    _has_correction,
    _add_item_line,
    _heading_section,
    _parse_items,
    _remove_item_line,
    _replace_item_line,
    _relations_evidence,
    _sha,
    _ToolInputError,
    _summary_text,
)
from .front_memory import FrontConflict as _FrontConflict  # noqa: F401

MAX_DEEP_EVENTS = 5000
_SECTION_ENUM = (
    "preferences", "communication", "workflow", "context", "facts",
    "decisions", "constraints", "open", "other", "summary",
)
_STAGE_A_TOOLS = [
    tool for tool in _READ_TOOLS
    if str((tool.get("function") or {}).get("name") or "") not in ("read_project", "read_evidence")
]
_READ_TOOL_NAMES = {
    str((tool.get("function") or {}).get("name") or "")
    for tool in _READ_TOOLS
}
_STAGE_A_TOOL_NAMES = {
    str((tool.get("function") or {}).get("name") or "")
    for tool in _STAGE_A_TOOLS
}


class _BudgetExceeded(Exception):
    pass


class _Cancelled(Exception):
    pass


def _now(value: Optional[float] = None) -> float:
    return float(value if value is not None else time.time())


def _est_tokens(text: Any) -> int:
    raw = text if isinstance(text, str) else json.dumps(text, ensure_ascii=False, default=str)
    return max(1, int(len(raw) / 2.5 + 0.999))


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


def _fmt_scope_lines(scope: Mapping[str, Any], *, include_modifiable: bool = False) -> list[str]:
    project = str(scope.get("project") or "*")
    proj_label = "All projects" if project == "*" else project
    lines = [f"- Project: {proj_label}"]
    mode = str(scope.get("mode") or "all")
    after_s = _fmt_date(scope.get("after_ts"))
    before_s = _fmt_date(scope.get("before_ts"))
    if after_s or before_s:
        lines.append(f"- Time range: {after_s or 'start'} to {before_s or 'now'}")
    elif mode == "since_last":
        lines.append("- Range: since last run")
    if include_modifiable:
        targets = [str(t) for t in (scope.get("modifiable_targets") or []) if str(t).strip()]
        if targets:
            lines.append(f"- Modifiable targets: {', '.join(targets)}")
        else:
            lines.append("- Modifiable targets: none (read-only)")
    return lines


def _fmt_ids(ids: Any) -> str:
    items: list[str] = []
    for x in ids or []:
        try:
            items.append(f"#{int(x)}")
        except (TypeError, ValueError):
            continue
    return ", ".join(items)


def _fmt_event_md(ev: Mapping[str, Any], *, include_project: bool = False) -> str:
    eid = ev.get("id")
    parts: list[str] = []
    date_s = _fmt_date(ev.get("ts"))
    if date_s:
        parts.append(f"[{date_s}]")
    if eid is not None:
        parts.append(f"#{int(eid)}")
    kind = str(ev.get("kind") or "").strip()
    if kind:
        parts.append(f"({kind})")
    text = str(ev.get("text") or "").strip().replace("\n", " ")
    if include_project:
        proj = str(ev.get("project") or ev.get("project_name") or "").strip()
        if proj and proj != "*":
            parts.append(f"[{proj}]")
    vp = str(ev.get("viewpoint") or "").strip()
    if vp and vp != "unknown":
        parts.append(f"[by:{vp}]")
    if ev.get("valid") is False:
        parts.append("[invalid]")
    cue = " ".join(str(ev.get("user_cue") or "").split())
    line = "- " + " ".join(parts)
    if cue and text:
        line += f" 问：{cue}｜{text}"
    elif cue:
        line += f" 问：{cue}"
    elif text:
        line += f" {text}"
    rels = ev.get("relations") or []
    rel_tags: list[str] = []
    seen_tags: set[str] = set()
    for r in rels:
        if not isinstance(r, Mapping):
            continue
        rel_name = str(r.get("rel") or "").strip()
        rid = r.get("event_id")
        direction = str(r.get("dir") or "")
        if not rel_name or rid is None:
            continue
        tag = f"←{rel_name} #{int(rid)}" if direction == "in" else f"{rel_name}→#{int(rid)}"
        if tag not in seen_tags:
            seen_tags.add(tag)
            rel_tags.append(tag)
    if rel_tags:
        line += f" [{', '.join(rel_tags)}]"
    return line


def _fmt_finding_md(finding: Mapping[str, Any], *, fallback_id: str = "") -> str:
    fid = str(finding.get("id") or fallback_id or "").strip()
    kind = str(finding.get("kind") or "").strip()
    conf = finding.get("confidence")
    ids_s = _fmt_ids(finding.get("event_ids"))
    tags: list[str] = []
    if fid:
        tags.append(fid)
    if kind:
        tags.append(kind)
    if isinstance(conf, (int, float)) and not isinstance(conf, bool):
        tags.append(f"conf={conf:.2f}")
    if ids_s:
        tags.append(ids_s)
    stmt = str(finding.get("statement") or "").strip().replace("\n", " ")
    prefix = f"[{' | '.join(tags)}] " if tags else ""
    return f"- {prefix}{stmt}"


def _fmt_claim_md(claim: Mapping[str, Any]) -> str:
    cid = str(claim.get("claim_id") or claim.get("id") or "").strip()
    ver = claim.get("version")
    status = str(claim.get("status") or "").strip()
    ev_s = _fmt_ids(claim.get("evidence"))
    meta: list[str] = []
    if cid:
        meta.append(cid)
    if ver is not None:
        meta.append(f"v{int(ver)}")
    if status:
        meta.append(status)
    if ev_s:
        meta.append(f"ev: {ev_s}")
    if claim.get("modifiable") is False:
        meta.append("read-only")
    text = str(claim.get("text") or "").strip().replace("\n", " ")
    line = f"- [{' | '.join(meta)}] {text}"
    lc = claim.get("last_confirmed")
    if isinstance(lc, Mapping):
        lc_text = str(lc.get("text") or "").strip().replace("\n", " ")
        if lc_text and lc_text != text:
            lc_ver = lc.get("version")
            lc_label = f"v{int(lc_ver)}" if lc_ver is not None else "baseline"
            line += f"\n  - last_confirmed ({lc_label}): {lc_text}"
    return line


def _bounded_tool_content(result: Any) -> str:
    content = json.dumps(result, ensure_ascii=False, default=str)
    if len(content) > 6000:
        content = content[:6000] + "…[truncated]"
    return content


def _evidence_fp(ids: list[int]) -> str:
    return hashlib.sha256(json.dumps(sorted(set(int(x) for x in ids)),
                                     separators=(",", ":")).encode()).hexdigest()


def _parse_json_object(content: Any) -> dict[str, Any]:
    if isinstance(content, Mapping):
        return dict(content)
    text = str(content or "").strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip().startswith("```"):
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    data: Any = None
    try:
        data = json.loads(text)
    except (TypeError, ValueError):
        start = text.find("{")
        end = text.rfind("}")
        if start >= 0 and end > start:
            try:
                data = json.loads(text[start:end + 1])
            except (TypeError, ValueError) as exc:
                raise DreamValidationError("model response is not valid JSON") from exc
        else:
            raise DreamValidationError("model response is not valid JSON")
    if not isinstance(data, dict):
        raise DreamValidationError("model response must be a JSON object")
    return data


def _timeline(value: Any) -> Optional[float]:
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        raise DreamValidationError("invalid timestamp")
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip()
    try:
        return float(text)
    except ValueError:
        try:
            import datetime as _dt
            dt = _dt.datetime.fromisoformat(text.replace("Z", "+00:00"))
            if dt.tzinfo is None:
                dt = dt.astimezone()
            return dt.timestamp()
        except (TypeError, ValueError) as exc:
            raise DreamValidationError(f"invalid timestamp: {value}") from exc


def _int_value(value: Any, name: str, *, minimum: int = 1) -> int:
    if isinstance(value, bool):
        raise DreamValidationError(f"{name} must be an integer")
    try:
        number = int(value)
    except (TypeError, ValueError) as exc:
        raise DreamValidationError(f"{name} must be an integer") from exc
    if number < minimum:
        raise DreamValidationError(f"{name} must be >= {minimum}")
    return number


def _normalize_text(file: str, new_text: str) -> str:
    text = str(new_text)
    if file == SUMMARY_FILE:
        text = text.strip()
        if "\n" in text or "\r" in text:
            raise DreamValidationError("summary must be a single paragraph")
        return text
    if "\n" in text or "\r" in text:
        raise DreamValidationError("managed list entries must be single-line")
    text = text.strip()
    if text.startswith("- "):
        text = text[2:].strip()
    return text


STAGE_A_SYSTEM = """You are the blind discovery stage of EventMem Deep Dreaming.
Read ONLY the raw chronological events supplied in this request and any read-only memory tool results.
Do NOT assume or rely on existing Markdown summaries, existing claims, or prior runs; none are provided here.

Purpose & memory division of labor:
- EventMem already keeps every raw event for on-demand search/recall. Single-task history, per-item numbers, intermediate drafts, and subtask troubleshooting stay in the event stream.
- Extract ONLY durable, cross-task, project-level insights that are easy to miss when buried across events:
  1. Recurring workflows, conventions, and design/writing standards.
  2. Reusable environment/tooling pitfalls and fixes.
  3. Stable project-wide facts or schedules shared across tasks.
  4. Explicit user preferences, corrections, or contradictions where a newer decision supersedes an older one.

Exclusions:
- Do NOT summarize one-off subtask outcomes, per-experiment/per-task figures, verification counts, or draft revisions.
- Read events in chronological order: later finalization, delivery, or closure events supersede earlier "to check / pending" notes on the same subtask.
- Do NOT report subtask-level loose ends as open_questions; leave open_questions as [] unless there is a genuine project-wide ambiguity affecting future work.
- Returning an empty findings list is better than padding with routine task logs.

Return a single JSON object (no prose, no Markdown fence):
{
  "findings": [
    {"statement": "concise evidence-based project-level insight", "event_ids": [1, 2], "kind": "preference|fact|decision|constraint|pattern|contradiction", "confidence": 0.0}
  ],
  "key_points": ["short traceable point for cross-batch synthesis, or omit routine detail"],
  "open_questions": []
}
Rules:
- Every finding MUST cite at least one valid event_id from the supplied events or tool results. Never invent or cite out-of-scope IDs.
- Prefer multiple supporting events when a pattern spans tasks.
"""

STAGE_B_SYSTEM = """You are the validation and proposal stage of EventMem Deep Dreaming.
You receive Stage A project-level findings, the current managed front memory (with claim IDs, versions, statuses), and cited evidence for both claims and Stage A findings under `## Cited Evidence`. Only call read-only memory tools when you genuinely need additional context not already shown.

Front memory admission standard (be conservative and high-precision):
- `context.md`, `summary.md`, and `user-preferences.md` are concise front memory injected into future sessions — NOT a summary of every event. Specific task records remain in EventMem for on-demand recall.
- Every proposal MUST do one of two things:
  1. Update, correct, merge, or retire an existing claim that is outdated, inaccurate, too narrow, conflicting, superseded, or a stale one-off subtask note (`MODIFY` / `MERGE` / `DELETE`).
  2. `ADD` a genuinely missing, independent project-wide blind spot: a durable workflow, convention, tooling pitfall, or stable cross-task fact that would cause repeated mistakes or omissions if absent.
- Merge-first & document unity:
  - When a finding refines, narrows, sets a priority, or adds a closely related rule/path to an existing claim, prefer `MODIFY` on that existing claim (keeping it concise) instead of creating a new `ADD` bullet.
  - When `ADD` is truly needed on a document that already has headings, set `section` to an existing heading shown under that file (e.g. `项目基本信息` or an existing subsection heading) so structure and language stay unified. Only fall back to a generic section enum (`context`, `facts`, `decisions`, `constraints`, `workflow`, `other`) when the document is empty or no existing heading fits.
  - If an existing `context.md` claim is an outdated single-subtask fact from an already-finished task, propose `DELETE` (requires human review).
- Hard exclusions for `ADD`:
  - Do NOT add one-off subtask outcomes, per-experiment/per-task metrics, table/cell counts, or draft histories.
  - Do NOT add subtask-level unresolved questions into `open`. `open` is strictly for active project-wide blockers (never subtask tails or already-delivered/superseded work).
  - Do NOT duplicate an existing claim in another section; prefer `MODIFY` on the existing claim instead.
- Match the language and concise style of the existing document.

Return a single JSON object (no prose, no Markdown fence):
{
  "verifications": [
    {"claim_id": "clm_...", "base_version": 3, "reason": "why the original text is still exactly correct", "event_ids": [1, 2]}
  ],
  "proposals": [
    {
      "claim_id": "clm_... or null for ADD",
      "operation": "ADD|MODIFY|DELETE|MERGE|SPLIT|UNCERTAIN",
      "project": "project name for ADD (not used for existing claims)",
      "file": "summary.md|context.md|user-preferences.md",
      "section": "an existing heading shown under that file, or one of preferences, communication, workflow, context, facts, decisions, constraints, open, other, summary",
      "new_text": "replacement line/paragraph, or empty string for DELETE",
      "merge_claim_ids": ["for MERGE: other existing claim_ids in the same document/section"],
      "parts": ["for SPLIT: independent statements that should become separate entries"],
      "reason": "why the text must change",
      "support_event_ids": [1, 2],
      "oppose_event_ids": [3],
      "confidence": 0.0,
      "requires_human_review": false
    }
  ]
}
Strict rules:
- A verification ONLY clears a `pending` claim whose text needs NO change at all. Require the exact `claim_id` and `base_version` shown. Never verify a non-pending claim.
- ANY text change, even one word or whitespace, or a deletion, MUST be a proposal; never verify and propose the same `claim_id` in one response.
- Respect `modifiable` / `read-only` labels. Read-only claims cannot be verified or proposed against. Never modify another project unless explicitly modifiable.
- All event IDs must be real IDs from the selected scope/tool results; never forge or cite out-of-scope IDs.
- For a new list item use operation `ADD` with an existing heading of that file or a valid section enum. For modifying/deleting an existing claim, use its `claim_id`.
- `DELETE`, `MERGE`, `SPLIT`, and `UNCERTAIN` require human review. `MERGE` lists the other source claim_ids in `merge_claim_ids`; `SPLIT` lists atomic statements in `parts`; `UNCERTAIN` may set `claim_id` to null.
- For a `human_confirmed` `user-preferences.md` entry, a proposal is allowed only when new evidence contains an explicit user correction. Pure cross-project inference must not overwrite it.
- Any `user-preferences.md` change requires human review (`requires_human_review=true`).
- Older evidence or conflicting projects must not be promoted into a global preference unless explicitly supported and allowed.
- Return empty arrays when nothing needs verification or change. Valid JSON only.
"""

FOLLOWUP_SYSTEM = """You are the isolated follow-up workspace of an existing EventMem Deep Dreaming run.
You see the same scope, Stage A findings, claims, and previous proposals as that run. The user asks a follow-up question. Use read-only memory tools if needed.
Apply the same conservative front-memory standard: keep single-task history and subtask tails in event recall, and only propose durable project-level updates or corrections.
Return a single JSON object with keys "proposals" (same schema as Deep Dreaming proposals) and optionally "answer" (short explanation for the user). Never write documents, never modify files, and never include anything outside the run's permission/scope.
Old proposal revisions are invalid; you may propose a new revision for any still-open item. All event IDs must be real and within the same selected scope; respect modifiable targets. Return valid JSON only.
"""


_DEEP_REGISTRY_LOCK = threading.Lock()
_DEEP_STATE: dict[str, tuple[threading.RLock, set[int], set[int]]] = {}


def _deep_state_for(store: Any) -> tuple[threading.RLock, set[int], set[int]]:
    path = getattr(store, "db_path", None) or getattr(store, "path", None)
    key = os.path.realpath(str(path)) if path else f"mem:{id(store)}"
    with _DEEP_REGISTRY_LOCK:
        entry = _DEEP_STATE.get(key)
        if entry is None:
            entry = (threading.RLock(), set(), set())
            _DEEP_STATE[key] = entry
        return entry


class DeepDreamingEngine:
    def __init__(self, core: Any, *, client: Any = None):
        self.core = core
        self.store = core.store
        self.front = core.front
        self.policy = core.settings.dreaming
        self._injected_client = client is not None
        self.client = client or create_client(resolve_dreaming_llm(self.policy, deep=True))
        self.base = DreamingEngine(core, client=self.client)
        self._lock, self._cancel, self._active = _deep_state_for(self.store)

    # ------------------------------------------------------------- utilities

    def _client_for_scope(self, scope: Optional[Mapping[str, Any]] = None):
        """The client selected for one run (per-run overrides win over active config)."""
        if self._injected_client:
            return self.client
        scope = scope or {}
        config = resolve_deep_run_llm(
            self.policy,
            provider_id=str(scope.get("provider_id") or ""),
            model=str(scope.get("model") or ""),
            reasoning_effort=(scope.get("reasoning_effort")
                              if scope.get("reasoning_effort") else None),
        )
        if self.client is not None and getattr(self.client, "config", None) == config:
            return self.client
        return create_client(config)

    @staticmethod
    def _available_for(client: Any) -> bool:
        available = getattr(client, "available", None)
        if callable(available):
            try:
                return bool(available())
            except Exception:  # noqa: BLE001
                return False
        if available is not None:
            return bool(available)
        return client is not None

    def _client_available(self, scope: Optional[Mapping[str, Any]] = None) -> bool:
        if scope is None:
            return self.base._client_available()
        try:
            return self._available_for(self._client_for_scope(scope))
        except Exception:  # noqa: BLE001 - invalid selection is reported by normalize
            return False

    def _event_fp(self, event_id: int) -> str:
        ev = self.store.get_event(int(event_id))
        if ev is None:
            return "missing"
        payload = {
            "id": int(ev["id"]), "text": ev.get("text"), "kind": ev.get("kind"),
            "ts": ev.get("ts"),
            "project": ev.get("project_name") or ev.get("project") or "*",
            "viewpoint": self.store.dream_event_viewpoint(int(event_id)),
        }
        return hashlib.sha256(json.dumps(
            payload, ensure_ascii=False, sort_keys=True, default=str).encode("utf-8")
        ).hexdigest()

    def _evidence_content_fp(self, ids: Any) -> str:
        parts = [[int(i), self._event_fp(int(i))]
                 for i in sorted({int(x) for x in (ids or [])})]
        return hashlib.sha256(json.dumps(
            parts, separators=(",", ":")).encode("utf-8")).hexdigest()

    def _last_successful_deep(self, project: str) -> Optional[dict[str, Any]]:
        for run in self.store.dream_runs(limit=1000):
            try:
                detail = run.get("detail") if isinstance(run.get("detail"), dict) else {}
                scope = detail.get("scope") or {}
            except Exception:  # noqa: BLE001
                continue
            if (run.get("kind") == "deep" and run.get("status") == "ok"
                    and scope.get("project") == project and detail.get("stage_b_done")):
                return run
        return None

    def _public_scope(self, scope: Mapping[str, Any]) -> dict[str, Any]:
        keys = ("project", "mode", "after_ts", "before_ts", "custom_prompt",
                "modifiable_targets", "cross_project_read", "allow_global_prefs",
                "max_model_calls", "max_tool_calls", "context_tokens",
                "max_output_tokens")
        out = {k: scope.get(k) for k in keys}
        out["has_previous"] = bool(scope.get("has_previous"))
        if scope.get("previous_run_id") is not None:
            out["previous_run_id"] = scope.get("previous_run_id")
        return out

    def _normalize_scope(self, body: Mapping[str, Any]) -> dict[str, Any]:
        if not isinstance(body, Mapping):
            raise DreamValidationError("request body must be an object")
        raw_llm = body.get("llm") if isinstance(body.get("llm"), Mapping) else {}
        if body.get("llm") is not None and not isinstance(body.get("llm"), Mapping):
            raise DreamValidationError("llm must be an object")
        provider_id = str(body.get("provider_id", raw_llm.get("provider_id", "")) or "").strip()
        model = str(body.get("model", raw_llm.get("model", "")) or "").strip()
        raw_effort = body.get("reasoning_effort", raw_llm.get("reasoning_effort"))
        if raw_effort is None and "effort" in body:
            raw_effort = body.get("effort")
        effort = None if raw_effort is None else (str(raw_effort).strip() or None)
        try:
            selected = resolve_deep_run_llm(
                self.policy, provider_id=provider_id, model=model,
                reasoning_effort=effort,
            )
        except ValueError as exc:
            raise DreamValidationError(str(exc)) from exc
        project = str(body.get("current_project") or body.get("project") or "").strip() or "*"
        mode = str(body.get("mode") or body.get("scope_mode") or "all").strip().lower()
        if mode in ("current", "project", "current_project"):
            mode = "all"
        if mode not in ("all", "range", "since_last"):
            raise DreamValidationError("mode must be all, range, or since_last")
        after = _timeline(body.get("after_ts", body.get("after", body.get("start_ts", body.get("start")))))
        before = _timeline(body.get("before_ts", body.get("before", body.get("end_ts", body.get("end")))))
        if mode == "range":
            if after is None and before is None:
                raise DreamValidationError("range scope requires after_ts or before_ts")
            if after is not None and before is not None and after > before:
                raise DreamValidationError("range start must not be after its end")
        elif mode == "all":
            after = None
            before = None
        has_previous = False
        previous_run_id = None
        coverage_from = None
        if mode == "since_last":
            last = self._last_successful_deep(project)
            if last is not None:
                has_previous = True
                previous_run_id = int(last["id"])
                detail = last.get("detail") or {}
                coverage = detail.get("coverage_to_ts")
                if coverage is None:
                    coverage = last.get("finished_ts") or last.get("started_ts") or 0.0
                coverage_from = float(coverage)
                after = coverage_from + 1e-6
        elif body.get("after_ts") is not None or body.get("after") is not None:
            # The raw timestamps are preserved for evaluation/estimate helpers when
            # callers use 'all' with explicit bounds; mode == "all" ignores them.
            pass
        if before is None and mode != "all":
            before_raw = body.get("before_ts", body.get("before", body.get("end_ts", body.get("end"))))
            before = _timeline(before_raw)

        # Modifiable targets.  Default is the current project only.
        targets_raw = body.get("modifiable_targets")
        targets: list[str] = []
        if targets_raw is None:
            if project != "*":
                targets = [f"project:{project}"]
        else:
            if isinstance(targets_raw, str):
                targets_raw = [targets_raw]
            if not isinstance(targets_raw, (list, tuple)):
                raise DreamValidationError("modifiable_targets must be a list")
            for raw_target in targets_raw:
                item = str(raw_target or "").strip()
                if not item:
                    continue
                if item in ("global", "global:user-preferences", "user-preferences.md", USER_FILE):
                    targets.append("global")
                elif item.startswith("project:"):
                    name = item.split(":", 1)[1].strip()
                    if not name or name == "*":
                        raise DreamValidationError("invalid project target")
                    targets.append(f"project:{name}")
                else:
                    targets.append(f"project:{item}")
        allow_global = bool(body.get("allow_global_prefs") or body.get("allow_global_preference_changes"))
        if "global" in targets:
            allow_global = True
        elif allow_global:
            targets.append("global")
        if body.get("modify_current_project") is False and project != "*":
            targets = [t for t in targets if t != f"project:{project}"]
        if body.get("modifiable_projects"):
            extra = body.get("modifiable_projects")
            if not isinstance(extra, (list, tuple)):
                raise DreamValidationError("modifiable_projects must be a list")
            for name in extra:
                name = str(name or "").strip()
                if name and name != "*":
                    targets.append(f"project:{name}")
        if project == "*" and body.get("allow_global_prefs") is False:
            targets = [t for t in targets if t != "global"]
            allow_global = False
        targets = sorted(set(targets))
        cross_read = bool(body.get("cross_project_read") or body.get("allow_cross_project_read")
                          or body.get("cross_read"))
        if not cross_read:
            for target in targets:
                if target.startswith("project:"):
                    name = target.split(":", 1)[1]
                    if project == "*" or name != project:
                        raise DreamValidationError("modifiable target is outside the read scope")

        # Budgets.
        raw_budget = body.get("budget") if isinstance(body.get("budget"), Mapping) else {}
        def _budget(key: str, default: int) -> int:
            value = body.get(key, raw_budget.get(key, default))
            return _int_value(value, key, minimum=1 if key != "max_tool_calls" else 0)
        max_model = _budget("max_model_calls", int(selected.max_model_calls))
        max_tool = _budget("max_tool_calls", int(selected.max_tool_calls))
        context_tokens = _budget("context_tokens", int(selected.context_tokens))
        max_output = _budget("max_output_tokens", int(selected.max_output_tokens))
        if context_tokens < 512:
            raise DreamValidationError("context_tokens must be >= 512")
        if max_output < 64 or max_output >= context_tokens:
            raise DreamValidationError("max_output_tokens must be >= 64 and smaller than context_tokens")
        prompt = body.get("custom_prompt", body.get(
            "prompt", getattr(self.policy, "custom_prompt", "")))
        custom_prompt = str(prompt or "").strip()
        if len(custom_prompt) > 8000:
            raise DreamValidationError("custom_prompt is too long")
        scope: dict[str, Any] = {
            "project": project,
            "mode": mode,
            "after_ts": after,
            "before_ts": before,
            "custom_prompt": custom_prompt,
            "modifiable_targets": targets,
            "cross_project_read": cross_read,
            "allow_global_prefs": allow_global,
            "max_model_calls": max_model,
            "max_tool_calls": max_tool,
            "context_tokens": context_tokens,
            "max_output_tokens": max_output,
            "provider_id": selected.provider_id,
            "model": selected.model,
            "reasoning_effort": selected.reasoning_effort,
            "protocol": selected.protocol,
            "has_previous": has_previous,
            "previous_run_id": previous_run_id,
        }
        if coverage_from is not None:
            scope["coverage_from_ts"] = coverage_from
        if mode == "since_last" and not has_previous:
            scope["no_previous"] = True
        return scope

    # ----------------------------------------------------------- permission

    def _event_scopes(self, scope: Mapping[str, Any]) -> list[str]:
        project = str(scope.get("project") or "*")
        if project == "*" or scope.get("cross_project_read"):
            return ["*"] + [name for name in self.core.project_names() if name != "*"]
        return [project]

    def _global_readable(self, scope: Mapping[str, Any]) -> bool:
        return bool(scope.get("project") == "*" or scope.get("allow_global_prefs")
                    or scope.get("cross_project_read"))

    def _claim_scopes(self, scope: Mapping[str, Any]) -> list[str]:
        scopes = list(self._event_scopes(scope))
        if self._global_readable(scope) and "*" not in scopes:
            scopes.append("*")
        return scopes

    def _doc_scopes(self, scope: Mapping[str, Any]) -> list[str]:
        project = str(scope.get("project") or "*")
        if project == "*":
            scopes = ["*"] + [name for name in self.core.project_names() if name != "*"]
        else:
            scopes = [project]
        if self._global_readable(scope) and "*" not in scopes:
            scopes.append("*")
        return scopes

    def _can_modify(self, scope: Mapping[str, Any], project: str, file: str) -> bool:
        if file == USER_FILE:
            return bool(scope.get("allow_global_prefs")) and "global" in (scope.get("modifiable_targets") or [])
        return f"project:{project}" in (scope.get("modifiable_targets") or [])

    def _event_readable(self, scope: Mapping[str, Any], event_id: Any) -> bool:
        try:
            eid = int(event_id)
        except (TypeError, ValueError):
            return False
        if eid <= 0:
            return False
        for project in self._event_scopes(scope):
            if self.store.dream_event_in_project(eid, None if project == "*" else project):
                return True
        return False

    def _current_claim_evidence(self, scope: Mapping[str, Any], claim: Mapping[str, Any]) -> list[int]:
        ids = self.base._current_evidence_ids(claim)
        return sorted(eid for eid in ids if self._event_readable(scope, eid))

    def _filter_run_events(self, detail: dict[str, Any], scope: Mapping[str, Any]) -> set[int]:
        raw_ids = [int(x) for x in (detail.get("event_ids") or [])]
        readable = [eid for eid in raw_ids if self._event_readable(scope, eid)]
        dropped = len(raw_ids) - len(readable)
        if dropped:
            detail["events_excluded"] = int(detail.get("events_excluded") or 0) + dropped
        detail["event_ids"] = readable
        allowed = set(readable)
        batches = detail.get("batches") or []
        if batches:
            detail["batches"] = [
                [int(x) for x in batch if int(x) in allowed] for batch in batches
            ]
        return allowed

    def _live_findings(self, scope: Mapping[str, Any],
                       findings: Any) -> list[dict[str, Any]]:
        """Drop findings (or specific citations) that became unreadable/forgotten."""
        out: list[dict[str, Any]] = []
        for finding in findings or []:
            if not isinstance(finding, Mapping):
                continue
            live = []
            for raw_id in finding.get("event_ids") or []:
                try:
                    eid = int(raw_id)
                except (TypeError, ValueError):
                    continue
                if self.store.get_event(eid) is not None and self._event_readable(scope, eid):
                    live.append(eid)
            if not live:
                continue
            item = dict(finding)
            item["event_ids"] = live
            out.append(item)
        return out

    # --------------------------------------------------------------- events

    def _gather_events(self, scope: Mapping[str, Any]) -> list[dict[str, Any]]:
        projects = self._event_scopes(scope)
        found: list[dict[str, Any]] = []
        for project in projects:
            found.extend(self.store.dream_events(
                project=project, after_ts=scope.get("after_ts"), before_ts=scope.get("before_ts"),
                limit=MAX_DEEP_EVENTS + 1,
            ))
        seen: set[int] = set()
        ordered: list[dict[str, Any]] = []
        for ev in sorted(found, key=lambda item: (float(item.get("ts") or 0.0), int(item.get("id") or 0))):
            eid = int(ev["id"])
            if eid in seen:
                continue
            seen.add(eid)
            ordered.append(ev)
        if len(ordered) > MAX_DEEP_EVENTS:
            raise DreamValidationError(
                f"selected scope exceeds the maximum of {MAX_DEEP_EVENTS} events; narrow the range"
            )
        return ordered

    def _event_payload(self, ev: Mapping[str, Any],
                       allowed_ids: Optional[set[int]] = None) -> dict[str, Any]:
        eid = int(ev["id"])
        relations: list[dict[str, Any]] = []
        try:
            for edge in self.store.edges_into(eid)[:4]:
                if allowed_ids is not None and int(edge["src"]) not in allowed_ids:
                    continue
                relations.append({
                    "dir": "in",
                    "rel": edge.get("rel"),
                    "event_id": int(edge["src"]),
                })
            for edge in self.store.edges_from(eid)[:4]:
                if allowed_ids is not None and int(edge["dst"]) not in allowed_ids:
                    continue
                relations.append({
                    "dir": "out",
                    "rel": edge.get("rel"),
                    "event_id": int(edge["dst"]),
                })
        except Exception:  # noqa: BLE001 - relations are optional context
            relations = []
        return {
            "id": eid,
            "ts": ev.get("ts"),
            "project": ev.get("project_name") or ev.get("project") or "*",
            "kind": ev.get("kind"),
            "text": ev.get("text"),
            "user_cue": ev.get("user_cue"),
            "viewpoint": ev.get("viewpoint") or "unknown",
            "valid": bool(ev.get("valid", True)),
            "relations": relations,
        }

    def _render_event_line(self, ev: Mapping[str, Any],
                           allowed_ids: Optional[set[int]] = None) -> str:
        return _fmt_event_md(self._event_payload(ev, allowed_ids))

    def _stage_a_payload(self, scope: Mapping[str, Any], events: list[dict[str, Any]],
                         allowed_ids: set[int], index: int, total: int) -> dict[str, Any]:
        return {
            "scope": self._public_scope(scope),
            "batch": {"index": int(index), "total": int(total),
                      "events": [self._event_payload(ev, allowed_ids) for ev in events]},
            "custom_prompt": scope.get("custom_prompt") or "",
        }

    @staticmethod
    def _render_stage_a_user(scope: Mapping[str, Any], payload: Mapping[str, Any],
                             prior: Optional[Mapping[str, Any]] = None) -> str:
        batch = payload.get("batch") or {}
        events = batch.get("events") or []
        include_proj = bool(scope.get("project") == "*" or scope.get("cross_project_read"))
        lines: list[str] = [
            "Read this event batch chronologically and independently. Return the JSON findings object.",
            "",
            "## Scope",
            *_fmt_scope_lines(scope),
            f"- Batch: {int(batch.get('index') or 1)}/{int(batch.get('total') or 1)} ({len(events)} events)",
        ]
        custom = str(payload.get("custom_prompt") or "").strip()
        if custom:
            lines.extend(["", "## Custom Instructions", custom])
        if prior and any(prior.values()):
            lines.extend([
                "",
                "## Prior Batch Notes (reference only; re-check event IDs in this batch)",
            ])
            for f in prior.get("findings") or []:
                if isinstance(f, Mapping):
                    lines.append(_fmt_finding_md(f))
            for kp in prior.get("key_points") or []:
                lines.append(f"- Key point: {str(kp).strip()}")
            for oq in prior.get("open_questions") or []:
                lines.append(f"- Open question: {str(oq).strip()}")
        lines.extend(["", "## Events"])
        for ev in events:
            if isinstance(ev, Mapping):
                lines.append(_fmt_event_md(ev, include_project=include_proj))
        return "\n".join(lines)

    @classmethod
    def _stage_a_base_messages(cls, scope: Mapping[str, Any], payload: Mapping[str, Any]) -> list[dict[str, Any]]:
        return [
            {"role": "system", "content": STAGE_A_SYSTEM},
            {"role": "user", "content": cls._render_stage_a_user(scope, payload)},
        ]

    @staticmethod
    def _request_tokens(messages: list[dict[str, Any]], tools: Any, max_output: int) -> int:
        return _est_tokens(messages) + _est_tokens(tools) + int(max_output)

    def _plan_batches(self, events: list[dict[str, Any]], scope: Mapping[str, Any]) -> list[list[int]]:
        if not events:
            return []
        limit = int(scope["context_tokens"])
        allowed_ids = {int(ev["id"]) for ev in events}
        total = len(events)

        def fits(subset: list[dict[str, Any]]) -> bool:
            payload = self._stage_a_payload(scope, subset, allowed_ids, 1, total)
            messages = self._stage_a_base_messages(scope, payload)
            return self._request_tokens(messages, _STAGE_A_TOOLS,
                                        int(scope["max_output_tokens"])) <= limit

        batches: list[list[int]] = []
        i = 0
        while i < total:
            if not fits(events[i:i + 1]):
                batches.append([int(events[i]["id"])])
                i += 1
                continue
            lo, hi = 1, total - i
            while lo < hi:
                mid = (lo + hi + 1) // 2
                if fits(events[i:i + mid]):
                    lo = mid
                else:
                    hi = mid - 1
            batches.append([int(ev["id"]) for ev in events[i:i + lo]])
            i += lo
        return batches

    def _validate_event_ids(self, raw: Any, allowed_ids: set[int], *, required: bool = False) -> list[int]:
        if raw is None:
            raw = []
        if not isinstance(raw, list):
            raise DreamValidationError("event_ids must be a list")
        out: list[int] = []
        for value in raw:
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise DreamValidationError("event_ids must contain integers")
            if int(value) != value:
                raise DreamValidationError("event_ids must contain integers")
            eid = int(value)
            if eid not in allowed_ids:
                raise DreamValidationError(f"event_id {eid} is outside the selected scope")
            if eid not in out:
                out.append(eid)
        if required and not out:
            raise DreamValidationError("finding requires at least one valid event_id")
        return out

    # ------------------------------------------------------------- tools

    def _filter_recall(self, text: str, allowed_ids: set[int]) -> str:
        if not text:
            return text
        kept: list[str] = []
        for line in text.splitlines(keepends=True):
            import re
            ids = [int(x) for x in re.findall(r"#(\d+)", line)]
            if not ids or not all(i in allowed_ids for i in ids):
                continue
            kept.append(line)
        return "".join(kept)

    def _tool_dispatch(self, name: str, args: Mapping[str, Any], scope: Mapping[str, Any],
                       state: Any, allowed_ids: set[int]) -> Any:
        if not isinstance(args, Mapping):
            raise DreamingError(f"tool {name} arguments must be an object")
        project = str(scope.get("project") or "*")
        readable = set(self.core.project_names())
        if scope.get("cross_project_read"):
            allowed_projects = {"*"} | readable
        else:
            allowed_projects = {project}
        global_readable = self._global_readable(scope)
        if name == "mem_recall":
            query = str(args.get("query") or "").strip()
            if not query:
                raise DreamingError("mem_recall requires query")
            budget = args.get("budget_tokens")
            budget = int(budget) if isinstance(budget, (int, float)) and not isinstance(budget, bool) else None
            rendered = self.core.recall(query, state=state, budget_tokens=budget,
                                        include_stale=bool(args.get("include_stale")))
            return self._filter_recall(rendered, allowed_ids)
        if name in ("mem_neighbors", "neighbours"):
            eid = args.get("event_id")
            if isinstance(eid, bool) or not isinstance(eid, (int, float)):
                raise DreamingError("event_id is outside the dreaming scope")
            if int(eid) not in allowed_ids or not self._event_readable(scope, int(eid)):
                raise DreamingError("event_id is outside the dreaming scope")
            rels = args.get("rels")
            depth = int(args.get("depth") or 1)
            rendered = self.core.neighbours(int(eid), rels=rels, depth=max(1, min(3, depth)))
            return self._filter_recall(rendered or "", allowed_ids)
        if name == "expand":
            eid = args.get("event_id")
            if (isinstance(eid, bool) or not isinstance(eid, (int, float))
                    or int(eid) not in allowed_ids
                    or not self._event_readable(scope, int(eid))):
                raise DreamingError("event_id is outside the dreaming scope or is no longer readable")
            return self.core.expand(int(eid))
        if name == "proj_list":
            if scope.get("cross_project_read"):
                return [p for p in self.core.list_projects()
                        if str(p.get("name")) in readable]
            if project == "*":
                return []
            return [p for p in self.core.list_projects()
                    if str(p.get("name")) == project]
        if name == "list_events":
            wanted = args.get("project")
            if wanted in (None, ""):
                wanted = project
            wanted = str(wanted)
            if wanted == "global" and global_readable:
                wanted = "*"
            if wanted not in allowed_projects:
                raise _ToolInputError(
                    f"project is outside the dreaming scope: {wanted!r} "
                    f"(allowed: {sorted(allowed_projects)})"
                )
            after = _timeline(args.get("after_ts", args.get("after")))
            before = _timeline(args.get("before_ts", args.get("before")))
            if scope.get("after_ts") is not None:
                after = max(after, float(scope["after_ts"])) if after is not None else float(scope["after_ts"])
            if scope.get("before_ts") is not None:
                before = min(before, float(scope["before_ts"])) if before is not None else float(scope["before_ts"])
            limit = args.get("limit")
            limit = int(limit) if isinstance(limit, (int, float)) and not isinstance(limit, bool) else 100
            events = self.store.dream_events(project=wanted, after_ts=after, before_ts=before,
                                             limit=max(1, min(200, limit)))
            return [ev for ev in events if int(ev["id"]) in allowed_ids]
        if name == "read_project":
            raw_project = args.get("project")
            wanted = project if raw_project in (None, "") else str(raw_project)
            if wanted == "global" and global_readable:
                wanted = "*"
            if wanted not in allowed_projects:
                raise _ToolInputError(
                    f"project is outside the dreaming scope: {wanted!r} "
                    f"(allowed: {sorted(allowed_projects)})"
                )
            file = str(args.get("file") or (USER_FILE if wanted == "*" else CONTEXT_FILE))
            if wanted == "*":
                if not global_readable:
                    raise DreamingError("global preferences are outside the dreaming scope")
                if file not in (USER_FILE, "user-preferences"):
                    raise _ToolInputError(f"invalid global file {file!r}; use {USER_FILE!r}")
                return {"project": "*", "file": USER_FILE, "text": self.base._read_raw("*", USER_FILE)}
            if file in ("context", CONTEXT_FILE):
                return {"project": wanted, "file": CONTEXT_FILE,
                        "text": self.base._read_raw(wanted, CONTEXT_FILE)}
            if file in ("summary", SUMMARY_FILE):
                return {"project": wanted, "file": SUMMARY_FILE,
                        "text": self.base._read_raw(wanted, SUMMARY_FILE)}
            raise _ToolInputError(f"invalid project file {file!r}; use {CONTEXT_FILE!r} or {SUMMARY_FILE!r}")
        if name == "list_claims":
            claim_scopes = set(self._claim_scopes(scope))
            offset = max(0, int(args.get("offset") or 0))
            limit = args.get("limit")
            limit = int(limit) if isinstance(limit, (int, float)) and not isinstance(limit, bool) else 50
            limit = max(1, min(50, limit))
            file_filter = str(args.get("file") or "")
            section_filter = str(args.get("section") or "")
            rows: list[dict[str, Any]] = []
            for claim_scope in sorted(claim_scopes):
                for row in self.base._scope_claims(claim_scope):
                    if file_filter and str(row.get("file") or "") != file_filter:
                        continue
                    if section_filter and str(row.get("section") or "") != section_filter:
                        continue
                    cid = str(row.get("claim_id") or "")
                    raw_claim = self.store.dream_claim_get(cid)
                    if raw_claim is None:
                        continue
                    evidence_ids = self._current_claim_evidence(scope, raw_claim)
                    rows.append({
                        "claim_id": cid,
                        "file": str(row.get("file") or ""),
                        "section": str(row.get("section") or ""),
                        "text": str(row.get("text") or ""),
                        "status": str(row.get("status") or ""),
                        "version": int(row.get("version") or 0),
                        "evidence": evidence_ids,
                    })
            return {"total": len(rows), "offset": offset, "claims": rows[offset:offset + limit]}
        if name == "read_evidence":
            if args.get("event_id") is not None:
                eid = args.get("event_id")
                if isinstance(eid, bool) or not isinstance(eid, (int, float)) or int(eid) not in allowed_ids:
                    raise DreamingError("event_id is outside the dreaming scope")
                claim_scopes = set(self._claim_scopes(scope))
                rows = []
                for row in self.store.dream_evidence_event(int(eid)):
                    claim = self.store.dream_claim_get(str(row.get("claim_id") or ""))
                    if claim is not None and str(claim.get("scope")) in claim_scopes:
                        rows.append(row)
                return rows
            cid = args.get("claim_id")
            if not cid:
                raise DreamingError("read_evidence requires claim_id or event_id")
            claim = self.store.dream_claim_get(str(cid))
            if claim is None or claim["scope"] not in set(self._claim_scopes(scope)):
                raise DreamingError("claim is outside the dreaming scope")
            evidence = [row for row in self.store.dream_evidence_claim(str(cid))
                        if int(row.get("event_id") or 0) in allowed_ids]
            return {"claim_id": str(cid), "evidence": evidence}
        raise DreamingError(f"unknown dreaming tool: {name}")

    def _call_tools(self, tool_calls: list[dict[str, Any]], scope: Mapping[str, Any], state: Any,
                    runtime: dict[str, int], allowed_ids: set[int],
                    allowed_names: Optional[set[str]] = None) -> list[dict[str, Any]]:
        limit = int(scope["max_tool_calls"])
        messages: list[dict[str, Any]] = []
        for call in tool_calls:
            if runtime["tools"] >= limit:
                raise _BudgetExceeded("dreaming tool call budget exceeded")
            runtime["tools"] += 1
            name = str(call.get("name") or "")
            if allowed_names is not None and name not in allowed_names:
                messages.append({
                    "role": "tool",
                    "tool_call_id": str(call.get("id") or ""),
                    "name": name,
                    "content": json.dumps({"error": f"tool {name} is not available in this stage"}),
                })
                continue
            raw_args = call.get("arguments")
            try:
                args = json.loads(raw_args) if isinstance(raw_args, str) else (raw_args or {})
            except (TypeError, ValueError) as exc:
                raise DreamingError("tool arguments are not valid JSON") from exc
            if not isinstance(args, dict):
                raise DreamingError("tool arguments must be an object")
            try:
                result = self._tool_dispatch(name, args, scope, state, allowed_ids)
            except _ToolInputError as exc:
                messages.append({
                    "role": "tool",
                    "tool_call_id": str(call.get("id") or ""),
                    "name": name,
                    "content": _bounded_tool_content({"error": str(exc)}),
                })
                continue
            except DreamingError:
                raise
            except Exception as exc:  # noqa: BLE001 - tool failure aborts safely
                raise DreamingError(f"tool {call.get('name')} failed: {type(exc).__name__}: {exc}") from exc
            messages.append({
                "role": "tool",
                "tool_call_id": str(call.get("id") or ""),
                "name": name,
                "content": _bounded_tool_content(result),
            })
        return messages

    def _check_cancel(self, run_id: int) -> None:
        if run_id in self._cancel:
            raise _Cancelled()
        run = self.store.dream_run_get(run_id)
        if run is not None:
            detail = run.get("detail") if isinstance(run.get("detail"), dict) else {}
            if detail.get("cancel_requested"):
                raise _Cancelled()

    def _complete(self, run_id: int, scope: Mapping[str, Any], messages: list[dict[str, Any]],
                  tools: list[dict[str, Any]], state: Any, runtime: dict[str, int],
                  allowed_ids: set[int],
                  allowed_names: Optional[set[str]] = None,
                  transcript: Optional[list[dict[str, Any]]] = None) -> dict[str, Any]:
        limit = int(scope["max_model_calls"])
        if transcript is not None:
            transcript.extend(_conversation_entry(m) for m in messages)
        json_retried = False
        while True:
            self._check_cancel(run_id)
            if runtime["models"] >= limit:
                raise _BudgetExceeded("dreaming model call budget exceeded")
            request_tokens = _est_tokens(messages) + _est_tokens(tools) + int(scope["max_output_tokens"])
            if request_tokens > int(scope["context_tokens"]):
                raise _BudgetExceeded("dreaming context budget exceeded")
            runtime["models"] += 1
            client = self._client_for_scope(scope)
            call_kwargs: dict[str, Any] = {}
            try:
                if "max_output_tokens" in inspect.signature(client.complete).parameters:
                    call_kwargs["max_output_tokens"] = int(scope["max_output_tokens"])
            except (TypeError, ValueError):
                pass
            message = client.complete(messages, tools=tools, **call_kwargs)
            self._check_cancel(run_id)
            if not isinstance(message, Mapping):
                raise DreamingError("dreaming model returned a non-object message")
            tool_calls = message_tool_calls(message)
            if tool_calls:
                tool_messages = self._call_tools(tool_calls, scope, state, runtime, allowed_ids,
                                                 allowed_names=allowed_names)
                assistant_msg: dict[str, Any] = {
                    "role": "assistant",
                    "content": message.get("content"),
                    "tool_calls": message.get("tool_calls"),
                }
                if message.get("thinking_blocks"):
                    assistant_msg["thinking_blocks"] = message.get("thinking_blocks")
                messages.append(assistant_msg)
                messages.extend(tool_messages)
                if transcript is not None:
                    transcript.append(_conversation_entry(message))
                    transcript.extend(_conversation_entry(m) for m in tool_messages)
                continue
            if transcript is not None:
                transcript.append(_conversation_entry(message))
            try:
                return _parse_json_object(message.get("content"))
            except DreamValidationError:
                if json_retried or runtime["models"] >= int(scope["max_model_calls"]):
                    raise
                json_retried = True
                messages.append({"role": "assistant", "content": str(message.get("content") or "")})
                messages.append({"role": "user", "content": "Your previous response was not a valid JSON object. Return ONLY a valid JSON object."})
                continue

    # ------------------------------------------------------ stage A parsing

    @staticmethod
    def _string_list(value: Any, name: str) -> list[str]:
        if value is None:
            return []
        if not isinstance(value, list):
            raise DreamValidationError(f"{name} must be a list")
        out = []
        for item in value:
            if isinstance(item, Mapping):
                text = str(item.get("statement") or item.get("text") or item.get("question") or "").strip()
            else:
                text = str(item or "").strip()
            if text:
                out.append(text)
        return out

    def _parse_stage_a(self, data: Mapping[str, Any], allowed_ids: set[int]) -> dict[str, Any]:
        if not isinstance(data, Mapping):
            raise DreamValidationError("stage A response must be a JSON object")
        raw_findings = data.get("findings", [])
        if not isinstance(raw_findings, list):
            raise DreamValidationError("findings must be a list")
        findings: list[dict[str, Any]] = []
        for raw in raw_findings:
            if not isinstance(raw, Mapping):
                raise DreamValidationError("each finding must be an object")
            statement = str(raw.get("statement") or raw.get("text") or raw.get("summary")
                            or raw.get("claim") or "").strip()
            if not statement:
                raise DreamValidationError("finding statement is required")
            event_ids = self._validate_event_ids(raw.get("event_ids"), allowed_ids, required=True)
            confidence = raw.get("confidence")
            if not isinstance(confidence, (int, float)) or isinstance(confidence, bool):
                confidence = 0.5
            findings.append({
                "statement": statement,
                "event_ids": event_ids,
                "kind": str(raw.get("kind") or "finding"),
                "confidence": float(confidence),
            })
        return {
            "findings": findings,
            "key_points": self._string_list(data.get("key_points"), "key_points"),
            "open_questions": self._string_list(data.get("open_questions"), "open_questions"),
        }

    # -------------------------------------------------------- stage B context

    def _build_stage_context(self, scope: Mapping[str, Any], detail: Mapping[str, Any],
                             *, question: Optional[str] = None,
                             prior_proposals: Optional[list[dict[str, Any]]] = None) -> tuple[dict[str, Any], dict[str, Any]]:
        documents: dict[str, str] = {}
        file_hashes: dict[str, str] = {}
        for doc_scope in self._doc_scopes(scope):
            for file in self.base._files(doc_scope):
                raw = self.base._read_raw(doc_scope, file)
                key = f"{doc_scope}|{file}"
                documents[key] = raw
                file_hashes[key] = _sha(raw)
        claims_out: list[dict[str, Any]] = []
        claim_base: dict[str, dict[str, Any]] = {}
        for claim_scope in self._claim_scopes(scope):
            for claim in self.base._scope_claims(claim_scope):
                cid = str(claim["claim_id"])
                raw_claim = self.store.dream_claim_get(cid)
                if raw_claim is None:
                    continue
                file_key = f"{claim_scope}|{claim['file']}"
                current_ids = self._current_claim_evidence(scope, raw_claim)
                evidence_events = []
                for eid in current_ids[:20]:
                    ev = self.store.get_event(int(eid))
                    if ev is not None:
                        evidence_events.append({
                            "id": int(ev["id"]), "ts": ev.get("ts"),
                            "project": ev.get("project_name") or ev.get("project") or "*",
                            "kind": ev.get("kind"), "text": ev.get("text"),
                            "user_cue": ev.get("user_cue"),
                        })
                item = dict(claim)
                item["scope"] = claim_scope
                item["project"] = raw_claim.get("project") or ("*" if claim_scope == "*" else claim_scope)
                item["evidence"] = current_ids
                item["evidence_events"] = evidence_events
                item["modifiable"] = self._can_modify(scope, claim_scope, str(claim["file"]))
                versions = self.store.dream_versions(cid)
                last_confirmed = next(
                    (ver for ver in reversed(versions)
                     if ver.get("status") in ("human_confirmed", "deep_verified")),
                    None,
                )
                if last_confirmed is not None:
                    confirmed_evidence = [
                        int(row["event_id"])
                        for row in self.store.dream_evidence_claim(cid)
                        if int(row.get("claim_version") or 0) == int(last_confirmed["version"])
                        and self._event_readable(scope, int(row["event_id"]))
                    ]
                    item["last_confirmed"] = {
                        "version": int(last_confirmed["version"]),
                        "text": str(last_confirmed.get("text") or ""),
                        "status": str(last_confirmed.get("status") or ""),
                        "reason": str(last_confirmed.get("reason") or ""),
                        "evidence": confirmed_evidence,
                    }
                else:
                    item.pop("last_confirmed", None)
                claims_out.append(item)
                claim_base[cid] = {
                    "version": int(raw_claim["version"]),
                    "text": str(raw_claim["text"]),
                    "text_sha": str(raw_claim["text_sha"]),
                    "status": str(raw_claim["status"]),
                    "scope": claim_scope, "file": str(raw_claim["file"]),
                    "section": str(raw_claim["section"]),
                    "project": raw_claim.get("project") or ("*" if claim_scope == "*" else claim_scope),
                    "evidence_fp": _evidence_fp(current_ids),
                    "evidence_content_fp": self._evidence_content_fp(current_ids),
                }
        context: dict[str, Any] = {
            "scope": self._public_scope(scope),
            "findings": detail.get("findings") or [],
            "open_questions": detail.get("open_questions") or [],
            "custom_prompt": scope.get("custom_prompt") or "",
            "documents": documents,
            "claims": claims_out,
        }
        if question is not None:
            context["followup_question"] = question
            context["prior_proposals"] = prior_proposals or []
        event_fps = {
            str(int(eid)): self._event_fp(int(eid))
            for eid in (detail.get("event_ids") or [])
            if self._event_readable(scope, int(eid))
        }
        baseline = {"claims": claim_base, "files": file_hashes, "documents": documents,
                    "event_fps": event_fps}
        return context, baseline

    # ---------------------------------------------------- stage B validation

    def _ids_alias(self, item: Mapping[str, Any], keys: tuple[str, ...], allowed_ids: set[int]) -> list[int]:
        raw: Any = None
        for key in keys:
            if key in item and item.get(key) is not None:
                raw = item.get(key)
                break
        if raw is None:
            return []
        return self._validate_event_ids(raw, allowed_ids, required=False)

    def _is_suppressed(self, cid: str, old_text: str, new_text: str,
                       support_ids: list[int], oppose_ids: list[int]) -> bool:
        fp = _evidence_fp(list(support_ids) + list(oppose_ids))
        old_sha = _sha(old_text)
        new_sha = _sha(new_text)
        for change in self.store.dream_changes_claim(cid):
            if change.get("status") != "rejected":
                continue
            if change.get("operation") not in ("deep_proposal", "deep_restore"):
                continue
            try:
                payload = json.loads(change.get("payload") or "{}")
            except (TypeError, ValueError):
                payload = {}
            proposal_ids = {int(x) for x in list(support_ids) + list(oppose_ids)}
            if change.get("operation") == "deep_proposal":
                if (payload.get("evidence_fp") == fp
                        and payload.get("old_sha") == old_sha
                        and payload.get("new_text_sha") == new_sha):
                    return True
            elif change.get("operation") == "deep_restore":
                if payload.get("restored_text_sha") != old_sha:
                    continue
                try:
                    restored_ids = {int(x) for x in json.loads(change.get("evidence_ids") or "[]")}
                except (TypeError, ValueError):
                    restored_ids = set()
                if proposal_ids and proposal_ids <= restored_ids:
                    return True
                discarded_raw = payload.get("discarded_evidence_ids")
                try:
                    discarded_ids = {int(x) for x in (discarded_raw or [])}
                except (TypeError, ValueError):
                    discarded_ids = set()
                if proposal_ids and proposal_ids <= discarded_ids:
                    return True
                if not proposal_ids and payload.get("evidence_fp") == fp:
                    return True
        return False

    @staticmethod
    def _verification_outcome(raw: Mapping[str, Any]) -> str:
        """Map model verification wording to confirmed/refuted/needs_more_evidence."""
        for key in ("status", "result", "decision", "outcome", "verification", "verdict"):
            value = raw.get(key)
            if isinstance(value, str):
                v = value.strip().lower().replace("-", "_").replace(" ", "_")
                if v in ("confirmed", "verified", "supported", "confirm", "valid", "accept",
                         "accepted", "pass", "passed", "true", "yes"):
                    return "confirmed"
                if v in ("refuted", "rejected", "contradicted", "invalid", "unsupported",
                         "fail", "failed", "false", "reject", "no"):
                    return "refuted"
                if v in ("needs_more_evidence", "needs_more_proof", "needs_more", "needs_proof",
                         "insufficient", "uncertain", "unknown", "inconclusive",
                         "low_confidence", "needs_review", "pending", "unverified"):
                    return "needs_more_evidence"
        for key in ("confirmed", "verified", "supported"):
            if raw.get(key) is True:
                return "confirmed"
        if raw.get("refuted") is True or raw.get("contradicted") is True:
            return "refuted"
        if (raw.get("needs_more_evidence") is True or raw.get("needs_more_proof") is True
                or raw.get("uncertain") is True):
            return "needs_more_evidence"
        confidence = raw.get("confidence")
        if confidence is not None:
            try:
                if float(confidence) < 0.5:
                    return "needs_more_evidence"
            except (TypeError, ValueError):
                pass
        return "confirmed" if raw.get("event_ids") else "needs_more_evidence"

    @staticmethod
    def _proposal_kind(raw: Mapping[str, Any]) -> str:
        value = str(raw.get("operation") or raw.get("op") or raw.get("proposal_type")
                    or raw.get("type") or "").strip().lower().replace("-", "_").replace(" ", "_")
        aliases = {
            "add": "add", "new": "add", "create": "add", "insert": "add",
            "modify": "modify", "update": "modify", "refine": "modify",
            "replace": "modify", "supersede": "modify", "change": "modify",
            "delete": "delete", "remove": "delete", "retire": "delete",
            "merge": "merge", "combine": "merge",
            "split": "split", "divide": "split",
            "uncertain": "uncertain", "ambiguity": "uncertain", "ambiguous": "uncertain",
            "candidate": "uncertain", "hypothesis": "uncertain", "doubt": "uncertain",
            "question": "uncertain",
        }
        return aliases.get(value, value)

    @staticmethod
    def _proposal_review_decision(raw: Mapping[str, Any], kind: str, file: str,
                                  confidence: Any = None) -> tuple[bool, str]:
        """Return (requires_human_review, reason) for a Stage B proposal."""
        if file == USER_FILE:
            return True, "global preference changes require human confirmation"
        if kind in ("delete", "merge", "split", "uncertain"):
            return True, f"{kind} proposals require human review"
        for key in ("requires_human_review", "needs_human_review", "requires_review",
                    "needs_review", "human_review", "ambiguous", "uncertain"):
            if raw.get(key) is True:
                return True, "model marked the proposal as ambiguous or needing review"
        risk = str(raw.get("risk") or raw.get("risk_level") or "").strip().lower()
        if risk in ("high", "medium", "unknown", "ambiguous"):
            return True, f"model risk level is {risk}"
        auto_value = raw.get("auto_commit", raw.get("safe"))
        if auto_value is False:
            return True, "model marked the proposal as not safe to auto-commit"
        if confidence is None:
            confidence = raw.get("confidence")
        if confidence is not None:
            try:
                if float(confidence) < 0.75:
                    return True, "low-confidence proposal requires human review"
            except (TypeError, ValueError):
                return True, "invalid confidence requires human review"
        if auto_value is True:
            return False, ""
        return False, ""

    def _validate_stage_b(self, data: Mapping[str, Any], scope: Mapping[str, Any],
                          allowed_ids: set[int], baseline: Mapping[str, Any],
                          revision: int, now: float) -> dict[str, Any]:
        if not isinstance(data, Mapping):
            raise DreamValidationError("stage B response must be a JSON object")
        raw_verifications = data.get("verifications", [])
        if raw_verifications is None:
            raw_verifications = []
        if not isinstance(raw_verifications, list):
            raise DreamValidationError("verifications must be a list")
        raw_proposals = data.get("proposals", [])
        if raw_proposals is None:
            raw_proposals = []
        if not isinstance(raw_proposals, list):
            raise DreamValidationError("proposals must be a list")

        claim_base = baseline.get("claims") or {}
        file_base = baseline.get("files") or {}
        verifications: list[dict[str, Any]] = []
        proposals: list[dict[str, Any]] = []
        conflicts: list[dict[str, Any]] = []
        suppressed: list[dict[str, Any]] = []
        verified_claims: set[str] = set()
        proposed_claims: set[str] = set()

        baseline_docs = baseline.get("documents") or {}
        baseline_event_fps = baseline.get("event_fps") or {}

        def events_unchanged(ids: list[int]) -> bool:
            for eid in ids:
                expected = baseline_event_fps.get(str(int(eid)))
                if expected is None or not self._event_readable(scope, eid):
                    return False
                if expected != self._event_fp(int(eid)):
                    return False
            return True

        def current_file_ok(claim_scope: str, file: str) -> tuple[bool, str]:
            key = f"{claim_scope}|{file}"
            expected = file_base.get(key)
            if expected is None:
                return False, "no baseline for file"
            try:
                raw = self.base._read_raw(claim_scope, file)
            except Exception:  # noqa: BLE001
                return False, "unable to read current file"
            return _sha(raw) == expected, str(expected)

        def latest_doc_diff(claim_scope: str, file: str) -> str:
            key = f"{claim_scope}|{file}"
            old_raw = str(baseline_docs.get(key, ""))
            try:
                new_raw = self.base._read_raw(claim_scope, file)
            except Exception:  # noqa: BLE001
                new_raw = old_raw
            if old_raw == new_raw:
                return ""
            return self._diff(file, old_raw, new_raw)

        for raw in raw_verifications:
            if not isinstance(raw, Mapping):
                raise DreamValidationError("each verification must be an object")
            cid = str(raw.get("claim_id") or "").strip()
            if not cid:
                raise DreamValidationError("verification requires claim_id")
            if cid in verified_claims or cid in proposed_claims:
                raise DreamValidationError("claim cannot be both verified and proposed or verified twice")
            if "base_version" not in raw:
                raise DreamValidationError("verification requires base_version")
            base_version = _int_value(raw.get("base_version"), "base_version")
            reason = str(raw.get("reason") or "").strip()
            event_ids = self._validate_event_ids(raw.get("event_ids"), allowed_ids, required=False)
            outcome = self._verification_outcome(raw)
            claim = self.store.dream_claim_get(cid)
            if claim is None:
                raise DreamValidationError("unknown claim_id in verification")
            if not self._can_modify(scope, str(claim["scope"]), str(claim["file"])):
                raise DreamValidationError("verification target is outside modifiable targets")
            if outcome == "confirmed":
                if not reason or not event_ids:
                    outcome = "needs_more_evidence"
                else:
                    linked_ids = set(self._current_claim_evidence(scope, claim))
                    if not events_unchanged(event_ids):
                        outcome = "needs_more_evidence"
                    elif not (set(event_ids) & linked_ids):
                        outcome = "needs_more_evidence"
            base_claim = claim_base.get(cid)
            if base_claim is None:
                conflicts.append({"claim_id": cid, "base_version": base_version,
                                  "reason": "claim not present in run baseline"})
                continue
            if int(base_version) != int(base_claim["version"]):
                conflicts.append({"claim_id": cid, "base_version": base_version,
                                  "current_version": int(claim["version"]),
                                  "latest_diff": self._latest_diff(str(base_claim.get("text") or ""),
                                                                   str(claim.get("text") or "")),
                                  "reason": "stale base_version"})
                continue
            file_ok, fp = current_file_ok(str(claim["scope"]), str(claim["file"]))
            current_ids = self._current_claim_evidence(scope, claim)
            if (claim["status"] != "pending" or base_claim.get("status") != "pending"
                    or int(claim["version"]) != int(base_claim["version"])
                    or str(claim["text_sha"]) != str(base_claim["text_sha"])
                    or base_claim.get("evidence_fp") != _evidence_fp([
                        int(eid) for eid in current_ids
                    ])
                    or base_claim.get("evidence_content_fp") != self._evidence_content_fp([
                        int(eid) for eid in current_ids
                    ])
                    or not file_ok):
                latest = (self._latest_diff(str(base_claim.get("text") or ""),
                                            str(claim.get("text") or ""))
                          or latest_doc_diff(str(claim["scope"]), str(claim["file"])))
                conflicts.append({
                    "claim_id": cid, "base_version": base_version,
                    "current_version": int(claim["version"]),
                    "current_status": claim["status"],
                    "latest_diff": latest,
                    "reason": "claim or document changed since baseline",
                })
                continue
            verified_claims.add(cid)
            if outcome != "confirmed":
                verifications.append({
                    "claim_id": cid, "base_version": base_version, "reason": reason,
                    "event_ids": event_ids, "file_fp": fp, "status": outcome,
                    "scope": str(claim["scope"]), "file": str(claim["file"]),
                    "claim_status": str(claim["status"]),
                })
                continue
            verifications.append({
                "claim_id": cid, "base_version": base_version, "reason": reason,
                "event_ids": event_ids, "file_fp": fp,
                "scope": str(claim["scope"]), "file": str(claim["file"]),
                "status": "confirmed",
            })

        def build_add(raw_item: Mapping[str, Any], kind_name: str) -> Optional[dict[str, Any]]:
            file = str(raw_item.get("file") or "").strip()
            if not file and kind_name == "uncertain":
                file = CONTEXT_FILE
            if file not in (SUMMARY_FILE, CONTEXT_FILE, USER_FILE):
                raise DreamValidationError("ADD requires a valid file")
            project = "*" if file == USER_FILE else str(
                raw_item.get("project") or scope.get("project") or "").strip()
            if not project:
                raise DreamValidationError("ADD requires a project")
            if project == "*" and file != USER_FILE:
                raise DreamValidationError("project file ADD requires a project name")
            if file != USER_FILE and project not in self.core.project_names():
                raise DreamValidationError("ADD targets an unknown project")
            if not self._can_modify(scope, project, file):
                raise DreamValidationError("proposal target is outside modifiable targets")
            raw_section = raw_item.get("section")
            if raw_section is None and kind_name == "uncertain":
                raw_section = "context" if file != SUMMARY_FILE else "summary"
            if raw_section is None:
                raise DreamValidationError("ADD requires a section enum")
            section = str(raw_section or "").strip().lower()
            if file == SUMMARY_FILE:
                if section != "summary":
                    raise DreamValidationError("summary.md section must be 'summary'")
            else:
                if section == "summary":
                    raise DreamValidationError("list files cannot use the summary section")
                doc_key = f"{'*' if file == USER_FILE else project}|{file}"
                existing_headings = {
                    h for line in str(baseline_docs.get(doc_key, "")).splitlines()
                    if (h := _heading_section(line, file)) is not None
                }
                if section not in _SECTION_ENUM and section not in existing_headings:
                    raise DreamValidationError(
                        "ADD section must be a known section enum or an existing document heading"
                    )
            raw_text = raw_item.get("new_text", raw_item.get("text", raw_item.get("statement", "")))
            if raw_text is None and kind_name == "uncertain":
                raw_text = raw_item.get("hypothesis", reason)
            new_text = _normalize_text(file, raw_text)
            if not new_text:
                raise DreamValidationError("ADD requires non-empty new_text")
            existing_active = None
            for claim in self.store.dream_claim_list(scope=project, file=file):
                if (claim["section"] == section and claim["text"] == new_text
                        and claim["status"] in ACTIVE_STATUSES):
                    existing_active = claim
                    break
            if existing_active is not None:
                suppressed.append({"claim_id": existing_active["id"], "reason": "duplicate active claim"})
                return None
            new_cid = "clm_" + hashlib.sha1(
                f"deep:{project}:{file}:{section}:{new_text}".encode("utf-8")
            ).hexdigest()[:12]
            existing_claim = self.store.dream_claim_get(new_cid)
            if existing_claim is not None and existing_claim["status"] not in ("candidate",):
                suppressed.append({"claim_id": new_cid, "reason": "claim already exists"})
                return None
            add_support = self._ids_alias(raw_item, ("support_event_ids", "support_ids", "event_ids"), allowed_ids)
            add_oppose = self._ids_alias(raw_item, ("oppose_event_ids", "oppose_ids"), allowed_ids)
            if not events_unchanged(add_support + add_oppose):
                conflicts.append({"claim_id": new_cid,
                                  "reason": "cited evidence changed since baseline"})
                return None
            if self._is_suppressed(new_cid, "", new_text, add_support, add_oppose):
                suppressed.append({"claim_id": new_cid, "reason": "same evidence proposal rejected"})
                return None
            file_key = f"{project}|{file}"
            expected_fp = file_base.get(file_key)
            if expected_fp is None:
                conflicts.append({"claim_id": new_cid, "reason": "no baseline for target file"})
                return None
            try:
                current_raw = self.base._read_raw(project, file)
            except Exception:  # noqa: BLE001
                conflicts.append({"claim_id": new_cid, "reason": "target file unreadable"})
                return None
            if _sha(current_raw) != expected_fp:
                latest = latest_doc_diff(project, file)
                if not latest:
                    latest = self._latest_diff(
                        str(baseline_docs.get(file_key, "")), current_raw)
                conflicts.append({
                    "claim_id": new_cid, "reason": "target document changed since baseline",
                    "latest_diff": latest, "current_text": current_raw,
                })
                return None
            if file == SUMMARY_FILE:
                # summary.md has a single paragraph: ADD must never silently
                # replace unrelated existing summary text.
                current_summary = _summary_text(current_raw)
                if current_summary and current_summary != new_text:
                    conflicts.append({
                        "claim_id": new_cid,
                        "reason": "summary ADD would overwrite existing summary text",
                    })
                    return None
            if new_cid in proposed_claims:
                raise DreamValidationError("duplicate proposal for claim")
            proposed_claims.add(new_cid)
            requires_review, review_reason = self._proposal_review_decision(
                raw_item, kind_name, file, raw_item.get("confidence"))
            if file == USER_FILE:
                requires_review = True
                review_reason = "global preferences require human confirmation"
            proposal = {
                "claim_id": new_cid, "operation": "add", "project": project,
                "scope": "*" if file == USER_FILE else project, "file": file,
                "section": section, "old_text": "", "new_text": new_text,
                "base_version": int(existing_claim["version"]) if existing_claim else 0,
                "base_fp": expected_fp,
                "base_raw": str(baseline_docs.get(f"{project if file != USER_FILE else '*'}|{file}", "")),
                "revision": revision, "reason": reason,
                "support_ids": add_support, "oppose_ids": add_oppose,
                "evidence_content_fp": self._evidence_content_fp(add_support + add_oppose),
                "diff": self._diff(file, "", new_text),
                "status": "open", "new_claim": existing_claim is None,
                "proposal_type": kind_name,
                "requires_human_review": requires_review,
                "review_reason": review_reason,
                "auto_commit": False,
                "confidence": raw_item.get("confidence"),
                "created_ts": now,
            }
            proposals.append(proposal)
            return proposal

        for raw in raw_proposals:
            if not isinstance(raw, Mapping):
                raise DreamValidationError("each proposal must be an object")
            raw_item = dict(raw)
            cid = str(raw_item.get("claim_id") or "").strip()
            kind = self._proposal_kind(raw_item)
            reason = str(raw_item.get("reason") or "").strip() or "deep proposal"
            support_ids = self._ids_alias(raw_item, ("support_event_ids", "support_ids", "event_ids"), allowed_ids)
            oppose_ids = self._ids_alias(raw_item, ("oppose_event_ids", "oppose_ids"), allowed_ids)
            if (not cid or kind == "add" or (kind == "uncertain" and not cid)):
                if kind == "uncertain":
                    raw_item.setdefault("file", CONTEXT_FILE)
                    raw_item.setdefault("section", "context")
                    if not raw_item.get("new_text") and not raw_item.get("text"):
                        raw_item["new_text"] = (
                            raw_item.get("statement") or raw_item.get("hypothesis") or reason)
                build_add(raw_item, "uncertain" if kind == "uncertain" else "add")
                continue
            claim = self.store.dream_claim_get(cid)
            if claim is None:
                raise DreamValidationError("unknown claim_id in proposal")
            if not self._can_modify(scope, str(claim["scope"]), str(claim["file"])):
                raise DreamValidationError("proposal target is outside modifiable targets")
            file = str(raw_item.get("file") or claim["file"])
            section = str(raw_item.get("section") or claim["section"])
            if file != claim["file"] or section != claim["section"]:
                raise DreamValidationError("proposal file/section does not match target claim")
            raw_text_value = raw_item.get("new_text", raw_item.get("text", claim["text"]))
            extra_split: list[str] = []
            if kind == "delete":
                new_text = ""
            elif kind == "split":
                parts = raw_item.get("parts") or raw_item.get("split_parts") or raw_item.get("new_texts")
                if parts is None and isinstance(raw_text_value, list):
                    parts = raw_text_value
                if parts is None and isinstance(raw_text_value, str):
                    lines = [line.strip() for line in raw_text_value.splitlines() if line.strip()]
                    if len(lines) > 1:
                        parts = lines
                if not isinstance(parts, list) or not parts:
                    raise DreamValidationError("split requires parts")
                normalized_parts = [_normalize_text(file, str(part)) for part in parts if str(part).strip()]
                if not normalized_parts:
                    raise DreamValidationError("split requires parts")
                new_text = normalized_parts[0]
                extra_split = normalized_parts[1:]
            else:
                if isinstance(raw_text_value, list):
                    raise DreamValidationError("new_text must be a string")
                new_text = _normalize_text(str(claim["file"]), raw_text_value)
            merge_claim_ids: list[str] = []
            if kind == "merge":
                raw_merge_ids: Any = None
                for key in ("merge_claim_ids", "source_claim_ids", "claim_ids",
                            "other_claim_ids", "merge_ids"):
                    if raw_item.get(key) is not None:
                        raw_merge_ids = raw_item.get(key)
                        break
                if isinstance(raw_merge_ids, str):
                    raw_merge_ids = [part.strip() for part in raw_merge_ids.replace(";", ",").split(",")]
                if raw_merge_ids is None:
                    raw_merge_ids = []
                if not isinstance(raw_merge_ids, list):
                    raise DreamValidationError("merge_claim_ids must be a list")
                merge_texts: list[str] = []
                for mid_raw in raw_merge_ids:
                    mid = str(mid_raw or "").strip()
                    if not mid or mid == cid or mid in merge_claim_ids:
                        continue
                    other = self.store.dream_claim_get(mid)
                    if other is None:
                        raise DreamValidationError("unknown merge source claim_id")
                    if not self._can_modify(scope, str(other["scope"]), str(other["file"])):
                        raise DreamValidationError("merge source is outside modifiable targets")
                    if other["status"] not in ACTIVE_STATUSES:
                        conflicts.append({"claim_id": mid, "reason": "merge source is no longer active"})
                        continue
                    if (str(other["scope"]) != str(claim["scope"])
                            or str(other["file"]) != str(claim["file"])
                            or str(other["section"]) != str(claim["section"])):
                        conflicts.append({"claim_id": mid, "reason": "merge source is in a different document"})
                        continue
                    merge_claim_ids.append(mid)
                    merge_texts.append(str(other["text"]))
                if not raw_item.get("new_text") and not raw_item.get("text") and merge_texts:
                    combined = [str(claim["text"])] + merge_texts
                    new_text = _normalize_text(file, "；".join(part for part in combined if part))
            if new_text == claim["text"] and not extra_split and not merge_claim_ids:
                continue
            base_claim = claim_base.get(cid)
            if base_claim is None:
                conflicts.append({"claim_id": cid, "reason": "claim not present in run baseline",
                                  "latest_diff": self._latest_diff("", str(claim.get("text") or ""))})
                continue
            if cid in verified_claims or cid in proposed_claims:
                raise DreamValidationError("claim cannot be both verified and proposed or proposed twice")
            if claim["status"] not in ACTIVE_STATUSES or claim["status"] == "detached":
                conflicts.append({"claim_id": cid,
                                  "latest_diff": latest_doc_diff(str(claim["scope"]), str(claim["file"])),
                                  "reason": "target claim is no longer active"})
                continue
            if "base_version" in raw_item and raw_item.get("base_version") is not None:
                if _int_value(raw_item.get("base_version"), "base_version") != int(base_claim["version"]):
                    conflicts.append({
                        "claim_id": cid, "current_version": int(claim["version"]),
                        "base_version": int(base_claim["version"]),
                        "latest_diff": self._latest_diff(str(base_claim.get("text") or ""),
                                                         str(claim.get("text") or "")),
                        "reason": "stale base_version",
                    })
                    continue
            file_ok, fp = current_file_ok(str(claim["scope"]), str(claim["file"]))
            if (int(claim["version"]) != int(base_claim["version"])
                    or str(claim["text_sha"]) != str(base_claim["text_sha"])
                    or claim["status"] != base_claim.get("status") or not file_ok):
                latest = (self._latest_diff(str(base_claim.get("text") or ""),
                                            str(claim.get("text") or ""))
                          or latest_doc_diff(str(claim["scope"]), str(claim["file"])))
                conflicts.append({
                    "claim_id": cid, "current_version": int(claim["version"]),
                    "base_version": int(base_claim["version"]),
                    "latest_diff": latest,
                    "reason": "claim or document changed since baseline",
                })
                continue
            old_text = str(base_claim.get("text") if base_claim.get("text") is not None else claim["text"])
            if self._is_suppressed(cid, old_text, new_text, support_ids, oppose_ids):
                suppressed.append({"claim_id": cid, "reason": "same evidence proposal rejected"})
                continue
            existing_eids = {int(r["event_id"]) for r in self.store.dream_evidence_claim(cid)}
            if not events_unchanged(support_ids + oppose_ids):
                conflicts.append({"claim_id": cid,
                                  "reason": "cited evidence changed since baseline"})
                continue
            new_evidence_events = []
            for eid in support_ids + oppose_ids:
                if int(eid) not in existing_eids:
                    ev = self.store.get_event(int(eid))
                    if ev is not None:
                        new_evidence_events.append(ev)
            review_kind = kind if kind in ("delete", "merge", "split", "uncertain") else (
                "delete" if new_text == "" else "modify")
            requires_review, review_reason = self._proposal_review_decision(
                raw_item, review_kind, str(claim["file"]), raw_item.get("confidence"))
            if claim["file"] == USER_FILE:
                requires_review = True
                if (claim["status"] in ("human_confirmed", "deep_verified")
                        and not _has_correction(new_evidence_events)):
                    review_reason = (
                        "human_confirmed global preference requires explicit user correction "
                        "before automatic review"
                    )
                else:
                    review_reason = "global preference changes require human confirmation"
            proposed_claims.add(cid)
            file_ok_fp = fp
            proposal_type = kind if kind in ("delete", "merge", "split", "uncertain") else (
                "delete" if new_text == "" else "modify")
            proposals.append({
                "claim_id": cid,
                "operation": "delete" if new_text == "" else "modify",
                "project": str(claim["scope"]) if claim["scope"] != "*" else "*",
                "scope": str(claim["scope"]), "file": str(claim["file"]),
                "section": str(claim["section"]), "old_text": old_text,
                "new_text": new_text, "base_version": int(base_claim["version"]),
                "base_fp": file_ok_fp,
                "base_raw": str(baseline_docs.get(f"{claim['scope']}|{claim['file']}", "")),
                "revision": revision, "reason": reason,
                "support_ids": support_ids, "oppose_ids": oppose_ids,
                "evidence_content_fp": self._evidence_content_fp(support_ids + oppose_ids),
                "diff": self._diff(str(claim["file"]), old_text, new_text),
                "status": "open", "new_claim": False,
                "proposal_type": proposal_type,
                "merge_claim_ids": merge_claim_ids,
                "requires_human_review": requires_review,
                "review_reason": review_reason,
                "auto_commit": False,
                "confidence": raw_item.get("confidence"),
                "created_ts": now,
            })
            for part in extra_split:
                part_raw = {
                    **raw_item, "claim_id": "", "operation": "add",
                    "file": str(claim["file"]), "section": str(claim["section"]),
                    "project": str(claim["scope"]) if claim["scope"] != "*" else "*",
                    "new_text": part, "requires_human_review": True,
                }
                secondary = build_add(part_raw, "add")
                if secondary is not None:
                    secondary["proposal_type"] = "split_part"
                    secondary["requires_human_review"] = True
                    secondary["review_reason"] = "split part requires human review"
                    secondary["auto_commit"] = False
        return {
            "verifications": verifications, "proposals": proposals,
            "conflicts": conflicts, "suppressed": suppressed,
            "candidates": [p for p in proposals if p.get("proposal_type") == "uncertain"],
        }

    @staticmethod
    def _diff(file: str, old_text: str, new_text: str) -> str:
        return "\n".join(difflib.unified_diff(
            old_text.splitlines(), new_text.splitlines(),
            fromfile=f"a/{file}", tofile=f"b/{file}", lineterm="",
        ))

    def _latest_diff(self, old_text: str, new_text: str) -> str:
        return "\n".join(difflib.unified_diff(
            old_text.splitlines(), new_text.splitlines(),
            fromfile="a/current", tofile="b/latest", lineterm="",
        ))

    def _ensure_candidate_claims(self, proposals: list[dict[str, Any]], scope: Mapping[str, Any],
                                 now: float, run_id: int) -> None:
        for proposal in proposals:
            if proposal.get("operation") != "add":
                continue
            cid = str(proposal["claim_id"])
            existing = self.store.dream_claim_get(cid)
            if existing is not None:
                proposal["new_claim"] = False
                continue
            evidence = sorted(set(int(x) for x in (proposal.get("support_ids") or [])
                                  + (proposal.get("oppose_ids") or [])))
            self.base._insert_claim(
                scope=str(proposal["scope"]), file=str(proposal["file"]),
                section=str(proposal["section"]), text=str(proposal["new_text"]),
                status="candidate", now=now, run_id=run_id, source="deep_proposal",
                reason=str(proposal.get("reason") or ""), base_version=None,
                evidence=evidence, claim_id=cid,
            )
            relations = {int(eid): "support" for eid in (proposal.get("support_ids") or [])}
            relations.update({int(eid): "oppose" for eid in (proposal.get("oppose_ids") or [])})
            if relations:
                self.store.dream_evidence_sync(cid, 1, relations)
            proposal["new_claim"] = False

    # --------------------------------------------------------- estimate / run

    def estimate(self, body: Mapping[str, Any]) -> dict[str, Any]:
        scope = self._normalize_scope(body)
        events = self._gather_events(scope)
        batches = self._plan_batches(events, scope)
        configured = self._client_available(scope)
        allowed_ids = {int(ev["id"]) for ev in events}
        input_tokens = sum(_est_tokens(self._render_event_line(ev, allowed_ids)) for ev in events)
        calls = 0
        stage_b_batches = 0
        if events:
            pseudo_findings: list[dict[str, Any]] = []
            for idx, batch in enumerate(batches):
                event_ids = [int(x) for x in batch[:2]]
                pseudo_findings.append({
                    "id": f"est{idx}", "statement": "batch 摘要",
                    "event_ids": event_ids, "kind": "fact", "confidence": 0.8,
                })
            try:
                if self.front.enabled:
                    with self.base._locked_front():
                        context, _baseline = self._build_stage_context(
                            scope, {"findings": pseudo_findings,
                                    "event_ids": [int(ev["id"]) for ev in events]})
                    stage_b_batches = len(self._plan_stage_b_batches(scope, context))
            except Exception:  # noqa: BLE001 - estimate must remain read-only and best effort
                stage_b_batches = 1
            calls = len(batches) + (1 if len(batches) > 1 else 0) + stage_b_batches
        per_project: dict[str, int] = {}
        for ev in events:
            name = str(ev.get("project_name") or ev.get("project") or "*")
            per_project[name] = per_project.get(name, 0) + 1
        result = {
            "scope": self._public_scope(scope),
            "project": scope["project"],
            "mode": scope["mode"],
            "available": bool(configured),
            "llm_configured": bool(configured),
            "enabled": bool(self.policy.enabled),
            "model": scope.get("model") or self.policy.llm.model,
            "provider_id": scope.get("provider_id") or "",
            "reasoning_effort": scope.get("reasoning_effort") or "",
            "protocol": scope.get("protocol") or "",
            "has_previous": bool(scope.get("has_previous")),
            "no_previous": bool(scope.get("no_previous")),
            "events_count": len(events),
            "events_by_project": per_project,
            "input_tokens": int(input_tokens),
            "estimated_input_tokens": int(input_tokens),
            "estimated_batches": len(batches),
            "events_per_batch": [len(batch) for batch in batches],
            "estimated_model_calls": int(calls),
            "context_tokens": int(scope["context_tokens"]),
            "max_output_tokens": int(scope["max_output_tokens"]),
            "max_model_calls": int(scope["max_model_calls"]),
            "max_tool_calls": int(scope["max_tool_calls"]),
            "modifiable_targets": list(scope["modifiable_targets"]),
        }
        if scope.get("previous_run_id") is not None:
            result["previous_run_id"] = scope["previous_run_id"]
        if not configured:
            result["error"] = "dreaming.llm is not configured"
        return result

    def create_run(self, body: Mapping[str, Any]) -> dict[str, Any]:
        scope = self._normalize_scope(body)
        if scope.get("mode") == "since_last" and not scope.get("has_previous"):
            raise DreamValidationError("no previous successful Deep run for this scope")
        if not self._client_available(scope):
            raise DreamValidationError("dreaming.llm is not configured")
        if not self.front.enabled:
            raise DreamValidationError("front memory is not configured")
        events = self._gather_events(scope)
        now = _now()
        event_ids = [int(ev["id"]) for ev in events]
        batches = self._plan_batches(events, scope)
        scan_to = (max(float(ev.get("ts") or 0.0) for ev in events)
                   if events else (scope.get("before_ts") if scope.get("before_ts") is not None else now))
        previous = self._last_successful_deep(str(scope["project"]))
        previous_coverage = None
        if previous is not None:
            prev_detail = previous.get("detail") or {}
            prev_value = prev_detail.get("coverage_to_ts")
            if prev_value is None and scope["mode"] != "since_last":
                prev_value = previous.get("finished_ts") or previous.get("started_ts") or 0.0
            if prev_value is not None:
                previous_coverage = float(prev_value)
        mode = scope.get("mode")
        after_ts = scope.get("after_ts")
        continuous = (mode in ("all", "since_last") or (
            mode == "range" and (
                previous_coverage is None
                or after_ts is None
                or float(after_ts) <= previous_coverage + 1e-6
            )
        ))
        if continuous:
            coverage_to = max(previous_coverage or 0.0, scan_to)
        else:
            coverage_to = previous_coverage if previous_coverage is not None else 0.0
        detail: dict[str, Any] = {
            "kind": "deep",
            "scope": scope,
            "events_total": len(events),
            "events_read": 0,
            "events_unread": len(events),
            "event_ids": event_ids,
            "batches": batches,
            "batch_index": 0,
            "batch_findings": [],
            "findings": [],
            "open_questions": [],
            "key_points": [],
            "stage": "A",
            "stage_a_complete": False,
            "stage_b_done": False,
            "verifications": [],
            "verification_conflicts": [],
            "proposals": [],
            "revision": 1,
            "conflicts": [],
            "suppressed": [],
            "followups": [],
            "cancel_requested": False,
            "cancelled": False,
            "coverage_to_ts": coverage_to,
            "scan_to_ts": scan_to,
            "model_calls_total": 0,
            "tool_calls_total": 0,
        }
        with self._lock:
            run_id = self.store.dream_run_add(
                started_ts=now, trigger=str(body.get("trigger") or "deep"),
                scope=str(scope["project"]), cursor_before=0, changes_count=len(events),
                kind="deep",
            )
            self.store.dream_run_update(run_id, detail=detail)
        run = self._execute(run_id)
        return run

    def _save_checkpoint(self, run_id: int, detail: dict[str, Any],
                         runtime: Mapping[str, int], *, status: Optional[str] = None,
                         finished_ts: Optional[float] = None, error: Optional[str] = None) -> None:
        # A forgotten event must never be resurrected by an in-flight checkpoint.
        # The conversation transcript can contain raw event bodies, so drop it when
        # any event selected by this run disappeared while the run was in progress.
        if detail.get("conversation"):
            try:
                if any(self.store.get_event(int(eid)) is None
                       for eid in (detail.get("event_ids") or [])):
                    detail["conversation"] = []
            except (TypeError, ValueError):
                pass
        latest = self.store.dream_run_get(run_id)
        latest_detail = (latest or {}).get("detail")
        if isinstance(latest_detail, dict):
            if latest_detail.get("cancel_requested"):
                detail["cancel_requested"] = True
            if latest_detail.get("cancelled"):
                detail["cancelled"] = True
        detail["model_calls_total"] = int(detail.get("model_calls_total", 0))
        fields: dict[str, Any] = {
            "detail": detail,
            "model_calls": int(detail.get("model_calls_total", 0)),
            "tool_calls": int(detail.get("tool_calls_total", 0)),
            "intent_count": len(detail.get("findings") or []) + len(detail.get("proposals") or []),
            "applied_count": int(detail.get(
                "applied_count", len(detail.get("verifications") or []))),
        }
        if status is not None:
            fields["status"] = status
        if finished_ts is not None:
            fields["finished_ts"] = finished_ts
        if error is not None:
            fields["error"] = error
        self.store.dream_run_update(run_id, **fields)

    def _execute(self, run_id: int) -> dict[str, Any]:
        with self._lock:
            if run_id in self._active:
                raise DreamConflictError("run is already executing")
            self._active.add(run_id)
            self._cancel.discard(run_id)
        try:
            return self._execute_inner(run_id)
        finally:
            with self._lock:
                self._active.discard(run_id)
                self._cancel.discard(run_id)

    def _stage_a_messages(self, scope: Mapping[str, Any], payload: dict[str, Any],
                          detail: Mapping[str, Any]) -> list[dict[str, Any]]:
        """Build a Stage A batch request, carrying traceable prior points when they fit."""
        base_messages = self._stage_a_base_messages(scope, payload)
        prior_findings: list[dict[str, Any]] = []
        prior_points: list[str] = []
        prior_questions: list[str] = []
        for batch in detail.get("batch_findings") or []:
            for finding in batch.get("findings") or []:
                if isinstance(finding, Mapping):
                    prior_findings.append({
                        "statement": finding.get("statement"),
                        "event_ids": finding.get("event_ids") or [],
                        "confidence": finding.get("confidence"),
                    })
            prior_points.extend(str(p) for p in (batch.get("key_points") or []) if str(p).strip())
            prior_questions.extend(str(q) for q in (batch.get("open_questions") or []) if str(q).strip())
        prior_points = list(dict.fromkeys(prior_points))
        prior_questions = list(dict.fromkeys(prior_questions))
        prior: dict[str, Any] = {
            "findings": prior_findings[-40:],
            "key_points": prior_points[-40:],
            "open_questions": prior_questions[-20:],
        }
        if not any(prior.values()):
            return base_messages
        limit = int(scope["context_tokens"])
        while any(prior.values()):
            user = self._render_stage_a_user(scope, payload, prior=prior)
            messages = [{"role": "system", "content": STAGE_A_SYSTEM},
                        {"role": "user", "content": user}]
            total = (_est_tokens(messages) + _est_tokens(_STAGE_A_TOOLS)
                     + int(scope["max_output_tokens"]))
            if total <= limit:
                return messages
            # Drop the least essential prior material first so the current batch stays intact.
            if prior["key_points"]:
                prior["key_points"] = prior["key_points"][1:]
            elif prior["open_questions"]:
                prior["open_questions"] = prior["open_questions"][1:]
            elif prior["findings"]:
                prior["findings"] = prior["findings"][1:]
        return base_messages

    def _stage_b_documents(self, context: Mapping[str, Any],
                           claims: list[dict[str, Any]]) -> dict[str, str]:
        documents = dict(context.get("documents") or {})
        if not claims:
            return documents
        wanted: dict[str, set[str]] = {}
        for claim in claims:
            key = f"{claim.get('scope')}|{claim.get('file')}"
            wanted.setdefault(key, set()).add(str(claim.get("section") or ""))
        out: dict[str, str] = {}
        for key, raw in documents.items():
            if key not in wanted:
                continue
            file = key.split("|", 1)[1] if "|" in key else key
            if file == SUMMARY_FILE:
                out[key] = str(raw)
                continue
            sections = wanted[key]
            current = DEFAULT_SECTION.get(file, "context")
            kept: list[str] = []
            for line in str(raw).splitlines(keepends=True):
                stripped = line.strip()
                if stripped.startswith("#"):
                    heading = _heading_section(stripped, file)
                    if heading is not None:
                        current = heading
                        if current in sections:
                            kept.append(line)
                    elif current in sections:
                        kept.append(line)
                    continue
                if current in sections:
                    kept.append(line)
            out[key] = "".join(kept)
        return out

    def _stage_b_messages(self, scope: Mapping[str, Any], context: Mapping[str, Any],
                          claims: list[dict[str, Any]],
                          findings: Optional[list[dict[str, Any]]] = None) -> list[dict[str, Any]]:
        findings_list = list(findings or [])
        docs = self._stage_b_documents(context, claims)
        include_proj = bool(scope.get("project") == "*" or scope.get("cross_project_read"))
        lines: list[str] = [
            "Validate pending claims and propose only high-value front-memory updates. Return JSON only.",
            "",
            "## Scope",
            *_fmt_scope_lines(scope, include_modifiable=True),
        ]
        custom = str(context.get("custom_prompt") or "").strip()
        if custom:
            lines.extend(["", "## Custom Instructions", custom])
        if findings_list:
            lines.extend(["", f"## Stage A Findings ({len(findings_list)})"])
            for idx, finding in enumerate(findings_list):
                if isinstance(finding, Mapping):
                    lines.append(_fmt_finding_md(finding, fallback_id=f"f{idx}"))
        open_qs = [str(q).strip() for q in (context.get("open_questions") or []) if str(q).strip()]
        if open_qs:
            lines.extend(["", "## Stage A Open Questions"])
            for q in open_qs:
                lines.append(f"- {q}")

        lines.extend(["", "## Current Front Memory & Claims"])
        claims_by_doc: dict[str, list[dict[str, Any]]] = {}
        for c in claims:
            if not isinstance(c, Mapping):
                continue
            key = f"{c.get('scope')}|{c.get('file')}"
            claims_by_doc.setdefault(key, []).append(dict(c))
        doc_keys = list(dict.fromkeys(list(docs.keys()) + list(claims_by_doc.keys())))
        if not doc_keys:
            lines.append("*(none)*")
        for key in doc_keys:
            doc_scope, file_name = key.split("|", 1) if "|" in key else (str(scope.get("project") or "*"), key)
            access = "modifiable" if self._can_modify(scope, doc_scope, file_name) else "read-only"
            scope_label = "global" if doc_scope == "*" else doc_scope
            lines.extend(["", f"### {scope_label} / {file_name} ({access})"])
            doc_claims = claims_by_doc.get(key) or []
            if doc_claims:
                if file_name == SUMMARY_FILE:
                    for c in doc_claims:
                        lines.append(_fmt_claim_md(c))
                else:
                    by_sec: dict[str, list[dict[str, Any]]] = {}
                    for c in doc_claims:
                        sec = str(c.get("section") or DEFAULT_SECTION.get(file_name, "context"))
                        by_sec.setdefault(sec, []).append(c)
                    for sec, sec_claims in by_sec.items():
                        lines.append(f"#### {sec}")
                        for c in sec_claims:
                            lines.append(_fmt_claim_md(c))
            else:
                raw_doc = str(docs.get(key) or "").strip()
                lines.append(raw_doc if raw_doc else "*(empty)*")

        ev_map: dict[int, dict[str, Any]] = {}
        for c in claims:
            if not isinstance(c, Mapping):
                continue
            for ev in c.get("evidence_events") or []:
                if isinstance(ev, Mapping) and ev.get("id") is not None:
                    ev_map[int(ev["id"])] = dict(ev)
        missing_ids: set[int] = set()
        for finding in findings_list:
            if not isinstance(finding, Mapping):
                continue
            for raw_eid in finding.get("event_ids") or []:
                if isinstance(raw_eid, bool) or not isinstance(raw_eid, (int, float)):
                    continue
                eid = int(raw_eid)
                if eid not in ev_map and self._event_readable(scope, eid):
                    missing_ids.add(eid)
        if missing_ids:
            for ev in self.store.get_events(sorted(missing_ids)):
                if isinstance(ev, Mapping) and ev.get("id") is not None:
                    eid = int(ev["id"])
                    if eid not in ev_map:
                        ev_map[eid] = {
                            "id": eid,
                            "ts": ev.get("ts"),
                            "project": ev.get("project_name") or ev.get("project") or "*",
                            "kind": ev.get("kind"),
                            "text": ev.get("text"),
                            "user_cue": ev.get("user_cue"),
                            "viewpoint": ev.get("viewpoint") or "unknown",
                            "valid": bool(ev.get("valid", True)),
                        }
        if ev_map:
            lines.extend(["", "## Cited Evidence"])
            for ev in sorted(ev_map.values(), key=lambda e: (float(e.get("ts") or 0.0), int(e["id"]))):
                lines.append(_fmt_event_md(ev, include_project=include_proj))

        return [
            {"role": "system", "content": STAGE_B_SYSTEM},
            {"role": "user", "content": "\n".join(lines)},
        ]

    def _plan_stage_b_batches(self, scope: Mapping[str, Any],
                              context: Mapping[str, Any]) -> list[dict[str, Any]]:
        claims = list(context.get("claims") or [])
        findings = list(context.get("findings") or [])
        for i, finding in enumerate(findings):
            if isinstance(finding, dict) and not finding.get("id"):
                finding["id"] = f"f{i}"
        findings_by_id = {str(f.get("id")): f for f in findings if isinstance(f, Mapping)}
        limit = int(scope["context_tokens"])

        def fits(part: list[dict[str, Any]], part_findings: list[dict[str, Any]]) -> bool:
            messages = self._stage_b_messages(scope, context, part, part_findings)
            # Reserve room for one read-only tool round (assistant tool call plus
            # a bounded tool result) so a model that asks a question can still
            # continue within the same context budget.
            reserve = _est_tokens("x" * _TOOL_OUTPUT_CHARS) + 200
            return self._request_tokens(messages, _READ_TOOLS,
                                        int(scope["max_output_tokens"])) + reserve <= limit

        chunks: list[list[dict[str, Any]]] = []
        i = 0
        while i < len(claims):
            if not fits([claims[i]], []):
                chunks.append([claims[i]])
                i += 1
                continue
            lo, hi = 1, len(claims) - i
            while lo < hi:
                mid = (lo + hi + 1) // 2
                if fits(claims[i:i + mid], []):
                    lo = mid
                else:
                    hi = mid - 1
            chunks.append(claims[i:i + lo])
            i += lo

        assigned: list[list[dict[str, Any]]] = [[] for _ in chunks]
        orphans: list[dict[str, Any]] = []
        for finding in findings_by_id.values():
            eids = {int(x) for x in (finding.get("event_ids") or [])}
            target = None
            for idx, chunk in enumerate(chunks):
                if any(eids & {int(x) for x in (c.get("evidence") or [])} for c in chunk):
                    target = idx
                    break
            if target is None:
                orphans.append(finding)
            else:
                assigned[target].append(finding)
        if orphans:
            if not chunks:
                chunks.append([])
                assigned.append(orphans)
            else:
                remaining: list[dict[str, Any]] = []
                for orphan in orphans:
                    placed = False
                    for idx in range(len(chunks)):
                        if fits(chunks[idx], assigned[idx] + [orphan]):
                            assigned[idx].append(orphan)
                            placed = True
                            break
                    if not placed:
                        remaining.append(orphan)
                if remaining:
                    chunks.append([])
                    assigned.append(remaining)

        batches: list[dict[str, Any]] = []
        queue: list[tuple[list[dict[str, Any]], list[dict[str, Any]]]] = [
            (chunk, fs) for chunk, fs in zip(chunks, assigned)
        ]
        while queue:
            chunk, fs = queue.pop(0)
            if fits(chunk, fs):
                batches.append({
                    "claim_ids": [str(c.get("claim_id") or c.get("id")) for c in chunk],
                    "finding_ids": [str(f.get("id")) for f in fs],
                    "done": False, "data": None,
                })
                continue
            if len(chunk) > 1:
                mid = len(chunk) // 2
                left, right = chunk[:mid], chunk[mid:]
                left_fs: list[dict[str, Any]] = []
                right_fs: list[dict[str, Any]] = []
                shared_fs: list[dict[str, Any]] = []
                for finding in fs:
                    eids = {int(x) for x in (finding.get("event_ids") or [])}
                    hit_left = any(eids & {int(x) for x in (c.get("evidence") or [])}
                                   for c in left)
                    hit_right = any(eids & {int(x) for x in (c.get("evidence") or [])}
                                    for c in right)
                    if hit_left and not hit_right:
                        left_fs.append(finding)
                    elif hit_right and not hit_left:
                        right_fs.append(finding)
                    else:
                        shared_fs.append(finding)
                right_fs.extend(shared_fs)
                queue = [(left, left_fs), (right, right_fs)] + queue
                continue
            if len(fs) > 1:
                mid = len(fs) // 2
                queue = [(chunk, fs[:mid]), ([], fs[mid:])] + queue
                continue
            batches.append({
                "claim_ids": [str(c.get("claim_id") or c.get("id")) for c in chunk],
                "finding_ids": [str(f.get("id")) for f in fs],
                "done": False, "data": None,
            })
        if not batches:
            batches.append({"claim_ids": [], "finding_ids": [], "done": False, "data": None})
        return batches

    def _validate_stage_b_batch(self, data: Mapping[str, Any], scope: Mapping[str, Any],
                                allowed_ids: set[int], baseline: Mapping[str, Any],
                                revision: int, now: float) -> dict[str, Any]:
        if not isinstance(data, Mapping):
            raise DreamValidationError("stage B response must be a JSON object")
        normalized: dict[str, Any] = {}
        for key in ("verifications", "proposals"):
            value = data.get(key, [])
            if value is None:
                value = []
            if not isinstance(value, list):
                raise DreamValidationError(f"{key} must be a list")
            normalized[key] = value
        return self._validate_stage_b(normalized, scope, allowed_ids, baseline, revision, now)

    def _batch_snapshot(self, scope: Mapping[str, Any], batch: Mapping[str, Any],
                        context: Mapping[str, Any], baseline: Mapping[str, Any],
                        data: Optional[Mapping[str, Any]] = None) -> dict[str, Any]:
        claims_by_id = {str(c.get("claim_id") or c.get("id")): c
                        for c in (context.get("claims") or [])}
        findings_by_id = {str(f.get("id")): f
                          for f in (context.get("findings") or [])
                          if isinstance(f, Mapping)}
        claim_snaps: dict[str, dict[str, Any]] = {}
        event_ids: set[int] = set()
        files: dict[str, str] = {}
        base_claims = baseline.get("claims") or {}
        base_files = baseline.get("files") or {}
        for cid in [str(x) for x in (batch.get("claim_ids") or [])]:
            base_claim = base_claims.get(cid)
            if base_claim is None:
                continue
            claim_snaps[cid] = {
                key: base_claim.get(key)
                for key in ("version", "text_sha", "status", "evidence_fp",
                            "evidence_content_fp", "scope", "file", "section")
            }
            item = claims_by_id.get(cid) or {}
            event_ids.update(int(x) for x in (item.get("evidence") or []))
            file_key = f"{base_claim.get('scope')}|{base_claim.get('file')}"
            if file_key in base_files:
                files[file_key] = str(base_files[file_key])
        for fid in [str(x) for x in (batch.get("finding_ids") or [])]:
            finding = findings_by_id.get(fid) or {}
            event_ids.update(int(x) for x in (finding.get("event_ids") or []))
        if isinstance(data, Mapping):
            for verification in (data.get("verifications") or []):
                if isinstance(verification, Mapping):
                    for raw in (verification.get("event_ids") or []):
                        try:
                            event_ids.add(int(raw))
                        except (TypeError, ValueError):
                            pass
            for proposal in (data.get("proposals") or []):
                if not isinstance(proposal, Mapping):
                    continue
                for key in ("support_ids", "oppose_ids", "support_event_ids",
                            "oppose_event_ids", "event_ids"):
                    for raw in (proposal.get(key) or []):
                        try:
                            event_ids.add(int(raw))
                        except (TypeError, ValueError):
                            pass
        base_event_fps = baseline.get("event_fps") or {}
        event_fps: dict[str, str] = {}
        for eid in sorted(event_ids):
            if not self._event_readable(scope, eid):
                continue
            expected = base_event_fps.get(str(eid))
            event_fps[str(eid)] = str(expected) if expected is not None else self._event_fp(eid)
        return {"claims": claim_snaps, "event_fps": event_fps, "files": files}

    def _batch_snapshot_valid(self, scope: Mapping[str, Any],
                              snapshot: Any, *,
                              check_claims_and_files: bool = False) -> bool:
        if not isinstance(snapshot, Mapping):
            return False
        # In-pass checks inspect only evidence events so concurrent claim edits
        # or manual Markdown edits surface as per-item conflicts. Resume checks
        # pass check_claims_and_files=True so stale paused batches re-run.
        for cid, expected in (snapshot.get("claims") or {}).items():
            if not isinstance(expected, Mapping):
                return False
            if not check_claims_and_files:
                continue
            current = self.store.dream_claim_get(str(cid))
            if current is None:
                return False
            if (int(current.get("version") or 0) != int(expected.get("version") or 0)
                    or str(current.get("text_sha") or "") != str(expected.get("text_sha") or "")
                    or str(current.get("status") or "") != str(expected.get("status") or "")):
                return False
        if check_claims_and_files:
            for file_key, expected_sha in (snapshot.get("files") or {}).items():
                if "|" not in str(file_key):
                    continue
                scope_name, file_name = str(file_key).split("|", 1)
                try:
                    cur_raw = self.base._read_raw(scope_name, file_name)
                except Exception:  # noqa: BLE001
                    return False
                if _sha(cur_raw) != str(expected_sha):
                    return False
        for eid_text, expected_fp in (snapshot.get("event_fps") or {}).items():
            try:
                eid = int(eid_text)
            except (TypeError, ValueError):
                return False
            if not self._event_readable(scope, eid):
                return False
            if self._event_fp(eid) != str(expected_fp):
                return False
        return True

    def _execute_inner(self, run_id: int) -> dict[str, Any]:
        run = self.store.dream_run_get(run_id)
        if run is None:
            raise DreamValidationError("run not found")
        detail = dict(run.get("detail") or {})
        scope = dict(detail.get("scope") or {})
        now = _now()
        runtime = {"models": 0, "tools": 0}
        base_models = int(detail.get("model_calls_total", 0) or 0)
        base_tools = int(detail.get("tool_calls_total", 0) or 0)
        state = self.core.new_recall_state()
        allowed_ids = self._filter_run_events(detail, scope)
        event_map = {int(ev["id"]): ev for ev in self.store.get_events(sorted(allowed_ids))}
        # Preserve the stored selected order rather than get_events ordering.
        ordered_events = [event_map[eid] for eid in detail.get("event_ids") or [] if int(eid) in event_map]
        if not detail.get("batches") and ordered_events:
            detail["batches"] = self._plan_batches(ordered_events, scope)
        batches = detail.get("batches") or []
        conversation = detail.get("conversation")
        if not isinstance(conversation, list):
            conversation = []
            detail["conversation"] = conversation
        try:
            # Zero-event run: finish cleanly without model calls.
            if not ordered_events:
                detail["stage_a_complete"] = True
                detail["stage_b_done"] = True
                detail["stage_b_verified"] = 0
                detail["stage"] = "done"
                detail["events_read"] = 0
                detail["events_unread"] = 0
                detail["finished_ts"] = now
                self._save_checkpoint(run_id, detail, runtime, status="ok", finished_ts=now)
                return self.store.dream_run_get(run_id)

            # ---- Stage A: independent blind reading in token-bounded batches.
            if not detail.get("stage_a_complete"):
                detail["stage"] = "A"
                batch_index = int(detail.get("batch_index") or 0)
                while batch_index < len(batches):
                    self._check_cancel(run_id)
                    batch_ids = [int(x) for x in batches[batch_index]]
                    batch_events = [event_map[eid] for eid in batch_ids if eid in event_map]
                    messages: list[dict[str, Any]] = []
                    while batch_ids and len(batch_ids) > 1:
                        payload = self._stage_a_payload(scope, batch_events, allowed_ids,
                                                        batch_index + 1, len(batches))
                        messages = self._stage_a_messages(scope, payload, detail)
                        if self._request_tokens(messages, _STAGE_A_TOOLS,
                                                int(scope["max_output_tokens"])) <= int(scope["context_tokens"]):
                            break
                        mid = len(batch_ids) // 2
                        split_ids = batch_ids[:mid]
                        rest_ids = batch_ids[mid:]
                        rest_events = [event_map[eid] for eid in rest_ids if eid in event_map]
                        replanned = self._plan_batches(rest_events, scope)
                        batches[batch_index:batch_index + 1] = [split_ids] + replanned
                        detail["batches"] = batches
                        batch_ids = split_ids
                        batch_events = [event_map[eid] for eid in batch_ids if eid in event_map]
                    if batch_ids and not messages:
                        payload = self._stage_a_payload(scope, batch_events, allowed_ids,
                                                        batch_index + 1, len(batches))
                        messages = self._stage_a_messages(scope, payload, detail)
                    if batch_events:
                        data = self._complete(run_id, scope, messages, _STAGE_A_TOOLS,
                                              state, runtime, allowed_ids,
                                              allowed_names=_STAGE_A_TOOL_NAMES,
                                              transcript=conversation)
                        parsed = self._parse_stage_a(data, allowed_ids)
                        parsed["findings"] = self._live_findings(scope, parsed["findings"])
                        detail.setdefault("batch_findings", []).append({
                            "batch_index": batch_index,
                            "findings": parsed["findings"],
                            "key_points": parsed["key_points"],
                            "open_questions": parsed["open_questions"],
                        })
                        detail.setdefault("key_points", []).extend(parsed["key_points"])
                        detail.setdefault("open_questions", []).extend(parsed["open_questions"])
                    batch_index += 1
                    detail["batch_index"] = batch_index
                    read_ids = set()
                    for done_batch in batches[:batch_index]:
                        read_ids.update(int(x) for x in done_batch if int(x) in event_map)
                    detail["events_read"] = len(read_ids)
                    detail["events_unread"] = max(0, len(ordered_events) - len(read_ids))
                    detail["model_calls_total"] = base_models + runtime["models"]
                    detail["tool_calls_total"] = base_tools + runtime["tools"]
                    self._save_checkpoint(run_id, detail, runtime)

                # Synthesize cross-batch findings (or keep a single batch result).
                if len(batches) > 1:
                    self._check_cancel(run_id)
                    synth_batches = [{
                        "batch_index": b.get("batch_index"),
                        "findings": self._live_findings(scope, b.get("findings") or []),
                        "key_points": list(b.get("key_points") or []),
                        "open_questions": list(b.get("open_questions") or []),
                    } for b in (detail.get("batch_findings") or [])]
                    limit = int(scope["context_tokens"])
                    synth_lines: list[str] = [
                        "Reconcile these batch findings into the final Stage A JSON object. Preserve concrete event_ids and drop single-task trivia.",
                        "",
                        "## Scope",
                        *_fmt_scope_lines(scope),
                    ]
                    custom = str(scope.get("custom_prompt") or "").strip()
                    if custom:
                        synth_lines.extend(["", "## Custom Instructions", custom])
                    for sb in synth_batches:
                        bidx = int(sb.get("batch_index") or 0) + 1
                        synth_lines.extend(["", f"### Batch {bidx}"])
                        sb_findings = sb.get("findings") or []
                        if sb_findings:
                            for f in sb_findings:
                                if isinstance(f, Mapping):
                                    synth_lines.append(_fmt_finding_md(f))
                        else:
                            synth_lines.append("*(no findings)*")
                        for kp in sb.get("key_points") or []:
                            synth_lines.append(f"- Key point: {str(kp).strip()}")
                        for oq in sb.get("open_questions") or []:
                            synth_lines.append(f"- Open question: {str(oq).strip()}")
                    messages = [
                        {"role": "system", "content": STAGE_A_SYSTEM},
                        {"role": "user", "content": "\n".join(synth_lines)},
                    ]
                    total = (_est_tokens(messages) + _est_tokens(_STAGE_A_TOOLS)
                             + int(scope["max_output_tokens"]))
                    if total > limit:
                        raise _BudgetExceeded(
                            "deep synthesis context budget exceeded; "
                            "no batch findings were dropped (raise context_tokens)")
                    data = self._complete(run_id, scope, messages, _STAGE_A_TOOLS,
                                          state, runtime, allowed_ids,
                                          allowed_names=_STAGE_A_TOOL_NAMES,
                                          transcript=conversation)
                    final_a = self._parse_stage_a(data, allowed_ids)
                    final_a["findings"] = self._live_findings(scope, final_a["findings"])
                elif detail.get("batch_findings"):
                    first = detail["batch_findings"][0]
                    final_a = {
                        "findings": self._live_findings(scope, first.get("findings") or []),
                        "key_points": first.get("key_points") or [],
                        "open_questions": first.get("open_questions") or [],
                    }
                else:
                    final_a = {"findings": [], "key_points": [], "open_questions": []}
                detail["findings"] = final_a["findings"]
                for fi, finding in enumerate(detail["findings"]):
                    if isinstance(finding, dict) and not finding.get("id"):
                        finding["id"] = f"f{fi}"
                detail["key_points"] = list(final_a.get("key_points") or detail.get("key_points") or [])
                detail["open_questions"] = final_a["open_questions"]
                detail["stage_a_complete"] = True
                detail["stage"] = "B"
                detail["model_calls_total"] = base_models + runtime["models"]
                detail["tool_calls_total"] = base_tools + runtime["tools"]
                self._save_checkpoint(run_id, detail, runtime)
            else:
                detail["stage"] = "B"
            for fi, finding in enumerate(detail.get("findings") or []):
                if isinstance(finding, dict) and not finding.get("id"):
                    finding["id"] = f"f{fi}"

            # ---- Stage B: compare and verify against current documents/claims.
            self._check_cancel(run_id)
            with self.base._locked_front():
                for reconcile_scope in self._doc_scopes(scope):
                    self.base.reconcile(reconcile_scope, now, run_id)
            with self.base._locked_front():
                context, baseline = self._build_stage_context(scope, detail)
            context_claims = list(context.get("claims") or [])
            claims_by_id = {str(c.get("claim_id") or c.get("id")): c for c in context_claims}
            findings_by_id = {str(f.get("id")): f for f in (detail.get("findings") or [])
                              if isinstance(f, Mapping)}
            if not detail.get("stage_b_batches"):
                detail["stage_b_batches"] = self._plan_stage_b_batches(scope, context)
                detail["stage_b_index"] = 0
                detail["stage_b_verified"] = 0
                detail["stage_b_remaining"] = len(context_claims)
                detail["model_calls_total"] = base_models + runtime["models"]
                detail["tool_calls_total"] = base_tools + runtime["tools"]
                self._save_checkpoint(run_id, detail, runtime)
            b_batches = list(detail.get("stage_b_batches") or [])
            b_index = int(detail.get("stage_b_index") or 0)
            while b_index < len(b_batches):
                self._check_cancel(run_id)
                batch = b_batches[b_index]
                if batch.get("done") and not self._batch_snapshot_valid(
                        scope, batch.get("snapshot"), check_claims_and_files=True):
                    batch["done"] = False
                    batch["data"] = None
                    batch["snapshot"] = None
                if not batch.get("done"):
                    batch_claims = [claims_by_id[str(cid)]
                                    for cid in (batch.get("claim_ids") or [])
                                    if str(cid) in claims_by_id]
                    batch_findings = [findings_by_id[str(fid)]
                                      for fid in (batch.get("finding_ids") or [])
                                      if str(fid) in findings_by_id]
                    b_messages = self._stage_b_messages(scope, context, batch_claims,
                                                        batch_findings)
                    b_data = self._complete(run_id, scope, b_messages, _READ_TOOLS,
                                            state, runtime, allowed_ids,
                                            transcript=conversation)
                    if not isinstance(b_data, Mapping):
                        raise DreamValidationError("stage B response must be a JSON object")
                    self._validate_stage_b_batch(
                        b_data, scope, allowed_ids, baseline,
                        int(detail.get("revision") or 1), now)
                    cached_proposals: list[Any] = []
                    base_claims_map = baseline.get("claims") or {}
                    for raw_prop in (b_data.get("proposals") or []):
                        if isinstance(raw_prop, Mapping):
                            prop = dict(raw_prop)
                            pcid = str(prop.get("claim_id") or "")
                            if pcid and prop.get("base_version") is None and pcid in base_claims_map:
                                prop["base_version"] = int(base_claims_map[pcid].get("version") or 0)
                            cached_proposals.append(prop)
                        else:
                            cached_proposals.append(raw_prop)
                    batch["data"] = {
                        "verifications": list(b_data.get("verifications") or []),
                        "proposals": cached_proposals,
                    }
                    batch["snapshot"] = self._batch_snapshot(
                        scope, batch, context, baseline, batch.get("data"))
                    batch["done"] = True
                b_index += 1
                detail["stage_b_batches"] = b_batches
                detail["stage_b_index"] = b_index
                verified = 0
                for done_batch in b_batches:
                    if not done_batch.get("done"):
                        continue
                    for verification in (done_batch.get("data") or {}).get("verifications") or []:
                        if (isinstance(verification, Mapping)
                                and self._verification_outcome(verification) == "confirmed"):
                            verified += 1
                detail["stage_b_verified"] = verified
                detail["stage_b_remaining"] = max(0, len(context_claims) - verified)
                detail["model_calls_total"] = base_models + runtime["models"]
                detail["tool_calls_total"] = base_tools + runtime["tools"]
                self._save_checkpoint(run_id, detail, runtime)
            stale_batches = []
            for batch in b_batches:
                if batch.get("done") and not self._batch_snapshot_valid(
                        scope, batch.get("snapshot"), check_claims_and_files=False):
                    batch["done"] = False
                    batch["data"] = None
                    batch["snapshot"] = None
                    stale_batches.append(batch.get("claim_ids") or [])
            if stale_batches:
                detail["stage_b_batches"] = b_batches
                pending_indexes = [i for i, b in enumerate(b_batches) if not b.get("done")]
                detail["stage_b_index"] = min(pending_indexes) if pending_indexes else len(b_batches)
                detail["stage_b_verified"] = 0
                detail["model_calls_total"] = base_models + runtime["models"]
                detail["tool_calls_total"] = base_tools + runtime["tools"]
                self._save_checkpoint(
                    run_id, detail, runtime, status="partial",
                    error="stage B evidence or documents changed; resume to rerun invalidated batches")
                return self.store.dream_run_get(run_id)
            merged: dict[str, list[Any]] = {"verifications": [], "proposals": []}
            for batch in b_batches:
                data = batch.get("data") or {}
                for key in ("verifications", "proposals"):
                    value = data.get(key)
                    if isinstance(value, list):
                        merged[key].extend(value)
            b_data = merged
            self._check_cancel(run_id)
            revision = int(detail.get("revision") or 1)
            with self.base._locked_front():
                validated = self._validate_stage_b(b_data, scope, allowed_ids, baseline, revision, now)
                # Re-check baseline immediately before committing metadata.
                applied_verifications: list[dict[str, Any]] = []
                with self.store.dream_transaction():
                    for verification in validated["verifications"]:
                        cid = verification["claim_id"]
                        claim = self.store.dream_claim_get(cid)
                        if claim is None:
                            continue
                        if verification.get("status") != "confirmed":
                            applied_verifications.append({**verification, "applied": False})
                            continue
                        file_key = f"{verification['scope']}|{verification['file']}"
                        try:
                            raw_now = self.base._read_raw(verification["scope"], verification["file"])
                        except Exception:  # noqa: BLE001
                            raw_now = None
                        if (claim["status"] != "pending" or int(claim["version"]) != int(verification["base_version"])
                                or raw_now is None or _sha(raw_now) != baseline["files"].get(file_key)
                                or baseline["claims"].get(cid, {}).get("evidence_fp")
                                != _evidence_fp(self._current_claim_evidence(scope, claim))
                                or baseline["claims"].get(cid, {}).get("evidence_content_fp")
                                != self._evidence_content_fp(
                                    self._current_claim_evidence(scope, claim))
                                or self.store.dream_claim_get(cid) is None):
                            validated["conflicts"].append({
                                "claim_id": cid, "base_version": int(verification["base_version"]),
                                "current_version": int(claim["version"]),
                                "latest_diff": self._latest_diff("", str(claim.get("text") or "")),
                                "reason": "claim or document changed before commit",
                            })
                            continue
                        new_version = int(claim["version"]) + 1
                        self.store.dream_claim_update(
                            cid, status="deep_verified", version=new_version,
                            confirmed_ts=now, updated_ts=now, last_run_id=run_id)
                        old_version = int(claim["version"])
                        relations = self.base._version_evidence_relations(cid, old_version)
                        for eid in verification.get("event_ids") or []:
                            relations.setdefault(int(eid), "support")
                        self.store.dream_version_add(
                            cid, new_version, str(claim["text"]), "deep_verified",
                            created_ts=now, run_id=run_id,
                            reason=str(verification.get("reason") or ""),
                            base_version=old_version,
                            evidence=_relations_evidence(relations),
                        )
                        self.store.dream_evidence_sync(cid, new_version, relations)
                        self.store.dream_change_add(
                            idempotency_key=f"deep-verify:{run_id}:{cid}:{verification['base_version']}:{revision}",
                            claim_id=cid, run_id=run_id, operation="deep_verify", status="applied",
                            target_version=int(verification["base_version"]),
                            evidence_ids=verification.get("event_ids") or [],
                            reason=str(verification.get("reason") or ""),
                            payload={"run_id": run_id, "revision": revision,
                                     "scope": verification["scope"], "file": verification["file"]},
                            created_ts=now,
                        )
                        applied_verifications.append({**verification, "status": "applied"})
                    self._ensure_candidate_claims(validated["proposals"], scope, now, run_id)
                    existing_closed = [p for p in (detail.get("proposals") or [])
                                       if p.get("status") != "open"]
                    detail["proposals"] = existing_closed + validated["proposals"]
                    detail["verifications"] = applied_verifications
                    detail["verification_conflicts"] = validated["conflicts"]
                    detail["conflicts"] = list(validated["conflicts"])
                    detail["suppressed"] = validated["suppressed"]
                    detail["candidates"] = [
                        p["claim_id"] for p in validated.get("candidates") or []
                        if p.get("claim_id")]
                    detail["verification_results"] = [
                        {
                            "claim_id": v.get("claim_id"), "status": v.get("status"),
                            "reason": v.get("reason"), "base_version": v.get("base_version"),
                        }
                        for v in applied_verifications if v.get("status") != "applied"
                    ]
                    detail["stage_b_done"] = True
                    detail["stage"] = "done"
                    done_ts = _now(now)
                    detail["finished_ts"] = done_ts
                    detail["model_calls_total"] = base_models + runtime["models"]
                    detail["tool_calls_total"] = base_tools + runtime["tools"]
                    self._save_checkpoint(run_id, detail, runtime, status="ok", finished_ts=done_ts)
            return self.store.dream_run_get(run_id)
        except _Cancelled:
            detail["cancelled"] = True
            detail["cancel_requested"] = True
            detail["model_calls_total"] = base_models + runtime["models"]
            detail["tool_calls_total"] = base_tools + runtime["tools"]
            status = "ok" if detail.get("stage_b_done") else "partial"
            if status == "ok":
                detail["stage"] = "done"
                detail["finished_ts"] = now
            self._save_checkpoint(run_id, detail, runtime, status=status,
                                  finished_ts=now if status == "ok" else None)
            return self.store.dream_run_get(run_id)
        except _BudgetExceeded as exc:
            detail["model_calls_total"] = base_models + runtime["models"]
            detail["tool_calls_total"] = base_tools + runtime["tools"]
            detail["budget_exhausted"] = str(exc)
            self._save_checkpoint(run_id, detail, runtime, status="partial", error=str(exc))
            return self.store.dream_run_get(run_id)
        except (DreamValidationError, DreamingError, DreamingLLMError, FrontConflict,
                TimeoutError, Exception) as exc:  # noqa: BLE001 - failures never advance baseline
            detail["model_calls_total"] = base_models + runtime["models"]
            detail["tool_calls_total"] = base_tools + runtime["tools"]
            message = str(exc) if isinstance(exc, (DreamingError, FrontConflict, TimeoutError)) else f"{type(exc).__name__}: {exc}"
            self._save_checkpoint(run_id, detail, runtime, status="error",
                                  finished_ts=now, error=message)
            return self.store.dream_run_get(run_id)

    # ----------------------------------------------------------- run control

    def resume_run(self, run_id: int, *, now: Optional[float] = None,
                   body: Optional[Mapping[str, Any]] = None) -> dict[str, Any]:
        with self._lock:
            run = self.store.dream_run_get(run_id)
            if run is None:
                raise DreamValidationError("run not found")
            if run.get("kind") != "deep":
                raise DreamValidationError("run is not a deep run")
            if run.get("status") == "running" and run_id in self._active:
                raise DreamConflictError("run is already running")
            if run.get("status") == "ok" and (run.get("detail") or {}).get("stage_b_done"):
                return run
            detail = dict(run.get("detail") or {})
            if detail.get("stage_b_done"):
                detail["stage"] = "done"
                detail["finished_ts"] = _now(now)
                detail["cancel_requested"] = False
                detail["cancelled"] = False
                self._save_checkpoint(run_id, detail, {}, status="ok",
                                      finished_ts=float(detail["finished_ts"]))
                return self.store.dream_run_get(run_id)
            if isinstance(body, Mapping):
                scope = dict(detail.get("scope") or {})
                raw_budget = body.get("budget") if isinstance(body.get("budget"), Mapping) else {}
                raw_llm = body.get("llm") if isinstance(body.get("llm"), Mapping) else {}
                if body.get("llm") is not None and not isinstance(body.get("llm"), Mapping):
                    raise DreamValidationError("llm must be an object")
                selection_keys = {"provider_id", "provider", "model", "reasoning_effort",
                                  "effort", "llm"}
                if any(key in body for key in selection_keys):
                    provider_id = str(body.get(
                        "provider_id", body.get("provider", raw_llm.get(
                            "provider_id", scope.get("provider_id", "")))) or "").strip()
                    model = str(body.get(
                        "model", raw_llm.get("model", scope.get("model", ""))) or "").strip()
                    if "reasoning_effort" in body:
                        raw_effort = body.get("reasoning_effort")
                    elif "effort" in body:
                        raw_effort = body.get("effort")
                    elif "reasoning_effort" in raw_llm:
                        raw_effort = raw_llm.get("reasoning_effort")
                    elif "effort" in raw_llm:
                        raw_effort = raw_llm.get("effort")
                    else:
                        raw_effort = scope.get("reasoning_effort")
                    effort = None if raw_effort is None else (str(raw_effort).strip() or None)
                    try:
                        selected = resolve_deep_run_llm(
                            self.policy, provider_id=provider_id, model=model,
                            reasoning_effort=effort,
                        )
                    except ValueError as exc:
                        raise DreamValidationError(str(exc)) from exc
                    scope.update({
                        "provider_id": selected.provider_id,
                        "model": selected.model,
                        "reasoning_effort": selected.reasoning_effort,
                        "protocol": selected.protocol,
                    })
                for key, minimum in (("max_model_calls", 1), ("max_tool_calls", 0),
                                     ("context_tokens", 512), ("max_output_tokens", 64)):
                    if key in body or key in raw_budget:
                        new_value = _int_value(
                            body.get(key, raw_budget.get(key)), key, minimum=minimum)
                        scope[key] = new_value
                context_tokens = int(scope.get("context_tokens") or 0)
                max_output = int(scope.get("max_output_tokens") or 0)
                if context_tokens < 512:
                    raise DreamValidationError("context_tokens must be >= 512")
                if max_output < 64 or max_output >= context_tokens:
                    raise DreamValidationError(
                        "max_output_tokens must be >= 64 and smaller than context_tokens")
                detail["scope"] = scope
            scope = dict(detail.get("scope") or {})
            if not self._client_available(scope):
                raise DreamValidationError("dreaming.llm is not configured")
            detail["cancel_requested"] = False
            detail["cancelled"] = False
            detail.pop("budget_exhausted", None)
            self.store.dream_run_update(run_id, status="running", error="", detail=detail)
        return self._execute(run_id)

    def cancel_run(self, run_id: int) -> dict[str, Any]:
        with self._lock:
            run = self.store.dream_run_get(run_id)
            if run is None:
                raise DreamValidationError("run not found")
            if run.get("status") not in ("running", "partial", "error"):
                return run
            if run.get("status") == "running":
                if run_id in self._active:
                    self._cancel.add(run_id)
                    # Preserve any concurrent checkpoint fields by merging on top of latest.
                    latest = self.store.dream_run_get(run_id) or run
                    current_detail = dict(latest.get("detail") or {})
                    current_detail["cancel_requested"] = True
                    self.store.dream_run_update(run_id, detail=current_detail)
                else:
                    detail = dict(run.get("detail") or {})
                    detail["cancel_requested"] = True
                    detail["cancelled"] = True
                    self.store.dream_run_update(
                        run_id, status="error", error="cancelled",
                        finished_ts=_now(), detail=detail,
                    )
                return self.store.dream_run_get(run_id)
            detail = dict(run.get("detail") or {})
            detail["cancel_requested"] = True
            detail["cancelled"] = True
            self.store.dream_run_update(run_id, detail=detail)
            return self.store.dream_run_get(run_id)

    # ---------------------------------------------------------------- followup

    def _followup_messages(self, scope: Mapping[str, Any], context: Mapping[str, Any],
                           question: str, prior_open: list[dict[str, Any]]) -> list[dict[str, Any]]:
        claims = list(context.get("claims") or [])
        findings = list(context.get("findings") or [])
        proposal_ids = {str(p.get("claim_id") or "") for p in prior_open}
        words = [w for w in re.findall(r"[A-Za-z0-9_]{3,}", question.lower()) if len(w) >= 3]

        def rank(item: Mapping[str, Any]) -> tuple[int, int]:
            cid = str(item.get("claim_id") or item.get("id") or "")
            text = str(item.get("text") or item.get("statement") or "").lower()
            score = 0
            if cid in proposal_ids:
                score += 100
            if any(word in text for word in words):
                score += 10
            cjk = [ch for ch in question if "\u4e00" <= ch <= "\u9fff"]
            if cjk and any(ch in text for ch in cjk):
                score += 1
            if str(item.get("status") or "") == "pending":
                score += 2
            return (-score, claims.index(item) if item in claims else 0)

        ranked_claims = sorted(claims, key=rank)[:8]
        ranked_findings = sorted(findings, key=rank)[:8]

        def compact_claim(claim: Mapping[str, Any]) -> dict[str, Any]:
            out = {key: claim.get(key) for key in (
                "claim_id", "file", "section", "text", "status", "version",
                "evidence", "modifiable", "last_confirmed")}
            events = []
            for ev in (claim.get("evidence_events") or [])[:3]:
                if isinstance(ev, Mapping):
                    events.append({
                        "id": ev.get("id"), "ts": ev.get("ts"),
                        "project": ev.get("project"), "kind": ev.get("kind"),
                        "text": str(ev.get("text") or "")[:300],
                    })
            out["evidence_events"] = events
            return out

        compact: dict[str, Any] = {
            "prior_proposals": list(prior_open)[-8:],
            "findings": ranked_findings,
            "open_questions": list(context.get("open_questions") or [])[:10],
            "claims_index": [
                {"claim_id": c.get("claim_id"), "file": c.get("file"),
                 "section": c.get("section"), "status": c.get("status")}
                for c in claims[:100]
            ],
            "claims": [compact_claim(c) for c in ranked_claims],
        }
        include_proj = bool(scope.get("project") == "*" or scope.get("cross_project_read"))
        limit = int(scope["context_tokens"])
        while True:
            flines: list[str] = [
                "Answer the follow-up using the isolated run workspace and return JSON proposals. Use read-only tools for more detail if needed.",
                "",
                "## Scope",
                *_fmt_scope_lines(scope, include_modifiable=True),
                "",
                "## Follow-up Question",
                question,
            ]
            custom = str(context.get("custom_prompt") or "").strip()
            if custom:
                flines.extend(["", "## Custom Instructions", custom])
            if compact["prior_proposals"]:
                flines.extend(["", "## Open Proposals"])
                for p in compact["prior_proposals"]:
                    cid = str(p.get("claim_id") or "")
                    op = str(p.get("operation") or "")
                    target = f"{p.get('file')}/{p.get('section')}"
                    text = str(p.get("new_text") or "").strip().replace("\n", " ")
                    reason = str(p.get("reason") or "").strip().replace("\n", " ")
                    flines.append(f"- [{cid} | {op} | {target}] {text}" + (f" (reason: {reason})" if reason else ""))
            if compact["findings"]:
                flines.extend(["", "## Stage A Findings"])
                for f in compact["findings"]:
                    if isinstance(f, Mapping):
                        flines.append(_fmt_finding_md(f))
            if compact["open_questions"]:
                flines.extend(["", "## Stage A Open Questions"])
                for oq in compact["open_questions"]:
                    flines.append(f"- {str(oq).strip()}")
            flines.extend([
                "",
                f"## Claims ({len(compact['claims'])}/{len(claims)} shown; use read_project/list_claims/read_evidence for more)",
            ])
            for c in compact["claims"]:
                flines.append(f"- {c.get('file')}/{c.get('section')} " + _fmt_claim_md(c)[2:])
                for ev in c.get("evidence_events") or []:
                    if isinstance(ev, Mapping):
                        flines.append("  " + _fmt_event_md(ev, include_project=include_proj))
            if compact["claims_index"]:
                idx_s = ", ".join(
                    f"{x.get('claim_id')}({x.get('file')}/{x.get('section')},{x.get('status')})"
                    for x in compact["claims_index"]
                )
                flines.extend(["", "## Claims Index", idx_s])
            messages = [
                {"role": "system", "content": FOLLOWUP_SYSTEM},
                {"role": "user", "content": "\n".join(flines)},
            ]
            if self._request_tokens(messages, _READ_TOOLS,
                                    int(scope["max_output_tokens"])) <= limit:
                return messages
            if compact.get("claims"):
                compact["claims"] = compact["claims"][:-1]
            elif compact.get("prior_proposals"):
                compact["prior_proposals"] = compact["prior_proposals"][:-1]
            elif compact.get("findings"):
                compact["findings"] = compact["findings"][:-1]
            elif compact.get("claims_index"):
                compact["claims_index"] = compact["claims_index"][:max(0, len(compact["claims_index"]) // 2)]
            elif compact.get("open_questions"):
                compact["open_questions"] = compact["open_questions"][:-1]
            else:
                raise DreamConflictError("dreaming context budget exceeded")

    def followup(self, run_id: int, body: Mapping[str, Any]) -> dict[str, Any]:
        if not isinstance(body, Mapping):
            raise DreamValidationError("request body must be an object")
        question = str(body.get("question") or body.get("prompt") or body.get("message") or "").strip()
        if not question:
            raise DreamValidationError("question is required")
        if len(question) > 4000:
            raise DreamValidationError("question is too long")
        with self._lock:
            run = self.store.dream_run_get(run_id)
            if run is None:
                raise DreamValidationError("run not found")
            if run.get("kind") != "deep":
                raise DreamValidationError("run is not a deep run")
            if run.get("status") != "ok":
                raise DreamConflictError("run must complete before follow-up")
            detail = dict(run.get("detail") or {})
            scope = dict(detail.get("scope") or {})
            conversation = detail.get("conversation")
            if not isinstance(conversation, list):
                conversation = []
                detail["conversation"] = conversation
            if not self._client_available(scope):
                raise DreamValidationError("dreaming.llm is not configured")
            old_revision = int(detail.get("revision") or 1)
            new_revision = old_revision + 1
            prior_open = [dict(p) for p in (detail.get("proposals") or [])
                          if p.get("status") == "open"]
            # Reconcile metadata only; follow-up never writes documents.
            with self.base._locked_front():
                for reconcile_scope in self._doc_scopes(scope):
                    self.base.reconcile(reconcile_scope, _now(), run_id)
                context, baseline = self._build_stage_context(
                    scope, detail, question=question, prior_proposals=prior_open,
                )
            messages = self._followup_messages(scope, context, question, prior_open)
            runtime = {"models": 0, "tools": 0}
            state = self.core.new_recall_state()
            allowed_ids = {
                int(x) for x in (detail.get("event_ids") or [])
                if self._event_readable(scope, int(x))
            }
            try:
                data = self._complete(run_id, scope, messages, _READ_TOOLS, state, runtime,
                                      allowed_ids, transcript=conversation)
            except _BudgetExceeded as exc:
                raise DreamConflictError(str(exc)) from exc
            except _Cancelled as exc:
                raise DreamConflictError("follow-up was cancelled") from exc
            except DreamConflictError:
                raise
            except DreamingError as exc:
                raise DreamConflictError(str(exc)) from exc
            with self.base._locked_front():
                validated = self._validate_stage_b(data, scope, allowed_ids, baseline,
                                                   new_revision, _now())
                # New proposals take precedence over carried prior proposals for the same claim.
                new_by_claim = {p["claim_id"]: p for p in validated["proposals"]}
                carried: list[dict[str, Any]] = []
                for prior in prior_open:
                    cid = str(prior.get("claim_id") or "")
                    if cid in new_by_claim:
                        continue
                    base_claim = baseline["claims"].get(cid)
                    if base_claim is None:
                        continue
                    file_key = f"{base_claim['scope']}|{base_claim['file']}"
                    file_fp = baseline["files"].get(file_key)
                    if file_fp is None:
                        continue
                    if str(prior.get("base_fp") or "") != str(file_fp):
                        continue
                    if prior.get("operation") == "add":
                        claim = self.store.dream_claim_get(cid)
                        if (claim is None or claim["status"] != "candidate"
                                or claim["text"] != prior.get("new_text")):
                            continue
                        carried.append({**prior, "revision": new_revision,
                                        "base_fp": file_fp,
                                        "base_raw": str(baseline["documents"].get(file_key, "")),
                                        "base_version": int(claim["version"]),
                                        "status": "open", "new_claim": False,
                                        "created_ts": _now(),
                                        "id": f"p{run_id}_{new_revision}_{cid}"})
                        continue
                    claim = self.store.dream_claim_get(cid)
                    if (claim is None or claim["status"] not in ACTIVE_STATUSES
                            or int(claim["version"]) != int(base_claim["version"])
                            or str(claim["text"]) != str(prior.get("old_text") or "")):
                        continue
                    carried.append({**prior, "revision": new_revision,
                                    "base_fp": file_fp,
                                    "base_raw": str(baseline["documents"].get(file_key, "")),
                                    "base_version": int(claim["version"]),
                                    "status": "open", "new_claim": False,
                                    "created_ts": _now(),
                                    "id": f"p{run_id}_{new_revision}_{cid}"})
                fresh = list(new_by_claim.values())
                for proposal in fresh:
                    proposal["id"] = f"p{run_id}_{new_revision}_{proposal['claim_id']}"
                self._ensure_candidate_claims(fresh + carried, scope, _now(), run_id)
                for prior in prior_open:
                    prior["status"] = "superseded"
                # Update closed/history list: mark old open proposals superseded.
                closed = []
                prior_ids = {(p.get("claim_id"), p.get("revision")) for p in prior_open}
                for p in detail.get("proposals") or []:
                    if p.get("status") == "open" and (p.get("claim_id"), p.get("revision")) in prior_ids:
                        closed.append({**p, "status": "superseded"})
                    else:
                        closed.append(p)
                detail["proposals"] = closed + carried + fresh
                detail["revision"] = new_revision
                detail["verification_conflicts"] = validated["conflicts"]
                detail["conflicts"] = validated["conflicts"]
                detail["suppressed"] = validated["suppressed"]
                detail["followups"] = list(detail.get("followups") or []) + [{
                    "question": question, "ts": _now(), "revision": new_revision,
                    "proposals": [p["claim_id"] for p in carried + fresh],
                    "suppressed": validated["suppressed"],
                    "conflicts": validated["conflicts"],
                    "answer": str(data.get("answer") or ""),
                }]
                detail["model_calls_total"] = int(detail.get("model_calls_total", 0) or 0) + runtime["models"]
                detail["tool_calls_total"] = int(detail.get("tool_calls_total", 0) or 0) + runtime["tools"]
                detail["conversation"] = conversation
                self._save_checkpoint(run_id, detail, runtime)
            return self.store.dream_run_get(run_id)

    def revise_claim(self, claim_id: str, body: Mapping[str, Any], *,
                     now: Optional[float] = None) -> dict[str, Any]:
        """Revise one pending claim through the run's follow-up history."""
        if not isinstance(body, Mapping):
            raise DreamValidationError("request body must be an object")
        question = str(body.get("question") or "").strip()
        if not question:
            raise DreamValidationError("question is required")
        if len(question) > 4000:
            raise DreamValidationError("question is too long")
        now = float(now if now is not None else _now())
        claim = self.store.dream_claim_get(claim_id)
        if claim is None:
            raise KeyError(claim_id)
        version = body.get("version")
        if version is not None:
            if isinstance(version, bool) or not isinstance(version, int):
                raise DreamValidationError("version must be an integer")
            if int(version) != int(claim["version"]):
                raise DreamConflictError("claim version is stale",
                                         details={"version": int(claim["version"])})
        if claim["status"] not in ("pending", "candidate", "proposed"):
            raise DreamValidationError(f"claim status {claim['status']!r} cannot be revised")
        run_id = claim.get("last_run_id")
        run = self.store.dream_run_get(int(run_id)) if run_id is not None else None
        if run is None or run.get("kind") != "deep":
            # A pending claim created by incremental dreaming may also be the target
            # of an open proposal from a completed deep run; keep using the run's
            # follow-up history in that case instead of falling back to a stateless
            # incremental revision.
            for candidate in self.store.dream_runs(limit=100):
                if candidate.get("kind") != "deep" or candidate.get("status") != "ok":
                    continue
                proposals_open = (candidate.get("detail") or {}).get("proposals") or []
                if any(str(p.get("claim_id") or "") == claim_id
                       and p.get("status") == "open" for p in proposals_open):
                    run, run_id = candidate, candidate["id"]
                    break
        if run is None or run.get("kind") != "deep":
            return self.base.revise_claim(claim_id, body, now=now)
        if run.get("status") != "ok":
            raise DreamConflictError("run must complete before follow-up")
        scope = dict((run.get("detail") or {}).get("scope") or {})
        if not self._client_available(scope):
            raise DreamingLLMError("dreaming model is not configured")
        focused = (
            f"请修订待审记忆 {claim_id}（文件 {claim['file']}，章节 {claim['section']}）。\n"
            f"当前文本：{claim['text']}\n用户意见：{question}\n"
            "只针对这条待审记忆给出修订提案，尽量复用原 claim 与证据；"
            "若需改动文本，请返回对应的 add/modify 提案，new_text 为修订后的完整文本，"
            "不要改动其他待审记忆。"
        )
        try:
            updated_run = self.followup(int(run_id), {"question": focused})
        except DreamingLLMError:
            raise
        detail = dict((updated_run or {}).get("detail") or self.store.dream_run_get(int(run_id)).get("detail") or {})
        conversation = _conversation_entries(detail.get("conversation"))
        revision = int(detail.get("revision") or 0)
        proposals = list(detail.get("proposals") or [])
        target = None
        for proposal in reversed(proposals):
            if (proposal.get("status") == "open"
                    and int(proposal.get("revision") or 0) == revision
                    and str(proposal.get("claim_id") or "") == claim_id):
                target = proposal
                break
        if target is None:
            matches = [p for p in proposals
                       if p.get("status") == "open"
                       and int(p.get("revision") or 0) == revision
                       and p.get("operation") == "add"
                       and str(p.get("scope") or "") == str(claim["scope"])
                       and str(p.get("file") or "") == str(claim["file"])
                       and str(p.get("section") or "") == str(claim["section"])]
            if matches:
                target = dict(matches[-1])
                old_cid = str(target.get("claim_id") or "")
                if old_cid and old_cid != claim_id:
                    target["claim_id"] = claim_id
                    target["id"] = f"p{run_id}_{revision}_{claim_id}"
                    target["new_claim"] = False
                    target["base_version"] = 0
                    # Fold the fresh candidate into the existing claim id.
                    for idx, proposal in enumerate(proposals):
                        if (proposal.get("claim_id") == old_cid
                                and proposal.get("status") == "open"
                                and int(proposal.get("revision") or 0) == revision):
                            proposals[idx] = target
                            break
                    fresh = self.store.dream_claim_get(old_cid)
                    if fresh is not None and fresh["status"] == "candidate":
                        try:
                            self.base.reject_claim(
                                old_cid, version=int(fresh["version"]),
                                reason="superseded by in-place revision",
                            )
                        except (DreamConflictError, DreamValidationError):
                            pass
        updated = claim
        if target is not None:
            new_text = str(target.get("new_text") or "").strip()
            if new_text and new_text != str(claim["text"]):
                with self.base._lock:
                    updated = self.base._record_claim_revision(
                        claim, new_text, conversation=conversation, now=now,
                        reason=f"revised via deep follow-up: {question}"[:500],
                        run_id=int(run_id),
                    )
                if target.get("operation") == "modify":
                    target["base_version"] = int(updated["version"])
                    if str(claim.get("status") or "") in ACTIVE_STATUSES:
                        refreshed_raw = self.base._read_raw(str(updated["scope"]), str(updated["file"]))
                        refreshed_fp = _sha(refreshed_raw)
                        target["old_text"] = str(updated["text"])
                        target["base_fp"] = refreshed_fp
                        target["base_raw"] = refreshed_raw
                        for other in (detail.get("proposals") or []):
                            if (isinstance(other, dict)
                                    and str(other.get("status") or "") == "open"
                                    and str(other.get("scope") or "") == str(updated["scope"])
                                    and str(other.get("file") or "") == str(updated["file"])):
                                other["base_fp"] = refreshed_fp
                                other["base_raw"] = refreshed_raw
            else:
                with self.base._lock:
                    self.base._execute_intent(
                        kind="revise", scope=str(claim["scope"]), files=[],
                        plan={"type": "ops", "ops": [
                            {"op": "claim_update", "claim_id": claim_id,
                             "fields": {
                                 "conversation": json.dumps(conversation, ensure_ascii=False),
                                 "updated_ts": now}},
                        ]},
                        now=now, run_id=int(run_id), claim_id=claim_id,
                    )
                updated = self.store.dream_claim_get(claim_id) or claim
        else:
            with self.base._lock:
                self.base._execute_intent(
                    kind="revise", scope=str(claim["scope"]), files=[],
                    plan={"type": "ops", "ops": [
                        {"op": "claim_update", "claim_id": claim_id,
                         "fields": {
                             "conversation": json.dumps(conversation, ensure_ascii=False),
                             "updated_ts": now}},
                    ]},
                    now=now, run_id=int(run_id), claim_id=claim_id,
                )
            updated = self.store.dream_claim_get(claim_id) or claim
        detail["proposals"] = proposals
        self._save_checkpoint(int(run_id), detail, {"models": 0, "tools": 0})
        followups = detail.get("followups") or []
        reply = ""
        if followups:
            reply = str(followups[-1].get("answer") or "").strip()
        if not reply:
            reply = "已按意见修订" if target is not None else "模型未提出修改，已保留当前文本"
        return {
            "claim": updated,
            "conversation": conversation,
            "reply": reply,
            "run_id": int(run_id),
        }

    # ---------------------------------------------------------------- apply

    def apply(self, run_id: int, body: Mapping[str, Any]) -> dict[str, Any]:
        if not isinstance(body, Mapping):
            raise DreamValidationError("request body must be an object")
        key = str(body.get("idempotency_key") or "").strip()
        if not key:
            raise DreamValidationError("idempotency_key is required")
        if len(key) > 200:
            raise DreamValidationError("idempotency_key is too long")
        decisions_raw = body.get("decisions", body.get("blocks", body.get("actions")))
        if decisions_raw is None and body.get("selected") is not None:
            selected = body.get("selected")
            if not isinstance(selected, list):
                raise DreamValidationError("selected must be a list")
            decisions_raw = [{"claim_id": cid, "action": "accept"} for cid in selected]
        request_fp = hashlib.sha256(json.dumps({
            "revision": body.get("revision"),
            "decisions": decisions_raw,
        }, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")).hexdigest()
        with self._lock:
            recovered = self.base.recover_pending_intents()
            if any(item.get("status") == "conflict" for item in recovered):
                raise DreamConflictError(
                    "a pending dreaming write intent conflicts with external edits")
            run = self.store.dream_run_get(run_id)
            if run is None:
                raise DreamValidationError("run not found")
            if run.get("kind") != "deep":
                raise DreamValidationError("run is not a deep run")
            existing = self.store.dream_change_by_key(key)
            if existing is not None:
                if existing.get("operation") != "deep_apply" or int(existing.get("run_id") or 0) != int(run_id):
                    raise DreamConflictError("idempotency_key was already used by another operation")
                raw_payload = existing.get("payload")
                if isinstance(raw_payload, dict):
                    payload = raw_payload
                else:
                    try:
                        payload = json.loads(raw_payload or "{}")
                    except (TypeError, ValueError):
                        payload = {}
                if isinstance(payload, dict):
                    payload = dict(payload)
                    stored_fp = payload.pop("request_fp", None)
                    if stored_fp and stored_fp != request_fp:
                        raise DreamConflictError(
                            "idempotency_key was already used for a different request")
                    result = payload
                else:
                    result = {"ok": True}
                result["idempotent"] = True
                return result
            if run.get("status") != "ok" or not (run.get("detail") or {}).get("stage_b_done"):
                raise DreamConflictError("run is not ready to apply")
            detail = dict(run.get("detail") or {})
            scope = dict(detail.get("scope") or {})
            if "revision" not in body or body.get("revision") is None:
                raise DreamValidationError("revision is required")
            try:
                revision = int(body["revision"])
            except (TypeError, ValueError) as exc:
                raise DreamValidationError("revision must be an integer") from exc
            current_revision = int(detail.get("revision") or 1)
            if revision != current_revision:
                raise DreamConflictError("proposal revision is stale")
            if not isinstance(decisions_raw, list) or not decisions_raw:
                raise DreamValidationError("decisions must be a non-empty list")
            proposals = [p for p in (detail.get("proposals") or [])
                         if p.get("status") == "open" and int(p.get("revision") or 0) == revision]
            by_claim = {str(p["claim_id"]): p for p in proposals}
            normalized: list[dict[str, Any]] = []
            seen: set[str] = set()
            for raw in decisions_raw:
                if not isinstance(raw, Mapping):
                    raise DreamValidationError("each decision must be an object")
                cid = str(raw.get("claim_id") or "").strip()
                if not cid:
                    raise DreamValidationError("decision requires claim_id")
                if cid in seen:
                    raise DreamValidationError("duplicate decision for claim")
                seen.add(cid)
                proposal = by_claim.get(cid)
                if proposal is None:
                    raise DreamConflictError("proposal is not open in the current revision")
                action = str(raw.get("action") or raw.get("decision") or "").strip().lower()
                if action in ("accept", "apply", "confirm", "accept_edit", "edit_accept"):
                    action = "edit" if action in ("accept_edit", "edit_accept") or "text" in raw or "new_text" in raw else "accept"
                elif action in ("edit", "modify"):
                    action = "edit"
                elif action in ("reject", "dismiss", "decline"):
                    action = "reject"
                else:
                    raise DreamValidationError("action must be accept, edit, or reject")
                edit_text: Optional[str] = None
                if action == "edit":
                    raw_text = raw.get("text", raw.get("new_text"))
                    if raw_text is None:
                        raise DreamValidationError("edited roll requires text")
                    edit_text = _normalize_text(str(proposal["file"]), str(raw_text))
                    if not edit_text and proposal.get("operation") != "delete":
                        raise DreamValidationError("edited text cannot be empty")
                normalized.append({"claim_id": cid, "action": action, "text": edit_text,
                                   "proposal": proposal})

            # Baseline and claim-state validation before touching any file.
            files_needed: set[str] = set()
            file_info: dict[str, tuple[str, str]] = {}
            expected_fps: dict[str, set[str]] = {}
            for d in normalized:
                if d["action"] not in ("accept", "edit"):
                    continue
                p = d["proposal"]
                cited = list(p.get("support_ids") or []) + list(p.get("oppose_ids") or [])
                expected_content = p.get("evidence_content_fp")
                if (expected_content and expected_content
                        != self._evidence_content_fp(cited)):
                    raise DreamConflictError(
                        "evidence changed since proposal",
                        details={"conflict": "evidence_changed", "claim_id": p["claim_id"]},
                    )
                fk = f"{p['scope']}|{p['file']}"
                files_needed.add(fk)
                file_info[fk] = (str(p["scope"]), str(p["file"]))
                expected_fps.setdefault(fk, set()).add(str(p.get("base_fp") or ""))
            with self.base._locked_front():
                originals: dict[str, str] = {}
                for fk in files_needed:
                    scope_name, file_name = file_info[fk]
                    raw = self.base._read_raw(scope_name, file_name)
                    originals[fk] = raw
                    exp = expected_fps.get(fk) or set()
                    if not exp or _sha(raw) not in exp:
                        p = next(d["proposal"] for d in normalized
                                 if d["action"] in ("accept", "edit")
                                 and f"{d['proposal']['scope']}|{d['proposal']['file']}" == fk)
                        base_raw = p.get("base_raw")
                        if base_raw is None:
                            base_raw = str(p.get("old_text") or "")
                        latest = self._diff(file_name, str(base_raw), raw)
                        raise DreamConflictError(
                            "document baseline changed", latest_diff=latest,
                            details={"conflict": "document_baseline", "scope": scope_name,
                                     "file": file_name, "latest_diff": latest, "current_text": raw},
                        )
                for decision in normalized:
                    proposal = decision["proposal"]
                    if decision["action"] == "reject":
                        continue
                    cid = str(proposal["claim_id"])
                    claim = self.store.dream_claim_get(cid)
                    if proposal.get("operation") == "add":
                        if claim is None or claim["status"] != "candidate":
                            raise DreamConflictError("add proposal target changed")
                        continue
                    if claim is None or claim["status"] not in ACTIVE_STATUSES:
                        raise DreamConflictError("proposal target is no longer active")
                    if (int(claim["version"]) != int(proposal["base_version"])
                            or str(claim["text"]) != str(proposal.get("old_text") or "")):
                        latest = self._latest_diff(str(proposal.get("old_text") or ""),
                                                   str(claim.get("text") or ""))
                        raise DreamConflictError(
                            "claim changed since proposal baseline", latest_diff=latest,
                            details={"conflict": "claim_baseline", "claim_id": cid,
                                     "latest_diff": latest, "current_text": str(claim.get("text") or "")},
                        )
                decision_cids = {d["claim_id"] for d in normalized
                                 if d["action"] in ("accept", "edit")}
                for decision in normalized:
                    if decision["action"] == "reject":
                        continue
                    proposal = decision["proposal"]
                    for mid in proposal.get("merge_claim_ids") or []:
                        mid = str(mid)
                        if mid in decision_cids:
                            raise DreamValidationError("merge source cannot also be edited in the same batch")
                        other = self.store.dream_claim_get(mid)
                        if other is None or other["status"] not in ACTIVE_STATUSES:
                            raise DreamConflictError("merge source is no longer active")
                        if (str(other["scope"]) != str(proposal["scope"])
                                or str(other["file"]) != str(proposal["file"])):
                            raise DreamConflictError("merge source moved out of target document")
                # Apply accepted/edited proposals to in-memory copies of the files.
                claim_before: dict[str, dict[str, Any]] = {}
                for decision in normalized:
                    if decision["action"] == "reject":
                        continue
                    proposal = decision["proposal"]
                    cids = [str(proposal["claim_id"])]
                    if proposal.get("proposal_type") == "merge" and decision["action"] == "accept":
                        cids.extend(str(mid) for mid in (proposal.get("merge_claim_ids") or []))
                    for cid in cids:
                        if cid in claim_before:
                            continue
                        row = self.store.dream_claim_get(cid)
                        if row is not None:
                            claim_before[cid] = {
                                "text": str(row.get("text") or ""),
                                "status": str(row.get("status") or ""),
                                "version": int(row.get("version") or 0),
                                "confirmed_ts": row.get("confirmed_ts"),
                                "detached_ts": row.get("detached_ts"),
                            }
                working = dict(originals)
                for decision in normalized:
                    if decision["action"] == "reject":
                        continue
                    proposal = decision["proposal"]
                    fk = f"{proposal['scope']}|{proposal['file']}"
                    file = str(proposal["file"])
                    section = str(proposal["section"])
                    if proposal["operation"] == "add":
                        new_text = decision["text"] if decision["action"] == "edit" else str(proposal["new_text"])
                        working[fk] = _add_item_line(working[fk], file, section, new_text)
                    else:
                        old_text = str(proposal.get("old_text") or "")
                        new_text = (decision["text"] if decision["action"] == "edit"
                                    else str(proposal["new_text"]))
                        if new_text == "":
                            working[fk] = _remove_item_line(working[fk], file, section, old_text)
                        else:
                            working[fk] = _replace_item_line(working[fk], file, section, old_text, new_text)
                        if proposal.get("proposal_type") == "merge" and decision["action"] == "accept":
                            for mid in proposal.get("merge_claim_ids") or []:
                                other = self.store.dream_claim_get(str(mid))
                                if other is None:
                                    continue
                                other_file = str(other["file"])
                                other_section = str(other["section"])
                                other_fk = f"{other['scope']}|{other_file}"
                                if other_fk not in working:
                                    working[other_fk] = self.base._read_raw(
                                        str(other["scope"]), other_file)
                                    originals.setdefault(other_fk, working[other_fk])
                                    file_info[other_fk] = (str(other["scope"]), other_file)
                                working[other_fk] = _remove_item_line(
                                    working[other_fk], other_file, other_section,
                                    str(other["text"]))
                for fk, new_raw in working.items():
                    scope_name, file_name = file_info[fk]
                    self.base._validate_raw(scope_name, file_name, new_raw)
                now = _now()
                applied_ids: list[str] = []
                rejected_ids: list[str] = []
                results: list[dict[str, Any]] = []
                ops: list[dict[str, Any]] = []

                def add_change(**kwargs: Any) -> None:
                    ops.append({"op": "change_add", "args": kwargs})

                def add_evidence(cid: str, version: int, ids: list[int], relation: str) -> None:
                    for eid in ids:
                        ops.append({"op": "evidence_add", "args": {
                            "claim_id": cid, "claim_version": version, "event_id": int(eid),
                            "run_id": run_id, "ts": now, "relation": relation}})

                for decision in normalized:
                    proposal = decision["proposal"]
                    cid = str(proposal["claim_id"])
                    file = str(proposal["file"])
                    section = str(proposal["section"])
                    file_key = f"{proposal['scope']}|{file}"
                    new_fp = _sha(working.get(file_key, originals.get(file_key, "")))
                    support = list(proposal.get("support_ids") or [])
                    oppose = list(proposal.get("oppose_ids") or [])
                    evidence_fp = _evidence_fp(support + oppose)
                    proposal_record = {
                        "revision": revision, "old_sha": _sha(str(proposal.get("old_text") or "")),
                        "new_text_sha": _sha(str(proposal.get("new_text") or "")),
                        "old_text": str(proposal.get("old_text") or ""),
                        "new_text": str(proposal.get("new_text") or ""),
                        "file": file, "section": section, "scope": proposal["scope"],
                        "support_ids": support, "oppose_ids": oppose,
                        "evidence_fp": evidence_fp,
                    }
                    if decision["action"] == "reject":
                        rejected_ids.append(cid)
                        if proposal.get("operation") == "add":
                            rejected_claim = self.store.dream_claim_get(cid)
                            if rejected_claim is not None and rejected_claim["status"] == "candidate":
                                ops.append({"op": "claim_update", "claim_id": cid, "fields": {
                                    "status": "detached", "detached_ts": now,
                                    "updated_ts": now}})
                        add_change(
                            idempotency_key=f"{key}:reject:{cid}",
                            claim_id=cid, run_id=run_id, operation="deep_proposal",
                            status="rejected", target_version=int(proposal.get("base_version") or 0),
                            evidence_ids=support + oppose,
                            reason=str(proposal.get("reason") or ""),
                            payload=proposal_record, created_ts=now,
                        )
                        results.append({"claim_id": cid, "status": "rejected"})
                        continue
                    applied_ids.append(cid)
                    reason = str(proposal.get("reason") or "")
                    if proposal["operation"] == "add":
                        claim = self.store.dream_claim_get(cid)
                        new_text = (decision["text"] if decision["action"] == "edit"
                                    else str(proposal["new_text"]))
                        if claim is None:
                            scope_name = str(proposal["scope"])
                            ops.append({"op": "claim_insert", "fields": {
                                "id": cid, "scope": scope_name,
                                "project": None if scope_name == "*" else scope_name,
                                "file": file, "section": section, "text": new_text,
                                "text_sha": _sha(new_text), "status": "human_confirmed",
                                "version": 1, "created_ts": now, "updated_ts": now,
                                "confirmed_ts": now, "detached_ts": None,
                                "last_run_id": run_id, "source": "deep_proposal",
                            }})
                            prop_relations = {int(eid): "support" for eid in support}
                            prop_relations.update({int(eid): "oppose" for eid in oppose})
                            ops.append({"op": "version_add", "args": {
                                "claim_id": cid, "version": 1, "text": new_text,
                                "status": "human_confirmed", "created_ts": now,
                                "run_id": run_id, "reason": reason, "base_version": None,
                                "evidence": _relations_evidence(prop_relations)}})
                            add_evidence(cid, 1, support, "support")
                            add_evidence(cid, 1, oppose, "oppose")
                        else:
                            old_version = int(claim["version"])
                            new_version = old_version + 1
                            ops.append({"op": "claim_update", "claim_id": cid, "fields": {
                                "text": new_text, "text_sha": _sha(new_text),
                                "status": "human_confirmed", "version": new_version,
                                "updated_ts": now, "confirmed_ts": now, "last_run_id": run_id,
                            }})
                            relations = {int(eid): "support" for eid in support}
                            relations.update({int(eid): "oppose" for eid in oppose})
                            ops.append({"op": "version_add", "args": {
                                "claim_id": cid, "version": new_version, "text": new_text,
                                "status": "human_confirmed", "created_ts": now,
                                "run_id": run_id, "reason": reason,
                                "base_version": old_version,
                                "evidence": _relations_evidence(relations)}})
                            ops.append({"op": "evidence_sync", "claim_id": cid,
                                        "version": new_version, "relations": relations})
                    else:
                        claim = self.store.dream_claim_get(cid)
                        old_version = int(claim["version"])
                        new_version = old_version + 1
                        new_text = (decision["text"] if decision["action"] == "edit"
                                    else str(proposal["new_text"]))
                        prop_relations = {int(eid): "support" for eid in support}
                        prop_relations.update({int(eid): "oppose" for eid in oppose})
                        if new_text == "":
                            ops.append({"op": "claim_update", "claim_id": cid, "fields": {
                                "text": "", "text_sha": _sha(""), "status": "detached",
                                "version": new_version, "updated_ts": now, "detached_ts": now,
                                "last_run_id": run_id,
                            }})
                            ops.append({"op": "version_add", "args": {
                                "claim_id": cid, "version": new_version, "text": "",
                                "status": "detached", "created_ts": now,
                                "run_id": run_id, "reason": reason,
                                "base_version": old_version,
                                "evidence": _relations_evidence(prop_relations)}})
                        else:
                            ops.append({"op": "claim_update", "claim_id": cid, "fields": {
                                "text": new_text, "text_sha": _sha(new_text),
                                "status": "human_confirmed", "version": new_version,
                                "updated_ts": now, "confirmed_ts": now, "last_run_id": run_id,
                            }})
                            ops.append({"op": "version_add", "args": {
                                "claim_id": cid, "version": new_version, "text": new_text,
                                "status": "human_confirmed", "created_ts": now,
                                "run_id": run_id, "reason": reason,
                                "base_version": old_version,
                                "evidence": _relations_evidence(prop_relations)}})
                            ops.append({"op": "evidence_sync", "claim_id": cid,
                                        "version": new_version, "relations": prop_relations})
                        if proposal.get("proposal_type") == "merge" and decision["action"] == "accept":
                            for mid in proposal.get("merge_claim_ids") or []:
                                mid = str(mid)
                                other = self.store.dream_claim_get(mid)
                                if other is None or other["status"] not in ACTIVE_STATUSES:
                                    continue
                                old_other_version = int(other["version"])
                                new_other_version = old_other_version + 1
                                ops.append({"op": "claim_update", "claim_id": mid, "fields": {
                                    "text": "", "text_sha": _sha(""), "status": "detached",
                                    "version": new_other_version, "updated_ts": now,
                                    "detached_ts": now, "last_run_id": run_id,
                                }})
                                ops.append({"op": "version_add", "args": {
                                    "claim_id": mid, "version": new_other_version, "text": "",
                                    "status": "detached", "created_ts": now,
                                    "run_id": run_id, "reason": f"merged into {cid}",
                                    "base_version": old_other_version,
                                    "evidence": support + oppose}})
                    add_change(
                        idempotency_key=f"{key}:apply:{cid}", claim_id=cid, run_id=run_id,
                        operation="deep_proposal", status="applied",
                        target_version=int(proposal.get("base_version") or 0),
                        evidence_ids=support + oppose, reason=reason,
                        payload={**proposal_record, "action": decision["action"], "new_fp": new_fp},
                        created_ts=now,
                    )
                    if proposal.get("proposal_type") == "merge" and decision["action"] == "accept":
                        for mid in proposal.get("merge_claim_ids") or []:
                            add_change(
                                idempotency_key=f"{key}:merge:{cid}:{mid}",
                                claim_id=str(mid), run_id=run_id,
                                operation="deep_proposal", status="applied",
                                target_version=int(proposal.get("base_version") or 0),
                                evidence_ids=support + oppose,
                                reason=f"merged into {cid}",
                                payload={**proposal_record, "action": "merge_into",
                                         "target_claim_id": cid},
                                created_ts=now,
                            )
                    results.append({"claim_id": cid, "status": "applied",
                                    "action": decision["action"]})
                snapshot_files = []
                for fk, after_raw in working.items():
                    before_raw = originals.get(fk)
                    if before_raw is None or after_raw == before_raw:
                        continue
                    scope_name, file_name = file_info[fk]
                    snapshot_files.append({
                        "scope": scope_name, "file": file_name,
                        "before": before_raw, "after": after_raw,
                    })
                add_change(
                    idempotency_key=f"{key}:snapshot", claim_id=None, run_id=run_id,
                    operation="deep_apply_snapshot", status="applied",
                    target_version=revision, evidence_ids=[],
                    reason="deep proposal apply snapshot",
                    payload={"revision": revision, "files": snapshot_files,
                             "claims": claim_before, "applied_ids": list(applied_ids)},
                    created_ts=now,
                )
                touched_files = set(working.keys())
                updated_proposals: list[dict[str, Any]] = []
                for p in detail.get("proposals") or []:
                    p_copy = dict(p)
                    cid = str(p_copy.get("claim_id") or "")
                    decision = next((d for d in normalized if d["claim_id"] == cid
                                     and p_copy.get("status") == "open"
                                     and int(p_copy.get("revision") or 0) == revision), None)
                    if decision is not None:
                        p_copy["status"] = "rejected" if decision["action"] == "reject" else "applied"
                        p_copy["resolved_ts"] = now
                        if decision["action"] == "edit":
                            p_copy["applied_text"] = decision["text"]
                    else:
                        fk = f"{p_copy.get('scope')}|{p_copy.get('file')}"
                        if (p_copy.get("status") == "open"
                                and int(p_copy.get("revision") or 0) <= revision
                                and fk in touched_files and fk in working):
                            p_copy["base_fp"] = _sha(working[fk])
                            p_copy["base_raw"] = working[fk]
                    updated_proposals.append(p_copy)
                detail["proposals"] = updated_proposals
                detail["applied_count"] = int(detail.get("applied_count", 0) or 0) + len(applied_ids)
                detail["finished_ts"] = detail.get("finished_ts") or now
                detail["model_calls_total"] = int(detail.get("model_calls_total", 0) or 0)
                ops.append({"op": "run_update", "run_id": run_id, "fields": {
                    "detail": detail,
                    "model_calls": int(detail.get("model_calls_total", 0)),
                    "tool_calls": int(detail.get("tool_calls_total", 0)),
                    "intent_count": len(detail.get("findings") or []) + len(detail.get("proposals") or []),
                    "applied_count": int(detail.get("applied_count", 0)),
                }})
                result = {
                    "ok": True, "run_id": run_id, "revision": revision,
                    "applied": applied_ids, "rejected": rejected_ids,
                    "results": results, "idempotency_key": key,
                }
                add_change(
                    idempotency_key=key, claim_id=None, run_id=run_id,
                    operation="deep_apply", status="applied", target_version=revision,
                    evidence_ids=[], reason="deep proposal apply",
                    payload={**result, "request_fp": request_fp}, created_ts=now,
                )
                intent_files = [
                    {"scope": file_info[fk][0], "file": file_info[fk][1],
                     "before": originals.get(fk, ""), "after": new_raw}
                    for fk, new_raw in working.items()
                    if originals.get(fk) is not None and new_raw != originals.get(fk)
                ]
                self.base._execute_intent(
                    kind="deep_apply", scope=str(scope.get("project") or "*"),
                    files=intent_files, plan={"type": "ops", "ops": ops},
                    now=now, run_id=run_id,
                )
                return {**result, "idempotent": False}

    def rollback(self, run_id: int, body: Mapping[str, Any]) -> dict[str, Any]:
        """Undo the still-applied batches of a deep run, newest batch first."""
        if not isinstance(body, Mapping):
            raise DreamValidationError("request body must be an object")
        key = str(body.get("idempotency_key") or "").strip()
        if not key:
            raise DreamValidationError("idempotency_key is required")
        if len(key) > 200:
            raise DreamValidationError("idempotency_key is too long")
        request_fp = hashlib.sha256(json.dumps({
            "run_id": int(run_id), "idempotency_key": key,
        }, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()
        with self._lock:
            recovered = self.base.recover_pending_intents()
            if any(item.get("status") == "conflict" for item in recovered):
                raise DreamConflictError(
                    "a pending dreaming write intent conflicts with external edits")
            existing = self.store.dream_change_by_key(key)
            if existing is not None:
                if (existing.get("operation") != "deep_rollback"
                        or int(existing.get("run_id") or 0) != int(run_id)):
                    raise DreamConflictError("idempotency_key was already used by another operation")
                payload = existing.get("payload")
                if isinstance(payload, dict):
                    result = dict(payload)
                    stored_fp = result.pop("request_fp", None)
                    if stored_fp and stored_fp != request_fp:
                        raise DreamConflictError(
                            "idempotency_key was already used for a different request")
                else:
                    result = {"ok": True}
                result["idempotent"] = True
                return result
            run = self.store.dream_run_get(run_id)
            if run is None:
                raise DreamValidationError("run not found")
            if run.get("kind") != "deep":
                raise DreamValidationError("run is not a deep run")
            detail = dict(run.get("detail") or {})
            if not detail.get("stage_b_done"):
                raise DreamConflictError("run is not ready to roll back")
            snapshots = [
                c for c in self.store.dream_changes_run(run_id, operation="deep_apply_snapshot")
                if c.get("status") == "applied" and isinstance(c.get("payload"), dict)
            ]
            if not snapshots:
                raise DreamConflictError("no applied proposals to roll back")

            # Validate every file baseline before writing anything.  Snapshots are
            # ordered newest first, and `virtual` tracks the expected content as each
            # batch is undone so multiple batches over one file stay consistent.
            with self.base._locked_front():
                virtual: dict[tuple[str, str], str] = {}
                original_current: dict[tuple[str, str], str] = {}
                planned: list[tuple[dict[str, Any], list[dict[str, str]]]] = []
                for snap in snapshots:
                    files = []
                    for item in (snap["payload"].get("files") or []):
                        scope_name = str(item.get("scope") or "")
                        file_name = str(item.get("file") or "")
                        after = str(item.get("after") or "")
                        before = str(item.get("before") or "")
                        fk = (scope_name, file_name)
                        current = virtual.get(fk)
                        if current is None:
                            current = self.base._read_raw(scope_name, file_name)
                            original_current[fk] = current
                        if current != after:
                            latest = self._diff(file_name, after, current)
                            raise DreamConflictError(
                                "document changed since the proposal was applied",
                                latest_diff=latest,
                                details={"conflict": "rollback_baseline", "scope": scope_name,
                                         "file": file_name, "latest_diff": latest,
                                         "current_text": current},
                            )
                        virtual[fk] = before
                        files.append({"scope": scope_name, "file": file_name,
                                      "before": before, "after": after})
                    planned.append((snap, files))

                now = _now()
                ops: list[dict[str, Any]] = []
                rolled_claims: list[str] = []
                rolled_proposals: list[str] = []
                rolled_versions: dict[str, int] = {}
                for snap, _files in planned:
                    payload = snap["payload"]
                    for cid, before in (payload.get("claims") or {}).items():
                        cid = str(cid)
                        claim = self.store.dream_claim_get(cid)
                        if claim is None:
                            continue
                        old_version = int(rolled_versions.get(cid, claim.get("version") or 0))
                        new_version = old_version + 1
                        text = str(before.get("text") or "")
                        status = str(before.get("status") or "pending")
                        target_version = int(before.get("version") or 0)
                        if target_version > 0:
                            target_row = self.store.dream_version_get(cid, target_version)
                            target_status = str(target_row.get("status") or "") if target_row else ""
                            if (target_row is None
                                    or int(target_row.get("invalidated") or 0) != 0
                                    or (int(target_row.get("ever_live") or 0) == 0
                                        and target_status != "candidate")):
                                raise DreamConflictError(
                                    "rollback target version is invalidated or never live",
                                    details={"claim_id": cid, "version": target_version})
                        relations = (self.base._version_evidence_relations(cid, target_version)
                                     if target_version > 0 else {})
                        ops.append({"op": "claim_update", "claim_id": cid, "fields": {
                            "text": text, "text_sha": _sha(text), "status": status,
                            "version": new_version, "updated_ts": now,
                            "confirmed_ts": before.get("confirmed_ts"),
                            "detached_ts": before.get("detached_ts"),
                            "last_run_id": run_id,
                        }})
                        ops.append({"op": "version_add", "args": {
                            "claim_id": cid, "version": new_version, "text": text,
                            "status": status, "created_ts": now, "run_id": run_id,
                            "reason": f"rollback deep run {run_id}",
                            "base_version": old_version,
                            "evidence": _relations_evidence(relations),
                        }})
                        ops.append({"op": "evidence_sync", "claim_id": cid,
                                    "version": new_version, "relations": relations})
                        rolled_versions[cid] = new_version
                        if cid not in rolled_claims:
                            rolled_claims.append(cid)
                    for cid in (payload.get("applied_ids") or []):
                        cid = str(cid)
                        if cid not in rolled_proposals:
                            rolled_proposals.append(cid)
                    ops.append({"op": "change_resolve", "change_id": int(snap["id"]),
                                "status": "rolled_back", "ts": now})

                proposal_map: dict[str, dict[str, Any]] = {}
                for p in (detail.get("proposals") or []):
                    pcid = str(p.get("claim_id"))
                    existing_p = proposal_map.get(pcid)
                    if existing_p is None or (
                        str(existing_p.get("status") or "") != "applied"
                        and str(p.get("status") or "") == "applied"
                    ):
                        proposal_map[pcid] = p
                for cid in rolled_proposals:
                    proposal = proposal_map.get(cid)
                    if proposal is None:
                        continue
                    proposal["status"] = "open"
                    proposal.pop("applied_text", None)
                    proposal["rolled_back_ts"] = now
                    scope_name = str(proposal.get("scope") or "*")
                    file_name = str(proposal.get("file") or "")
                    raw = virtual.get((scope_name, file_name))
                    if raw is None:
                        raw = self.base._read_raw(scope_name, file_name)
                    proposal["base_fp"] = _sha(raw)
                    proposal["base_raw"] = raw
                    claim = self.store.dream_claim_get(cid)
                    if claim is not None and proposal.get("operation") != "add":
                        proposal["base_version"] = int(
                            rolled_versions.get(cid, int(claim.get("version") or 0)))
                count = sum(len(s["payload"].get("applied_ids") or []) for s, _f in planned)
                detail["applied_count"] = max(0, int(detail.get("applied_count", 0) or 0) - count)
                detail["rolled_back_ts"] = now
                ops.append({"op": "run_update", "run_id": run_id, "fields": {
                    "detail": detail,
                    "applied_count": detail["applied_count"],
                }})
                result = {"ok": True, "run_id": run_id, "rolled_back": rolled_proposals,
                          "claims": rolled_claims,
                          "files": list(dict.fromkeys(
                              (item["scope"], item["file"])
                              for _s, files in planned for item in files))}
                result["files"] = [
                    {"scope": scope_name, "file": file_name}
                    for scope_name, file_name in result["files"]
                ]
                ops.append({"op": "change_add", "args": {
                    "idempotency_key": key, "claim_id": None, "run_id": run_id,
                    "operation": "deep_rollback", "status": "applied",
                    "target_version": int(detail.get("revision") or 1), "evidence_ids": [],
                    "reason": "deep proposal rollback",
                    "payload": {**result, "request_fp": request_fp}, "created_ts": now,
                }})
                intent_files = []
                for (scope_name, file_name), target in virtual.items():
                    before_raw = original_current.get((scope_name, file_name))
                    if before_raw is not None and before_raw != target:
                        intent_files.append({
                            "scope": scope_name, "file": file_name,
                            "before": before_raw, "after": target,
                        })
                self.base._execute_intent(
                    kind="deep_rollback", scope=str(run.get("scope") or "*"),
                    files=intent_files, plan={"type": "ops", "ops": ops},
                    now=now, run_id=run_id,
                )
                return {**result, "idempotent": False}

    # ------------------------------------------------------------- queries

    def get_claim(self, claim_id: str) -> Optional[dict[str, Any]]:
        return self.base.get_claim(claim_id)

    def confirm_claim(self, claim_id: str, *, now: Optional[float] = None) -> dict[str, Any]:
        return self.base.confirm_claim(claim_id, now=now)

    def restore_claim(self, claim_id: str, *, version: Optional[int] = None,
                      now: Optional[float] = None) -> dict[str, Any]:
        return self.base.restore_claim(claim_id, version=version, now=now)

    def get_run(self, run_id: int) -> Optional[dict[str, Any]]:
        return self.store.dream_run_get(run_id)

    def list_runs(self, limit: int = 50) -> list[dict[str, Any]]:
        return self.store.dream_runs(limit=limit)


def deep_engine(core: Any, *, client: Any = None) -> DeepDreamingEngine:
    return DeepDreamingEngine(core, client=client)
