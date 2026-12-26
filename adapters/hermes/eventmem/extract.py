"""eventmem / Hermes — turn-end extraction: ask the auxiliary model what to remember.

A pure Q&A turn never calls a tool, so ``evt_add`` never runs (design §4.5).  After the
turn ends the provider calls one auxiliary completion over (user message, reply), gets
strict JSON back, and writes 0–3 events through the core.  This is host work — it needs
*the host's* model route — so it lives in the adapter; the core only sees final events.

``_aux_llm`` is the single seam tests monkeypatch.
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Optional

from eventmem_core.i18n import tr

from . import host

logger = logging.getLogger(__name__)

__all__ = ["AUX_TASK", "ExtractError", "extract_system", "extract_events", "parse_events",
           "squash", "first_sentence"]

#: ``register()`` registers this as an auxiliary task, so it appears in the config
#: (``auxiliary.eventmem_extract.*``) and can be pointed at its own model.
AUX_TASK = "eventmem_extract"

#: Why a turn-end extraction produced nothing usable.  ``reason`` is a stable token the
#: console translates; ``detail`` is the operator-facing "what actually broke".
CALL_FAILED = "call_failed"
UNPARSABLE = "unparsable"


class ExtractError(RuntimeError):
    """The auxiliary call failed or its output was not the JSON we asked for.

    Raised instead of returning ``None`` so the caller can put the *reason* on the
    console: a dead aux route and a model that ignores the format need different fixes.
    """

    def __init__(self, reason: str, detail: str = "") -> None:
        super().__init__(f"{reason}: {detail}" if detail else reason)
        self.reason = str(reason or CALL_FAILED)
        self.detail = str(detail or "")


def extract_system(*, with_projects: bool = False) -> str:
    """The extraction prompt, in the language active right now (not at import time)."""
    base = tr(
        "你是事件记忆抽取器。读一轮对话，抽出 0–3 条值得长期记住的事件。\n"
        "每条一句话（第一人称，≤120 字），kind 只能是 决定 / 尝试 / 结果 / 变更 / 教训。\n"
        "记：结论、决定及理由、持久改变、踩过的坑；不记寒暄、过程性步骤、复述。\n"
        "问答也要记：把「用户问了什么 + 结论/依据是什么」写成一条；"
        "只有寒暄、纯确认、复述已知内容才返回空数组。\n"
        "每条事件可附带可选字段 user_cue（≤50 字，概括用户本轮核心诉求/问题，不含寒暄；无实质提问则省略）。\n"
        '只输出严格 JSON，不要代码块、不要解释：{"events":[{"kind":"结果","user_cue":"…","text":"…"}]}',
        "You extract event memory. Read one conversation turn and pull out 0–3 events worth\n"
        "remembering long-term.\n"
        "One sentence per event (first person, ≤120 characters); kind is one of\n"
        "决定 / 尝试 / 结果 / 变更 / 教训.\n"
        "Record conclusions, decisions and their reasons, lasting changes, dead ends and the\n"
        "traps hit on the way; skip greetings, step-by-step narration and restatements.\n"
        "Q&A counts too: record what the user asked plus the conclusion or its basis; an empty\n"
        "array is only for greetings, bare confirmations and restating what is already known.\n"
        "Each event may include an optional user_cue (≤50 chars summarizing the user's core question/request, no pleasantries; omit if trivial).\n"
        'Output strict JSON only, no code fence, no prose: {"events":[{"kind":"结果","user_cue":"…","text":"…"}]}',
    )
    if not with_projects:
        return base
    return base + "\n" + tr(
        "项目归属：用户消息末尾会给出候选项目。请在 JSON 顶层写 \"project\"（或单条事件里写 "
        "\"project\" 覆盖顶层），值必须是候选项目名之一或 \"unfiled\"；严禁自造未列出的项目名。\n"
        "只有明确属于某个候选项目时才填写其项目名；一次性日常问答、零碎杂事或归属不明确时一律用 \"unfiled\"。\n"
        '带项目示例：{"project":"候选名或unfiled","events":[{"kind":"结果","text":"…"}]}',
        "Project assignment: candidate projects are listed at the end of the user message.\n"
        "Set top-level \"project\" (or per-event \"project\" to override the top-level one) to\n"
        "one of the candidate names or \"unfiled\"; never invent project names.\n"
        "Only use a project name when the event clearly belongs to that candidate. Use\n"
        "\"unfiled\" for one-off daily questions, miscellaneous items, or uncertain assignment.\n"
        'Example: {"project":"candidate_or_unfiled","events":[{"kind":"结果","text":"…"}]}',
    )


def _aux_llm(messages: list[dict[str, Any]], *, max_tokens: int = 500,
             timeout: float = 60.0) -> Any:
    """One auxiliary-model call for post-turn extraction (tests monkeypatch this)."""
    return host.call_llm(messages, task=AUX_TASK, max_tokens=max_tokens, timeout=timeout)


def squash(text: Any, limit: int = 0) -> str:
    """Collapse whitespace (and optionally truncate) before storing a turn excerpt."""
    out = " ".join(str(text or "").split())
    if limit and len(out) > limit:
        out = out[: max(0, int(limit) - 1)] + "…"
    return out


def first_sentence(text: Any, limit: int) -> str:
    """First sentence/clause of a reply, whitespace-collapsed and capped at ``limit``."""
    out = " ".join(str(text or "").split())
    if not out:
        return ""
    cut = len(out)
    for mark in ("。", "！", "？", "!", "?", "；"):
        i = out.find(mark)
        if 0 <= i < cut:
            cut = i + 1
    if cut < 20:  # 首句太短（"好。"）时不要只留两个字
        cut = len(out)
    out = out[:cut]
    if len(out) > limit:
        out = out[: max(0, int(limit) - 1)] + "…"
    return out


def _clean_project(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    text = value.strip()
    return text or None


def _format_candidates(candidates: Optional[list[dict[str, Any]]]) -> list[str]:
    if not candidates:
        return []
    lines: list[str] = []
    for item in candidates:
        if not isinstance(item, dict):
            continue
        name = str(item.get("name") or "").strip()
        if not name or name.lower() == "unfiled" or name == "未归类":
            continue
        summary = " ".join(str(item.get("summary") or "").split())
        if summary:
            lines.append(tr("- %s：%s", "- %s: %s") % (name, summary))
        else:
            lines.append(f"- {name}")
    return lines


def parse_events(raw: str, kinds: tuple[str, ...], limit: int = 3) -> Optional[list[dict[str, Any]]]:
    """Parse the extractor's JSON; ``[]`` for "nothing to record", ``None`` when unusable."""
    text = (raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```[A-Za-z]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        payload = json.loads(text[start:end + 1])
    except (TypeError, ValueError):
        return None
    items = payload.get("events") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        return None
    top_project = _clean_project(payload.get("project"))
    out: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        kind = str(item.get("kind") or "").strip()
        body = str(item.get("text") or "").strip()
        if kind in kinds and body:
            row: dict[str, Any] = {"kind": kind, "text": body}
            raw_cue = item.get("user_cue")
            if isinstance(raw_cue, str):
                cue = " ".join(raw_cue.split())
                if cue:
                    row["user_cue"] = cue
            project = _clean_project(item.get("project")) if "project" in item else top_project
            if project is not None:
                row["project"] = project
            out.append(row)
        if len(out) >= limit:
            break
    return out


def extract_events(question: str, answer: str, *, kinds: tuple[str, ...],
                   limit: int = 3,
                   candidates: Optional[list[dict[str, Any]]] = None) -> list[dict[str, Any]]:
    """Ask the auxiliary model to distill the turn.

    Returns ``[]`` when the model says nothing is worth recording, a list otherwise.
    Raises :class:`ExtractError` when the call or the parse failed — the caller records
    that as a console notice; it must **not** invent a mechanical event for the turn.
    """
    candidate_lines = _format_candidates(candidates)
    user_content = tr("用户：%s\n\n助手：%s", "User: %s\n\nAssistant: %s") % (question, answer)
    if candidate_lines:
        user_content += "\n\n" + tr("候选项目：", "Candidate projects:") + "\n" + "\n".join(candidate_lines)
    try:
        response = _aux_llm([
            {"role": "system", "content": extract_system(with_projects=bool(candidate_lines))},
            {"role": "user", "content": user_content},
        ])
        raw = response.choices[0].message.content or ""
    except Exception as exc:  # noqa: BLE001 - surface the reason, never a fallback event
        logger.warning("eventmem: extraction call failed (%s)", exc)
        raise ExtractError(CALL_FAILED, f"{type(exc).__name__}: {exc}") from exc
    parsed = parse_events(raw, kinds, limit) if isinstance(raw, str) else None
    if parsed is None:
        logger.warning("eventmem: extraction returned unparsable output")
        raise ExtractError(UNPARSABLE, squash(raw if isinstance(raw, str) else str(raw), 300))
    return parsed
