"""MCP tools exposed by the eventmem adapter.

The tool surface is deliberately small: one retrieval tool, one warm-up tool,
one graph-trace tool, and one write tool that is physically absent in read-only
mode.  Tool results are compact text rather than large JSON so an LLM client
does not spend its context on adapter plumbing.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime
from typing import Annotated, Any, Literal, NoReturn

from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import BaseModel, ConfigDict, Field

from .auth import CURRENT_AUTH_SCOPES
from .config import Settings
from .daemon import DaemonClient, DaemonError

logger = logging.getLogger("eventmem_mcp.tools")

Kind = Literal["决定", "尝试", "结果", "变更", "教训"]
Rel = Literal["改变", "否定", "重复", "因为", "细化"]
KINDS: tuple[str, ...] = ("决定", "尝试", "结果", "变更", "教训")
RELS: tuple[str, ...] = ("改变", "否定", "重复", "因为", "细化")

_EVENT_REF_RE = re.compile(r"#\d+")
_WS_RE = re.compile(r"\s+")
_CLAUSE_SPLIT_RE = re.compile(r"([，,；;。！？!?\n])")
_CJK_RE = re.compile(r"[\u3400-\u9fff]")
_PROJECT_TOOL_RE = re.compile(r"\bproj_add\b", re.IGNORECASE)
_WRITE_GUIDANCE_RE = re.compile(
    r"evt_add|proj_add|add_event|\bwrite\b|\bsave\b|\brecord\b|\bcreat\w*\b|"
    r"写入|写一条|记住|保存|记录一条|记录为|记录成|添加事件|新建|创建|"
    r"填对应名|填\s*[\"']?unfiled|pick a matching name|use\s*[\"']?unfiled",
    re.IGNORECASE,
)

_READ_ONLY_ANNOTATIONS = ToolAnnotations(
    readOnlyHint=True,
    destructiveHint=False,
    idempotentHint=True,
    openWorldHint=False,
)
_WRITE_ANNOTATIONS = ToolAnnotations(
    readOnlyHint=False,
    destructiveHint=False,
    idempotentHint=False,
    openWorldHint=False,
)


class LinkInput(BaseModel):
    """One optional graph link attached to a newly written event."""

    model_config = ConfigDict(extra="forbid")

    event_id: Annotated[
        int,
        Field(ge=1, description="目标事件的 #id（必须早于本次写入的新事件）"),
    ]
    rel: Annotated[Rel, Field(description="关系：改变/否定/重复/因为/细化")]
    conf: Annotated[float, Field(ge=0, le=1, description="置信度 0-1，默认 1")] = 1.0


def _one_line(value: Any, limit: int) -> str:
    text = _WS_RE.sub(" ", str(value or "")).strip()
    return text if len(text) <= limit else text[: max(0, limit - 1)] + "…"


def _num(value: Any) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def _fmt_date(value: Any) -> str:
    if value in (None, ""):
        return "—"
    try:
        return datetime.fromtimestamp(float(value)).astimezone().strftime("%Y-%m-%d")
    except (TypeError, ValueError, OSError, OverflowError):
        return "—"


def _limit_block(block: str, limit: int) -> tuple[str, int, int]:
    """Trim a rendered recall block to at most ``limit`` event lines.

    The daemon has no "max items" parameter for ``/api/mem/recall`` (its
    renderer caps at 12 event lines).  We therefore count event lines after the
    fact, preserving the header and the original order.  A repeated-event line
    is one line and therefore one item for this purpose.
    """

    text = block.strip("\n")
    if not text:
        return "", 0, 0
    lines = text.splitlines()
    has_header = not _EVENT_REF_RE.search(lines[0])
    header = lines[0] if has_header else ""
    event_lines = lines[1:] if has_header else lines
    total = sum(1 for line in event_lines if _EVENT_REF_RE.search(line))
    if total <= limit:
        return text, total, total

    kept: list[str] = []
    shown = 0
    for line in event_lines:
        if _EVENT_REF_RE.search(line):
            if shown >= limit:
                break
            shown += 1
        kept.append(line)
    return "\n".join(([header] if has_header else []) + kept), shown, total


def _append_hint(text: str, hint: str) -> str:
    hint = hint.strip()
    if not hint:
        return text
    return f"{text}\n{hint}" if text else hint


def _replace_expand_refs(text: str) -> str:
    """Map daemon-side ``expand`` instructions to the MCP tool that exists."""

    text = re.sub(
        r"需要原文用\s*expand\(\s*#id\s*\)",
        "查看事件详情与关联用 mem_trace(event_id=#id)",
        text,
    )
    text = re.sub(
        r"full text:\s*expand\(\s*#id\s*\)",
        "event details & relations: mem_trace(event_id=#id)",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"expand\(\s*#id\s*\)",
        "mem_trace(event_id=#id)",
        text,
        flags=re.IGNORECASE,
    )
    return re.sub(
        r"expand\(\s*#(\d+)\s*\)",
        r"mem_trace(event_id=#\1)",
        text,
        flags=re.IGNORECASE,
    )


def _project_lookup_phrase(clause: str) -> str:
    if _CJK_RE.search(clause):
        return "项目信息可用 mem_warmup(project=...) 查看"
    return "project details: mem_warmup(project=...)"


def _clean_recall_hint(hint: str, *, read_only: bool) -> str:
    """Adapt daemon hints to the MCP surface.

    Daemon hints are written for in-process hosts (Hermes/DSH) and may name
    tools MCP does not expose or suggest writing in read-only mode.  Keep the
    useful project guidance, map ``expand`` to ``mem_trace`` and ``proj_add``
    to ``mem_warmup``, and drop write-only clauses when read-only.
    """

    hint = hint.strip()
    if not hint:
        return ""
    cleaned_lines: list[str] = []
    for line in hint.splitlines():
        parts = _CLAUSE_SPLIT_RE.split(line)
        kept: list[tuple[str, str]] = []
        for index in range(0, len(parts), 2):
            clause = parts[index].strip()
            separator = parts[index + 1] if index + 1 < len(parts) else ""
            if not clause:
                continue
            if _PROJECT_TOOL_RE.search(clause):
                clause = _project_lookup_phrase(clause)
            clause = _replace_expand_refs(clause)
            if read_only and _WRITE_GUIDANCE_RE.search(clause):
                continue
            kept.append((clause, separator))
        if not kept:
            continue
        rebuilt: list[str] = []
        for index, (clause, separator) in enumerate(kept):
            rebuilt.append(clause)
            if index < len(kept) - 1:
                rebuilt.append(separator or ("；" if _CJK_RE.search(clause) else "; "))
        cleaned_lines.append("".join(rebuilt).strip())
    return "\n".join(cleaned_lines).strip()


def _clean_recall_block(block: str) -> str:
    """Rewrite only the generated header; event lines are data, not hints."""

    lines = block.splitlines()
    if lines and not _EVENT_REF_RE.search(lines[0]):
        lines[0] = _replace_expand_refs(lines[0])
    return "\n".join(lines)


def _project_line(project: dict[str, Any]) -> str:
    name = _one_line(project.get("name"), 120) or "?"
    events = _num(project.get("events"))
    last = _fmt_date(project.get("last"))
    summary = _one_line(project.get("summary"), 120)
    line = f"- {name} | {events} 条 | 最近 {last}"
    return f"{line} | {summary}" if summary else line


def _project_detail(project: dict[str, Any]) -> str:
    name = _one_line(project.get("name"), 120) or "?"
    status = _one_line(project.get("status"), 40) or "active"
    events = _num(project.get("events"))
    last = _fmt_date(project.get("last"))
    lines = [f"[eventmem] 项目：{name}（{status}，{events} 条，最近 {last}）"]
    summary = str(project.get("summary") or "").strip()
    context = str(project.get("context") or "").strip()
    if summary:
        lines.append(f"简介：{_one_line(summary, 500)}")
    if context:
        lines.append(f"基本信息：\n{context}")
    if len(lines) == 1:
        lines.append("（暂无简介与基本信息）")
    return "\n".join(lines)


def _session_id(settings: Settings, session: str | None) -> str | None:
    value = (session or "").strip()
    if not value:
        return None
    return f"{settings.agent}:{value}"


def _raise_tool_error(operation: str, exc: DaemonError) -> NoReturn:
    logger.info("%s failed: kind=%s status=%s", operation, exc.kind, exc.status)
    raise ToolError(str(exc)) from exc


def register_read_tools(mcp: FastMCP, settings: Settings, client: DaemonClient) -> None:
    @mcp.tool(
        name="mem_recall",
        description=(
            "检索本机长期事件记忆（混合召回 + 变更感知）。返回带 #id、项目、时间、"
            "状态/变更标记的紧凑事件行。需要回忆过去发生的事、用户偏好或项目历史时调用；"
            "当前对话已明确的信息、寒暄不必调用。limit 控制返回的事件行数，"
            "budget_tokens 控制服务端渲染预算。"
        ),
        annotations=_READ_ONLY_ANNOTATIONS,
        structured_output=False,
    )
    async def mem_recall(
        query: Annotated[
            str,
            Field(min_length=1, description="自然语言查询或关键词，尽量具体"),
        ],
        limit: Annotated[
            int, Field(ge=1, le=20, description="返回的事件行数上限，默认 8")
        ] = 8,
        budget_tokens: Annotated[
            int, Field(ge=100, le=4000, description="召回渲染预算（token），默认 1200")
        ] = 1200,
        session: Annotated[
            str | None,
            Field(description="可选的会话 id；同一 id 的连续检索会保留会话状态"),
        ] = None,
        reset: Annotated[
            bool, Field(description="清空该 session 的召回状态，仅在传入 session 时有效")
        ] = False,
        after: Annotated[
            str | int | None,
            Field(description="时间下界（含）：YYYY-MM-DD 或 Unix 秒"),
        ] = None,
        before: Annotated[
            str | int | None,
            Field(description="时间上界（含）：YYYY-MM-DD 或 Unix 秒"),
        ] = None,
        include_stale: Annotated[
            bool,
            Field(description="旧决定/历史原因不因失效降权，需要追溯旧决策时设为 true"),
        ] = False,
    ) -> str:
        query = query.strip()
        if not query:
            raise ToolError("query 不能为空")
        if reset and not (session or "").strip():
            raise ToolError("reset=true 需要同时传入 session")

        try:
            data = await client.recall(
                query=query,
                budget_tokens=budget_tokens,
                session=_session_id(settings, session),
                reset=reset,
                after=after,
                before=before,
                include_stale=include_stale,
            )
        except DaemonError as exc:
            _raise_tool_error("mem_recall", exc)

        block = data.get("block") if isinstance(data.get("block"), str) else ""
        hint = data.get("hint") if isinstance(data.get("hint"), str) else ""
        hint = _clean_recall_hint(hint, read_only=settings.read_only)
        trimmed, shown, total = _limit_block(block, limit)
        trimmed = _clean_recall_block(trimmed)
        if total == 0:
            text = "[eventmem] 没有匹配的事件。"
        elif shown < total:
            text = (
                f"{trimmed}\n"
                f"[eventmem] 显示 {shown}/{total} 条；需要更多请提高 limit 或缩小查询范围。"
            )
        else:
            text = trimmed
        return _append_hint(text, hint)

    @mcp.tool(
        name="mem_warmup",
        description=(
            "新会话的上下文热身：取回用户常驻偏好、活跃项目摘要和最近会话；传入 project "
            "可只取该项目的简介与基本信息。开始一个不熟悉的任务前调用一次；已在本会话"
            "热身过则不必重复。返回内容可能受 max_chars 截断。"
        ),
        annotations=_READ_ONLY_ANNOTATIONS,
        structured_output=False,
    )
    async def mem_warmup(
        project: Annotated[
            str | None,
            Field(description="可选的项目名或 id；不传则返回全局热身摘要"),
        ] = None,
        max_chars: Annotated[
            int, Field(ge=1000, le=20000, description="返回文本上限，默认 6000 字符")
        ] = 6000,
    ) -> str:
        try:
            archive = await client.archive()
        except DaemonError as exc:
            _raise_tool_error("mem_warmup", exc)

        prefs = ""
        try:
            prefs = (await client.front_user()).strip()
        except DaemonError as exc:
            if exc.status != 503:
                _raise_tool_error("mem_warmup", exc)
            pref = archive.get("preferences")
            if isinstance(pref, dict) and pref.get("text"):
                prefs = "[eventmem] 用户常驻偏好\n" + str(pref["text"]).strip()

        raw_projects = archive.get("projects")
        projects = (
            [item for item in raw_projects if isinstance(item, dict)]
            if isinstance(raw_projects, list)
            else []
        )

        parts: list[str] = []
        if prefs:
            parts.append(prefs)

        if project is not None:
            key = project.strip()
            match = next(
                (
                    item
                    for item in projects
                    if str(item.get("name") or "") == key
                    or str(item.get("id") or "") == key
                ),
                None,
            )
            if match is None:
                names = ", ".join(
                    _one_line(item.get("name"), 40)
                    for item in projects
                    if item.get("name")
                )
                suffix = f"可用项目：{names}" if names else "当前没有任何项目"
                raise ToolError(f"没有找到项目：{key}。{suffix}")
            parts.append(_project_detail(match))
        else:
            active = [
                item
                for item in projects
                if str(item.get("status") or "active") == "active"
            ]
            active.sort(key=lambda item: _num(item.get("last")), reverse=True)
            if active:
                parts.append("[eventmem] 活跃项目（按最近活动）")
                parts.extend(_project_line(item) for item in active[:10])
            else:
                parts.append("[eventmem] 暂无活跃项目。")

            raw_sessions = archive.get("sessions")
            sessions = (
                [item for item in raw_sessions if isinstance(item, dict)]
                if isinstance(raw_sessions, list)
                else []
            )
            if sessions:
                parts.append("[eventmem] 最近会话")
                for item in sessions[:5]:
                    parts.append(
                        f"- {_one_line(item.get('id'), 80)} | "
                        f"{_num(item.get('count'))} 条 | 最近 {_fmt_date(item.get('last'))}"
                    )

        text = "\n\n".join(part for part in parts if part).strip()
        if not text:
            return "[eventmem] 记忆库暂无项目、会话或偏好。"
        if len(text) > max_chars:
            text = text[: max(0, max_chars - 60)].rstrip()
            text += f"\n[eventmem] 内容超长，已截断（上限 {max_chars} 字符）。"
        return text

    @mcp.tool(
        name="mem_trace",
        description=(
            "查看一个事件在记忆图中的邻居：谁改变了它、它否定了谁、同会话前后事件。"
            "主检索只返回一行、需要知道来龙去脉时调用；没有具体 #id 时不要调用。"
        ),
        annotations=_READ_ONLY_ANNOTATIONS,
        structured_output=False,
    )
    async def mem_trace(
        event_id: Annotated[int, Field(ge=1, description="要展开的事件 #id")],
        rels: Annotated[
            list[Rel] | None,
            Field(description="只看这些关系；不传则展示全部关系"),
        ] = None,
        depth: Annotated[
            int, Field(ge=1, le=3, description="展开跳数，默认 1，最大 3")
        ] = 1,
    ) -> str:
        try:
            data = await client.neighbors(event_id, rels=rels, depth=depth)
        except DaemonError as exc:
            _raise_tool_error("mem_trace", exc)

        context = data.get("context")
        if not data.get("found") or not isinstance(context, str) or not context.strip():
            return (
                f"[eventmem] #{event_id} 没有找到关联事件"
                "（事件不存在，或图中没有连边/同会话邻居）。"
            )
        return context.strip()


def register_write_tool(mcp: FastMCP, settings: Settings, client: DaemonClient) -> None:
    @mcp.tool(
        name="evt_add",
        description=(
            "写入一条事件记忆（仅非只读模式可用）。只在用户明确要求记住、或完成了一个"
            "值得跨会话保留的变更/决定/教训时调用；不要保存寒暄、临时推理或可从代码"
            "直接读出的内容。来源自动标记为配置的 agent 名；可用 links 建立与旧事件的"
            "图关联（新事件指向旧事件）。写入会走 Daemon 的变更判定与归档流程。"
        ),
        annotations=_WRITE_ANNOTATIONS,
        structured_output=False,
    )
    async def evt_add(
        kind: Annotated[Kind, Field(description="事件类型")],
        text: Annotated[str, Field(min_length=1, description="一句话事件，≤120 字最佳")],
        user_cue: Annotated[
            str | None,
            Field(description="一句话概括用户本轮核心诉求/问题（可选，≤50 字，不含寒暄）"),
        ] = None,
        project: Annotated[str | None, Field(description="项目名（可选）")] = None,
        extra_projects: Annotated[
            list[str] | None, Field(description="同一事件还属于哪些项目（可选）")
        ] = None,
        artifact: Annotated[
            str | None,
            Field(description="大块原文：命令、配置、日志、代码（可选，正文只留摘要）"),
        ] = None,
        artifact_kind: Annotated[
            Literal["命令", "配置", "日志", "代码", "其他"] | None,
            Field(description="artifact 的类型（可选）"),
        ] = None,
        path: Annotated[
            str | None, Field(description="artifact 的源文件绝对路径（可选）")
        ] = None,
        links: Annotated[
            list[LinkInput] | None,
            Field(description="与旧事件的图关联（可选；目标必须更早）"),
        ] = None,
        session: Annotated[
            str | None,
            Field(description="可选的会话 id；会以 agent:session 的形式写入"),
        ] = None,
    ) -> str:
        text = text.strip()
        if not text:
            raise ToolError("text 不能为空")
        if artifact_kind and not artifact:
            raise ToolError("artifact_kind 需要配合 artifact 使用")

        scopes = CURRENT_AUTH_SCOPES.get()
        if scopes is not None and "eventmem:write" not in scopes:
            raise ToolError("当前访问令牌缺少写入权限（eventmem:write）。")
        payload: dict[str, Any] = {
            "kind": kind,
            "text": text,
            "agent": settings.agent,
        }
        if user_cue and user_cue.strip():
            cue = " ".join(user_cue.split())
            if cue:
                payload["user_cue"] = cue
        if project and project.strip():
            payload["project"] = project.strip()
        if extra_projects:
            extras = [item.strip() for item in extra_projects if item.strip()]
            if extras:
                payload["extra_projects"] = extras
        if artifact:
            payload["artifact"] = artifact
        if artifact_kind:
            payload["artifact_kind"] = artifact_kind
        if path:
            payload["path"] = path
        session_id = _session_id(settings, session)
        if session_id:
            payload["session"] = session_id

        try:
            data = await client.add_event(payload)
        except DaemonError as exc:
            _raise_tool_error("evt_add", exc)

        event_id = data.get("id")
        if not isinstance(event_id, int) or isinstance(event_id, bool):
            logger.error("evt_add: daemon response has no integer id: %r", data)
            raise ToolError("eventmem daemon 没有返回新事件的 #id，事件可能未写入。")

        meta: list[str] = [f"agent={settings.agent}"]
        if project and project.strip():
            meta.append(f"project={project.strip()}")
        lines = [f"已记录 #{event_id}（{'，'.join(meta)}）。"]

        if links:
            linked: list[str] = []
            failed: list[str] = []
            for index, link in enumerate(links):
                try:
                    await client.add_link(event_id, link.event_id, link.rel, link.conf)
                    linked.append(f"{link.rel}→#{link.event_id}")
                except DaemonError as exc:
                    failed.append(f"{link.rel}→#{link.event_id} 失败：{exc}")
                    if exc.kind in {"unavailable", "timeout"}:
                        remaining = len(links) - index - 1
                        if remaining:
                            failed.append(f"其余 {remaining} 条未尝试（Daemon 不可达）")
                        break
            if linked:
                lines.append("关联：" + "；".join(linked) + "。")
            if failed:
                lines.append("关联失败：" + "；".join(failed) + "。")
        return "\n".join(lines)


def build_server(settings: Settings, client: DaemonClient) -> FastMCP:
    """Build a FastMCP server with the tool surface for ``settings``."""

    instructions = (
        "eventmem 是本机长期事件记忆库，按事件记录并保留变更关系。"
        "新会话先用 mem_warmup 获取偏好和项目上下文；需要具体历史用 mem_recall；"
        "拿到具体 #id 后再用 mem_trace 查看变更轨迹。"
    )
    if settings.read_only:
        instructions += "当前为只读模式，不提供写入工具。"

    mcp = FastMCP(
        name="eventmem",
        instructions=instructions,
        host=settings.http_host,
        port=settings.http_port,
        streamable_http_path=settings.http_path,
        stateless_http=settings.stateless_http,
        json_response=settings.json_response,
    )
    register_read_tools(mcp, settings, client)
    if not settings.read_only:
        register_write_tool(mcp, settings, client)
    return mcp
