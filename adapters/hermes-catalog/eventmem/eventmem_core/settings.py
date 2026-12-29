"""eventmem_core.settings — every knob the memory logic exposes, and nothing else.

The core owns the *values*; a host adapter owns *where they come from*.  Nothing in
this module reads a config file, an environment variable or a host module: an adapter
builds a :class:`CoreSettings` (usually via :func:`apply`) and hands it to
:class:`eventmem_core.core.EventMem`.

Defaults are the values the project shipped with before the core/adapter split — an
adapter that sets nothing must behave byte-for-byte like the old plugin.

Only knobs that were actually constants inside the core live here.  Thresholds that are
part of the design contract (the relation vocabulary, the labels stored in the database)
stay module constants: changing them is a schema change, not a tuning knob.
"""

from __future__ import annotations

from dataclasses import dataclass, field, fields, is_dataclass
import math
import re
from typing import Any, Mapping, Optional
from urllib.parse import urlsplit, urlunsplit

from .extra_body import validate_extra_body

__all__ = [
    "KINDS",
    "RELS",
    "EdgePolicy",
    "DecisionPolicy",
    "RecallPolicy",
    "RECALL_PRESETS",
    "recall_preset_name",
    "EmbeddingPolicy",
    "DREAM_PROTOCOLS",
    "DREAM_EFFORTS",
    "DREAM_DEFAULT_PATHS",
    "DreamingProvider",
    "DreamingLLM",
    "DreamingPolicy",
    "CoreSettings",
    "DEFAULT_SETTINGS",
    "apply",
    "coerce",
    "resolve_dreaming_llm",
    "resolve_deep_run_llm",
    "dreaming_path",
    "find_dreaming_provider",
    "validate_openai_endpoint",
]

import datetime

#: Stored values.  Never translated, never configurable: they are the schema.
KINDS = ("决定", "尝试", "结果", "变更", "教训")
RELS = ("改变", "否定", "重复", "因为", "细化")

#: Dreaming model protocols.  ``openai-chat`` is the legacy default; the other two
#: are translated to a canonical chat/tools exchange by ``dream_llm``.
DREAM_PROTOCOLS = ("openai-chat", "openai-responses", "anthropic")
#: Canonical default endpoint per protocol; an explicit ``path`` always wins.
DREAM_DEFAULT_PATHS = {
    "openai-chat": "/v1/chat/completions",
    "openai-responses": "/v1/responses",
    "anthropic": "/v1/messages",
}
#: Known reasoning-effort spellings; other non-empty tokens are accepted as custom.
DREAM_EFFORTS = ("", "off", "low", "medium", "high", "xhigh", "max")


@dataclass(frozen=True)
class EdgePolicy:
    """How the nightly pass picks candidates and decides whether an edge is written."""

    #: A real label wins only if it beats the runner-up (「都不是」 included) by this much
    #: on the raw distribution.  The knob the "top1 vs top2" question is about.
    margin: float = 0.15
    min_conf_change: float = 0.0
    min_conf_negate: float = 0.0
    min_conf_repeat: float = 0.0
    min_conf_because: float = 0.0
    min_conf_refine: float = 0.0
    #: Q1 — global active heads by vector: minimum cosine and at most this many asked.
    heads_cos_min: float = 0.35
    heads_vec_top_k: int = 10
    #: Superseded-event supplement: recover older events hidden by a partial 改变/否定
    #: (no incoming 改变/否定 with cos >= superseded_same_cos_min, and no incoming 重复).
    superseded_same_cos_min: float = 0.90
    superseded_cos_min: float = 0.70
    superseded_top_k: int = 3
    #: Bridged heads: the same session's most recent heads.
    session_heads_top_k: int = 10
    #: Tier 3 — cross-project pairs, both ends in ``cross_kinds``, stricter cosine, tiny top-k.
    cross_kinds: tuple[str, ...] = ("变更", "决定")
    cross_cos_min: float = 0.7
    cross_top_k: int = 3
    #: Q2 sets: same session's recent events / open lessons / the decision skeleton.
    session_recent: int = 3
    unclosed_lessons: int = 2
    decision_skeleton: int = 5
    #: Stop the pass after this many consecutive decision calls fail.
    max_fail_streak: int = 3
    #: Resident worker: seconds between polls, and the first-run look-back window
    #: used when the database has no cursor yet.
    poll_seconds: float = 60.0
    #: When a pass may start: ``immediate`` (event wakeup), ``interval`` (every
    #: ``poll_seconds``), ``daily`` / ``weekly`` (once at ``schedule_at``), or ``off``.
    schedule: str = "off"
    #: Local wall-clock ``HH:MM`` for the daily and weekly modes.
    schedule_at: str = "03:30"
    #: Weekly mode only: 0 = Monday … 6 = Sunday.
    schedule_weekday: int = 0
    first_run_hours: float = 24.0


@dataclass(frozen=True)
class DecisionPolicy:
    """Where the nightly relation model lives and how long we wait for it."""

    #: Root URL of the decision service; empty string disables edge building entirely.
    url: str = "http://127.0.0.1:18090"
    #: Decision endpoint path: ``/v1/systemone`` for LEV-compatible servers.
    path: str = "/v1/systemone"
    model: str = "jev"
    #: Per-request timeout (a full thought, not a token).
    timeout: float = 900.0
    #: AutoThink-only control; empty means "send nothing" (Instant models reject it).
    think_mode: str = ""
    #: Optional start script for the service, used by the resident worker.
    start_script: str = ""
    #: Ordered backend pack names under ``packs_dir``.  Empty = the single ``url`` above,
    #: which is exactly what v2.1 did.  The chain is probed once per pass: the first live
    #: pack answers the whole pass, and a mid-pass failure aborts instead of switching
    #: models (two models give two distributions; mixed edges cannot be recalibrated).
    backends: tuple[str, ...] = ()
    #: Directory of backend packs; empty = "the adapter did not say".
    packs_dir: str = ""
    #: Liveness probe timeout.  A probe costs one HTTP GET and no tokens.
    probe_timeout: float = 2.0


@dataclass(frozen=True)
class RecallPolicy:
    """How much context a recall injects and how it is fused/expanded."""

    budget_tokens: int = 700
    # Deprecated no-ops: project skeleton was removed in favor of summary.md + context.md;
    # kept so existing settings.yaml files and settings UIs stay compatible.
    skeleton_budget: int = 850
    user_preferences_chars: int = 3000
    project_context_chars: int = 4000
    skeleton_max: int = 5
    top_k: int = 20
    max_items: int = 12
    min_score: float = 0.60
    #: 相对 Top-1 截断窗口（sim >= max(min_score, top1 - top1_margin)）；0 关闭；时间查询自动关闭。
    top1_margin: float = 0.05
    rrf_k: int = 60
    #: RRF 两路的相对权重（0–1）。默认纯向量（1.0 / 0.0）：fts_weight=0 时直接跳过
    #: FTS 计算以省 CPU，仅在编码器不可用时自动退回纯 FTS。
    rrf_vec_weight: float = 1.0
    rrf_fts_weight: float = 0.0
    #: 项目内事件序号衰减（仅作用于 决定/教训 以外的事件；时间查询与 include_stale 时关闭）。
    #: half_life=0 或 floor=1.0 时关闭衰减；floor 必须在 (0, 1]。
    recency_rank_half_life: float = 80.0
    recency_rank_floor: float = 0.70
    chain_max_depth: int = 1
    repeat_max: int = 8
    neighbour_rels: tuple[str, ...] = ("改变", "否定", "因为")
    neighbour_cap: int = 30
    neighbour_depth_max: int = 3
    project_hint_limit: int = 5
    project_suggest_min_score: float = 0.45
    project_suggest_margin: float = 0.06
    project_centroid_recent: int = 60
    #: 项目质心的指数衰减半衰期（天）：以该项目**最新**带向量事件为原点，
    #: ``w = exp(-ln2 · Δt / τ)``。14 天意味着两周前的事件权重 0.5、四周前 0.25。
    project_centroid_half_life_days: float = 14.0
    #: 当前状态解析：命中一条被取代的旧事件时，沿 改变 一路走到同一条取值的最新值。
    #: 只走**唯一后继**，每步要求 cos ≥ head_min_cos（同一个东西换了值），最多 head_max_hops 跳；
    #: 任何一步不满足就停在原地（行为退回「只给一跳」）。
    head_resolve: bool = True
    head_max_hops: int = 3
    head_min_cos: float = 0.72


#: Named recall presets shared by core helpers and settings UIs.
RECALL_PRESETS: dict[str, dict[str, Any]] = {
    "eco": {"budget_tokens": 700, "min_score": 0.60, "top1_margin": 0.05, "top_k": 20, "max_items": 12},
    "normal": {"budget_tokens": 1200, "min_score": 0.45, "top1_margin": 0.08, "top_k": 40, "max_items": 24},
    "effort": {"budget_tokens": 2000, "min_score": 0.0, "top1_margin": 0.0, "top_k": 200, "max_items": 200},
}


def recall_preset_name(policy: RecallPolicy) -> str:
    """Return ``eco`` / ``normal`` / ``effort`` when ``policy`` matches a preset, else ``custom``."""
    cur = (
        int(policy.budget_tokens),
        round(float(policy.min_score), 4),
        round(float(policy.top1_margin), 4),
        int(policy.top_k),
        int(policy.max_items),
    )
    for name, cfg in RECALL_PRESETS.items():
        if cur == (
            int(cfg["budget_tokens"]),
            round(float(cfg["min_score"]), 4),
            round(float(cfg["top1_margin"]), 4),
            int(cfg["top_k"]),
            int(cfg["max_items"]),
        ):
            return name
    return "custom"


@dataclass(frozen=True)
class EmbeddingPolicy:
    """How text embeddings are produced (local ONNX or OpenAI-compatible HTTP)."""

    backend: str = "onnx"
    model: str = ""
    #: Target vector dimension; 0 means keep the model's native dimension without truncation.
    dim: int = 512
    pooling: str = "auto"
    output_name: str = ""
    #: ``"auto"`` uses directory manifest / legacy Qwen3 instruction; ``""`` sends no prefix.
    query_prefix: str = "auto"
    doc_prefix: str = ""
    normalize: bool = True
    threads: int = 4
    # HTTP-only fields (used when backend == "openai")
    base_url: str = ""
    endpoint_path: str = "/v1/embeddings"
    timeout: float = 30.0
    send_dimensions: bool = False
    #: When backend == "openai", keep active projects' context.md local unless opted in.
    send_project_context: bool = False


@dataclass(frozen=True)
class DreamingProvider:
    """A reusable endpoint + model list (``dreaming.providers[]``).

    Active selections (``dreaming.llm`` / ``dreaming.deep_llm``) reference one by
    ``provider_id``; the connection fields and default parameters below are used for
    that selection.
    """

    id: str = ""
    name: str = ""
    protocol: str = "openai-chat"
    base_url: str = ""
    path: str = ""
    models: tuple[str, ...] = ()
    timeout: float = 120.0
    temperature: float = 0.2
    reasoning_effort: str = ""
    #: Default budgets for models selected from this provider.  They apply to runs
    #: using the provider; the active selection still owns ``max_model_calls`` and
    #: ``max_tool_calls`` (per-run Deep overrides follow the chosen provider).
    context_tokens: int = 262144
    max_output_tokens: int = 32768
    #: Provider-specific request-body fields; never replaces credentials or headers.
    extra_body: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class DreamingLLM:
    """One active Dreaming model selection (``dreaming.llm`` / ``dreaming.deep_llm``)."""

    #: When set, connection fields and defaults come from the matching provider.
    provider_id: str = ""
    protocol: str = "openai-chat"
    base_url: str = ""
    #: Empty means the protocol's canonical path (see ``DREAM_DEFAULT_PATHS``).
    path: str = ""
    model: str = ""
    reasoning_effort: str = ""
    timeout: float = 120.0
    max_model_calls: int = 20
    max_tool_calls: int = 30
    temperature: float = 0.2
    #: Deep Dreaming 按模型实际上下文窗口扣除指令、工具和输出预留后装入事件。
    context_tokens: int = 262144
    max_output_tokens: int = 32768
    #: Provider-specific request-body fields; never replaces credentials or headers.
    extra_body: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class DreamingPolicy:
    """v0.7.0 M1：Incremental Dreaming 的触发条件与独立模型。"""

    enabled: bool = False
    events_threshold: int = 30
    idle_minutes: float = 60.0
    max_wait_hours: float = 24.0
    schedule_mode: str = "instant"
    instant_mode: str = "range"
    change_factor: float = 0.7
    count_decay_start: int = 5
    count_decay_factor: float = 0.9
    schedule_weekdays: tuple[int, ...] = (0, 1, 2, 3, 4, 5, 6)
    schedule_at: str = "03:30"
    schedule_include_dates: tuple[str, ...] = ()
    schedule_exclude_dates: tuple[str, ...] = ()
    deep_schedule_enabled: bool = False
    deep_schedule_weekdays: tuple[int, ...] = (6,)
    deep_schedule_at: str = "04:00"
    deep_schedule_include_dates: tuple[str, ...] = ()
    deep_schedule_exclude_dates: tuple[str, ...] = ()
    llm: DreamingLLM = field(default_factory=DreamingLLM)
    #: 可选：追加到 Deep Dreaming 各阶段系统提示后的用户补充说明。
    custom_prompt: str = ""
    #: 可选：Deep Dreaming 的独立模型选择；``None`` 跟随 ``llm``。
    deep_llm: Optional[DreamingLLM] = None
    #: 可复用的端点/模型配置；旧 ``llm`` 直接配置仍然有效。
    providers: tuple[DreamingProvider, ...] = ()


@dataclass(frozen=True)
class CoreSettings:
    """Everything one core instance needs.  Frozen: replace it, never mutate it."""

    #: events.db path.  Empty means "the adapter did not say" and the core refuses to open.
    db_path: str = ""
    #: ``zh`` / ``en`` / ``""`` (auto-detect).  Prompt / model-facing language.
    language: str = ""
    #: ``zh`` / ``en`` / ``""`` (follow ``language`` / default).  Panel / console UI language.
    ui_language: str = ""
    #: Hard cap on one ``evt_add`` call; the tool schema advertises the same number.
    max_events_per_call: int = 3
    #: Directory holding the embedding model (the vector arm).  Empty = ``$EVENTMEM_MODELS_ROOT``
    #: → ``$HERMES_HOME/eventmem/models`` → legacy ``$HERMES_HOME/localmem/models``.
    models_root: str = ""
    recall: RecallPolicy = field(default_factory=RecallPolicy)
    edges: EdgePolicy = field(default_factory=EdgePolicy)
    decision: DecisionPolicy = field(default_factory=DecisionPolicy)
    embedding: EmbeddingPolicy = field(default_factory=EmbeddingPolicy)
    dreaming: DreamingPolicy = field(default_factory=DreamingPolicy)
    #: Optional local project front-memory root for graph metadata.
    front_memory_root: str = ""


#: The pre-split defaults, for parity tests and "everything unset" adapters.
DEFAULT_SETTINGS = CoreSettings()


# --------------------------------------------------------------------------- coercion

def _as_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in ("1", "true", "yes", "on", "y")


def _as_float(value: Any) -> float:
    return float(value)


def _as_int(value: Any) -> int:
    return int(float(value))


_RECALL_BUDGET_MINIMUMS = {
    "budget_tokens": 100, "skeleton_budget": 100,
    "user_preferences_chars": 1, "project_context_chars": 1,
}


def _recall_budget(key: str, value: Any) -> int:
    minimum = _RECALL_BUDGET_MINIMUMS[key]
    if type(value) is int or (isinstance(value, str) and value.strip().isascii()
                              and value.strip().isdecimal()):
        number = int(value)
        if minimum <= number and (key != "user_preferences_chars" or number <= 200_000):
            return number
    bounds = "1–200000" if key == "user_preferences_chars" else f"≥{minimum}"
    raise ValueError(f"recall.{key}: expected an integer {bounds}")


def _as_str(value: Any) -> str:
    return str(value)


def _as_lang(value: Any) -> str:
    if value is None:
        return ""
    text = str(value).strip().lower().replace("_", "-")
    if not text or text == "auto":
        return ""
    if text == "zh" or text.startswith("zh-"):
        return "zh"
    if text == "en" or text.startswith("en-"):
        return "en"
    raise ValueError(f"unsupported language {value!r}; expected zh, en, or auto")


def _as_rel_tuple(value: Any) -> tuple[str, ...]:
    if isinstance(value, str):
        parts = [p for p in value.replace("/", ",").replace(" ", ",").split(",") if p]
    else:
        parts = [str(p) for p in value]
    return tuple(parts)


def _as_weekdays(value: Any) -> tuple[int, ...]:
    if value is None:
        return ()
    if isinstance(value, str):
        items = [p.strip() for p in value.replace(" ", ",").split(",") if p.strip()]
    elif isinstance(value, (list, tuple, set)):
        items = list(value)
    else:
        raise TypeError("weekdays 必须是 0–6 的整数列表")
    out: set[int] = set()
    for item in items:
        if isinstance(item, bool):
            raise ValueError("weekday 不能是布尔值")
        day = int(item)
        if not 0 <= day <= 6:
            raise ValueError(f"weekday={day} 超出 0–6 范围")
        out.add(day)
    return tuple(sorted(out))


def _as_dates(value: Any) -> tuple[str, ...]:
    if value is None:
        return ()
    if isinstance(value, str):
        items = [p.strip() for p in value.replace("\n", ",").split(",") if p.strip()]
    elif isinstance(value, (list, tuple, set)):
        items = list(value)
    else:
        raise TypeError("dates 必须是 YYYY-MM-DD 字符串列表")
    out: set[str] = set()
    for item in items:
        text = str(item or "").strip()
        if not text:
            continue
        parsed = datetime.date.fromisoformat(text)
        out.add(parsed.isoformat())
    return tuple(sorted(out))


def _hhmm_ok(value: Any) -> bool:
    try:
        parts = str(value).split(":")
        if len(parts) != 2:
            return False
        hh, mm = int(parts[0]), int(parts[1])
        return 0 <= hh <= 23 and 0 <= mm <= 59
    except (TypeError, ValueError):
        return False


def _as_models(value: Any) -> tuple[str, ...]:
    """Model ids may contain ``/`` and ``:``; only split on commas / newlines."""
    if isinstance(value, str):
        parts = value.replace("\n", ",").split(",")
    elif isinstance(value, (list, tuple)):
        parts = list(value)
    else:
        raise TypeError("models 必须是模型名列表或逗号分隔的字符串")
    out: list[str] = []
    for part in parts:
        name = str(part).strip()
        if name and name not in out:
            out.append(name)
    return tuple(out)


def _as_effort(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    lower = text.lower()
    return lower if lower in DREAM_EFFORTS else text


def _effort_ok(value: str) -> bool:
    """Known tokens or a short custom token (no whitespace / control characters)."""
    text = str(value or "")
    if text in DREAM_EFFORTS:
        return True
    return 0 < len(text) <= 40 and all(ch.isalnum() or ch in "-_." for ch in text)


def _url_ok(value: str) -> bool:
    """Accept absolute http(s) endpoints only; empty is handled per field.

    Credentials, queries, fragments, whitespace and invalid ports are rejected: the
    base URL is concatenated with an API path and surfaced in error text, so it must
    never carry userinfo or query secrets.
    """
    text = str(value or "").strip()
    if not text or any(ch.isspace() or ord(ch) < 32 for ch in text):
        return False
    if any(ch in text for ch in "?#\\"):
        return False
    try:
        parts = urlsplit(text)
        _ = parts.port
    except ValueError:
        return False
    if parts.scheme not in ("http", "https"):
        return False
    if not parts.netloc or not parts.hostname or "@" in parts.netloc:
        return False
    return True


_COERCERS = {
    float: _as_float,
    int: _as_int,
    str: _as_str,
    bool: _as_bool,
    tuple[str, ...]: _as_rel_tuple,
}


def _field_types(cls: type) -> dict[str, Any]:
    """Resolved annotation per field (``from __future__ import annotations`` makes them strings)."""
    from typing import get_type_hints

    hints = get_type_hints(cls)
    return {f.name: hints.get(f.name, f.type) for f in fields(cls)}


def coerce(target: Any, value: Any) -> Any:
    """Coerce *value* to *target*; raises ``TypeError``/``ValueError`` on garbage."""
    for typ, fn in _COERCERS.items():
        if target == typ:
            return fn(value)
    return value


# --------------------------------------------------------------------------- dreaming helpers

def find_dreaming_provider(policy: DreamingPolicy, provider_id: str) -> Optional[DreamingProvider]:
    """Return the provider with *provider_id*, or ``None`` when unset / unknown."""
    pid = str(provider_id or "").strip()
    if not pid:
        return None
    for provider in policy.providers:
        if provider.id == pid:
            return provider
    return None


def dreaming_path(llm: DreamingLLM) -> str:
    """The concrete request path: an explicit path wins, else the protocol default."""
    return str(llm.path or "").strip() or DREAM_DEFAULT_PATHS.get(llm.protocol, DREAM_DEFAULT_PATHS["openai-chat"])


def resolve_dreaming_llm(policy: DreamingPolicy, *, deep: bool = False) -> DreamingLLM:
    """Effective active config: provider connection/defaults + the active selection.

    Without a matching provider the legacy directly-configured ``llm`` fields are used
    unchanged (backward compatible).  A matching provider supplies its connection
    fields and token budgets; the active selection contributes the model, reasoning
    effort, ``max_model_calls`` and ``max_tool_calls``.
    """
    configured = policy.deep_llm if deep and policy.deep_llm is not None else policy.llm
    provider = find_dreaming_provider(policy, configured.provider_id)
    if provider is None:
        return configured
    return DreamingLLM(
        provider_id=provider.id,
        protocol=provider.protocol,
        base_url=provider.base_url or configured.base_url,
        path=provider.path,
        model=configured.model or (provider.models[0] if provider.models else ""),
        reasoning_effort=configured.reasoning_effort or provider.reasoning_effort,
        timeout=provider.timeout,
        max_model_calls=configured.max_model_calls,
        max_tool_calls=configured.max_tool_calls,
        temperature=provider.temperature,
        context_tokens=provider.context_tokens,
        max_output_tokens=provider.max_output_tokens,
        extra_body=dict(provider.extra_body or {}),
    )


def resolve_deep_run_llm(policy: DreamingPolicy, *, provider_id: str = "",
                         model: str = "", reasoning_effort: Optional[str] = None) -> DreamingLLM:
    """Resolve the model used by one Deep Dreaming run.

    ``provider_id`` / ``model`` / ``reasoning_effort`` are per-run overrides; when absent
    the configured ``deep_llm`` (or ``llm`` when unset) applies.  A bare ``model`` that
    belongs to one configured provider selects that provider automatically.
    """
    base = resolve_dreaming_llm(policy, deep=True)
    base_provider_id = str(base.provider_id or "").strip()
    chosen = find_dreaming_provider(policy, provider_id)
    if str(provider_id or "").strip() and chosen is None:
        raise ValueError(f"unknown provider: {provider_id}")
    model = str(model or "").strip()
    if chosen is None and not provider_id and model:
        # A model that belongs to the already active provider keeps that selection.
        if base_provider_id:
            active = find_dreaming_provider(policy, base_provider_id)
            if active is not None and model in active.models:
                chosen = active
        if chosen is None:
            for provider in policy.providers:
                if model in provider.models:
                    chosen = provider
                    break
    if chosen is not None:
        # Follow the chosen provider's defaults unless the caller picked a model inside
        # the already-active provider (whose configured effort still applies).
        same_active = chosen.id == base_provider_id
        chosen_effort = base.reasoning_effort if same_active else chosen.reasoning_effort
        base = DreamingLLM(
            provider_id=chosen.id,
            protocol=chosen.protocol,
            base_url=chosen.base_url or base.base_url,
            path=chosen.path,
            model=model or (chosen.models[0] if chosen.models else base.model),
            reasoning_effort=chosen_effort,
            timeout=chosen.timeout,
            max_model_calls=base.max_model_calls,
            max_tool_calls=base.max_tool_calls,
            temperature=chosen.temperature,
            context_tokens=chosen.context_tokens,
            max_output_tokens=chosen.max_output_tokens,
            extra_body=dict(chosen.extra_body or {}),
        )
    elif model:
        base = DreamingLLM(**{
            **{f.name: getattr(base, f.name) for f in fields(DreamingLLM)}, "model": model,
        })
    if reasoning_effort is not None and str(reasoning_effort).strip() != "":
        effort = _as_effort(reasoning_effort)
        if not _effort_ok(effort):
            raise ValueError("reasoning_effort must be a short token")
        base = DreamingLLM(**{
            **{f.name: getattr(base, f.name) for f in fields(DreamingLLM)},
            "reasoning_effort": effort,
        })
    return base



# --------------------------------------------------------------------------- validation

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]")


def validate_openai_endpoint(base_url: Any, endpoint_path: Any = "/v1/embeddings") -> tuple[str, str]:
    """Validate and normalize OpenAI HTTP embedding endpoint fields without echoing secrets."""
    if not isinstance(base_url, str):
        raise ValueError("base_url must be a string")
    if _CONTROL_CHARS_RE.search(base_url):
        raise ValueError("base_url contains control characters")
    cleaned_base = base_url.strip()
    if not cleaned_base:
        raise ValueError("base_url is empty")
    if any(ch.isspace() for ch in cleaned_base):
        raise ValueError("base_url contains whitespace")
    if "?" in cleaned_base or "#" in cleaned_base:
        raise ValueError("base_url must not contain query or fragment")
    try:
        parsed_base = urlsplit(cleaned_base)
    except ValueError:
        raise ValueError("base_url is invalid") from None
    if parsed_base.scheme not in ("http", "https"):
        raise ValueError("base_url must use http or https")
    if parsed_base.username is not None or parsed_base.password is not None or "@" in parsed_base.netloc:
        raise ValueError("base_url must not contain userinfo")
    if not parsed_base.hostname:
        raise ValueError("base_url must include a hostname")
    if parsed_base.netloc.endswith(":"):
        raise ValueError("base_url has an invalid port")
    try:
        port = parsed_base.port
    except ValueError:
        raise ValueError("base_url has an invalid port") from None
    if port is not None and not (1 <= port <= 65535):
        raise ValueError("base_url has an invalid port")
    if parsed_base.query or parsed_base.fragment:
        raise ValueError("base_url must not contain query or fragment")
    normalized_base = urlunsplit(
        (parsed_base.scheme, parsed_base.netloc, parsed_base.path.rstrip("/"), "", "")
    )

    if not isinstance(endpoint_path, str):
        raise ValueError("endpoint_path must be a string")
    if _CONTROL_CHARS_RE.search(endpoint_path):
        raise ValueError("endpoint_path contains control characters")
    cleaned_path = endpoint_path.strip()
    if not cleaned_path:
        raise ValueError("endpoint_path is empty")
    if any(ch.isspace() for ch in cleaned_path):
        raise ValueError("endpoint_path contains whitespace")
    if "?" in cleaned_path or "#" in cleaned_path:
        raise ValueError("endpoint_path must not contain query or fragment")
    if cleaned_path.startswith("//"):
        raise ValueError("endpoint_path must not contain scheme or netloc")
    try:
        parsed_path = urlsplit(cleaned_path)
    except ValueError:
        raise ValueError("endpoint_path is invalid") from None
    if parsed_path.scheme or parsed_path.netloc:
        raise ValueError("endpoint_path must not contain scheme or netloc")
    if parsed_path.query or parsed_path.fragment:
        raise ValueError("endpoint_path must not contain query or fragment")
    normalized_path = cleaned_path if cleaned_path.startswith("/") else "/" + cleaned_path
    try:
        recheck_path = urlsplit(normalized_path)
    except ValueError:
        raise ValueError("endpoint_path is invalid") from None
    if recheck_path.scheme or recheck_path.netloc or recheck_path.query or recheck_path.fragment:
        raise ValueError("endpoint_path is invalid")
    return normalized_base, normalized_path


def _validate(policy: Any, name: str, warn) -> None:
    """Range checks that catch typos, not taste.  A bad value falls back to the default."""
    if isinstance(policy, EdgePolicy):
        if not 0.0 <= policy.margin <= 1.0:
            warn(f"{name}.margin={policy.margin} 不在 0–1；用默认值")
            return False
        for key in ('min_conf_change', 'min_conf_negate', 'min_conf_repeat',
                    'min_conf_because', 'min_conf_refine'):
            if not 0.0 <= getattr(policy, key) <= 1.0:
                warn(f'{name}.{key} must be between 0 and 1')
                return False
        if policy.heads_vec_top_k < 1 or policy.session_heads_top_k < 1 or policy.cross_top_k < 1:
            warn(f"{name}.*_top_k 必须 ≥1；用默认值")
            return False
        if isinstance(policy.superseded_top_k, bool) or policy.superseded_top_k < 0:
            warn(f"{name}.superseded_top_k 必须 ≥0；用默认值")
            return False
        for key in ("superseded_same_cos_min", "superseded_cos_min"):
            val = getattr(policy, key)
            if (isinstance(val, bool) or not isinstance(val, (int, float))
                    or not math.isfinite(float(val)) or not 0.0 <= float(val) <= 1.0):
                warn(f"{name}.{key}={val} 必须在 0–1；用默认值")
                return False
        bad = [k for k in policy.cross_kinds if k not in KINDS]
        if bad:
            warn(f"{name}.cross_kinds 含非法 kind {bad}；用默认值")
            return False
        if policy.max_fail_streak < 1:
            warn(f"{name}.max_fail_streak 必须 ≥1；用默认值")
            return False
        if policy.schedule not in ('immediate', 'interval', 'daily', 'weekly', 'off'):
            warn(f"{name}.schedule 必须是 immediate/interval/daily/weekly/off；用默认值")
            return False
        if policy.schedule in ('daily', 'weekly'):
            try:
                hh, mm = [int(part) for part in str(policy.schedule_at).split(':', 1)]
            except (TypeError, ValueError):
                warn(f"{name}.schedule_at 必须是 HH:MM；用默认值")
                return False
            if not (0 <= hh < 24 and 0 <= mm < 60) or not 0 <= policy.schedule_weekday <= 6:
                warn(f"{name}.schedule_at 必须是 00:00–23:59、schedule_weekday 在 0–6；用默认值")
                return False
        ps = policy.poll_seconds
        if isinstance(ps, bool) or not isinstance(ps, (int, float)) or not math.isfinite(float(ps)) or float(ps) <= 0:
            warn(f"{name}.poll_seconds 必须是 > 0 的有限数；用默认值")
            return False
    if isinstance(policy, RecallPolicy):
        if policy.budget_tokens < 100 or policy.skeleton_budget < 100:
            warn(f"{name}.*_budget 必须 ≥100；用默认值")
            return False
        if policy.rrf_k < 1 or policy.max_items < 1 or policy.top_k < 1:
            warn(f"{name}.* 计数必须 ≥1；用默认值")
            return False
        ms = policy.min_score
        if (isinstance(ms, bool) or not isinstance(ms, (int, float))
                or not math.isfinite(float(ms)) or not (0.0 <= float(ms) <= 1.0)):
            warn(f"{name}.min_score={ms} 必须在 0–1；用默认值")
            return False
        tm = policy.top1_margin
        if (isinstance(tm, bool) or not isinstance(tm, (int, float))
                or not math.isfinite(float(tm)) or not (0.0 <= float(tm) <= 1.0)):
            warn(f"{name}.top1_margin={tm} 必须在 0–1；用默认值")
            return False
        if not 0.0 <= policy.rrf_vec_weight <= 1.0:
            warn(f"{name}.rrf_vec_weight 必须在 0–1；用默认值")
            return False
        if not 0.0 <= policy.rrf_fts_weight <= 1.0:
            warn(f"{name}.rrf_fts_weight 必须在 0–1；用默认值")
            return False
        if policy.rrf_vec_weight == 0 and policy.rrf_fts_weight == 0:
            warn(f"{name}: rrf_vec_weight 与 rrf_fts_weight 不能同时为 0；用默认值")
            return False
        rank_hl = policy.recency_rank_half_life
        if (isinstance(rank_hl, bool) or not isinstance(rank_hl, (int, float))
                or not math.isfinite(float(rank_hl)) or float(rank_hl) < 0.0):
            warn(f"{name}.recency_rank_half_life 必须是 ≥0 的有限数；用默认值")
            return False
        rank_floor = policy.recency_rank_floor
        if (isinstance(rank_floor, bool) or not isinstance(rank_floor, (int, float))
                or not math.isfinite(float(rank_floor))
                or not (0.0 < float(rank_floor) <= 1.0)):
            warn(f"{name}.recency_rank_floor 必须在 (0, 1]；用默认值")
            return False
        bad = [r for r in policy.neighbour_rels if r not in RELS]
        if bad:
            warn(f"{name}.neighbour_rels 含非法 rel {bad}；用默认值")
            return False
        if policy.head_max_hops < 0 or not 0.0 <= policy.head_min_cos <= 1.0:
            warn(f"{name}.head_max_hops 必须 ≥0、head_min_cos 必须在 0–1；用默认值")
            return False
        if not 0.0 <= policy.project_suggest_min_score <= 1.0:
            warn(f"{name}.project_suggest_min_score={policy.project_suggest_min_score} 不在 0–1；用默认值")
            return False
        if not 0.0 <= policy.project_suggest_margin <= 1.0:
            warn(f"{name}.project_suggest_margin={policy.project_suggest_margin} 不在 0–1；用默认值")
            return False
        if policy.project_centroid_recent < 1:
            warn(f"{name}.project_centroid_recent 必须 ≥1；用默认值")
            return False
        half_life = policy.project_centroid_half_life_days
        if isinstance(half_life, bool) or not isinstance(half_life, (int, float)):
            warn(f"{name}.project_centroid_half_life_days 必须是数字；用默认值")
            return False
        if not math.isfinite(float(half_life)) or float(half_life) <= 0:
            warn(f"{name}.project_centroid_half_life_days 必须是 > 0 的有限数；用默认值")
            return False
    if isinstance(policy, DecisionPolicy):
        for field_name in ("timeout", "probe_timeout"):
            val = getattr(policy, field_name)
            if (isinstance(val, bool) or not isinstance(val, (int, float))
                    or not math.isfinite(float(val)) or float(val) <= 0):
                warn(f"{name}.{field_name} 必须是 > 0 的有限数；用默认值")
                return False
        if any(not str(backend_name).strip() for backend_name in policy.backends):
            warn(f"{name}.backends 里有空名字；用默认值")
            return False
    if isinstance(policy, EmbeddingPolicy):
        if policy.backend not in ("onnx", "openai"):
            warn(f"{name}.backend={policy.backend!r} 必须是 onnx/openai；用默认值")
            return False
        if policy.pooling not in ("auto", "last", "mean", "cls", "none"):
            warn(f"{name}.pooling={policy.pooling!r} 必须是 auto/last/mean/cls/none；用默认值")
            return False
        if policy.dim < 0:
            warn(f"{name}.dim={policy.dim} 必须 ≥0；用默认值")
            return False
        if policy.threads < 1:
            warn(f"{name}.threads={policy.threads} 必须 ≥1；用默认值")
            return False
        if not math.isfinite(policy.timeout) or policy.timeout <= 0:
            warn(f"{name}.timeout={policy.timeout} 必须 > 0；用默认值")
            return False
        if not isinstance(policy.normalize, bool):
            warn(f"{name}.normalize 必须是布尔值；用默认值")
            return False
        if not isinstance(policy.send_project_context, bool):
            warn(f"{name}.send_project_context 必须是布尔值；用默认值")
            return False
        if policy.backend == "openai":
            try:
                validate_openai_endpoint(policy.base_url, policy.endpoint_path)
            except ValueError as exc:
                warn(f"{name} HTTP 配置无效（{exc}）；用默认值")
                return False
    if isinstance(policy, DreamingProvider):
        if not policy.id or any(ch.isspace() for ch in policy.id):
            warn(f"{name}.id 不能为空或包含空白；已忽略")
            return False
        try:
            validate_extra_body(policy.extra_body, f"{name}.extra_body")
        except ValueError as exc:
            warn(f"{name}: {exc}；已忽略")
            return False
        if policy.protocol not in DREAM_PROTOCOLS:
            warn(f"{name}.protocol={policy.protocol!r} 必须是 {'/'.join(DREAM_PROTOCOLS)}；已忽略")
            return False
        if not _url_ok(policy.base_url):
            warn(f"{name}.base_url 必须是有效的 http(s):// 地址（不含凭据、查询或片段）；已忽略")
            return False
        if not _effort_ok(policy.reasoning_effort):
            warn(f"{name}.reasoning_effort 不可识别；已忽略")
            return False
        if policy.context_tokens < 512 or policy.max_output_tokens < 64:
            warn(f"{name}: context_tokens 必须 ≥512、max_output_tokens 必须 ≥64；已忽略")
            return False
        if policy.max_output_tokens >= policy.context_tokens:
            warn(f"{name}: max_output_tokens 必须小于 context_tokens；已忽略")
            return False
        if not math.isfinite(policy.timeout) or policy.timeout <= 0:
            warn(f"{name}.timeout 必须 > 0；已忽略")
            return False
        if not math.isfinite(policy.temperature) or not 0.0 <= policy.temperature <= 2.0:
            warn(f"{name}.temperature 必须在 0–2；已忽略")
            return False
    if isinstance(policy, DreamingLLM):
        try:
            validate_extra_body(policy.extra_body, f"{name}.extra_body")
        except ValueError as exc:
            warn(f"{name}: {exc}；用默认值")
            return False
        if policy.protocol not in DREAM_PROTOCOLS:
            warn(f"{name}.protocol={policy.protocol!r} 必须是 {'/'.join(DREAM_PROTOCOLS)}；用默认值")
            return False
        if str(policy.base_url or "").strip() and not _url_ok(policy.base_url):
            warn(f"{name}.base_url 必须是有效的 http(s):// 地址（不含凭据、查询或片段）；用默认值")
            return False
        if not _effort_ok(policy.reasoning_effort):
            warn(f"{name}.reasoning_effort 不可识别；用默认值")
            return False
        if policy.max_model_calls < 1 or policy.max_tool_calls < 0:
            warn(f"{name}: max_model_calls 必须 ≥1、max_tool_calls 必须 ≥0；用默认值")
            return False
        if policy.context_tokens < 512 or policy.max_output_tokens < 64:
            warn(f"{name}: context_tokens 必须 ≥512、max_output_tokens 必须 ≥64；用默认值")
            return False
        if policy.max_output_tokens >= policy.context_tokens:
            warn(f"{name}: max_output_tokens 必须小于 context_tokens；用默认值")
            return False
        if not math.isfinite(policy.timeout) or policy.timeout <= 0:
            warn(f"{name}.timeout 必须 > 0；用默认值")
            return False
        if not math.isfinite(policy.temperature) or not 0.0 <= policy.temperature <= 2.0:
            warn(f"{name}.temperature 必须在 0–2；用默认值")
            return False
    if isinstance(policy, DreamingPolicy):
        if (isinstance(policy.events_threshold, bool) or not isinstance(policy.events_threshold, (int, float))
                or not math.isfinite(float(policy.events_threshold)) or policy.events_threshold < 1
                or isinstance(policy.idle_minutes, bool) or not isinstance(policy.idle_minutes, (int, float))
                or not math.isfinite(float(policy.idle_minutes)) or policy.idle_minutes < 0
                or isinstance(policy.max_wait_hours, bool) or not isinstance(policy.max_wait_hours, (int, float))
                or not math.isfinite(float(policy.max_wait_hours)) or policy.max_wait_hours < 0):
            warn(f"{name}: 触发阈值必须是合法的有限非负数；用默认值")
            return False
        if policy.schedule_mode not in ("instant", "scheduled"):
            warn(f"{name}.schedule_mode={policy.schedule_mode!r} 必须是 instant/scheduled；用默认值")
            return False
        if policy.instant_mode not in ("range", "fixed"):
            warn(f"{name}.instant_mode={policy.instant_mode!r} 必须是 range/fixed；用默认值")
            return False
        for fac_name in ("change_factor", "count_decay_factor"):
            fac = getattr(policy, fac_name)
            if (isinstance(fac, bool) or not isinstance(fac, (int, float))
                    or not math.isfinite(float(fac)) or not (0.0 < float(fac) <= 1.0)):
                warn(f"{name}.{fac_name} 必须在 (0, 1] 范围内；用默认值")
                return False
        if (isinstance(policy.count_decay_start, bool)
                or not isinstance(policy.count_decay_start, int)
                or policy.count_decay_start < 1):
            warn(f"{name}.count_decay_start 必须是 >= 1 的整数；用默认值")
            return False
        for at_name in ("schedule_at", "deep_schedule_at"):
            if not _hhmm_ok(getattr(policy, at_name)):
                warn(f"{name}.{at_name}={getattr(policy, at_name)!r} 必须是 HH:MM（00:00–23:59）；用默认值")
                return False
        for wd_name in ("schedule_weekdays", "deep_schedule_weekdays"):
            if any(isinstance(d, bool) or not isinstance(d, int) or not (0 <= d <= 6)
                   for d in getattr(policy, wd_name)):
                warn(f"{name}.{wd_name} 必须只包含 0–6 的整数；用默认值")
                return False
        for dt_name in ("schedule_include_dates", "schedule_exclude_dates",
                        "deep_schedule_include_dates", "deep_schedule_exclude_dates"):
            try:
                for ds in getattr(policy, dt_name):
                    datetime.date.fromisoformat(str(ds))
            except (TypeError, ValueError):
                warn(f"{name}.{dt_name} 必须只包含 YYYY-MM-DD 日期；用默认值")
                return False
        if len(str(policy.custom_prompt or "")) > 8000:
            warn(f"{name}.custom_prompt 过长（最多 8000 字符）；用默认值")
            return False
        seen: set[str] = set()
        for idx, provider in enumerate(policy.providers):
            if not _validate(provider, f"{name}.providers[{idx}]", warn):
                return False
            if provider.id in seen:
                warn(f"{name}.providers 含重复 id {provider.id!r}")
                return False
            seen.add(provider.id)
    return True


# --------------------------------------------------------------------------- mapping

def merge(base: Optional[dict], incoming: Optional[dict]) -> dict:
    """Deep-merge *incoming* over *base*.  A ``None`` value deletes a key.

    Deleting is how the GUI undoes a setting: ``{"edges": {"margin": null}}`` drops the
    override, and the default takes over again.
    """
    out = dict(base or {})
    for key, value in (incoming or {}).items():
        if value is None:
            out.pop(key, None)
        elif isinstance(value, dict) and isinstance(out.get(key), dict) and key != "extra_body":
            out[key] = merge(out[key], value)
        else:
            out[key] = value
    return out


def _flatten(mapping: Mapping[str, Any], prefix: str = "") -> dict[str, Any]:
    """``{"edges": {"margin": 0.2}}`` and ``{"edges.margin": 0.2}`` mean the same thing."""
    flat: dict[str, Any] = {}
    for key, value in mapping.items():
        path = f"{prefix}{key}"
        if isinstance(value, Mapping) and key != "extra_body":
            flat.update(_flatten(value, prefix=f"{path}."))
        else:
            flat[path] = value
    return flat


_POLICY_FIELDS = {
    "recall": RecallPolicy,
    "edges": EdgePolicy,
    "decision": DecisionPolicy,
    "embedding": EmbeddingPolicy,
    "dreaming": DreamingPolicy,
}


def _split(path: str) -> tuple[Optional[str], str]:
    head, _, rest = path.partition(".")
    if head in _POLICY_FIELDS and rest:
        return head, rest
    return None, path


def _provider_from(raw: Any, existing: Optional[DreamingProvider], label: str,
                   emit) -> Optional[DreamingProvider]:
    if not isinstance(raw, Mapping):
        emit(f"{label} 必须是对象")
        return None
    types = _field_types(DreamingProvider)
    # Start from the current provider so partial updates keep untouched fields.
    changes: dict[str, Any] = (
        {f.name: getattr(existing, f.name) for f in fields(DreamingProvider)}
        if existing is not None else {}
    )
    for key, value in raw.items():
        if key.startswith("has_") or key.startswith("clear_"):
            # UI-only control hints; the Hermes adapter resolves credentials separately.
            continue
        if key == "models":
            try:
                changes["models"] = _as_models(value)
            except (TypeError, ValueError) as exc:
                emit(f"{label}.models={value!r} 无法解析（{exc}）")
                return None
            continue
        if key == "extra_body":
            try:
                changes["extra_body"] = validate_extra_body(value, f"{label}.extra_body")
            except ValueError as exc:
                emit(f"{label}: {exc}")
                return None
            continue
        if key not in types:
            emit(f"未知配置项 {label}.{key}（已忽略）")
            return None
        if key == "reasoning_effort":
            effort = _as_effort(value)
            if not _effort_ok(effort):
                emit(f"{label}.reasoning_effort={value!r} 不可识别")
                return None
            changes[key] = effort
            continue
        try:
            changes[key] = coerce(types[key], value)
        except (TypeError, ValueError) as exc:
            emit(f"{label}.{key}={value!r} 无法解析（{exc}）")
            return None
    if not str(changes.get("name", "")).strip():
        changes["name"] = str(changes.get("id") or (existing.name if existing else "")).strip()
    try:
        provider = DreamingProvider(**changes)
    except TypeError as exc:
        emit(f"{label} 无法构造（{exc}）")
        return None
    return provider if _validate(provider, label, emit) else None


def _apply_dreaming(current: DreamingPolicy, values: Mapping[str, Any], emit) -> Optional[DreamingPolicy]:
    """Apply ``dreaming`` leaves, including nested ``llm`` / ``deep_llm`` / providers."""
    types = _field_types(DreamingPolicy)
    changes: dict[str, Any] = {}
    llm_values: dict[str, Any] = {}
    deep_values: dict[str, Any] = {}
    clear_deep = False
    providers_given = False
    providers_value: Any = None
    providers_label = "providers"

    def _collect(prefix: str, key: str, value: Any, target: dict[str, Any],
                 cls: type) -> None:
        leaf = key[len(prefix):]
        if leaf.startswith("has_"):
            return
        field_types = _field_types(cls)
        if leaf not in field_types:
            emit(f"未知配置项 dreaming.{key}（已忽略）")
            return
        if leaf == "extra_body":
            try:
                target[leaf] = validate_extra_body(value, f"dreaming.{key}")
            except ValueError as exc:
                emit(f"dreaming.{key}: {exc}；用默认值")
            return
        try:
            target[leaf] = (_as_effort(value) if leaf == "reasoning_effort"
                            else coerce(field_types[leaf], value))
        except (TypeError, ValueError) as exc:
            emit(f"dreaming.{key}={value!r} 无法解析（{exc}）；用默认值")

    for key, value in values.items():
        if key in ("providers", "profiles"):
            providers_given = True
            providers_value = value
            providers_label = key
            continue
        if key == "deep_llm":
            if value is None:
                clear_deep = True
            else:
                emit("dreaming.deep_llm 必须是对象或 null")
            continue
        if key.startswith("llm."):
            _collect("llm.", key, value, llm_values, DreamingLLM)
            continue
        if key.startswith("deep_llm."):
            _collect("deep_llm.", key, value, deep_values, DreamingLLM)
            continue
        if key == "llm":
            emit("dreaming.llm 必须是对象")
            continue
        if key not in types:
            emit(f"未知配置项 dreaming.{key}（已忽略）")
            continue
        try:
            if key in ("schedule_weekdays", "deep_schedule_weekdays"):
                changes[key] = _as_weekdays(value)
            elif key in ("schedule_include_dates", "schedule_exclude_dates",
                         "deep_schedule_include_dates", "deep_schedule_exclude_dates"):
                changes[key] = _as_dates(value)
            else:
                changes[key] = coerce(types[key], value)
        except (TypeError, ValueError) as exc:
            emit(f"dreaming.{key}={value!r} 无法解析（{exc}）；用默认值")

    if llm_values:
        candidate = DreamingLLM(**{
            **{f.name: getattr(current.llm, f.name) for f in fields(DreamingLLM)},
            **llm_values,
        })
        if _validate(candidate, "dreaming.llm", emit):
            changes["llm"] = candidate

    if deep_values:
        endpoint_keys = {"provider_id", "protocol", "base_url", "path"}
        if current.deep_llm is not None:
            base_deep = current.deep_llm
        elif endpoint_keys & set(deep_values):
            base_deep = DreamingLLM()
        else:
            base_deep = changes.get("llm") or current.llm
        candidate = DreamingLLM(**{
            **{f.name: getattr(base_deep, f.name) for f in fields(DreamingLLM)},
            **deep_values,
        })
        if _validate(candidate, "dreaming.deep_llm", emit):
            changes["deep_llm"] = candidate
    elif clear_deep:
        changes["deep_llm"] = None

    if providers_given:
        if providers_value is None:
            changes["providers"] = ()
        elif isinstance(providers_value, (list, tuple)):
            existing = {p.id: p for p in current.providers}
            converted: list[DreamingProvider] = []
            seen: set[str] = set()
            ok = True
            for idx, raw in enumerate(providers_value):
                raw_id = str(raw.get("id") or "") if isinstance(raw, Mapping) else ""
                provider = _provider_from(raw, existing.get(raw_id),
                                          f"dreaming.{providers_label}[{idx}]", emit)
                if provider is None:
                    ok = False
                    break
                if provider.id in seen:
                    emit(f"dreaming.{providers_label} 含重复 id {provider.id!r}")
                    ok = False
                    break
                seen.add(provider.id)
                converted.append(provider)
            if ok:
                changes["providers"] = tuple(converted)
        else:
            emit(f"dreaming.{providers_label} 必须是列表")

    if not changes:
        return None
    base_kwargs = {f.name: getattr(current, f.name) for f in fields(DreamingPolicy)}
    candidate = DreamingPolicy(**{**base_kwargs, **changes})
    if _validate(candidate, "dreaming", emit):
        return candidate
    valid_changes: dict[str, Any] = {}
    for k, v in changes.items():
        single = DreamingPolicy(**{**base_kwargs, k: v})
        if _validate(single, "dreaming", lambda _msg: None):
            valid_changes[k] = v
    if not valid_changes:
        return None
    fallback = DreamingPolicy(**{**base_kwargs, **valid_changes})
    return fallback if _validate(fallback, "dreaming", lambda _msg: None) else None


def apply(base: CoreSettings, mapping: Mapping[str, Any], *, warn=None,
          strict: bool = False) -> CoreSettings:
    """Return ``base`` with every recognised key from *mapping* applied.

    Unknown keys and values that fail to coerce are reported through *warn* (a callable
    taking one string) and left at their previous value — a typo in a config file must
    never take the memory down.  Returns a new :class:`CoreSettings`; *base* is untouched.

    *strict* turns the first complaint into a :class:`ValueError` instead of a warning.
    The GUI writes with ``strict=True`` so a rejected value is never persisted; the read
    paths stay lenient.
    """
    if not mapping:
        return base
    problems: list[str] = []

    def emit(message: str) -> None:
        problems.append(message)
        if warn is not None:
            warn(message)

    top: dict[str, Any] = {}
    policies: dict[str, dict[str, Any]] = {name: {} for name in _POLICY_FIELDS}
    for path, value in _flatten(mapping).items():
        section, leaf = _split(path)
        if section is None:
            top[leaf] = value
        else:
            policies[section][leaf] = value

    replaced: dict[str, Any] = {}
    for name, values in policies.items():
        if not values:
            continue
        cls = _POLICY_FIELDS[name]
        types = _field_types(cls)
        current = getattr(base, name)
        if name == "dreaming":
            candidate = _apply_dreaming(current, values, emit)
            if candidate is not None:
                replaced[name] = candidate
            continue
        changes: dict[str, Any] = {}
        nested_changes: dict[str, dict[str, Any]] = {}
        for key, value in values.items():
            if key.startswith("has_"):
                continue
            if key not in types:
                emit(f"未知配置项 {name}.{key}（已忽略）")
                continue
            try:
                changes[key] = (_recall_budget(key, value)
                                if name == "recall" and key in _RECALL_BUDGET_MINIMUMS
                                else coerce(types[key], value))
            except (TypeError, ValueError) as exc:
                emit(f"{name}.{key}={value!r} 无法解析（{exc}）；用默认值")
                continue
        if nested_changes:
            llm_current = current.llm
            llm_candidate = DreamingLLM(
                **{**{f.name: getattr(llm_current, f.name) for f in fields(DreamingLLM)},
                   **nested_changes.get("llm", {})})
            if _validate(llm_candidate, f"{name}.llm", emit):
                changes["llm"] = llm_candidate
        if changes:
            candidate = cls(**{**{f.name: getattr(current, f.name) for f in fields(cls)}, **changes})
            if _validate(candidate, name, emit):
                replaced[name] = candidate

    top_types = _field_types(CoreSettings)
    top_changes: dict[str, Any] = {}
    for key, value in top.items():
        if key not in top_types or key in _POLICY_FIELDS:
            emit(f"未知配置项 {key}（已忽略）")
            continue
        try:
            top_changes[key] = (_as_lang(value) if key in ("language", "ui_language")
                                else coerce(top_types[key], value))
        except (TypeError, ValueError) as exc:
            emit(f"{key}={value!r} 无法解析（{exc}）；用默认值")


    if strict and problems:
        raise ValueError(problems[0])
    if not replaced and not top_changes:
        return base
    return _replace(base, **{**top_changes, **replaced})


def _replace(settings: CoreSettings, **changes: Any) -> CoreSettings:
    values = {f.name: getattr(settings, f.name) for f in fields(CoreSettings)}
    values.update(changes)
    return CoreSettings(**values)


def describe(settings: CoreSettings) -> dict[str, Any]:
    """Plain-dict snapshot (logs, diagnostics, ``--print-settings``)."""
    def plain(value: Any) -> Any:
        if is_dataclass(value) and not isinstance(value, type):
            return {g.name: plain(getattr(value, g.name)) for g in fields(value)}
        if isinstance(value, (list, tuple)):
            return [plain(item) for item in value]
        return value

    out: dict[str, Any] = {}
    for f in fields(CoreSettings):
        out[f.name] = plain(getattr(settings, f.name))
    return out
