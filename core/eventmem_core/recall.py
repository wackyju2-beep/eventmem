"""eventmem.recall — 检索 → RRF 融合 → 按优先级装填 → 按项目分组渲染。

设计：``notes/memory-arch-v2.1.md`` §6。三条铁律：

1. **装填顺序 ≠ 渲染顺序。** 先按优先级（①项目骨架 ②RRF 命中+一跳邻居 ③同会话邻居）
   在 token 预算内装填并整条裁剪，最后才按 ``[项目]`` 分组、组内 ts 倒序渲染。
   如果先按时间排序再切预算，项目骨架里那条最早的「决定」时间戳最老，必然被截掉——
   正好丢掉「为什么」这一角；同时一条昨天发生的边缘命中会靠时间霸占预算。
2. **链要双向取全。** 命中「改变/否定」链上任意一条，就带出整条连通分量。只向前追
   前驱会漏掉新值（命中旧事件时把三个月的 256G 当今天的事实），只向后追新会丢掉
   旧值（"以前是 256G"拼不出来）。
3. **同一会话不重复给正文。** 传 ``state`` 时，已经渲染过的 id 只留 ``#id … 同上文``
   指针；骨架按项目记账，每个项目每会话只给一次（换项目时新项目仍会拿到骨架）。

输出为空串表示"没有可注入的记忆"，调用方据此不注入。
"""

from __future__ import annotations

import logging
import math
import re
import struct
import threading
import time
import weakref
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any, Iterable

from .front_memory import FrontMemory
from .i18n import kind_label, tr  # noqa: E402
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
#: 失效直命中在装填优先级里的秩惩罚：排到约第 6 条之后，而不是无条件踢到队尾。
#: 高相关的旧值（如「之前是 256G」）仍有机会进块，弱相关旧值则自然被活跃命中挤掉。
STALE_RANK_PENALTY = 6
CHAIN_RELS = ("改变", "否定")
# 只带一跳：命中旧值→拖出新值，命中新值→拖出被取代的旧值。整链会退化成整库
# （实测 56 条事件在一个 改变/否定 连通分量里），把预算和槽位吃光。
CHAIN_MAX_DEPTH = _POLICY.chain_max_depth
#: 骨架最多几条：最早决定 / 最新决定 / 最新结果 / 最新变更 / 最新教训
SKELETON_MAX = _POLICY.skeleton_max
#: 骨架段的预算（每会话/压缩后首轮给一次；骨架只有 ≤5 条，850 是上限不是实际用量）
SKELETON_BUDGET = _POLICY.skeleton_budget
#: 每轮「骨架以外」段的预算（保守估算：CJK 1 字≈1 token）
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


def invalid_mark(stamp: str, rel: str) -> str:
    """``已失效·被11-06取代`` — the mark put on an event that a newer one replaced."""
    if rel == "改变":  # noqa: SIM108 - one comparison, two languages
        return tr("已失效·被%s取代" % stamp, "superseded by %s" % stamp)
    return tr("已失效·被%s否定" % stamp, "negated by %s" % stamp)


def current_mark() -> str:
    """``当前`` — the mark on the value recall resolved as the latest one for that slot."""
    return tr("当前", "current")


@dataclass
class RecallState:
    """跨轮召回状态，每会话一份。

    - ``seen_ids``：本会话已经渲染过正文的事件 id；再次命中时只输出 ``#id`` 指针。
    - ``skeleton_projects``：本会话已经给过骨架的项目名。骨架按项目计数，长会话中途
      换项目时新焦点项目仍会拿到自己的「为什么 / 到哪了」。

    不传 state 的调用是无状态的（每轮都给骨架、不去重），老行为不变。
    """

    seen_ids: set[int] = field(default_factory=set)
    skeleton_projects: set[str] = field(default_factory=set)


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


# --------------------------------------------------------------------------- 召回主入口


def recall(store, encoder, query: str, *, policy: "RecallPolicy | None" = None,
           budget_tokens: "int | None" = None,
           skeleton_budget: "int | None" = None, top_k: "int | None" = None,
           qvec: "list[float] | None" = None,
           now: float | None = None,
           min_score: "float | None" = None, max_items: "int | None" = None,
           stale_rank_penalty: "int | None" = None,
           state: "RecallState | None" = None) -> str:
    """检索并渲染记忆块。

    输出最多两段，空行分隔，表头只打一次：

    1. **骨架段**（每项目每会话一次，压缩/重置/撤销后重置）：最早决定 / 最新决定 /
       最新结果 / 最新变更 / 最新教训（≤5 条，缺角色跳过），独立预算
       ``skeleton_budget``（默认 850），按 决定→结果→变更→教训 排；
    2. **命中段**（每轮）：RRF 命中 + 一跳 改变/否定 邻居 + 同会话邻居，预算
       ``budget_tokens``（默认 600）。

    ``state`` 是跨轮状态（每会话一份）：骨架按项目记账；本会话已经给过正文的 id
    再命中时只输出一行 ``#id … 同上文`` 指针。``None`` = 无状态（每轮都给骨架、不去重）。
    """
    del now  # 显式说明：渲染只依赖事件 ts，不依赖调用时刻
    pol = policy or _POLICY
    budget_tokens = pol.budget_tokens if budget_tokens is None else int(budget_tokens)
    skeleton_budget = pol.skeleton_budget if skeleton_budget is None else int(skeleton_budget)
    top_k = pol.top_k if top_k is None else int(top_k)
    min_score = pol.min_score if min_score is None else float(min_score)
    max_items = pol.max_items if max_items is None else int(max_items)
    stale_penalty = STALE_RANK_PENALTY if stale_rank_penalty is None else int(stale_rank_penalty)
    q = query.strip() if isinstance(query, str) else ""
    if not q or store is None or int(top_k) <= 0:
        return ""

    hits = _fuse(store, encoder, q, int(top_k), float(min_score), qvec=qvec,
                 rrf_k=pol.rrf_k, vec_weight=pol.rrf_vec_weight,
                 fts_weight=pol.rrf_fts_weight)
    if not hits:
        return ""

    hit_ids = [eid for eid, _score in hits]
    events: dict[int, dict] = {}
    for ev in _get_events(store, hit_ids):
        if isinstance(ev, dict) and ev.get("id") is not None:
            try:
                events[int(ev["id"])] = ev
            except (TypeError, ValueError):
                continue

    order = [eid for eid in hit_ids if eid in events]
    if not order:
        return ""

    # 本会话之前已经给过正文的 id（跨轮）；在 basket 里去重是另一码事。
    shown = set(state.seen_ids) if state is not None else set()

    marks: dict[int, str] = {}
    chain_cache: dict[int, list[dict]] = {}

    def pull_chain(seed_id: int) -> list[dict]:
        if seed_id in chain_cache:
            return chain_cache[seed_id]
        chain = _chain(store, seed_id, pol.chain_max_depth)
        chain_cache[seed_id] = chain
        if chain:
            _mark_superseded(store, chain, marks)
        return chain

    # ① 骨架段（独立预算）：最早决定 / 最新决定 / 最新结果 / 最新变更 / 最新教训，最多 5 条。
    #    骨架只回答「为什么 / 到哪了」，**不展开链**：成熟项目里一条骨架的 改变/否定 链
    #    等于整库，会把槽位和预算全吃光。每个项目每会话只给一次。
    skeleton: list[dict] = []
    skeleton_owner: dict[int, str] = {}
    skeleton_ids: set[int] = set()
    for name, pid, _count in _focus_projects(events, order):
        if state is not None and name in state.skeleton_projects:
            continue
        fallback = [events[eid] for eid in order if events[eid].get("project") == name]
        for ev in _skeleton(store, pid, fallback, pol.skeleton_max):
            try:
                eid = int(ev["id"])
            except (KeyError, TypeError, ValueError):
                continue
            if eid in skeleton_ids:
                continue
            skeleton_ids.add(eid)
            skeleton.append(ev)
            skeleton_owner[eid] = name
            pull_chain(eid)       # 只为算失效标记，链成员不进骨架段

    # ② 命中段：按 RRF 从高到低遍历，每条带出**一跳**的 改变/否定 邻居
    #    （命中旧值→拖出新值，命中新值→拖出被取代的旧值）。骨架段已给的 id 不重复。
    #    装填优先级用 (tier, effective_rank, seq) 表达，而不是把失效命中硬踢到队尾：
    #    高相关旧值仍可能进块，弱相关旧值自然会落到活跃命中之后被预算淘汰。
    # 骨架候选与实际渲染是两回事：预算/``max_items`` 可能把候选裁掉。命中段只应
    # 跳过真正已经给出正文的 id，否则被裁掉的骨架候选会永久丢失。
    skel_result = RenderResult()
    if skeleton:
        skel_result = _render(skeleton, marks, {}, budget_tokens=skeleton_budget,
                              max_items=max_items, shown=shown, sort_rows=False,
                              single=False, header=False, repeat_max=pol.repeat_max)
    skeleton_rendered_ids = skel_result.new_ids | skel_result.repeat_ids

    priority: dict[int, tuple[tuple[int, float, int], dict]] = {}
    seq = 0

    def push(ev: Any, tier: int, effective_rank: float) -> bool:
        """加入候选；同一 id 从多条路径出现时保留更优（更小）的优先级键。"""
        nonlocal seq
        if not isinstance(ev, dict) or ev.get("id") is None:
            return False
        try:
            eid = int(ev["id"])
        except (TypeError, ValueError):
            return False
        if eid in skeleton_rendered_ids:
            return False
        seq += 1
        key = (int(tier), float(effective_rank), seq)
        old = priority.get(eid)
        if old is not None and old[0] <= key:
            return False
        priority[eid] = (key, ev)
        return True

    new_hits = [eid for eid in order if eid not in shown and eid not in skeleton_rendered_ids]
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
        if hid == seed or hid in skeleton_rendered_ids:
            return None
        existing = marks.get(hid)
        if existing is not None and existing != current_mark():
            return None                # 防御：已判失效的末端不许被覆盖成「当前」
        if _event_superseded(store, head, events):
            _mark_superseded(store, [head], marks)
            return None                # 末端自身还有更新的否定/改变入边
        marks[hid] = current_mark()
        existed = hid in priority
        push(head, 0, float(rank))
        # 末端可能已经被别的路径以更优键放进候选；这时它仍然回答「现在是多少」，
        # 后续链成员仍应按 head 做“跳过中间跳”的裁剪。
        return head if (existed or hid in priority) else None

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
        if eid in skeleton_rendered_ids:
            # 骨架已经给过这条正文；它若已失效，仍要把「当前值」带进命中段。
            # eid 自己不重复进 basket，避免骨架/命中段同 id 双份。
            if stale and eid not in shown:
                resolve_current(ev, rank)
            continue
        head: dict | None = None
        if stale:
            # 失效直命中：先解析当前值（继承原 RRF 顺位），自身按秩惩罚往后放。
            head = resolve_current(ev, rank)
            push(ev, 0, rank + stale_penalty)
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
    body_result = RenderResult()
    if not skeleton_rendered_ids and not body:
        return ""
    # 先按「多项目」成本装填（行首带 [项目] 是上界），渲染后再按真正留下的项目决定表头。
    if body:
        body_result = _render(body, marks, dict(hits),
                              budget_tokens=budget_tokens, max_items=max_items,
                              shown=shown, single=False, header=False, repeat_max=pol.repeat_max)

    seg_texts = [r.text for r in (skel_result, body_result) if r.text]
    if not seg_texts:
        return ""
    projects = skel_result.projects | body_result.projects
    if not projects:      # 整轮只有「同上文」指针：项目从候选集合里取
        projects = {ev.get("project") or unfiled() for ev in (skeleton + body)}
    if len(projects) == 1:
        name = next(iter(projects))
        prefix = "[%s] " % name
        seg_texts = ["\n".join(line[len(prefix):] if line.startswith(prefix) else line
                               for line in seg.split("\n")) for seg in seg_texts]
        header = prefix + header_text()
    else:
        header = header_text()
    text = header + "\n" + "\n\n".join(seg_texts)
    if not text:
        return ""

    if state is not None:
        state.seen_ids.update(skel_result.new_ids)
        state.seen_ids.update(body_result.new_ids)
        # 骨架按项目记账：只有这一轮真的把它给出去了（正文或指针）才算给过。
        for eid in skel_result.new_ids | skel_result.repeat_ids:
            name = skeleton_owner.get(eid)
            if name:
                state.skeleton_projects.add(name)
    return text


# --------------------------------------------------------------------------- 融合


def _fuse(store, encoder, query: str, top_k: int,
          min_score: float = 0.35, qvec: "list[float] | None" = None,
          rrf_k: int = RRF_K, vec_weight: float = RRF_VEC_WEIGHT,
          fts_weight: float = RRF_FTS_WEIGHT) -> list[tuple[int, float]]:
    """向量 top-k + FTS top-k → 加权 RRF（k=60）。任一路为空也能工作。

    默认向量权重 1.0、FTS 权重 0.30：字面命中只作补充，避免 short query 被
    FTS 的精确词面压过语义召回。权重 ``<= 0`` 的通道被完全跳过（不 encode、不查库）；
    两个通道都为 0 时返回空列表，由 settings 在加载期拒绝这种配置。

    ``qvec`` 是调用方已经算好的 query 向量（prefetch 一次编码、recall 与 project_hint 共用）：
    一次 encode 实测 25–30 ms，是这条热路径上最贵的一步。
    """
    rankings: list[tuple[list[tuple[int, float]], float]] = []
    if float(vec_weight) > 0:
        if qvec is None:
            qvec = _encode_query(encoder, query)
        if qvec is not None:
            rankings.append((_vector_search(store, qvec, top_k, min_score), float(vec_weight)))
    if float(fts_weight) > 0:
        rankings.append((_fts_search(store, query, top_k), float(fts_weight)))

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


def _fts_search(store, query: str, top_k: int) -> list[tuple[int, float]]:
    fn = getattr(store, "fts_search", None)
    if fn is None:
        return []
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
                   min_score: float = 0.35) -> list[tuple[int, float]]:
    try:
        rows = store.iter_vecs() or []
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
    if not qn:
        return []
    norms = _np.linalg.norm(mat, axis=1)
    norms[norms == 0] = 1.0
    sims = (mat @ qv) / (norms * qn)
    ids = [eid for eid, _v in pairs]
    out: list[tuple[int, float]] = []
    for i in _np.argsort(-sims, kind="stable"):
        sim = float(sims[int(i)])
        if sim < min_score:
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


def _focus_projects(events: dict[int, dict], order: list[int]) -> list[tuple[str, Any, int]]:
    """命中集中到某项目：≥3 条且占命中数 ≥1/3。"""
    counts: dict[str, int] = {}
    pid_by_name: dict[str, Any] = {}
    for eid in order:
        ev = events.get(eid) or {}
        name = ev.get("project")
        if not name:
            continue
        counts[name] = counts.get(name, 0) + 1
        pid_by_name.setdefault(name, ev.get("project_id"))
    total = len(order)
    focus = [(name, pid_by_name.get(name), n) for name, n in counts.items()
             if n >= 3 and n * 3 >= total]
    focus.sort(key=lambda row: (-row[2], str(row[0])))
    return focus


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


def _event_superseded(store, ev: dict, by_id: dict[int, dict]) -> bool:
    """True when a later 改变/否定 edge points at ``ev``.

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
            if _source_is_newer(ts, eid, item.get("ts"), item.get("id")):
                return True
        return False
    for edge in _edges_into(store, ev.get("id")):
        if edge.get("rel") not in CHAIN_RELS:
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


def _skeleton(store, pid: Any, fallback: list[dict], limit: int = SKELETON_MAX) -> list[dict]:
    """项目骨架：为什么干 / 现在到哪 / 卡在哪，最多 ``SKELETON_MAX`` 条（5）。

    五角：**最早决定**（为什么干）、**最新决定**（现在的方向）、**最新结果**、
    **最新变更**、**最新教训**（卡在哪）。同一角色没有就跳过，所以不足 5 条是常态。

    「否定」在 schema 里是**关系**不是类型；没有「教训」时，用"最新的被否定事件"
    兜底这最后一角。
    """
    events = _project_events(store, pid)
    if not events:
        events = list(fallback or [])
    if not events:
        return []

    picked: list[dict] = []
    picked_ids: set[int] = set()
    by_id: dict[int, dict] = {}
    for ev in events:
        try:
            by_id[int(ev["id"])] = ev
        except (KeyError, TypeError, ValueError):
            continue

    def take(ev: Any) -> None:
        if not isinstance(ev, dict) or ev.get("id") is None:
            return
        try:
            eid = int(ev["id"])
        except (TypeError, ValueError):
            return
        if eid in picked_ids:
            return
        picked_ids.add(eid)
        picked.append(ev)

    def key(ev: dict) -> tuple[float, int]:
        return (float(ev.get("ts") or 0.0), int(ev.get("id") or 0))

    def pick(kind: str, newest: bool) -> "dict | None":
        rows = [e for e in events if e.get("kind") == kind]
        if not rows:
            return None
        ordered = sorted(rows, key=key, reverse=newest)
        fallback = ordered[0]               # 全部失效时保留原逻辑的那一条
        for ev in ordered:
            if not _event_superseded(store, ev, by_id):
                return ev
        return fallback

    take(pick("决定", newest=False))       # 为什么干（最早决定，优先活跃）
    take(pick("决定", newest=True))        # 现在的方向（最新决定，优先活跃）
    take(pick("结果", newest=True))        # 最新结果
    take(pick("变更", newest=True))        # 最新变更
    take(pick("教训", newest=True))        # 最新教训
    if not any(e.get("kind") == "教训" for e in events):
        # 项目里没有「教训」时，退而取"最新的被否定事件"。按 ts 从新到旧扫，命中即停，
        # 免得为一个几乎不出现的骨架角把整个项目的事件都查一遍边。
        for ev in sorted(events, key=key, reverse=True):
            if ev.get("id") is None:
                continue
            if any(edge.get("rel") == "否定" for edge in _edges_into(store, ev.get("id"))):
                take(ev)
                break

    return picked[:limit]


def _project_events(store, pid: Any) -> list[dict]:
    if pid is None:
        return []
    fn = getattr(store, "project_events", None)
    if fn is None:
        return []
    try:
        rows = fn(int(pid)) or []
    except Exception:  # noqa: BLE001
        return []
    return [r for r in rows if isinstance(r, dict)]


def _inbound_degree(store, eid: Any) -> int:
    if eid is None:
        return 0
    fn = getattr(store, "inbound_degree", None)
    if fn is None:
        return 0
    try:
        return int(fn(int(eid)) or 0)
    except Exception:  # noqa: BLE001
        return 0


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


def _mark_superseded(store, chain: list[dict], marks: dict[int, str]) -> None:
    """链内"新 → 旧"的 改变/否定 边把旧端标成 [已失效·被MM-DD取代]。

    优先读 ``chain()`` 自带的 ``superseded_by``（真实 Store 会算好，零额外查询）；
    没有这个字段的 Store 实现就逐条问 ``edges_into``。只认链内、且时间更新的来源；
    同刻取「改变」优先。两样都拿不到就只是不标，不影响其它逻辑。
    """
    by_id: dict[int, dict] = {}
    for ev in chain:
        try:
            by_id[int(ev["id"])] = ev
        except (KeyError, TypeError, ValueError):
            continue

    for eid, ev in by_id.items():
        if eid in marks:
            continue
        ts = float(ev.get("ts") or 0.0)
        best: tuple[tuple[float, int], str, float] | None = None

        embedded = ev.get("superseded_by")
        if isinstance(embedded, (list, tuple)):
            # 字段存在（哪怕是空列表）就以它为准，不再回查 edges_into
            for item in embedded:
                if not isinstance(item, dict):
                    continue
                rel = item.get("rel")
                if rel not in CHAIN_RELS:
                    continue
                try:
                    src_ts = float(item.get("ts"))
                except (TypeError, ValueError):
                    continue
                src_id = item.get("id")
                if not _source_is_newer(ts, eid, src_ts, src_id):
                    continue
                try:
                    src_id = int(src_id) if src_id is not None else 0
                except (TypeError, ValueError):
                    src_id = 0
                rank = (src_ts, src_id, 0 if rel == "改变" else 1)
                if best is None or rank > best[0]:
                    best = (rank, str(rel), src_ts)
        else:
            for edge in _edges_into(store, eid):
                rel = edge.get("rel")
                if rel not in CHAIN_RELS:
                    continue
                try:
                    src = int(edge.get("src"))
                except (TypeError, ValueError):
                    continue
                source = by_id.get(src)
                if source is not None:
                    src_ts = float(source.get("ts") or 0.0)
                    src_id = int(source.get("id") or src)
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
                    src_ts = float(src_ts or 0.0)
                if not _source_is_newer(ts, eid, src_ts, src_id):
                    continue
                rank = (src_ts, src_id, 0 if rel == "改变" else 1)
                if best is None or rank > best[0]:
                    best = (rank, str(rel), src_ts)

        if best is None:
            continue
        _rank, rel, src_ts = best
        stamp = time.strftime("%m-%d", time.localtime(src_ts))
        marks[eid] = invalid_mark(stamp, rel)


# --------------------------------------------------------------------------- 渲染


def _render_body(ev: dict, mark: str | None = None) -> str:
    """一行正文：``#id [失效标记] 类型 正文``；带 artifact 的事件尾随 📎。"""
    kind = str(ev.get("kind") or "")
    text = " ".join(str(ev.get("text") or "").split())
    parts = ["#%d" % int(ev["id"])]
    if mark:
        parts.append("[%s]" % mark)
    if kind:
        parts.append(kind_label(kind))
    if text:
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
            repeat_max: int = REPEAT_MAX) -> RenderResult:
    """按项目分组渲染；项目名只出现一次，日期只在变化时打印。

    单项目时项目名进表头：``[eventmem] 需要原文用 expand(#id)``，每行
    ``[2026-11-08] #58 结果 …``，同一天的后续行省略日期（``#53 …``）。
    多项目时表头不带项目名，行首在项目切换处补 ``[项目]``。
    组序 = 该组最强命中的 RRF 分，组内 ts 倒序；整条装、放不下整条丢，绝不截断正文。

    ``shown`` 是本会话之前已经给过正文的 id：这些条目不再占条目配额与正文预算，
    只在块尾合成一行 ``#id … 同上文`` 指针（统一计一次 token）。

    ``sort_rows=False`` 保留 basket 顺序（骨架段用）；``single`` / ``header`` 供两段式
    外层统一拼表头：``header=False`` 时只返回正文行，项目前缀仍按 ``single`` 决定。
    """
    marks = marks or {}
    scores = scores or {}
    shown = set(shown or ())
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

    # ② 渲染：组序 = 组内最强 RRF，组内 ts 倒序；项目名进表头、日期只在变化时打印。
    out = [_header] if _header else []
    prev_date: str | None = None
    prev_proj: str | None = None
    for name, _score, rows in groups:
        if sort_rows:
            rows.sort(key=lambda ev: (-float(ev.get("ts") or 0.0), -int(ev.get("id") or 0)))
        for ev in rows:
            eid = int(ev.get("id"))
            if eid not in keep:
                continue
            date = time.strftime("%Y-%m-%d", time.localtime(float(ev.get("ts") or 0.0)))
            prefix: list[str] = []
            if not single and name != prev_proj:
                prefix.append("[%s]" % name)
            if date != prev_date:
                prefix.append("[%s]" % date)
            out.append(" ".join(prefix + [_render_body(ev, marks.get(eid))]))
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
                    nxt.append(other)
            for edge in _edge_rows(store, "edges_from", node):
                rel = str(edge.get("rel") or "")
                other = _as_id(edge.get("dst"))
                if rel not in wanted or other is None or other == eid:
                    continue
                outbound.setdefault((rel, other), float(edge.get("conf") or 0.0))
                if other not in visited:
                    nxt.append(other)
        visited |= set(nxt)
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
    for _ts, _oid, rel, _conf, ev in late:
        if rel not in CHAIN_RELS:
            continue
        key = (float(ev.get("ts") or 0.0), 0 if rel == "改变" else 1)
        if best is None or key > best[0]:
            best = (key, rel, float(ev.get("ts") or 0.0))
    if best is not None:
        _key, rel, src_ts = best
        mark = invalid_mark(time.strftime("%m-%d", time.localtime(src_ts)), rel)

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
# Keys use (id(store), project_id, recent[, signature]), and the weak reference in each entry
# guards against id reuse without keeping closed stores alive. Entries also carry
# their database version.
_CENTROID_VECS: OrderedDict[tuple, tuple[Any, Any, list[float], int]] = OrderedDict()


def _encoder_sig(encoder) -> str:
    return str(getattr(encoder, "signature", "") or "")


def clear_vector_caches() -> None:
    """Drop all cached project name, summary, and centroid vectors."""
    with _VECTOR_CACHE_LOCK:
        _NAME_VECS.clear()
        _SUMMARY_VECS.clear()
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
                      encoder: Any = None) -> tuple[list[float], int]:
    """该项目最近 N 条向量事件的均值；无可靠版本的 store 不缓存。"""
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
        if cached is not _CACHE_MISS and cached[0]() is store and cached[1] == version:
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
    acc = None
    n = 0
    for _ev_ts, _ev_id, _idx, vec in candidates[-recent_n:]:
        if acc is None:
            acc = _np.zeros(len(vec), dtype=_np.float64) if _np is not None else [0.0] * len(vec)
        if len(vec) != len(acc):
            continue
        if _np is not None:
            acc += vec
        else:
            for i, x in enumerate(vec):
                acc[i] += x
        n += 1
    if acc is None or not n:
        result = ([], 0)
    elif _np is not None:
        result = ((acc / n).tolist(), n)
    else:
        result = ([x / n for x in acc], n)
    # A concurrent write during the read/mean must not populate an obsolete entry.
    if store_ref is not None and version is not None:
        try:
            if version_fn() == version:
                _lru_put(_CENTROID_VECS, key, (store_ref, version, result[0], result[1]))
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


def _cosine(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return -2.0
    den = _norm(a, len(a)) * _norm(b, len(b))
    if not den:
        return -2.0
    return sum(x * y for x, y in zip(a, b)) / den


_LEXICAL_BONUS = 0.35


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
    """按语义相似度（名称 10%、简介 30%、最近 N 条事件质心 60%）与显式字面匹配对活跃项目排序。"""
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
    ranked: list[dict] = []
    for p in projects:
        name = str(p["name"])
        centroid, n = _project_centroid(store, p["id"], recent=recent_n, encoder=encoder)
        try:
            summary = front.read_summary(name) if front is not None else ""
        except (OSError, ValueError):
            summary = ""
        semantic = -2.0
        if qvec is not None and qvec:
            dim = len(qvec)
            components: list[tuple[float, list[float]]] = []
            name_vec = _name_vector(encoder, name, dim)
            if name_vec:
                components.append((0.10, name_vec))
            if summary:
                summary_vec = _summary_vector(encoder, name, summary, dim)
                if summary_vec:
                    components.append((0.30, summary_vec))
            if centroid and len(centroid) == dim:
                components.append((0.60, centroid))
            if components:
                total = sum(weight for weight, _vec in components)
                semantic = sum(weight * _cosine(qvec, vec)
                               for weight, vec in components) / total
        lexical = _lexical_project_score(query, name)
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
            "lexical": lexical,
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
                 selected: "list[str] | None" = None) -> str:
    """一行项目候选，按名称/简介/历史内容的加权相似度与显式字面匹配排序。

    三个分量的初始权重是：项目名称 10%、一句话简介 30%、最近 N 条历史事件质心 60%。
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

    if selected is not None:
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
            selected.append(top1["name"])

    try:
        take = max(1, int(pol.project_hint_limit if limit is None else limit))
    except (TypeError, ValueError):
        take = pol.project_hint_limit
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
