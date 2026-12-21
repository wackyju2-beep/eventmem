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

__all__ = [
    "KINDS",
    "RELS",
    "EdgePolicy",
    "DecisionPolicy",
    "RecallPolicy",
    "EmbeddingPolicy",
    "DreamingLLM",
    "DreamingPolicy",
    "CoreSettings",
    "DEFAULT_SETTINGS",
    "apply",
    "coerce",
    "validate_openai_endpoint",
]

#: Stored values.  Never translated, never configurable: they are the schema.
KINDS = ("决定", "尝试", "结果", "变更", "教训")
RELS = ("改变", "否定", "重复", "因为", "细化")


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
    schedule: str = "interval"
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

    budget_tokens: int = 600
    skeleton_budget: int = 850
    user_preferences_chars: int = 3000
    project_context_chars: int = 4000
    skeleton_max: int = 5
    top_k: int = 20
    max_items: int = 12
    min_score: float = 0.35
    rrf_k: int = 60
    #: RRF 两路的相对权重（0–1）。默认向量 1.0、字面 FTS 0.30：FTS 只作补充。
    rrf_vec_weight: float = 1.0
    rrf_fts_weight: float = 0.30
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


@dataclass(frozen=True)
class DreamingLLM:
    """独立于判边/抽取的 OpenAI-compatible Chat Completions 配置（dreaming.llm）。"""

    base_url: str = ""
    path: str = "/v1/chat/completions"
    model: str = ""
    timeout: float = 60.0
    max_model_calls: int = 10
    max_tool_calls: int = 30
    temperature: float = 0.2
    #: Deep Dreaming 按模型实际上下文窗口扣除指令、工具和输出预留后装入事件。
    context_tokens: int = 8192
    max_output_tokens: int = 1200


@dataclass(frozen=True)
class DreamingPolicy:
    """v0.7.0 M1：Incremental Dreaming 的触发条件与独立模型。"""

    enabled: bool = False
    events_threshold: int = 30
    idle_minutes: float = 60.0
    max_wait_hours: float = 24.0
    llm: DreamingLLM = field(default_factory=DreamingLLM)
    #: 可选：追加到 Deep Dreaming 各阶段系统提示后的用户补充说明。
    custom_prompt: str = ""


@dataclass(frozen=True)
class CoreSettings:
    """Everything one core instance needs.  Frozen: replace it, never mutate it."""

    #: events.db path.  Empty means "the adapter did not say" and the core refuses to open.
    db_path: str = ""
    #: ``zh`` / ``en`` / ``""`` (auto-detect).  Adapters normally pass the host language.
    language: str = ""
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


def _as_rel_tuple(value: Any) -> tuple[str, ...]:
    if isinstance(value, str):
        parts = [p for p in value.replace("/", ",").replace(" ", ",").split(",") if p]
    else:
        parts = [str(p) for p in value]
    return tuple(parts)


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
        if policy.poll_seconds <= 0:
            warn(f"{name}.poll_seconds 必须 > 0；用默认值")
            return False
    if isinstance(policy, RecallPolicy):
        if policy.budget_tokens < 100 or policy.skeleton_budget < 100:
            warn(f"{name}.*_budget 必须 ≥100；用默认值")
            return False
        if policy.rrf_k < 1 or policy.max_items < 1 or policy.top_k < 1:
            warn(f"{name}.* 计数必须 ≥1；用默认值")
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
        if policy.timeout <= 0 or policy.probe_timeout <= 0:
            warn(f"{name}: timeout/probe_timeout 必须 > 0；用默认值")
            return False
        if any(not str(name).strip() for name in policy.backends):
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
        if policy.backend == "openai":
            try:
                validate_openai_endpoint(policy.base_url, policy.endpoint_path)
            except ValueError as exc:
                warn(f"{name} HTTP 配置无效（{exc}）；用默认值")
                return False
    if isinstance(policy, DreamingLLM):
        if policy.max_model_calls < 1 or policy.max_tool_calls < 0:
            warn(f"{name}: max_model_calls 必须 ≥1、max_tool_calls 必须 ≥0；用默认值")
            return False
        if policy.context_tokens < 512 or policy.max_output_tokens < 64:
            warn(f"{name}: context_tokens 必须 ≥512、max_output_tokens 必须 ≥64；用默认值")
            return False
        if not math.isfinite(policy.timeout) or policy.timeout <= 0:
            warn(f"{name}.timeout 必须 > 0；用默认值")
            return False
    if isinstance(policy, DreamingPolicy):
        if policy.events_threshold < 1 or policy.idle_minutes < 0 or policy.max_wait_hours < 0:
            warn(f"{name}: 触发阈值不能为负；用默认值")
            return False
        if len(str(policy.custom_prompt or "")) > 8000:
            warn(f"{name}.custom_prompt 过长（最多 8000 字符）；用默认值")
            return False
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
        elif isinstance(value, dict) and isinstance(out.get(key), dict):
            out[key] = merge(out[key], value)
        else:
            out[key] = value
    return out


def _flatten(mapping: Mapping[str, Any], prefix: str = "") -> dict[str, Any]:
    """``{"edges": {"margin": 0.2}}`` and ``{"edges.margin": 0.2}`` mean the same thing."""
    flat: dict[str, Any] = {}
    for key, value in mapping.items():
        path = f"{prefix}{key}"
        if isinstance(value, Mapping):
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
        changes: dict[str, Any] = {}
        nested_changes: dict[str, dict[str, Any]] = {}
        for key, value in values.items():
            if name == "dreaming" and key.startswith("llm."):
                leaf = key[4:]
                llm_types = _field_types(DreamingLLM)
                if leaf not in llm_types:
                    emit(f"未知配置项 {name}.{key}（已忽略）")
                    continue
                try:
                    nested_changes.setdefault("llm", {})[leaf] = coerce(llm_types[leaf], value)
                except (TypeError, ValueError) as exc:
                    emit(f"{name}.{key}={value!r} 无法解析（{exc}）；用默认值")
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
            top_changes[key] = coerce(top_types[key], value)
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
