"""eventmem.recall — 检索 → RRF 融合 → 按优先级装填 → 按项目分组渲染。

设计：``notes/memory-arch-v2.1.md`` §6。三条铁律：

1. **装填顺序 ≠ 渲染顺序。** 先按优先级（①RRF 命中+一跳邻居 ②同会话邻居）
   在 token 预算内装填并整条裁剪，最后才按 ``(ts, id)`` 全局正序（旧→新）渲染。
   项目背景与现状由前置记忆（``summary.md`` + ``context.md``）承担，不再在召回里塞固定骨架。
2. **链要双向取全。** 命中「改变/否定」链上任意一条，就带出整条连通分量。只向前追
   前驱会漏掉新值（命中旧事件时把三个月的 256G 当今天的事实），只向后追新会丢掉
   旧值（"以前是 256G"拼不出来）。
3. **同一会话不重复给正文。** 传 ``state`` 时，已经渲染过的 id 只留 ``#id … 同上文``
   指针。

输出为空串表示"没有可注入的记忆"，调用方据此不注入。
"""

from __future__ import annotations

import hashlib
import logging
import math
import re
import struct
import threading
import time
import weakref
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any, Iterable, Sequence

from .front_memory import FrontMemory
from .i18n import kind_label, rel_label, tr  # noqa: E402
from .settings import RecallPolicy  # noqa: E402

try:  # numpy 可选：没有它就纯 Python 点积，结果一致
    import numpy as _np
except Exception:  # noqa: BLE001
    _np = None

logger = logging.getLogger(__name__)

#: Everything the knobs below used to be.  The names stay importable (tests and older
#: adapters read them) but the single source is :class:`eventmem_core.settings.RecallPolicy`.
_POLICY = RecallPolicy()

RRF_K = _POLICY.rrf_k
RRF_VEC_WEIGHT = _POLICY.rrf_vec_weight
RRF_FTS_WEIGHT = _POLICY.rrf_fts_weight
#: 不做序号衰减的事件类型（决定与教训长期有效）。
DECAY_EXEMPT_KINDS = frozenset({"决定", "教训"})
TOP1_MARGIN = _POLICY.top1_margin
RECENCY_RANK_HALF_LIFE = _POLICY.recency_rank_half_life
RECENCY_RANK_FLOOR = _POLICY.recency_rank_floor
#: 失效直命中在装填优先级里的秩惩罚：排到约第 6 条之后，而不是无条件踢到队尾。
#: 高相关的旧值（如「之前是 256G」）仍有机会进块，弱相关旧值则自然被活跃命中挤掉。
STALE_RANK_PENALTY = 6
CHAIN_RELS = ("改变", "否定")
#: 失效判定与降权的置信度门槛：低于 STALE_MIN_CONF 不标失效也不降权；
#: 介于 [STALE_MIN_CONF, STALE_FULL_CONF) 按比例软降权；>= STALE_FULL_CONF 满额降权。
STALE_MIN_CONF = 0.70
STALE_FULL_CONF = 0.85
#: 块内标注与 Tier-1 定向补拉的正向语境关系（不抢 Tier-0 主命中槽位）。
CONTEXT_RELS = ("因为", "细化")
CONTEXT_MIN_CONF = 0.75
CONTEXT_EXPAND_SEEDS = 3
CONTEXT_EXPAND_PER_SEED = 1
CONTEXT_NOTES_PER_LINE = 2


def _edge_conf(item: dict) -> float:
    """读取边置信度；缺省或 None 视为 1.0（兼容旧 FakeStore/历史数据）。"""
    raw = item.get("conf")
    if raw is None:
        return 1.0
    try:
        return float(raw)
    except (TypeError, ValueError):
        return 1.0


def _stale_penalty_for_conf(conf: float, base_penalty: int) -> float:
    """按置信度计算失效秩惩罚：低置信 0，中置信线性软降权，高置信满额。"""
    if base_penalty <= 0 or conf < STALE_MIN_CONF:
        return 0.0
    if conf >= STALE_FULL_CONF:
        return float(base_penalty)
    frac = (conf - STALE_MIN_CONF) / (STALE_FULL_CONF - STALE_MIN_CONF)
    return 1.0 + frac * max(0.0, float(base_penalty) - 1.0)
# 只带一跳：命中旧值→拖出新值，命中新值→拖出被取代的旧值。整链会退化成整库
# （实测 56 条事件在一个 改变/否定 连通分量里），把预算和槽位吃光。
CHAIN_MAX_DEPTH = _POLICY.chain_max_depth
#: 每轮命中段的预算（保守估算：CJK 1 字≈1 token）
DEFAULT_BUDGET = _POLICY.budget_tokens
UNFILED = "未归类"
HEADER = "需要原文用 expand(#id)"
#: 同会话内重复命中的条目：只留编号（不占条目配额，也不占正文预算），最多记几个
REPEAT_MAX = _POLICY.repeat_max
REPEAT_NOTE = "同上文"



def unfiled() -> str:
    """Display name for an event with no project."""
    return tr(UNFILED, "unfiled")


def header_text() -> str:
    """One-line reminder printed with the block."""
    return tr(HEADER, "full text: expand(#id)")


def repeat_note() -> str:
    """Pointer line for items already rendered earlier in the session."""
    return tr(REPEAT_NOTE, "see above")


def invalid_mark(stamp: str, rel: str, src_id: "int | None" = None) -> str:
    """``已失效·被#20(11-06)取代`` — the mark put on an event that a newer one replaced."""
    ref = ("#%d(%s)" % (int(src_id), stamp)) if src_id is not None else stamp
    if rel == "改变":  # noqa: SIM108 - one comparison, two languages
        return tr("已失效·被%s取代" % ref, "superseded by %s" % ref)
    return tr("已失效·被%s否定" % ref, "negated by %s" % ref)


def current_mark() -> str:
    """``当前`` — the mark on the value recall resolved as the latest one for that slot."""
    return tr("当前", "current")


#: 一个事件的「有效性状态」，用于跨轮去重比较（v0.6.5）：``(rel, 标记源 id)``。
#: ``("active", None)`` 仍然是有效现状；``("current", None)`` 是被 ``resolve_current``
#: 判定的最新值；``("改变", id)`` / ``("否定", id)`` 是失效标记 + 取代/否定它的那条边。
ACTIVE_STATUS: tuple[str, "int | None"] = ("active", None)
CURRENT_STATUS: tuple[str, "int | None"] = ("current", None)


@dataclass
class RecallState:
    """跨轮召回状态，每会话一份。

    - ``seen_state``：本会话「上次真正渲染该事件正文时」的有效性状态 → 再次命中时只输出
      ``#id`` 指针，**除非状态变了**：首轮给的是活跃事实，之后后台判边写入了 ``否定``/``改变``
      入边（或人工/重标定改了边），同一 id 必须能重新完整渲染纠正后的内容与标记。
    - ``seen_ids``：``seen_state`` 的只读兼容视图（v0.6.4 及以前的 API 只读 ``set[int]``）：
      迭代/包含/``len`` 照旧，``update()`` 把 id 记成活跃状态。
    - ``front_project_hashes``：本会话已经给过的项目前置记忆 ``{project_name: sha256}``
      （只哈希正文，不哈希 suggested/bound 标题行，避免绑定同一项目时重发整篇 ``context.md``）。
    - ``project_hint_catalog``：本会话上次发送 ``project_hint`` 时的活跃项目目录摘要
      （按项目名排序后的 ``(name, summary)`` sha256）。
    - ``project_hint_shown``：当前目录摘要下本会话已经展示过的项目名集合。

    不传 state 的调用是无状态的（不去重），老行为不变。
    """

    seen_state: dict[int, tuple[str, "int | None"]] = field(default_factory=dict)
    front_project_hashes: dict[str, str] = field(default_factory=dict)
    project_hint_catalog: str = ""
    project_hint_shown: set[str] = field(default_factory=set)

    @property
    def seen_ids(self) -> "_SeenIdsView":
        """``seen_state`` 的 ``set[int]`` 兼容视图（写操作记为活跃）。"""
        return _SeenIdsView(self)


class _SeenIdsView:
    """``RecallState.seen_state`` 的 ``set[int]`` 兼容视图。"""

    __slots__ = ("_state",)

    def __init__(self, state: RecallState) -> None:
        self._state = state

    def __iter__(self):
        return iter(self._state.seen_state)

    def __len__(self) -> int:
        return len(self._state.seen_state)

    def __contains__(self, eid: Any) -> bool:
        try:
            return int(eid) in self._state.seen_state
        except (TypeError, ValueError):
            return False

    def __repr__(self) -> str:
        return "seen_ids(%s)" % sorted(self._state.seen_state)

    def add(self, eid: Any) -> None:
        try:
            self._state.seen_state[int(eid)] = ACTIVE_STATUS
        except (TypeError, ValueError):
            return

    def update(self, ids: Any) -> None:
        for eid in ids or ():
            self.add(eid)

    def discard(self, eid: Any) -> None:
        try:
            self._state.seen_state.pop(int(eid), None)
        except (TypeError, ValueError):
            return

    def clear(self) -> None:
        self._state.seen_state.clear()


@dataclass
class RenderResult:
    """``_render`` 的返回值：块文本 + 这一轮真正渲染了正文 / 只给了指针的 id + 项目集合。"""

    text: str = ""
    new_ids: set[int] = field(default_factory=set)
    repeat_ids: set[int] = field(default_factory=set)
    projects: set[str] = field(default_factory=set)

# 换过 embedding 模型之后，库里两种维度的向量不能按前缀比余弦（那排的是前段能量，
# 不是语义）。只告警一次，避免每轮刷屏。
_DIM_WARNED = False


def _warn_dim_mismatch(dim: int, skipped: int) -> None:
    global _DIM_WARNED
    if _DIM_WARNED or not skipped:
        return
    _DIM_WARNED = True
    logger.warning(
        "eventmem: %d stored vectors are not %d-dim and were ignored; re-embed the library "
        "after changing the embedding model", skipped, dim,
    )


# --------------------------------------------------------------------------- token 估算


def estimate_tokens(text: str) -> int:
    """保守估算：宽字符（CJK/全角/假名/谚文）1 字≈1 token，其他 4 字符≈1 token，向上取整。"""
    if not text:
        return 0
    wide = sum(1 for ch in text if ord(ch) >= 0x2E80)
    narrow = len(text) - wide
    return wide + (narrow + 3) // 4


# --------------------------------------------------------------------------- 时间过滤


def _parse_time(value: Any, *, end_of_day: bool = False, noon: bool = False,
                name: str = "after") -> "float | None":
    """``after`` / ``before`` / ``around``：``YYYY-MM-DD`` 或 Unix 时间戳（秒）。

    日期按**本地时区**解释：``after=2026-11-03`` 从当天 00:00:00 起（闭区间），
    ``before=2026-11-03`` 到当天 23:59:59 止（所以「一整天」都算在闭区间里），
    ``around=2026-11-03`` 取当天 12:00 作为「某天附近」的中心。
    非法输入抛 :class:`ValueError`（daemon 据此回 400），绝不静默忽略。
    """
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError("%s: bool is not a timestamp" % name)
    if isinstance(value, (int, float)):
        ts = float(value)
    else:
        text = str(value).strip()
        if not text:
            raise ValueError("%s is empty" % name)
        try:
            ts = float(text)
        except ValueError:
            ts = None
        if ts is None:
            for fmt in ("%Y-%m-%d", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M:%S"):
                try:
                    parsed = time.strptime(text, fmt)
                except ValueError:
                    continue
                if fmt == "%Y-%m-%d" and (end_of_day or noon):
                    hour = 23 if end_of_day else 12
                    minute = 59 if end_of_day else 0
                    second = 59 if end_of_day else 0
                    ts = time.mktime((parsed.tm_year, parsed.tm_mon, parsed.tm_mday,
                                      hour, minute, second, -1, -1, -1))
                else:
                    ts = time.mktime(parsed)
                break
            else:
                raise ValueError(
                    "%s=%r 不是日期（YYYY-MM-DD）也不是 Unix 时间戳" % (name, value))
    if not math.isfinite(ts):
        raise ValueError("%s=%r 不是有限时间戳" % (name, value))
    return float(ts)


#: ``around`` 模式下相关性在融合分里的权重（时间近邻占其余部分）。
#: 相关性仍然主导：高相关但离目标日期很远的事件不会被当天的无关条目挤掉。
NEAR_REL_WEIGHT = 0.65


def resolve_time_window(after: Any = None, before: Any = None, around: Any = None,
                        window_days: Any = 7.0) -> tuple["float | None", "float | None",
                                                                "float | None", float]:
    """校验并归一化时间查询参数；daemon 与 :func:`recall` 共用同一套规则。

    返回 ``(after_ts, before_ts, around_ts, window_days)``；非法值抛 ``ValueError``，
    HTTP 层据此回 400，绝不静默忽略。
    """
    try:
        days = float(window_days)
    except (TypeError, ValueError):
        raise ValueError("window_days 必须是 > 0 的有限数") from None
    if not math.isfinite(days) or days <= 0.0:
        raise ValueError("window_days 必须是 > 0 的有限数")
    after_ts = _parse_time(after, name="after")
    before_ts = _parse_time(before, end_of_day=True, name="before")
    around_ts = _parse_time(around, noon=True, name="around")
    if after_ts is not None and before_ts is not None and after_ts > before_ts:
        raise ValueError("after 不能晚于 before")
    return after_ts, before_ts, around_ts, days


def _rank_near(hits: "list[tuple[int, float]]", events: dict[int, dict],
               center_ts: float, window_days: float) -> "list[tuple[int, float]]":
    """``around`` 排序：相关性（RRF 名次）+ 时间近邻分做归一化加权融合。

    时间近邻分 ``1 / (1 + (Δt/τ)^2)``，``Δt`` 以天计、``τ=window_days``；相关性用
    ``1/sqrt(rank+1)`` 归一化（与 RRF 的秩衰减同形）。**不做 rank_rel + rank_time 的
    线性相加**：两路量纲不同，直接相加会让「当天但完全无关」的条目霸榜。
    """
    try:
        tau = float(window_days)
    except (TypeError, ValueError):
        tau = 7.0
    if not math.isfinite(tau) or tau <= 0.0:
        raise ValueError("window_days 必须是 > 0 的有限数")
    fused: list[tuple[float, int, int]] = []
    for idx, (eid, _score) in enumerate(hits):
        ev = events.get(eid) or {}
        try:
            ev_ts = float(ev.get("ts") or 0.0)
        except (TypeError, ValueError):
            ev_ts = 0.0
        dt_days = abs(ev_ts - float(center_ts)) / 86400.0
        time_score = 1.0 / (1.0 + (dt_days / tau) ** 2)
        relevance = 1.0 / math.sqrt(idx + 1.0)
        fused.append((NEAR_REL_WEIGHT * relevance + (1.0 - NEAR_REL_WEIGHT) * time_score,
                      idx, eid))
    fused.sort(key=lambda row: (-row[0], row[1]))
    return [(eid, score) for score, _idx, eid in fused]


# --------------------------------------------------------------------------- 召回主入口


@dataclass
class _Candidates:
    body: list[dict]
    hits: list[tuple[int, float]]
    marks: dict[int, str]
    shown: set[int]
    status: dict
    around_ts: float | None
    vec_scores: dict[int, float]


def graph_hits(store, encoder, query: str, *, policy: RecallPolicy, top: int) -> list[dict]:
    """Use chat priorities before token packing, without touching a conversation."""
    ranked = _rank_candidates(store, encoder, query, pol=policy, top_k=max(top, policy.top_k))
    if not ranked:
        return []
    direct = dict(ranked.hits)
    result = []
    for event in ranked.body[:top]:
        eid = int(event["id"])
        hit = {"id": eid, "related": eid not in direct, "stale": bool(ranked.marks.get(eid))}
        # Only a direct vector match has a meaningful cosine similarity.
        if eid in direct and eid in ranked.vec_scores:
            hit["score"] = ranked.vec_scores[eid]
        result.append(hit)
    return result


def _rank_candidates(store, encoder, query, *, pol, top_k=None, qvec=None,
                     min_score=None, top1_margin=None, stale_rank_penalty=None,
                     state=None, after=None, before=None, around=None,
                     window_days=7.0, include_stale=False) -> _Candidates | None:
    top_k = pol.top_k if top_k is None else int(top_k)
    min_score = pol.min_score if min_score is None else float(min_score)
    stale_penalty = STALE_RANK_PENALTY if stale_rank_penalty is None else int(stale_rank_penalty)
    after_ts, before_ts, around_ts, window_days = resolve_time_window(
        after, before, around, window_days)
    if include_stale:
        stale_penalty = 0
    time_query = after_ts is not None or before_ts is not None or around_ts is not None
    q = query.strip() if isinstance(query, str) else ""
    if not q or store is None or int(top_k) <= 0:
        return None

    # 时间查询先捞一个更宽的候选池：过滤/近邻排序都要有东西可挑；普通召回仍只取 top_k。
    # after/before 下发到两路检索的 SQL：否则近期事件一多，历史时间窗会被全局 top-N 挤空。
    pool = max(int(top_k), 40) if time_query else int(top_k)
    vec_scores: dict[int, float] = {}
    eff_top1_margin = 0.0 if time_query else (
        pol.top1_margin if top1_margin is None else float(top1_margin)
    )
    hits = _fuse(store, encoder, q, pool, float(min_score), qvec=qvec,
                 rrf_k=pol.rrf_k, vec_weight=pol.rrf_vec_weight,
                 fts_weight=pol.rrf_fts_weight,
                 after_ts=after_ts, before_ts=before_ts,
                 vec_scores=vec_scores, top1_margin=eff_top1_margin)
    if not hits:
        return None

    hit_ids = [eid for eid, _score in hits]
    events: dict[int, dict] = {}
    for ev in _get_events(store, hit_ids):
        if isinstance(ev, dict) and ev.get("id") is not None:
            try:
                events[int(ev["id"])] = ev
            except (TypeError, ValueError):
                continue

    # 项目内事件序号衰减：停更再久不掉分，爆写一天时旧过程态自然让位。
    # 时间查询（after/before/around）与 include_stale=True 时关闭。
    if not time_query and not include_stale:
        hits = _apply_recency_decay(
            store, hits, events, vec_scores=vec_scores,
            half_life=pol.recency_rank_half_life, floor=pol.recency_rank_floor,
            hybrid=(bool(vec_scores) and pol.rrf_fts_weight > 0 and pol.rrf_vec_weight > 0),
        )

    # 闭区间过滤在候选阶段生效：先按时间筛，再谈排序/预算。
    if after_ts is not None or before_ts is not None:
        kept: list[tuple[int, float]] = []
        for eid, score in hits:
            try:
                ev_ts = float(events[eid].get("ts") or 0.0)
            except (KeyError, TypeError, ValueError):
                continue
            if after_ts is not None and ev_ts < after_ts:
                continue
            if before_ts is not None and ev_ts > before_ts:
                continue
            kept.append((eid, score))
        hits = kept
    # around：先让整个放宽后的候选池参与时间近邻融合，融合完再截。截在融合之前
    # 会把第 21–40 名里「当天且高相关」的事件挡在门外，等于白拉宽了候选池。
    # 截在融合之后只决定最终排序结果里取前 N 条，弱相关项仍会被融合分自然甩到后面。
    if around_ts is not None and hits:
        hits = _rank_near(hits, events, around_ts, window_days)
        hits = hits[:max(int(top_k), 20)]

    order = [eid for eid in (eid for eid, _s in hits) if eid in events]
    if not order:
        return None

    # 本会话之前已经给过正文、且有效性状态没变的 id（跨轮）；basket 内去重是另一码事。
    # 状态在这一轮结束时才写回，避免「本轮算完但被预算裁掉」的条目被误记为已看。
    marks: dict[int, str] = {}
    mark_confs: dict[int, float] = {}
    status: dict[int, tuple[str, "int | None"]] = {}
    chain_cache: dict[int, list[dict]] = {}
    chain_pool: dict[int, dict] = {}

    def status_of(eid: int) -> tuple[str, "int | None"]:
        return status.get(int(eid), ACTIVE_STATUS)

    def seen_shown() -> set[int]:
        if state is None:
            return set()
        return {int(eid) for eid, prev in state.seen_state.items() if prev == status_of(eid)}

    def pull_chain(seed_id: int) -> list[dict]:
        if seed_id in chain_cache:
            return chain_cache[seed_id]
        chain = _chain(store, seed_id, pol.chain_max_depth)
        chain_cache[seed_id] = chain
        for member in chain:
            if isinstance(member, dict) and member.get("id") is not None:
                try:
                    chain_pool[int(member["id"])] = member
                except (TypeError, ValueError):
                    continue
        return chain

    # ① 有效性校验与图展开解耦（v0.6.5）：图仍然只展开一跳，但「它现在还有没有效」
    #    必须看**全库**入边。一条 ``WHERE dst IN (...)`` 的批量 SQL 拿外部 改变/否定 边，
    #    与链自带的 superseded_by 取「最新者」，于是 #2 在 1 跳外被 #3 否定时也能标成
    #    [已失效·被MM-DD否定]，不会再以「未失效普通事实」的身份裸露给主模型。
    #    先把所有命中的链展开并池化（命中段本来也要逐条展开），再一次性批量校验，
    #    避免「边展开边标记」变成 N+1 查询。
    for eid in order:
        pull_chain(eid)
    if chain_pool:
        _mark_superseded(store, list(chain_pool.values()), marks, status,
                         mark_confs=mark_confs)
    # 「同上文」视图必须在批量失效校验**之后**取：此时 status 才是真实状态。
    # 否则首轮看过的事件被后台否定后，这一轮仍会被当成未变条目只给指针。
    shown = seen_shown()

    # ② 命中段：按 RRF 从高到低遍历，每条带出**一跳**的 改变/否定 邻居
    #    （命中旧值→拖出新值，命中新值→拖出被取代的旧值）。
    #    装填优先级用 (tier, effective_rank, seq) 表达，而不是把失效命中硬踢到队尾：
    #    高相关旧值仍可能进块，弱相关旧值自然会落到活跃命中之后被预算淘汰。
    priority: dict[int, tuple[tuple[int, float, int], dict]] = {}
    seq = 0

    def in_window(ev: dict) -> bool:
        """时间查询的闭区间判定：窗外的正文一律不进候选队列。

        链邻居、``resolve_current`` 追出来的新值、同会话邻居都可能落在窗外；只在
        ``hits`` 上过滤会让它们从别的路径混进输出块，预算紧时还会挤掉窗内命中。
        **失效标记不受影响**：标记由 ``_mark_superseded`` 用全库入边算出来，
        窗内事件被窗外事件取代/否定时照样带 ``[已失效·被MM-DD取代/否定]``。
        """
        if after_ts is None and before_ts is None:
            return True
        try:
            ev_ts = float(ev.get("ts") or 0.0)
        except (TypeError, ValueError):
            return False
        if after_ts is not None and ev_ts < after_ts:
            return False
        if before_ts is not None and ev_ts > before_ts:
            return False
        return True

    def push(ev: Any, tier: int, effective_rank: float) -> bool:
        """加入候选；同一 id 从多条路径出现时保留更优（更小）的优先级键。"""
        nonlocal seq
        if not isinstance(ev, dict) or ev.get("id") is None:
            return False
        try:
            eid = int(ev["id"])
        except (TypeError, ValueError):
            return False
        if not in_window(ev):
            return False
        seq += 1
        key = (int(tier), float(effective_rank), seq)
        old = priority.get(eid)
        if old is not None and old[0] <= key:
            return False
        priority[eid] = (key, ev)
        return True

    new_hits = [eid for eid in order if eid not in shown]
    resolved: set[int] = set()

    def resolve_current(seed_ev: dict, rank: int) -> "dict | None":
        """Old hit → walk 改变 to the latest value of the same slot; add only that one.

        关系浏览仍然只展开一跳（``pull_chain``）；这里只回答「现在是多少」。走不动
        （分叉 / cos 太低 / 超过跳数）就返回 None，行为与加这个功能之前完全一样。
        末端继承原命中的 RRF 顺位，保证它排在同顺位的活跃命中附近。
        """
        try:
            seed = int(seed_ev["id"])
        except (KeyError, TypeError, ValueError):
            return None
        if seed in resolved:
            return None
        resolved.add(seed)
        if not pol.head_resolve:
            return None
        fn = getattr(store, "resolve_head", None)
        if not callable(fn):
            return None
        try:
            info = fn(seed, max_hops=pol.head_max_hops, min_cos=pol.head_min_cos)
        except Exception:  # noqa: BLE001 - resolution is an extra, never a failure
            return None
        head = info.get("event") if isinstance(info, dict) else None
        if not isinstance(head, dict) or head.get("id") is None:
            return None
        try:
            hid = int(head["id"])
        except (TypeError, ValueError):
            return None
        if hid == seed:
            return None
        existing = marks.get(hid)
        if existing is not None and existing != current_mark():
            return None                # 防御：已判失效的末端不许被覆盖成「当前」
        if _event_superseded(store, head, events):
            _mark_superseded(store, [head], marks, status)
            return None                # 末端自身还有更新的否定/改变入边
        existed = hid in priority
        push(head, 0, float(rank))
        if not (existed or hid in priority):
            return None
        marks[hid] = current_mark()
        status[hid] = CURRENT_STATUS
        # 末端可能已经被别的路径以更优键放进候选；这时它仍然回答「现在是多少」，
        # 后续链成员仍应按 head 做“跳过中间跳”的裁剪。
        return head

    def newer(ev: Any, than: dict) -> bool:
        try:
            return (float(ev.get("ts") or 0.0), int(ev.get("id") or 0)) > (
                float(than.get("ts") or 0.0), int(than.get("id") or 0))
        except (AttributeError, TypeError, ValueError):
            return False

    for rank, eid in enumerate(order):
        ev = events[eid]
        members = pull_chain(eid)              # 先算失效标记，再决定入队顺序
        stale = bool(marks.get(eid))
        head: dict | None = None
        if stale:
            if include_stale:
                # 历史视角：旧决定/历史原因按原始相关度参与排序，不降权、不做 [当前] 替换。
                push(ev, 0, float(rank))
            else:
                # 失效直命中：先解析当前值（继承原 RRF 顺位），自身按置信度软降权往后放。
                eff_penalty = _stale_penalty_for_conf(mark_confs.get(eid, 1.0), stale_penalty)
                head = resolve_current(ev, rank)
                push(ev, 0, rank + eff_penalty)
        else:
            push(ev, 0, float(rank))
        # 重复命中只给指针：不在本轮展开它的链，保持跨轮语义与旧行为一致。
        if eid not in new_hits:
            continue
        for member in members:
            if not isinstance(member, dict) or member.get("id") is None:
                continue
            try:
                mid = int(member["id"])
            except (KeyError, TypeError, ValueError):
                continue
            # 已经知道末端时不再把中间那一跳塞进来（256G→1T→2T 只给 256G 和 2T）。
            if head is not None and newer(member, ev):
                continue
            if marks.get(mid):
                # 非直命中的失效链成员只是被顺带拖出来的旧邻居：Tier 1，最后补。
                push(member, 1, float(rank))
            else:
                # 活跃的一跳链成员：Tier 0，但排在本条直命中之后。
                push(member, 0, rank + 0.5)

    # ②.2 Tier-1 语境补拉：对前若干条高相关新命中，按置信度各补 1 条高置信 因为/细化 邻居。
    #      排在 Tier 1（绝不挤掉任何 Tier 0 直命中），且优于 Tier 2 同会话邻居。
    seed_pairs = [(rank, eid) for rank, eid in enumerate(order[:CONTEXT_EXPAND_SEEDS])
                  if eid in new_hits]
    if seed_pairs:
        seed_ids = [eid for _rank, eid in seed_pairs]
        ctx_out = _batch_outbound_edges(store, seed_ids, rels=CONTEXT_RELS)
        ctx_in = _batch_inbound_edges(store, seed_ids, rels=CONTEXT_RELS)
        expand_plan: list[tuple[int, int]] = []
        expand_ids: list[int] = []
        planned_set: set[int] = set()
        for rank, eid in seed_pairs:
            cands: list[tuple[float, int]] = []
            for edge in ctx_out.get(eid, ()):
                if edge.get("rel") not in CONTEXT_RELS:
                    continue
                conf = _edge_conf(edge)
                if conf < CONTEXT_MIN_CONF:
                    continue
                try:
                    oid = int(edge.get("dst"))
                except (TypeError, ValueError):
                    continue
                if oid != eid and oid not in priority and oid not in planned_set:
                    cands.append((conf, oid))
            for edge in ctx_in.get(eid, ()):
                if edge.get("rel") not in CONTEXT_RELS:
                    continue
                conf = _edge_conf(edge)
                if conf < CONTEXT_MIN_CONF:
                    continue
                try:
                    oid = int(edge.get("src"))
                except (TypeError, ValueError):
                    continue
                if oid != eid and oid not in priority and oid not in planned_set:
                    cands.append((conf, oid))
            cands.sort(key=lambda item: (-item[0], item[1]))
            picked = 0
            seen_local: set[int] = set()
            for _conf, oid in cands:
                if oid in seen_local:
                    continue
                seen_local.add(oid)
                planned_set.add(oid)
                expand_plan.append((rank, oid))
                expand_ids.append(oid)
                picked += 1
                if picked >= CONTEXT_EXPAND_PER_SEED:
                    break
        if expand_ids:
            fetched_ctx: dict[int, dict] = {}
            for cev in _get_events(store, expand_ids):
                try:
                    fetched_ctx[int(cev["id"])] = cev
                except (KeyError, TypeError, ValueError):
                    continue
            for rank, oid in expand_plan:
                cev = fetched_ctx.get(oid)
                if cev is not None:
                    push(cev, 1, rank + 0.5)

    # ③ 第三优先：预算还有剩，再放**新命中**事件的同会话前后各 2 条。
    #    整批命中都在之前给过时不补：那种回合的块只该剩指针，不该拿相邻事件凑数。
    for rank, eid in enumerate(order):
        if eid not in new_hits:
            continue
        session = events[eid].get("session")
        if not session:
            continue
        for neighbour in _session_window(store, session, eid, 2, 2):
            push(neighbour, 2, float(rank))

    body = [ev for _key, ev in sorted(priority.values(), key=lambda item: item[0])]
    # ②.5 最终待渲染的候选（命中/邻居/同会话，凡是没走过链的）统一再做一次外部
    #     改变/否定 入边校验。链覆盖过的条目复用 ①.5 的批量结果，不重复查库。
    body_fresh = []
    for ev in body:
        try:
            beid = int(ev.get("id"))
        except (KeyError, TypeError, ValueError):
            continue
        if beid not in chain_pool:
            body_fresh.append(ev)
    if body_fresh:
        _mark_superseded(store, body_fresh, marks, status, mark_confs=mark_confs)
    # 批量校验可能改了状态：重算「同上文」视图，让刚变成失效的条目重新展开正文。
    shown = seen_shown()
    if not body:
        return None
    return _Candidates(body, hits, marks, shown, status, around_ts, vec_scores)


def recall(store, encoder, query: str, *, policy: "RecallPolicy | None" = None,
           budget_tokens: "int | None" = None,
           skeleton_budget: "int | None" = None, top_k: "int | None" = None,
           qvec: "list[float] | None" = None,
           now: float | None = None,
           min_score: "float | None" = None, max_items: "int | None" = None,
           top1_margin: "float | None" = None,
           stale_rank_penalty: "int | None" = None,
           after: "str | float | None" = None,
           before: "str | float | None" = None,
           around: "str | float | None" = None,
           window_days: float = 7.0,
           include_stale: bool = False,
           state: "RecallState | None" = None) -> str:
    """检索并渲染记忆块。

    输出单段命中结果（项目概览由前置记忆 ``summary.md`` + ``context.md`` 承担）：
    RRF 命中 + 一跳 改变/否定 邻居 + 同会话邻居，预算 ``budget_tokens``（默认 700）。
    ``skeleton_budget`` 参数已废弃，仅为兼容旧调用方保留并被忽略。

    ``state`` 是跨轮状态（每会话一份）：本会话已经给过正文的 id
    再命中时只输出一行 ``#id … 同上文`` 指针——除非该事件的有效性状态变了（后台新判了
    ``否定``/``改变`` 边），这时重新完整渲染纠正后的内容。

    时间查询（v0.6.5，默认全 ``None`` = 老行为，自动预注入不变）：

    - ``after`` / ``before``：闭区间时间过滤，接受 ``YYYY-MM-DD`` 或 Unix 时间戳。日期按
      本地时区解释，``before`` 含当天 23:59:59。非法值抛 ``ValueError``。
    - ``around``：目标日期/时间戳（日期取当天 12:00）；先在扩大后的候选池里按向量+FTS
      相关性捞出候选，再按 ``1/(1+(Δt/τ)^2)`` 的时间近邻分与相关性融合排序。
    - ``window_days``：``around`` 的衰减尺度 τ（天），必须 > 0。
    - ``include_stale``：为 ``True`` 时跳过 :data:`STALE_RANK_PENALTY` 降权、也不做
      ``[当前]`` 替换，让旧决定/历史原因按原始相关度参与排序；失效标记仍如实标注。
    """
    del now  # 显式说明：渲染只依赖事件 ts，不依赖调用时刻
    del skeleton_budget  # deprecated, kept for signature compatibility
    pol = policy or _POLICY
    budget_tokens = pol.budget_tokens if budget_tokens is None else int(budget_tokens)
    max_items = pol.max_items if max_items is None else int(max_items)
    ranked = _rank_candidates(
        store, encoder, query, pol=pol, top_k=top_k, qvec=qvec, min_score=min_score,
        top1_margin=top1_margin, stale_rank_penalty=stale_rank_penalty, state=state,
        after=after, before=before, around=around, window_days=window_days,
        include_stale=include_stale)
    if not ranked:
        return ""
    body, hits, marks, shown = ranked.body, ranked.hits, ranked.marks, ranked.shown
    around_ts = ranked.around_ts
    # 先按「多项目」成本装填（行首带 [项目] 是上界），渲染后再按真正留下的项目决定表头。
    # around 模式的排序就是融合名次：不能被渲染阶段「组内 ts 倒序」重排掉，
    # 否则「当天无关杂项」会盖过高相关的近邻事件。融合分当组序，行内保留 basket 顺序。
    if around_ts is not None:
        body_scores = {eid: 1.0 / (idx + 1.0)
                       for idx, (eid, _score) in enumerate(hits)}
    else:
        body_scores = dict(hits)
    rel_pairs: dict[int, list[tuple[str, int]]] = {}
    body_ids = [int(ev["id"]) for ev in body if ev.get("id") is not None]
    if body_ids:
        ctx_edges = _batch_outbound_edges(store, body_ids, rels=CONTEXT_RELS)
        for src_id, elist in ctx_edges.items():
            pairs: list[tuple[str, int]] = []
            for edge in elist:
                rel = str(edge.get("rel") or "")
                if rel not in CONTEXT_RELS or _edge_conf(edge) < CONTEXT_MIN_CONF:
                    continue
                try:
                    dst_id = int(edge.get("dst"))
                except (TypeError, ValueError):
                    continue
                if dst_id != src_id:
                    pairs.append((rel, dst_id))
            if pairs:
                rel_pairs[src_id] = pairs
    body_result = _render(body, marks, body_scores,
                          budget_tokens=budget_tokens, max_items=max_items,
                          shown=shown, sort_rows=around_ts is None,
                          single=False, header=False, repeat_max=pol.repeat_max,
                          rel_pairs=rel_pairs)
    if not body_result.text:
        return ""
    body_text = body_result.text
    projects = body_result.projects
    if not projects:      # 整轮只有「同上文」指针：项目从候选集合里取
        projects = {ev.get("project") or unfiled() for ev in body}
    if len(projects) == 1:
        name = next(iter(projects))
        prefix = "[%s] " % name
        body_text = "\n".join(line[len(prefix):] if line.startswith(prefix) else line
                              for line in body_text.split("\n"))
        header = prefix + header_text()
    else:
        header = header_text()
    text = header + "\n" + body_text
    if not text:
        return ""

    if state is not None:
        # 只有**真的渲染进最终输出块**（正文或指针）的条目才写回状态：被预算/max_items
        # 裁掉的条目保持旧状态，下一轮仍会尝试展开，不会被误记为「已经给过」。
        rendered = body_result.new_ids | body_result.repeat_ids
        for eid in rendered:
            try:
                key = int(eid)
            except (TypeError, ValueError):
                continue
            state.seen_state[key] = ranked.status.get(key, ACTIVE_STATUS)
    return text


# --------------------------------------------------------------------------- 融合


def _event_recency_ranks(store, eligible_events: list[dict]) -> dict[int, int]:
    """Return 0-based newest-first ranks within each event's primary project."""
    if not eligible_events:
        return {}
    fn = getattr(store, "project_event_ranks", None)
    if callable(fn):
        try:
            raw = fn([int(ev["id"]) for ev in eligible_events if ev.get("id") is not None])
            if isinstance(raw, dict):
                return {int(k): int(v) for k, v in raw.items()}
        except Exception:  # noqa: BLE001 - decay is best-effort
            return {}
    by_pid: dict[Any, set[int]] = {}
    for ev in eligible_events:
        pid = ev.get("project_id")
        if pid is None or ev.get("id") is None:
            continue
        try:
            by_pid.setdefault(pid, set()).add(int(ev["id"]))
        except (TypeError, ValueError):
            continue
    proj_fn = getattr(store, "project_events", None)
    if not callable(proj_fn):
        return {}
    ranks: dict[int, int] = {}
    for pid, targets in by_pid.items():
        try:
            rows = proj_fn(pid) or []
        except Exception:  # noqa: BLE001
            continue
        ordered = sorted(
            (r for r in rows if isinstance(r, dict) and r.get("id") is not None),
            key=lambda r: (-float(r.get("ts") or 0.0), -int(r.get("id") or 0)),
        )
        for idx, row in enumerate(ordered):
            rid = int(row["id"])
            if rid in targets:
                ranks[rid] = idx
    return ranks


def _apply_recency_decay(
    store,
    hits: list[tuple[int, float]],
    events: dict[int, dict],
    *,
    vec_scores: "dict[int, float] | None" = None,
    half_life: float = RECENCY_RANK_HALF_LIFE,
    floor: float = RECENCY_RANK_FLOOR,
    hybrid: bool = False,
) -> list[tuple[int, float]]:
    """Softly rerank non-decision/non-lesson hits by project-local event rank."""
    if not hits or half_life <= 0 or floor >= 1.0:
        return hits
    eligible = [
        events[eid] for eid, _score in hits
        if eid in events and str(events[eid].get("kind") or "") not in DECAY_EXEMPT_KINDS
    ]
    if not eligible:
        return hits
    ranks = _event_recency_ranks(store, eligible)
    if not ranks:
        return hits
    use_cos = (not hybrid) and bool(vec_scores) and all(eid in vec_scores for eid, _score in hits)
    scored: list[tuple[float, int, int]] = []
    for idx, (eid, _score) in enumerate(hits):
        base = float(vec_scores[eid]) if use_cos else 1.0 / math.sqrt(idx + 1.0)
        ev = events.get(eid) or {}
        if str(ev.get("kind") or "") in DECAY_EXEMPT_KINDS or eid not in ranks:
            weight = 1.0
        else:
            k = max(0, int(ranks[eid]))
            weight = floor + (1.0 - floor) * (0.5 ** (k / half_life))
        scored.append((base * weight, idx, eid))
    scored.sort(key=lambda item: (-item[0], item[1]))
    return [(eid, adj) for adj, _idx, eid in scored]


def _fuse(store, encoder, query: str, top_k: int,
          min_score: float = _POLICY.min_score, qvec: "list[float] | None" = None,
          rrf_k: int = RRF_K, vec_weight: float = RRF_VEC_WEIGHT,
          fts_weight: float = RRF_FTS_WEIGHT,
          after_ts: "float | None" = None,
          before_ts: "float | None" = None,
          vec_scores: "dict[int, float] | None" = None,
          top1_margin: float = 0.0) -> list[tuple[int, float]]:
    """向量 top-k + FTS top-k → 加权 RRF（k=60）。任一路为空也能工作。

    默认纯向量（向量 1.0、FTS 0.0）：权重 ``<= 0`` 的通道被完全跳过（不 encode、不查库）
    以省 CPU；仅当请求向量路但编码器不可用时才自动退回纯 FTS（权重 1.0）。
    两个通道都为 0 时返回空列表，由 settings 在加载期拒绝这种配置。

    ``qvec`` 是调用方已经算好的 query 向量（prefetch 一次编码、recall 与 project_hint 共用）：
    一次 encode 实测 25–30 ms，是这条热路径上最贵的一步。

    ``after_ts`` / ``before_ts`` 下推到两路检索的 SQL 里（闭区间）：先全局取 top-k 再按时间
    过滤时，近期事件一多就会把几个月前的历史窗口整段挤出候选。
    """
    vec_w = float(vec_weight)
    fts_w = float(fts_weight)
    vec_ran = False
    rankings: list[tuple[list[tuple[int, float]], float]] = []
    if vec_w > 0:
        if qvec is None:
            qvec = _encode_query(encoder, query)
        if qvec is not None:
            vhits = _vector_search(store, qvec, top_k, min_score,
                                   after_ts=after_ts, before_ts=before_ts)
            if vhits and float(top1_margin) > 0.0:
                cutoff = max(float(min_score), float(vhits[0][1]) - float(top1_margin))
                vhits = [(eid, sim) for eid, sim in vhits if float(sim) >= cutoff - 1e-6]
            vec_ran = True
            if vec_scores is not None:
                for eid, sim in vhits:
                    vec_scores[int(eid)] = float(sim)
            rankings.append((vhits, vec_w))
    if fts_w > 0:
        rankings.append((_fts_search(store, query, top_k,
                                     after_ts=after_ts, before_ts=before_ts),
                         fts_w))
    elif vec_w > 0 and not vec_ran:
        # 编码器不可用且未启用 FTS 权重时，自动退化为纯 FTS。
        rankings.append((_fts_search(store, query, top_k,
                                     after_ts=after_ts, before_ts=before_ts),
                         1.0))

    fused: dict[int, float] = {}
    for ranking, weight in rankings:
        for rank, item in enumerate(ranking):
            try:
                eid = int(item[0])
            except (TypeError, ValueError, IndexError):
                continue
            fused[eid] = fused.get(eid, 0.0) + weight / (rrf_k + rank + 1)
    return sorted(fused.items(), key=lambda kv: (-kv[1], kv[0]))


def query_vector(encoder, query: str):
    """对外入口：把 query 编成向量（prefetch 只编一次，recall 与 project_hint 共用）。"""
    return _encode_query(encoder, query)


def _encode_query(encoder, query: str):
    if encoder is None:
        return None
    fn = getattr(encoder, "encode", None)
    if fn is None:
        return None
    try:
        vec = fn(query, is_query=True)
    except TypeError:
        try:
            vec = fn(query)
        except Exception:  # noqa: BLE001
            return None
    except Exception:  # noqa: BLE001
        return None
    if vec is None:
        return None
    values = _to_floats(vec)
    return values or None


def _encode_doc(encoder, text: str):
    """Encode stored/project content without the query instruction prefix."""
    if encoder is None:
        return None
    fn = getattr(encoder, "encode", None)
    if fn is None:
        return None
    try:
        vec = fn(text, is_query=False)
    except TypeError:
        try:
            vec = fn(text)
        except Exception:  # noqa: BLE001
            return None
    except Exception:  # noqa: BLE001
        return None
    if vec is None:
        return None
    values = _to_floats(vec)
    return values or None


def _fts_search(store, query: str, top_k: int,
                after_ts: "float | None" = None,
                before_ts: "float | None" = None) -> list[tuple[int, float]]:
    fn = getattr(store, "fts_search", None)
    if fn is None:
        return []
    window = {}
    if after_ts is not None:
        window["after_ts"] = after_ts
    if before_ts is not None:
        window["before_ts"] = before_ts
    rows = None
    if window:
        try:
            rows = fn(query, limit=top_k, **window) or []
        except TypeError:
            rows = None  # 老 Store / FakeStore 不认时间窗 → 回退无参，recall 里还有后置过滤兜底
        except Exception:  # noqa: BLE001
            return []
    if rows is None:
        try:
            rows = fn(query, limit=top_k) or []
        except TypeError:
            try:
                rows = fn(query, top_k) or []
            except Exception:  # noqa: BLE001
                return []
        except Exception:  # noqa: BLE001
            return []
    out: list[tuple[int, float]] = []
    for row in rows:
        try:
            out.append((int(row[0]), float(row[1])))
        except (TypeError, ValueError, IndexError):
            continue
    return out


def _vector_search(store, qvec: list[float], top_k: int,
                   min_score: float = 0.35,
                   after_ts: "float | None" = None,
                   before_ts: "float | None" = None) -> list[tuple[int, float]]:
    try:
        if after_ts is None and before_ts is None:
            rows = store.iter_vecs() or []
        else:
            try:
                rows = store.iter_vecs(after_ts=after_ts, before_ts=before_ts) or []
            except TypeError:
                rows = store.iter_vecs() or []  # 老 Store 不支持时间窗参数
    except Exception:  # noqa: BLE001
        return []
    if not rows:
        return []
    if _np is not None:
        try:
            return _np_vector_search(rows, qvec, top_k, min_score)
        except Exception:  # noqa: BLE001 - 形状异常时退回纯 Python
            pass
    return _py_vector_search(rows, qvec, top_k, min_score)


def _py_vector_search(rows: Iterable, qvec: list[float], top_k: int,
                      min_score: float = 0.35) -> list[tuple[int, float]]:
    scored: list[tuple[float, int]] = []
    dim = len(qvec)
    mismatched = 0
    for row in rows:
        try:
            eid = int(row[0])
        except (TypeError, ValueError, IndexError):
            continue
        vec = _blob_to_floats(row[1] if len(row) > 1 else None)
        if not vec:
            continue
        if len(vec) != dim:
            mismatched += 1
            continue
        d = dim
        qn = _norm(qvec, d)
        vn = _norm(vec, d)
        if not qn or not vn:
            continue
        dot = 0.0
        for i in range(d):
            dot += qvec[i] * vec[i]
        sim = dot / (qn * vn)
        if sim >= min_score:
            scored.append((sim, eid))
    _warn_dim_mismatch(dim, mismatched)
    scored.sort(key=lambda kv: (-kv[0], kv[1]))
    return [(eid, sim) for sim, eid in scored[:top_k]]


def _np_vector_search(rows: Iterable, qvec: list[float], top_k: int,
                      min_score: float = 0.35) -> list[tuple[int, float]]:
    pairs: list[tuple[int, Any]] = []
    dim = len(qvec)
    mismatched = 0
    for row in rows:
        try:
            eid = int(row[0])
            raw = row[1]
        except (TypeError, ValueError, IndexError):
            continue
        try:
            if isinstance(raw, (bytes, bytearray, memoryview)):
                vec = _np.frombuffer(bytes(raw), dtype="<f4")
            else:
                vec = _np.asarray(raw, dtype=_np.float32)
        except (TypeError, ValueError):
            continue
        if not vec.size:
            continue
        if vec.size != dim:
            mismatched += 1
            continue
        pairs.append((eid, vec))
    _warn_dim_mismatch(dim, mismatched)
    if not pairs:
        return []
    d = dim
    if d <= 0:
        return []
    mat = _np.vstack([v[:d] for _eid, v in pairs]).astype(_np.float32, copy=False)
    qv = _np.asarray(qvec[:d], dtype=_np.float32)
    qn = float(_np.linalg.norm(qv))
    if not qn or not math.isfinite(qn):
        return []
    norms = _np.linalg.norm(mat, axis=1)
    norms[norms == 0] = 1.0
    sims = (mat @ qv) / (norms * qn)
    ids = [eid for eid, _v in pairs]
    out: list[tuple[int, float]] = []
    for i in _np.argsort(-sims, kind="stable"):
        sim = float(sims[int(i)])
        if not math.isfinite(sim) or sim < min_score:
            continue
        out.append((int(ids[int(i)]), sim))
        if len(out) >= top_k:
            break
    return out


def _to_floats(vec: Any) -> list[float]:
    if vec is None:
        return []
    if isinstance(vec, (bytes, bytearray, memoryview)):
        return _blob_to_floats(vec)
    try:
        return [float(x) for x in vec]
    except (TypeError, ValueError):
        return []


def _blob_to_floats(raw: Any) -> list[float]:
    if raw is None:
        return []
    if isinstance(raw, (bytes, bytearray, memoryview)):
        blob = bytes(raw)
        n = len(blob) // 4
        if n <= 0:
            return []
        return list(struct.unpack("<%df" % n, blob[: n * 4]))
    try:
        return [float(x) for x in raw]
    except (TypeError, ValueError):
        return []


def _norm(vec: list[float], d: int) -> float:
    return math.sqrt(sum(vec[i] * vec[i] for i in range(min(d, len(vec)))))


# --------------------------------------------------------------------------- 装填材料


def _get_events(store, ids: list[int]) -> list[dict]:
    fn = getattr(store, "get_events", None)
    if fn is not None:
        try:
            rows = fn([int(i) for i in ids]) or []
            return [r for r in rows if isinstance(r, dict)]
        except Exception:  # noqa: BLE001
            pass
    fn = getattr(store, "get_event", None)
    if fn is None:
        return []
    out = []
    for eid in ids:
        try:
            ev = fn(int(eid))
        except Exception:  # noqa: BLE001
            ev = None
        if isinstance(ev, dict):
            out.append(ev)
    return out


def _source_is_newer(ts: float, eid: int, src_ts: Any, src_id: Any) -> bool:
    """True when ``(src_ts, src_id)`` is newer than ``(ts, eid)``.

    Falls back to the timestamp-only rule when the source entry has no id (older
    ``superseded_by`` payloads, or a store implementation that does not expose it).
    """
    try:
        src_ts = float(src_ts)
    except (TypeError, ValueError):
        return False
    if src_id is None:
        return src_ts > ts
    try:
        src_id = int(src_id)
    except (TypeError, ValueError):
        return src_ts > ts
    return (src_ts, src_id) > (float(ts), int(eid))


def _event_superseded(store, ev: dict, by_id: dict[int, dict], *,
                      min_conf: float = STALE_MIN_CONF) -> bool:
    """True when a later 改变/否定 edge (with conf >= min_conf) points at ``ev``.

    ``chain()`` returns ``superseded_by`` on each event (zero extra query); project rows
    usually do not, so only then ask ``edges_into`` for the candidate being considered.
    The source event's ts decides "later"; this keeps an old event from being skipped just
    because some unrelated edge happens to point at it.
    """
    try:
        ts = float(ev.get("ts") or 0.0)
        eid = int(ev.get("id"))
    except (TypeError, ValueError):
        return False
    embedded = ev.get("superseded_by")
    if isinstance(embedded, (list, tuple)):
        for item in embedded:
            if not isinstance(item, dict):
                continue
            if item.get("rel") not in CHAIN_RELS:
                continue
            if _edge_conf(item) < min_conf:
                continue
            if _source_is_newer(ts, eid, item.get("ts"), item.get("id")):
                return True
        if embedded:
            return False
        # v0.6.5：空列表 ≠ 没有入边。chain() 只看链内，1 跳外的取代者不在里面；
        # 空列表恰恰是「链内没有」的证据，必须回查库内入边（否则中间态会被当成现状）。
    for edge in _edges_into(store, ev.get("id")):
        if edge.get("rel") not in CHAIN_RELS:
            continue
        if _edge_conf(edge) < min_conf:
            continue
        try:
            src = int(edge.get("src"))
        except (TypeError, ValueError):
            continue
        source = by_id.get(src)
        if source is not None:
            src_ts = source.get("ts")
            src_id = source.get("id")
        else:
            src_ts = edge.get("src_ts")
            src_id = src
            if src_ts is None:
                # 自定义 store 的 edges_into 可能不带 src_ts；补一次按 id 取事件。
                getter = getattr(store, "get_event", None)
                if callable(getter):
                    try:
                        source = getter(src)
                    except Exception:  # noqa: BLE001
                        source = None
                    if isinstance(source, dict):
                        src_ts = source.get("ts")
                        src_id = source.get("id", src)
        if _source_is_newer(ts, eid, src_ts, src_id):
            return True
    return False


def _chain(store, eid: int, max_depth: int = CHAIN_MAX_DEPTH) -> list[dict]:
    fn = getattr(store, "chain", None)
    if fn is None:
        return []
    for kwargs in ({"rels": CHAIN_RELS, "max_depth": max_depth}, {}):
        try:
            rows = fn(int(eid), **kwargs) or []
        except TypeError:
            continue
        except Exception:  # noqa: BLE001
            return []
        # 防御：不同 Store 实现可能返回 (events, edges) 或 {"events": [...], ...}
        if isinstance(rows, tuple) and rows and isinstance(rows[0], (list, tuple)):
            rows = rows[0]
        elif isinstance(rows, dict):
            rows = rows.get("events") or []
        return [r for r in rows if isinstance(r, dict) and r.get("id") is not None]
    return []


def _edges_into(store, eid: Any) -> list[dict]:
    if eid is None:
        return []
    fn = getattr(store, "edges_into", None)
    if fn is None:
        return []
    try:
        rows = fn(int(eid)) or []
    except Exception:  # noqa: BLE001
        return []
    return [r for r in rows if isinstance(r, dict)]


def _session_window(store, session: str, center_id: int, before: int, after: int) -> list[dict]:
    fn = getattr(store, "session_window", None)
    if fn is None:
        return []
    try:
        rows = fn(session, int(center_id), before, after) or []
    except TypeError:
        try:
            rows = fn(session, int(center_id), before=before, after=after) or []
        except Exception:  # noqa: BLE001
            return []
    except Exception:  # noqa: BLE001
        return []
    return [r for r in rows if isinstance(r, dict)]


# --------------------------------------------------------------------------- 失效标记


def _batch_inbound_edges(store, ids: "Iterable[int]",
                         rels: Sequence[str] = CHAIN_RELS) -> "dict[int, list[dict]]":
    """批量拿一批事件的指定入边（默认 改变/否定）：真实 Store 一条 SQL，其它实现退回逐条查。

    这就是「图只展开一跳、有效性看全库」的解耦点：为 N 条候选付一次
    ``WHERE dst IN (...)`` 的代价，而不是 N+1 次查询。
    """
    wanted: list[int] = []
    seen: set[int] = set()
    for eid in ids:
        try:
            eid = int(eid)
        except (TypeError, ValueError):
            continue
        if eid not in seen:
            seen.add(eid)
            wanted.append(eid)
    if not wanted:
        return {}
    fn = getattr(store, "batch_edges_into", None)
    if callable(fn):
        try:
            rows = fn(wanted, rels=rels)
        except Exception:  # noqa: BLE001 - 批量是优化，绝不拖垮召回
            rows = None
        if isinstance(rows, dict):
            out: dict[int, list[dict]] = {}
            for key, value in rows.items():
                try:
                    out[int(key)] = list(value or ())
                except (TypeError, ValueError):
                    continue
            return out
    rel_set = set(rels)
    return {eid: [e for e in _edges_into(store, eid) if e.get("rel") in rel_set] for eid in wanted}


def _batch_outbound_edges(store, ids: "Iterable[int]",
                          rels: Sequence[str] = CONTEXT_RELS) -> "dict[int, list[dict]]":
    """批量拿一批事件的指定出边（默认 因为/细化）：真实 Store 一条 SQL，其它实现退回逐条查。"""
    wanted: list[int] = []
    seen: set[int] = set()
    for eid in ids:
        try:
            eid = int(eid)
        except (TypeError, ValueError):
            continue
        if eid not in seen:
            seen.add(eid)
            wanted.append(eid)
    if not wanted:
        return {}
    fn = getattr(store, "batch_edges_from", None)
    if callable(fn):
        try:
            rows = fn(wanted, rels=rels)
        except Exception:  # noqa: BLE001 - 批量是优化，绝不拖垮召回
            rows = None
        if isinstance(rows, dict):
            out: dict[int, list[dict]] = {}
            for key, value in rows.items():
                try:
                    out[int(key)] = list(value or ())
                except (TypeError, ValueError):
                    continue
            return out
    rel_set = set(rels)
    fallback: dict[int, list[dict]] = {}
    ef_fn = getattr(store, "edges_from", None)
    if not callable(ef_fn):
        return fallback
    for eid in wanted:
        try:
            rows = ef_fn(eid) or []
        except Exception:  # noqa: BLE001
            rows = []
        fallback[eid] = [r for r in rows if isinstance(r, dict) and r.get("rel") in rel_set]
    return fallback


def _mark_superseded(store, chain: list[dict], marks: dict[int, str],
                     status: "dict[int, tuple[str, Any]] | None" = None,
                     inbound: "dict[int, list[dict]] | None" = None,
                     mark_confs: "dict[int, float] | None" = None,
                     min_conf: float = STALE_MIN_CONF) -> None:
    """把被更新的 改变/否定 入边指向的事件标成 [已失效·被MM-DD取代/否定]。

    v0.6.5 起，链自带的 ``superseded_by`` 与**库内全部** 改变/否定 入边取并集后选最新者：

    - 链内命中直接零查询（真实 Store 会算好）；
    - 空 ``superseded_by`` 不再短路，链外的取代者/否定者照样生效（任务1 的正确性 bug）；
    - ``status`` 记录 ``(rel, 标记源 id)``，供跨轮去重判断状态是否变化；
    - ``resolve_current`` 已判定为最新值的条目（``CURRENT_STATUS``）不被覆盖。

    入边可用 ``inbound`` 传入批量结果；不传就在本函数里批量查一次（避免 N+1）。
    """
    by_id: dict[int, dict] = {}
    for ev in chain:
        try:
            by_id[int(ev["id"])] = ev
        except (KeyError, TypeError, ValueError):
            continue
    if not by_id:
        return
    st = status if status is not None else {}
    if inbound is None:
        inbound = _batch_inbound_edges(store, list(by_id))

    def consider(best, ts: float, eid: int, rel: Any, src_ts: Any, src_id: Any, conf: float):
        if rel not in CHAIN_RELS:
            return best
        if conf < min_conf:
            return best
        try:
            src_ts_f = float(src_ts)
        except (TypeError, ValueError):
            return best
        if not _source_is_newer(ts, eid, src_ts_f, src_id):
            return best
        try:
            sid = int(src_id) if src_id is not None else 0
        except (TypeError, ValueError):
            sid = 0
        rank = (src_ts_f, sid, 0 if rel == "改变" else 1)
        if best is None or rank > best[0]:
            return (rank, str(rel), src_ts_f, sid, conf)
        return best

    for eid, ev in by_id.items():
        if st.get(eid) == CURRENT_STATUS:
            continue                     # resolve_current 已经回答「现在是多少」
        ts = float(ev.get("ts") or 0.0)
        best = None

        embedded = ev.get("superseded_by")
        if isinstance(embedded, (list, tuple)):
            for item in embedded:
                if not isinstance(item, dict):
                    continue
                best = consider(best, ts, eid, item.get("rel"), item.get("ts"),
                                item.get("id"), _edge_conf(item))
        for edge in (inbound or {}).get(eid, ()) or ():
            if not isinstance(edge, dict):
                continue
            try:
                src = int(edge.get("src"))
            except (TypeError, ValueError):
                continue
            source = by_id.get(src)
            if source is not None:
                src_ts: Any = source.get("ts")
                src_id: Any = source.get("id", src)
            else:
                src_ts = edge.get("src_ts")
                src_id = src
                if src_ts is None:
                    getter = getattr(store, "get_event", None)
                    if callable(getter):
                        try:
                            source = getter(src)
                        except Exception:  # noqa: BLE001
                            source = None
                        if isinstance(source, dict):
                            src_ts = source.get("ts")
                            src_id = source.get("id", src)
            best = consider(best, ts, eid, edge.get("rel"), src_ts, src_id, _edge_conf(edge))

        if best is None:
            marks.pop(eid, None)
            st.pop(eid, None)
            if mark_confs is not None:
                mark_confs.pop(eid, None)
            continue
        _rank, rel, src_ts, src_id, conf = best
        stamp = time.strftime("%m-%d", time.localtime(src_ts))
        marks[eid] = invalid_mark(stamp, rel, src_id)
        st[eid] = (rel, src_id)
        if mark_confs is not None:
            mark_confs[eid] = conf


# --------------------------------------------------------------------------- 渲染


def _render_body(ev: dict, mark: str | None = None,
                 notes: "Sequence[str] | None" = None) -> str:
    """一行正文：``#id [失效标记] [关系 #id] 类型 [问：cue｜]正文``；带 artifact 的事件尾随 📎。"""
    kind = str(ev.get("kind") or "")
    cue = " ".join(str(ev.get("user_cue") or "").split())
    text = " ".join(str(ev.get("text") or "").split())
    parts = ["#%d" % int(ev["id"])]
    if mark:
        parts.append("[%s]" % mark)
    if notes:
        for note in notes:
            if note:
                parts.append("[%s]" % note)
    if kind:
        parts.append(kind_label(kind))
    if cue and text:
        parts.append(tr("问：%s｜%s" % (cue, text), "Q: %s | %s" % (cue, text)))
    elif cue:
        parts.append(tr("问：%s" % cue, "Q: %s" % cue))
    elif text:
        parts.append(text)
    line = " ".join(parts)
    if ev.get("art_id"):
        line += " 📎"
    return line


def _render_line(ev: dict, mark: str | None = None) -> str:
    """带日期和项目名的单行（估算成本 / 调试用；正式渲染见 ``_render``）。"""
    date = time.strftime("%Y-%m-%d", time.localtime(float(ev.get("ts") or 0.0)))
    project = ev.get("project") or unfiled()
    return "[%s] [%s] %s" % (date, project, _render_body(ev, mark))


def _render(basket: list[dict], marks: dict[int, str] | None = None,
            scores: dict[int, float] | None = None, *,
            budget_tokens: int = DEFAULT_BUDGET, max_items: int = 12,
            shown: set[int] | None = None, sort_rows: bool = True,
            single: bool | None = None, header: bool = True,
            repeat_max: int = REPEAT_MAX,
            rel_pairs: "dict[int, list[tuple[str, int]]] | None" = None) -> RenderResult:
    """按全局时间线正序渲染；项目名与日期只在变化时打印。

    单项目时项目名进表头：``[eventmem] 需要原文用 expand(#id)``，每行
    ``[2026-11-08] #53 结果 …``，同一天的后续行省略日期（``#58 …``）。
    多项目时表头不带项目名，行首在项目切换处补 ``[项目]``。
    装填阶段仍按 RRF/优先级取舍；渲染阶段按 ``(ts, id)`` 从旧到新正序输出，
    ``around`` 模式（``sort_rows=False``）保留 basket 融合顺序。整条装、放不下整条丢，绝不截断正文。

    ``shown`` 是本会话之前已经给过正文的 id：这些条目不再占条目配额与正文预算，
    只在块尾合成一行 ``#id … 同上文`` 指针（统一计一次 token）。

    ``sort_rows=False`` 保留 basket 顺序（``around`` 模式用）；``single`` / ``header`` 供外层
    外层统一拼表头：``header=False`` 时只返回正文行，项目前缀仍按 ``single`` 决定。
    """
    marks = marks or {}
    scores = scores or {}
    # 保留调用方传进来的集合：``recall`` 需要在自己的去重视图里读到「本轮真的渲染了」。
    shown = set() if shown is None else shown
    groups: list[tuple[str, float, list[dict]]] = []
    index: dict[str, int] = {}
    for ev in basket:
        name = ev.get("project") or unfiled()
        if name not in index:
            index[name] = len(groups)
            groups.append((name, 0.0, []))
        g_name, g_score, g_rows = groups[index[name]]
        try:
            g_score = max(g_score, float(scores.get(int(ev.get("id") or 0), 0.0)))
        except (TypeError, ValueError):
            pass
        groups[index[name]] = (g_name, g_score, g_rows + [ev])
    groups.sort(key=lambda row: (-row[1], str(row[0])))

    single = len(groups) == 1 if single is None else bool(single)
    _header = (("[%s] %s" % (groups[0][0], header_text())) if single else header_text()) if header else ""
    budget = max(1, int(budget_tokens))
    cap = max(1, int(max_items))

    # ⓪ 重复条目：本会话已经给过正文的，只留编号指针（basket 顺序 = 优先级顺序）。
    repeats: list[int] = []
    repeat_set: set[int] = set()
    for ev in basket:
        try:
            eid = int(ev.get("id"))
        except (TypeError, ValueError):
            continue
        if eid in shown and eid not in repeat_set:
            repeat_set.add(eid)
            repeats.append(eid)
            if len(repeats) >= max(1, int(repeat_max)):
                break
    used = estimate_tokens(_header or header_text()) + 1
    pointer = ""
    pointer_cost = 0
    if repeats:
        pointer = "%s %s" % (" ".join("#%d" % eid for eid in repeats), repeat_note())
        pointer_cost = estimate_tokens(pointer) + 1
        if used + pointer_cost > budget:   # 连指针都放不下就别放，反正这些条目先前已给过
            pointer, pointer_cost = "", 0
    body_budget = budget - pointer_cost

    # ① 选：按 basket 顺序（骨架 → 命中 → 会话邻居）装填。成本按"最坏情况"估——
    #    假定每行都带日期（多项目时还带项目）前缀；渲染时同日/同项目的行会去重，
    #    实际占用只少不多。这样骨架不会因为渲染重排被截掉。
    chosen: list[dict] = []
    for ev in basket:
        if len(chosen) >= cap:
            break
        try:
            eid = int(ev.get("id"))
        except (TypeError, ValueError):
            continue
        if eid in shown:
            # 指针行最多 REPEAT_MAX 个（repeat_set 里的进指针）；超出的重复条目直接不再渲染正文
            continue
        date = time.strftime("%Y-%m-%d", time.localtime(float(ev.get("ts") or 0.0)))
        probe = " ".join(([] if single else ["[%s]" % (ev.get("project") or unfiled())])
                         + ["[%s]" % date, _render_body(ev, marks.get(eid))])
        cost = estimate_tokens(probe) + 1
        if used + cost > body_budget:
            continue          # 整条丢弃，但后面更短的条目仍可装
        used += cost
        chosen.append(ev)
    if not chosen and not pointer:
        return RenderResult()
    keep = {int(ev["id"]) for ev in chosen}
    notes_by_id: dict[int, list[str]] = {}
    if rel_pairs:
        for eid in keep:
            raw_pairs = rel_pairs.get(eid)
            if not raw_pairs:
                continue
            uniq = sorted({
                (str(rel), int(dst_id))
                for rel, dst_id in raw_pairs
                if int(dst_id) in keep and int(dst_id) != eid
            })
            if uniq:
                notes_by_id[eid] = [
                    "%s #%d" % (rel_label(rel), dst_id)
                    for rel, dst_id in uniq[:CONTEXT_NOTES_PER_LINE]
                ]

    # ② 渲染：全局 (ts, id) 从旧到新正序；项目名/日期只在变化时打印。
    #    [项目] 仍放在 [日期] 之前，保持 recall() 单项目剥离前缀逻辑一致。
    out = [_header] if _header else []
    prev_date: str | None = None
    prev_proj: str | None = None
    if sort_rows:
        chosen_out = sorted(
            chosen,
            key=lambda ev: (float(ev.get("ts") or 0.0), int(ev.get("id") or 0)),
        )
    else:
        chosen_out = list(chosen)
    for ev in chosen_out:
        eid = int(ev["id"])
        name = ev.get("project") or unfiled()
        date = time.strftime("%Y-%m-%d", time.localtime(float(ev.get("ts") or 0.0)))
        prefix: list[str] = []
        if not single and name != prev_proj:
            prefix.append("[%s]" % name)
        if date != prev_date:
            prefix.append("[%s]" % date)
        out.append(" ".join(prefix + [_render_body(ev, marks.get(eid), notes=notes_by_id.get(eid))]))
        prev_date, prev_proj = date, name
    if pointer:
        out.append(pointer)
    return RenderResult("\n".join(out), {int(ev["id"]) for ev in chosen},
                        set(repeats) if pointer else set(),
                        {ev.get("project") or unfiled() for ev in chosen})


# --------------------------------------------------------------------------- 图导航

#: 导航默认跟的关系：改变/否定回答「谁废了它」，因为回答「它为什么存在」。
#: 细化/重复先不给——实测 441 条边里细化 232 条，一跳就能拖出一屏，反而更看不清。
NEIGHBOUR_RELS = _POLICY.neighbour_rels
#: 一次导航最多渲染多少条邻边，超了就截断并明说。
NEIGHBOUR_CAP = _POLICY.neighbour_cap



def _as_id(value: Any) -> "int | None":
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _edge_rows(store, method: str, eid: int) -> list[dict]:
    fn = getattr(store, method, None)
    if not callable(fn):
        return []
    try:
        rows = fn(int(eid)) or []
    except Exception:  # noqa: BLE001 - navigation is best-effort
        return []
    return [r for r in rows if isinstance(r, dict)]


def neighbours(store, eid: Any, *, rels: "Iterable[str] | None" = None, depth: int = 1,
               window: tuple[int, int] = (2, 2),
               cap: "int | None" = None,
               policy: "RecallPolicy | None" = None) -> str:
    """把一条事件在图上的邻居渲染成块（``mem_neighbors`` 工具用）。

    行格式与召回块完全一致（``[日期] [项目] #id [失效] 类型 正文``），分三段：
    后来的事件（指向它的）、更早的事件（它指向的）、同会话前后几条。空串 = 没这条事件。
    """
    eid = _as_id(eid)
    if eid is None:
        return ""
    get_event = getattr(store, "get_event", None)
    anchor = None
    if callable(get_event):
        try:
            anchor = get_event(eid)
        except Exception:  # noqa: BLE001
            anchor = None
    if not isinstance(anchor, dict):
        return ""

    pol = policy or _POLICY
    wanted = tuple(r for r in (rels or pol.neighbour_rels) if r in ("改变", "否定", "重复", "因为", "细化"))
    wanted = wanted or pol.neighbour_rels
    try:
        hops = max(1, min(int(depth), max(1, int(pol.neighbour_depth_max))))
    except (TypeError, ValueError):
        hops = 1
    cap = max(1, int(pol.neighbour_cap if cap is None else cap))

    inbound: dict[tuple[str, int], float] = {}
    outbound: dict[tuple[str, int], float] = {}
    visited = {eid}
    frontier = [eid]
    truncated = False
    for _hop in range(hops):
        nxt: list[int] = []
        for node in frontier:
            for edge in _edge_rows(store, "edges_into", node):
                rel = str(edge.get("rel") or "")
                other = _as_id(edge.get("src"))
                if rel not in wanted or other is None or other == eid:
                    continue
                inbound.setdefault((rel, other), float(edge.get("conf") or 0.0))
                if other not in visited:
                    visited.add(other)
                    nxt.append(other)
            for edge in _edge_rows(store, "edges_from", node):
                rel = str(edge.get("rel") or "")
                other = _as_id(edge.get("dst"))
                if rel not in wanted or other is None or other == eid:
                    continue
                outbound.setdefault((rel, other), float(edge.get("conf") or 0.0))
                if other not in visited:
                    visited.add(other)
                    nxt.append(other)
        frontier = nxt
        if not frontier:
            break

    if len(inbound) + len(outbound) > cap:
        truncated = True

    ids = sorted({other for _rel, other in list(inbound) + list(outbound)})
    by_id: dict[int, dict] = {}
    get_events = getattr(store, "get_events", None)
    if callable(get_events) and ids:
        try:
            for ev in get_events(ids) or []:
                if isinstance(ev, dict) and ev.get("id") is not None:
                    by_id[int(ev["id"])] = ev
        except Exception:  # noqa: BLE001
            by_id = {}

    def rows(pairs: dict[tuple[str, int], float]) -> list[tuple[float, int, str, float, dict]]:
        out = []
        for (rel, other), conf in pairs.items():
            ev = by_id.get(other)
            if ev is None:
                continue
            out.append((float(ev.get("ts") or 0.0), other, rel, conf, ev))
        out.sort(key=lambda item: (-item[0], -item[1]))
        return out

    late = rows(inbound)
    early = rows(outbound)

    session_name = anchor.get("session")
    around: list[dict] = []
    if session_name and tuple(window) != (0, 0):
        before, after = window
        for ev in _session_window(store, str(session_name), eid, int(before), int(after)):
            if isinstance(ev, dict) and _as_id(ev.get("id")) not in (None, eid):
                around.append(ev)

    # 锚点是否已经失效：取最新一条「改变/否定」入边的日期做标记（与召回块同一套文案）。
    mark = None
    best = None
    for _ts, oid, rel, _conf, ev in late:
        if rel not in CHAIN_RELS:
            continue
        key = (float(ev.get("ts") or 0.0), 0 if rel == "改变" else 1)
        if best is None or key > best[0]:
            best = (key, rel, float(ev.get("ts") or 0.0), _as_id(oid))
    if best is not None:
        _key, rel, src_ts, src_id = best
        mark = invalid_mark(time.strftime("%m-%d", time.localtime(src_ts)), rel, src_id)

    out: list[str] = [
        tr("[eventmem] #%d 的邻居｜%s｜%d 跳", "[eventmem] neighbours of #%d | %s | %d hop(s)")
        % (eid, "/".join(wanted), hops),
        _render_line(anchor, mark),
    ]

    title_late = tr("← 后来的事件（谁指向它）", "← later events (pointing at it)")
    title_early = tr("→ 更早的事件（它指向谁）", "→ earlier events (it points at)")
    if late:
        out.append(title_late)
        for _ts, _oid, rel, conf, ev in late[:cap]:
            out.append("  %s %.2f ← %s" % (rel, conf, _render_line(ev)))
    if early:
        out.append(title_early)
        for _ts, _oid, rel, conf, ev in early[:cap]:
            out.append("  %s %.2f → %s" % (rel, conf, _render_line(ev)))
    if around:
        out.append(tr("· 同会话（前后）", "· same session (around it)"))
        for ev in around:
            out.append("  " + _render_line(ev))
    if not late and not early and not around:
        out.append(tr("（没有连边，也没有同会话邻居）", "(no edges, no same-session neighbours)"))
    elif truncated:
        out.append(tr("… 邻居过多，只列前 %d 条（可用 rels 收窄）",
                      "… too many neighbours, first %d shown (narrow with rels)") % cap)
    return "\n".join(out)


# --------------------------------------------------------------------------- 项目候选

#: prefetch 每回合最多给几个项目候选（模型写事件时只能选不能造）。
PROJECT_HINT_LIMIT = _POLICY.project_hint_limit


#: All project-vector caches are bounded; accessed entries move to the MRU end.
_VECTOR_CACHE_LIMIT = 512
_VECTOR_CACHE_LOCK = threading.RLock()
_CACHE_MISS = object()
_NAME_VECS: OrderedDict[tuple, list[float]] = OrderedDict()
_SUMMARY_VECS: OrderedDict[tuple, list[float]] = OrderedDict()
#: 项目 `context.md` 是**整篇单向量**（不按段落切块，免得一段一个向量把路由变成碎块投票）。
_CONTEXT_VECS: OrderedDict[tuple, list[float]] = OrderedDict()
# Keys use (id(store), project_id, recent[, signature]), and the weak reference in each entry
# guards against id reuse without keeping closed stores alive. Entries also carry
# their database version.
_CENTROID_VECS: OrderedDict[tuple, tuple[Any, Any, list[float], int]] = OrderedDict()


def _encoder_sig(encoder) -> str:
    return str(getattr(encoder, "signature", "") or "")


def clear_vector_caches() -> None:
    """Drop all cached project name, summary, context, and centroid vectors."""
    with _VECTOR_CACHE_LOCK:
        _NAME_VECS.clear()
        _SUMMARY_VECS.clear()
        _CONTEXT_VECS.clear()
        _CENTROID_VECS.clear()


def _lru_get(cache, key):
    with _VECTOR_CACHE_LOCK:
        if key not in cache:
            return _CACHE_MISS
        cache.move_to_end(key)
        return cache[key]


def _lru_put(cache, key, value) -> None:
    with _VECTOR_CACHE_LOCK:
        cache[key] = value
        cache.move_to_end(key)
        while len(cache) > _VECTOR_CACHE_LIMIT:
            cache.popitem(last=False)


def _project_centroid(store, project_id: Any, recent: "int | None" = None,
                      encoder: Any = None,
                      half_life_days: "float | None" = None) -> tuple[list[float], int]:
    """该项目最近 N 条向量事件的**指数衰减**加权均值；无可靠版本的 store 不缓存。

    衰减以该项目「最新一条带向量事件」为零点，而不是 ``now`` —— 否则同一份历史
    今天的权重明天就变了，``_CENTROID_VECS`` 的 LRU 命中率会随时间推移塌掉：

        w_i = exp(-ln2 · max(0, t_max - t_i) / τ),   τ = half_life_days

    没有可信 ``ts`` 的事件给等权（而不是 0 权重），保证结果不出现 NaN / 除零。
    """
    fn = getattr(store, "project_events", None)
    if not callable(fn):
        return [], 0
    try:
        pid = int(project_id)
    except (TypeError, ValueError):
        return [], 0
    try:
        recent_n = max(1, int(_POLICY.project_centroid_recent if recent is None else recent))
    except (TypeError, ValueError):
        recent_n = _POLICY.project_centroid_recent
    try:
        half_life = float(_POLICY.project_centroid_half_life_days
                          if half_life_days is None else half_life_days)
    except (TypeError, ValueError):
        half_life = float(_POLICY.project_centroid_half_life_days)
    if not math.isfinite(half_life) or half_life <= 0:
        half_life = 0.0  # 关闭衰减 = 等权，等价于旧行为
    version_fn = getattr(store, "cache_version", None)
    version = None
    store_ref = None
    if callable(version_fn):
        try:
            store_ref = weakref.ref(store)
            version = version_fn()
        except Exception:  # noqa: BLE001 - unknown stores must not return stale data
            pass
    sig = _encoder_sig(encoder)
    key = (id(store), pid, recent_n, sig) if sig else (id(store), pid, recent_n)
    if store_ref is not None and version is not None:
        cached = _lru_get(_CENTROID_VECS, key)
        if (cached is not _CACHE_MISS and cached[0]() is store
                and cached[1] == version and cached[4] == half_life):
            return cached[2], cached[3]
    try:
        rows = fn(pid) or []
    except Exception:  # noqa: BLE001 - 候选是锦上添花，绝不拖垮 prefetch
        return [], 0
    candidates: list[tuple[float, int, int, list[float]]] = []
    for idx, ev in enumerate(rows):
        if not isinstance(ev, dict):
            continue
        vec = _to_floats(ev.get("vec"))
        if not vec:
            continue
        try:
            ev_ts = float(ev.get("ts") if ev.get("ts") is not None else 0.0)
            if not math.isfinite(ev_ts):
                ev_ts = 0.0
        except (TypeError, ValueError):
            ev_ts = 0.0
        try:
            ev_id = int(ev.get("id") if ev.get("id") is not None else 0)
        except (TypeError, ValueError):
            ev_id = 0
        candidates.append((ev_ts, ev_id, idx, vec))
    candidates.sort(key=lambda item: (item[0], item[1], item[2]))
    window = candidates[-recent_n:]
    t_max = max((item[0] for item in window if item[0] > 0), default=0.0)
    tau = half_life * 86400.0
    acc = None
    total_w = 0.0
    n = 0
    for ev_ts, _ev_id, _idx, vec in window:
        if acc is None:
            acc = _np.zeros(len(vec), dtype=_np.float64) if _np is not None else [0.0] * len(vec)
        if len(vec) != len(acc):
            continue
        if tau > 0 and t_max > 0 and ev_ts > 0:
            weight = math.exp(-math.log(2.0) * max(0.0, t_max - ev_ts) / tau)
            if weight <= 0.0:  # 极端跨度也不让权重下溢成 0，避免整窗全 0
                weight = 1e-12
        else:
            weight = 1.0  # 无有效 ts：等权，数值稳定
        if _np is not None:
            acc += _np.asarray(vec, dtype=_np.float64) * weight
        else:
            for i, x in enumerate(vec):
                acc[i] += x * weight
        total_w += weight
        n += 1
    if acc is None or not n or total_w <= 0:
        result = ([], 0)
    elif _np is not None:
        result = ((acc / total_w).tolist(), n)
    else:
        result = ([x / total_w for x in acc], n)
    # A concurrent write during the read/mean must not populate an obsolete entry.
    if store_ref is not None and version is not None:
        try:
            if version_fn() == version:
                _lru_put(_CENTROID_VECS, key,
                         (store_ref, version, result[0], result[1], half_life))
        except Exception:  # noqa: BLE001
            pass
    return result


def _name_vector(encoder, name: str, dim: int) -> list[float]:
    sig = _encoder_sig(encoder)
    key = (sig, name, dim) if sig else (name, dim)
    cached = _lru_get(_NAME_VECS, key)
    if cached is not _CACHE_MISS:
        return cached
    vec = _encode_doc(encoder, "[%s]" % name) or []
    if len(vec) != dim:
        return []
    _lru_put(_NAME_VECS, key, vec)
    return vec


def _summary_vector(encoder, name: str, summary: str, dim: int) -> list[float]:
    sig = _encoder_sig(encoder)
    key = (sig, name, summary, dim) if sig else (name, summary, dim)
    cached = _lru_get(_SUMMARY_VECS, key)
    if cached is not _CACHE_MISS:
        return cached
    vec = _encode_doc(encoder, summary) or []
    if len(vec) != dim:
        # Never cache a failed encode: a later project_hint (or an explicit warm-up)
        # must be able to retry the same text instead of being stuck with [].
        return []
    _lru_put(_SUMMARY_VECS, key, vec)
    return vec


def _can_embed_context(encoder) -> bool:
    """Keep project context.md local for HTTP encoders unless explicitly opted in."""
    if encoder is None:
        return False
    if getattr(encoder, "is_remote", False):
        return bool(getattr(encoder, "send_project_context", False))
    return True


def _context_vector(encoder, name: str, context: str, dim: int) -> list[float]:
    """项目 `context.md` 的**整篇单向量**（不按段落切块：碎块投票会把路由打散）。"""
    if not _can_embed_context(encoder):
        return []
    sig = _encoder_sig(encoder)
    key = (sig, name, context, dim) if sig else (name, context, dim)
    cached = _lru_get(_CONTEXT_VECS, key)
    if cached is not _CACHE_MISS:
        return cached
    vec = _encode_doc(encoder, context) or []
    if len(vec) != dim:
        return []  # 编码失败不缓存，留给下一次重试
    _lru_put(_CONTEXT_VECS, key, vec)
    return vec


def _cosine(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return -2.0
    den = _norm(a, len(a)) * _norm(b, len(b))
    if not den:
        return -2.0
    return sum(x * y for x, y in zip(a, b)) / den


_LEXICAL_BONUS = 0.35

#: 项目路由的四路语义权重（v0.6.5）：名称 12%、简介 15%、基本信息 18%、近期事件质心 55%。
#: 质心占主导是因为「你在干什么」比「项目叫什么」更能定位当前上下文；
#: 缺失分量仍按实际存在的分量重新归一化。
PROJECT_NAME_WEIGHT = 0.12
PROJECT_SUMMARY_WEIGHT = 0.15
PROJECT_CONTEXT_WEIGHT = 0.18
PROJECT_CENTROID_WEIGHT = 0.55

#: `context.md` 跨项目专有词的加分上限与每词步长。上限 0.18 明显低于显式项目名匹配的
#: 0.35，也远低于 project_suggest_min_score=0.45，避免几个泛词凑一凑就误触发项目建议。
CONTEXT_LEXICAL_CAP = 0.18
CONTEXT_LEXICAL_STEP = 0.09
_CONTEXT_TOKEN_LIMIT = 256


def _query_tokens(query: str) -> list[str]:
    """从 query 提有效 token：英文/数字标识符（含路径片段）+ 中文 2–4 字子串。"""
    if not query:
        return []
    text = str(query)
    tokens: list[str] = []
    seen: set[str] = set()

    def push(token: str) -> None:
        token = token.strip("._-/:")
        if len(token) >= 2 and token not in seen:
            seen.add(token)
            tokens.append(token)

    for match in re.finditer(r"[A-Za-z0-9][A-Za-z0-9_.\-/:]*", text):
        push(match.group(0).casefold())
    for match in re.finditer(r"[\u4e00-\u9fff]{2,}", text):
        run = match.group(0)
        grams = [run] if len(run) <= 4 else []
        if not grams:
            for size in (2, 3, 4):
                grams.extend(run[i:i + size] for i in range(0, len(run) - size + 1))
        for gram in grams:
            push(gram)
        if len(tokens) >= _CONTEXT_TOKEN_LIMIT:
            break
    return tokens[:_CONTEXT_TOKEN_LIMIT]


def _context_token_hit(token: str, text: str) -> bool:
    """token 是否命中 text：ASCII 走词边界，中文等仍按子串。

    裸 ``token in text`` 会让 ``id`` 命中 ``video``、``go`` 命中 ``good``：短英文词在
    context.md 里到处是「单词内部子串」，比中文更容易误加分。
    """
    if not token or not text:
        return False
    if token.isascii():
        pattern = r"(?<![A-Za-z0-9_])" + re.escape(token) + r"(?![A-Za-z0-9_])"
        return bool(re.search(pattern, text))
    return token in text


def _context_lexical_scores(query: str, contexts: "dict[str, str]") -> dict[str, float]:
    """跨项目特异性的词法加分（极简 IDF，防泛词污染）。

    - ``df`` = 词在多少个活跃项目的 `context.md` 里出现；
    - ``df > max(1, 活跃项目数 // 2)`` 直接忽略（超过半数项目共有的词没有区分度）；
    - 只给「1–2 个项目独有」的专有词加分，每个词 ``0.09/df``，单项目封顶 0.18。
    """
    if not contexts:
        return {}
    half = max(1, len(contexts) // 2)
    max_df = min(2, half)
    folded = {name: str(text or "").casefold() for name, text in contexts.items()}
    tokens = _query_tokens(query)
    if not tokens:
        return {}
    df: dict[str, int] = {}
    for token in tokens:
        count = sum(1 for text in folded.values() if _context_token_hit(token, text))
        if 0 < count <= max_df:
            df[token] = count
    if not df:
        return {}
    scores: dict[str, float] = {}
    for name, text in folded.items():
        if not text:
            continue
        score = 0.0
        for token, count in df.items():
            if _context_token_hit(token, text):
                score += CONTEXT_LEXICAL_STEP / count
        if score > 0.0:
            scores[name] = min(CONTEXT_LEXICAL_CAP, score)
    return scores


def _lexical_project_score(query: str, name: str) -> float:
    """Explicit lexical match bonus (0.35) for project names of length >= 2."""
    if not query or len(name) < 2:
        return 0.0
    if name.isascii():
        pattern = r"(?<![A-Za-z0-9_])" + re.escape(name) + r"(?![A-Za-z0-9_])"
        matched = bool(re.search(pattern, query, re.IGNORECASE))
    else:
        matched = name.casefold() in query.casefold()
    return _LEXICAL_BONUS if matched else 0.0


def rank_projects(
    store,
    encoder,
    query: str,
    *,
    limit: "int | None" = None,
    qvec: "list[float] | None" = None,
    policy: "RecallPolicy | None" = None,
    front_root: "str | None" = None,
) -> list[dict]:
    """按语义相似度（名称 12%、简介 15%、基本信息 18%、衰减质心 55%）与字面匹配对活跃项目排序。"""
    lister = getattr(store, "list_projects", None)
    if not callable(lister):
        return []
    try:
        rows = lister() or []
    except Exception:  # noqa: BLE001
        return []
    projects: list[dict] = []
    for p in rows:
        if not isinstance(p, dict) or not p.get("name") or p.get("id") is None:
            continue
        if str(p.get("status") or "active") != "active":
            continue
        projects.append(p)
    if not projects:
        return []

    pol = policy or _POLICY
    try:
        recent_n = max(1, int(pol.project_centroid_recent))
    except (TypeError, ValueError):
        recent_n = _POLICY.project_centroid_recent

    if qvec is None:
        qvec = _encode_query(encoder, query) if query else None
    front = FrontMemory(front_root) if front_root else None
    # `context.md` 既要编码成路由分量，也要参与跨项目 IDF，因此先整体读一遍。
    summaries: dict[str, str] = {}
    contexts: dict[str, str] = {}
    for p in projects:
        name = str(p["name"])
        try:
            summaries[name] = front.read_summary(name) if front is not None else ""
        except (OSError, ValueError):
            summaries[name] = ""
        try:
            contexts[name] = front.read_context(name) if front is not None else ""
        except (OSError, ValueError):
            contexts[name] = ""
    context_scores = _context_lexical_scores(query, contexts)
    ranked: list[dict] = []
    for p in projects:
        name = str(p["name"])
        centroid, n = _project_centroid(store, p["id"], recent=recent_n, encoder=encoder,
                                        half_life_days=pol.project_centroid_half_life_days)
        summary = summaries.get(name, "")
        context = contexts.get(name, "")
        semantic = -2.0
        if qvec is not None and qvec:
            dim = len(qvec)
            components: list[tuple[float, list[float]]] = []
            name_vec = _name_vector(encoder, name, dim)
            if name_vec:
                components.append((PROJECT_NAME_WEIGHT, name_vec))
            if summary:
                summary_vec = _summary_vector(encoder, name, summary, dim)
                if summary_vec:
                    components.append((PROJECT_SUMMARY_WEIGHT, summary_vec))
            if context and _can_embed_context(encoder):
                context_vec = _context_vector(encoder, name, context, dim)
                if context_vec:
                    components.append((PROJECT_CONTEXT_WEIGHT, context_vec))
            if centroid and len(centroid) == dim:
                components.append((PROJECT_CENTROID_WEIGHT, centroid))
            if components:
                total = sum(weight for weight, _vec in components)
                semantic = sum(weight * _cosine(qvec, vec)
                               for weight, vec in components) / total
        # 「字面」必须只算显式项目名：context.md 的词法加分是弱信号，若并进 lexical，
        # project_hint() 的「唯一字面命中免 min_score」特权会被 0.09 这种小分触发。
        name_lexical = _lexical_project_score(query, name)
        context_lexical = context_scores.get(name, 0.0)
        lexical = name_lexical + context_lexical
        if semantic > -2.0:
            score = min(1.0, semantic + lexical)
        elif lexical > 0.0:
            score = lexical
        else:
            score = -2.0
        ranked.append({
            "name": name,
            "summary": summary,
            "score": score,
            "semantic": semantic,
            "lexical": name_lexical,
            "context_lexical": context_lexical,
            "count": int(p.get("event_count", n)),
        })
    ranked.sort(key=lambda item: (-item["score"], -item["count"], item["name"]))
    if limit is not None:
        take = max(0, int(limit))
        return ranked[:take]
    return ranked


def project_hint(store, encoder, query: str, *, limit: "int | None" = None,
                 qvec: "list[float] | None" = None,
                 policy: "RecallPolicy | None" = None,
                 front_root: "str | None" = None,
                 selected: "list[str] | None" = None,
                 state: "RecallState | None" = None) -> str:
    """一行项目候选，按名称/简介/基本信息/历史内容的加权相似度与字面匹配排序。

    四个分量的初始权重是：项目名称 12%、一句话简介 15%、基本信息 context.md 18%、
    最近 N 条历史事件的指数衰减质心 55%。
    缺少某一分量时，只对实际存在的分量重新归一化，不让新项目因为没有历史事件
    直接丢掉候选资格。编码器不可用时可退化成按显式字面匹配或活跃度列名字。
    ``qvec`` 允许调用方传入已经算好的 query 向量（prefetch 与 recall 共用一次编码）。
    写新项目必须自己调 ``proj_add``。
    """
    pol = policy or _POLICY
    ranked = rank_projects(
        store,
        encoder,
        query,
        limit=None,
        qvec=qvec,
        policy=pol,
        front_root=front_root,
    )
    if not ranked:
        return ""

    chosen_name = ""
    top1 = ranked[0]
    min_score = pol.project_suggest_min_score
    margin = pol.project_suggest_margin
    has_runner_up = len(ranked) > 1 and ranked[1]["score"] > -2.0
    gap = top1["score"] - ranked[1]["score"] if has_runner_up else 0.0
    threshold_ok = (
        (top1["score"] >= min_score
         or math.isclose(top1["score"], min_score, rel_tol=0.0, abs_tol=1e-12))
        and (
            not has_runner_up
            or gap >= margin
            or math.isclose(gap, margin, rel_tol=0.0, abs_tol=1e-12)
        )
    )
    unique_lexical_ok = top1["lexical"] > 0.0 and all(
        item["lexical"] == 0.0 for item in ranked[1:]
    )
    if threshold_ok or unique_lexical_ok:
        chosen_name = top1["name"]
        if selected is not None:
            selected.append(chosen_name)

    try:
        take = max(1, int(pol.project_hint_limit if limit is None else limit))
    except (TypeError, ValueError):
        take = pol.project_hint_limit
    shown_batch = [item["name"] for item in ranked[:take]]
    if state is not None:
        catalog_key = "\x00".join(
            f"{item['name']}\x1f{item['summary']}"
            for item in sorted(ranked, key=lambda r: r["name"])
        )
        catalog_digest = hashlib.sha256(catalog_key.encode("utf-8")).hexdigest()
        shown = getattr(state, "project_hint_shown", None)
        prev_catalog = getattr(state, "project_hint_catalog", "")
        if isinstance(shown, set):
            if prev_catalog == catalog_digest and shown:
                if not chosen_name or chosen_name in shown:
                    return ""
            elif prev_catalog != catalog_digest:
                shown.clear()
                state.project_hint_catalog = catalog_digest
            shown.update(shown_batch)
    names = [
        item["name"] + (tr("（%s）", " (%s)") % item["summary"] if item["summary"] else "")
        for item in ranked[:take]
    ]

    if any(item["score"] > -2.0 for item in ranked):
        line = tr("[eventmem] 可用项目（按本回合相关度）：%s",
                  "[eventmem] projects (by relevance to this turn): %s") % " / ".join(names)
    else:
        line = tr("[eventmem] 可用项目：%s", "[eventmem] projects: %s") % " / ".join(names)
    if len(ranked) > len(names):
        line += tr("（共 %d 个）", " (%d total)") % len(ranked)
    line += tr(
        '；属于以上项目请填对应名，一次性日常/杂项填 "unfiled"，仅长期持续推进的新主题才先 proj_add',
        '; pick a matching name, use "unfiled" for one-off daily questions, and call proj_add only for a new ongoing project',
    )
    return line
