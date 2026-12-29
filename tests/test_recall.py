#!/usr/bin/env python3
"""eventmem recall 测试 — 直接运行：``python tests/test_recall.py``。

不依赖 store.py / schema.py / __init__.py（它们由其它任务并行实现）：
本文件自带 FakeStore（实现 recall 用到的那些方法）+ embed.FakeEncoder。

覆盖 design §6 的关键路径，尤其是"装填顺序 ≠ 渲染顺序"：项目骨架里那条最早的
「决定」在预算紧张时必须仍然被保留。
"""

from __future__ import annotations

import datetime as _dt
import re
import struct
import os
import sys
import tempfile

os.environ["EVENTMEM_LANG"] = "zh"   # 断言的是中文文案
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CORE = ROOT / "core"
if str(CORE) not in sys.path:
    sys.path.insert(0, str(CORE))

import eventmem_core.recall as recall_mod  # noqa: E402
from eventmem_core.embed import FakeEncoder  # noqa: E402
from eventmem_core.recall import estimate_tokens, recall  # noqa: E402
from eventmem_core.settings import RecallPolicy  # noqa: E402


# --------------------------------------------------------------------------- 工具


def ts(year, month, day, hour=9, minute=0):
    return _dt.datetime(year, month, day, hour, minute).timestamp()


def vec_bytes(encoder, text):
    """编码器输出 → 落库用的 float32 little-endian bytes。"""
    vec = encoder.encode(text)
    if vec is None:
        return None
    values = [float(x) for x in vec]
    return struct.pack("<%df" % len(values), *values)


def terms(query):
    out = []
    for tok in re.findall(r"[A-Za-z0-9_+#.\-]{2,}|[\u4e00-\u9fff]+", query or ""):
        if re.match(r"[A-Za-z0-9]", tok):
            out.append(tok.lower())
        elif len(tok) <= 2:
            out.append(tok)
        else:
            out.extend(tok[i:i + 2] for i in range(len(tok) - 1))
    return list(dict.fromkeys(out))


def segments(out):
    """按空行切段：会话首轮是「骨架段 + 命中段」，后续只有命中段。"""
    return [seg for seg in (out or "").split("\n\n") if seg.strip()]


def body_lines(out):
    """命中段的正文行（跳过表头）。两段时最后一段没有重复表头。"""
    segs = segments(out)
    if not segs:
        return []
    lines = segs[-1].split("\n")
    return lines[1:] if len(segs) == 1 else lines


# --------------------------------------------------------------------------- FakeStore


class FakeStore:
    """只实现 recall 需要的方法；语义与契约一致，不做持久化。"""

    def __init__(self, fts_override=None):
        self.events = {}
        self.edges = []
        self.projects = {}
        self.fts_override = dict(fts_override or {})

    # -- 构造

    def add(self, eid, ts_value, kind, text, project=None, session=None,
            art_id=None, vec=None):
        pid = None
        if project:
            pid = self.projects.setdefault(project, len(self.projects) + 1)
        self.events[int(eid)] = {
            "id": int(eid), "ts": float(ts_value), "kind": kind, "text": text,
            "project": project, "project_id": pid, "session": session,
            "art_id": art_id, "src_msg": None, "vec": vec,
        }
        return int(eid)

    def add_edge(self, src, dst, rel, conf=1.0):
        self.edges.append({"src": int(src), "dst": int(dst), "rel": rel, "conf": conf})

    # -- 读

    def iter_vecs(self):
        return [(eid, ev["vec"]) for eid, ev in sorted(self.events.items()) if ev.get("vec")]

    def fts_search(self, query, limit=20):
        if query in self.fts_override:
            return list(self.fts_override[query])[:limit]
        wanted = terms(query)
        if not wanted:
            return []
        scored = []
        for eid, ev in self.events.items():
            hay = ("%s %s %s" % (ev.get("project") or "", ev.get("kind") or "",
                                 ev.get("text") or "")).lower()
            hits = sum(1 for term in wanted if term.lower() in hay)
            if hits:
                scored.append((eid, float(hits)))
        scored.sort(key=lambda kv: (-kv[1], kv[0]))
        return scored[:limit]

    def edges_into(self, eid):
        return [dict(e) for e in self.edges if e["dst"] == int(eid)]

    def edges_from(self, eid):
        return [dict(e) for e in self.edges if e["src"] == int(eid)]

    def get_event(self, eid):
        ev = self.events.get(int(eid))
        return dict(ev) if ev else None

    def get_events(self, ids):
        out = []
        for eid in ids:
            ev = self.events.get(int(eid))
            if ev:
                out.append(dict(ev))
        return out

    def project_events(self, project_id):
        return [dict(ev) for ev in self.events.values()
                if ev.get("project_id") == int(project_id)]

    def list_projects(self, include_archived=False):
        return [{"id": pid, "name": name, "status": "active"}
                for name, pid in self.projects.items()]

    def session_window(self, session, center_id, before=2, after=2):
        rows = [ev for ev in self.events.values() if ev.get("session") == session]
        rows.sort(key=lambda ev: (ev["ts"], ev["id"]))
        index = next((i for i, ev in enumerate(rows) if ev["id"] == int(center_id)), None)
        if index is None:
            return []
        lo = max(0, index - int(before))
        hi = index + int(after) + 1
        return [dict(ev) for ev in rows[lo:hi] if ev["id"] != int(center_id)]

    def chain(self, eid, rels=("改变", "否定"), max_depth=20):
        """与真实 Store 同语义：``max_depth`` 是**跳数**，不是节点数。"""
        eid = int(eid)
        if eid not in self.events:
            return []
        adjacency = {}
        for edge in self.edges:
            if edge["rel"] not in rels:
                continue
            if edge["src"] not in self.events or edge["dst"] not in self.events:
                continue
            adjacency.setdefault(edge["src"], set()).add(edge["dst"])
            adjacency.setdefault(edge["dst"], set()).add(edge["src"])
        seen = {eid}
        frontier = {eid}
        for _ in range(max(0, int(max_depth))):
            nxt = set()
            for cur in frontier:
                nxt |= adjacency.get(cur, set())
            nxt -= seen
            if not nxt:
                break
            seen |= nxt
            frontier = nxt
        return [dict(self.events[i]) for i in sorted(seen, key=lambda i: (self.events[i]["ts"], i))]

    def resolve_head(self, eid, max_hops=3, min_cos=0.0, rels=("改变",)):
        """与真实 Store 同语义：只跟 改变、每步唯一后继、跳数上限（fake 不算 cos）。"""
        eid = int(eid)
        cur = self.events.get(eid)
        if cur is None:
            return None
        hops = 0
        seen = {eid}
        while hops < max(0, int(max_hops)):
            nxt = sorted({edge["src"] for edge in self.edges
                          if edge["dst"] == int(cur["id"]) and edge["rel"] in rels}
                         - seen)
            if len(nxt) != 1:
                break
            cand = self.events.get(nxt[0])
            if cand is None or (cand["ts"], cand["id"]) <= (cur["ts"], cur["id"]):
                break
            cur = cand
            seen.add(int(cand["id"]))
            hops += 1
        return {"event": dict(cur), "hops": hops} if hops else None

    def edges_into(self, eid):
        return [dict(edge) for edge in self.edges if edge["dst"] == int(eid)]

    def inbound_degree(self, eid):
        return sum(1 for edge in self.edges if edge["dst"] == int(eid))


# --------------------------------------------------------------------------- 用例


TESTS = []


def test(fn):
    TESTS.append(fn)
    return fn


# This is the script's test-registration decorator, not a collected case.
test.__test__ = False


def _tight_store():
    """项目骨架用例的语料：一条最老的「决定」+ 一堆又新又长的边缘命中。"""
    store = FakeStore()
    project = "小主机"
    store.add(1, ts(2026, 10, 25), "决定", "当时只有 256G，训练数据不能放这儿", project=project)
    store.add(2, ts(2026, 10, 26), "尝试", "把训练数据挂到 USB 移动盘上跑", project=project)
    store.add(3, ts(2026, 10, 26, 13), "结果", "USB 盘 IO 抖动，每 epoch 慢一倍", project=project)
    store.add(4, ts(2026, 10, 27), "教训", "USB 盘不能当训练数据盘", project=project)
    store.add(5, ts(2026, 11, 6), "变更", "小主机换 2T NVMe 作系统盘，原 256G 退成备份盘", project=project)
    filler = "训练数据迁移到新盘之后重新跑了完整的三阶段流程并记录每一步耗时与损失曲线用于横向对比"
    for i in range(6, 13):
        # 用「尝试」：否则按 §6「最新一条结果/变更」取到的会是这些填充事件而不是 #5
        store.add(i, ts(2026, 11, 6, 14) + i, "尝试", "%s（第 %d 次观测）" % (filler, i), project=project)
    return store


@test
def test_empty_store_returns_empty():
    assert recall(FakeStore(), FakeEncoder(64), "任何问题") == ""


@test
def test_blank_query_returns_empty():
    store = FakeStore()
    store.add(1, ts(2026, 10, 25), "决定", "只有 256G", project="小主机")
    assert recall(store, FakeEncoder(64), "   ") == ""
    assert recall(store, FakeEncoder(64), "") == ""


@test
def test_budget_is_respected():
    store = _tight_store()
    budget = 120
    out = recall(store, None, "训练数据 盘", budget_tokens=budget)
    segs = segments(out)
    assert len(segs) == 1, "去掉骨架后应只有单段命中:\n" + out
    used_body = sum(estimate_tokens(line) + 1 for line in segs[0].split("\n"))
    assert used_body <= budget, "命中段估算 %d 超过预算 %d:\n%s" % (used_body, budget, out)


@test
def test_cross_project_render_has_project_names():
    store = FakeStore(fts_override={"q": [(101, 5.0), (102, 4.0), (201, 3.0), (202, 2.0)]})
    store.add(101, ts(2026, 10, 1), "决定", "冻结基座，只训池化头", project="Qwen训练")
    store.add(102, ts(2026, 10, 2), "结果", "两条路线都撞在 0.7301", project="Qwen训练")
    store.add(201, ts(2026, 10, 3), "变更", "小主机换 2T NVMe", project="小主机")
    store.add(202, ts(2026, 10, 4), "教训", "USB 盘不能当训练盘")
    out = recall(store, None, "q", budget_tokens=400)
    assert "[Qwen训练]" in out, out
    assert "[小主机]" in out, out
    assert "[未归类]" in out, out
    assert "[2026-10-02]" in out, out
    # 全局 (ts, id) 正序（旧→新）
    assert out.index("#101") < out.index("#102") < out.index("#201") < out.index("#202"), out
    # 每行都能定位到 #id（新格式把 id 放在行首）
    for line in body_lines(out):
        assert re.search(r"(^|\s)#\d+\b", line), line
    assert "expand(#id)" in out.split("\n")[0]


@test
def test_degrade_to_fts_without_encoder():
    store = FakeStore()
    store.add(7, ts(2026, 10, 5), "结果", "两条路线都撞在 0.7301", project="Qwen训练")
    out_none = recall(store, None, "0.7301", budget_tokens=200)
    assert "#7" in out_none, "encoder=None 时应降级纯 FTS:\n" + out_none

    class DeadEncoder:
        dim = 32

        def encode(self, text, is_query=False):
            return None

    out_dead = recall(store, DeadEncoder(), "0.7301", budget_tokens=200)
    assert "#7" in out_dead, "encode() 返回 None 时应降级纯 FTS:\n" + out_dead


@test
def test_no_match_returns_empty_string():
    store = FakeStore()
    store.add(1, ts(2026, 10, 25), "决定", "只有 256G，训练数据不能放这儿", project="小主机")
    assert recall(store, None, "zzzqqq") == ""
    assert recall(store, FakeEncoder(64), "zzzqqq") == ""  # 没有 vec 时向量臂也空


@test
def test_chain_old_event_marked_superseded():
    store = FakeStore()
    store.add(10, ts(2026, 10, 25), "决定", "当时预算只够 256G，训练数据不能放这儿", project="小主机")
    store.add(20, ts(2026, 11, 6), "变更", "小主机换 2T NVMe 作系统盘", project="小主机")
    store.add_edge(20, 10, "改变")
    # 命中旧端：链必须把新值带出来，否则会把三个月前的 256G 当今天的事实
    out_old = recall(store, None, "预算", budget_tokens=400)
    assert "#10" in out_old and "#20" in out_old, "命中旧事件时链没有带出新值:\n" + out_old
    line10 = next(line for line in out_old.split("\n") if "#10" in line)
    assert "已失效·被#20(11-06)取代" in line10, line10
    # 命中新端：链必须把旧值带出来，"以前是 256G"才拼得出来
    out_new = recall(store, None, "NVMe", budget_tokens=400)
    assert "#10" in out_new and "#20" in out_new, "命中新事件时链没有带出旧值:\n" + out_new


@test
def test_current_state_resolution_skips_the_middle_hop():
    """256G→1T→2T：命中 256G 时，块里要给 2T（当前），不要中间那个 1T。"""
    store = FakeStore()
    store.add(10, ts(2026, 9, 1), "决定", "系统盘 256G，根分区只用了一半", project="小主机")
    store.add(20, ts(2026, 9, 20), "变更", "把系统盘换成 1T 的 NVMe", project="小主机")
    store.add(30, ts(2026, 10, 30), "变更", "又把系统盘换成 2T，克隆后启动正常", project="小主机")
    store.add_edge(20, 10, "改变")
    store.add_edge(30, 20, "改变")
    store.fts_override["zzzqqq"] = [(10, 5.0)]
    out = recall(store, None, "zzzqqq", budget_tokens=600)
    assert "#10" in out and "#30" in out, "旧值或当前值没进块：\n" + out
    assert not any(re.search(r"(?:^|\s)#20(?:\s|$)", line) for line in body_lines(out)), (
        "中间那一跳不该作为独立行出现：\n" + out
    )
    line30 = next(line for line in out.split("\n") if "#30" in line)
    assert "当前" in line30, line30
    line10 = next(line for line in out.split("\n") if "#10" in line)
    assert "已失效" in line10, line10


@test
def test_current_state_resolution_stops_on_a_branch():
    """两条后继 = 不知道哪条是当前值：退回只给一跳，不乱猜。"""
    store = FakeStore()
    store.add(10, ts(2026, 9, 1), "决定", "系统盘 256G", project="小主机")
    store.add(20, ts(2026, 9, 20), "变更", "换成 1T", project="小主机")
    store.add(25, ts(2026, 9, 21), "变更", "换成 512G", project="小主机")
    store.add_edge(20, 10, "改变")
    store.add_edge(25, 10, "改变")
    store.fts_override["zzzqqq"] = [(10, 5.0)]
    out = recall(store, None, "zzzqqq", budget_tokens=600)
    assert "当前" not in out, "分叉时不该标当前：\n" + out
    assert "#10" in out and ("#20" in out or "#25" in out), out


@test
def test_high_relevance_stale_hit_survives_tight_budget():
    """秩偏移软降权：高相关失效命中仍能压过更弱的活跃命中进块，且当前值更靠前。"""
    store = FakeStore(fts_override={"q": [
        (10, 10.0), (30, 9.0), (40, 8.0), (50, 7.0),
        (60, 6.0), (70, 5.0), (80, 4.0), (90, 3.0),
    ]})
    project = "P"
    store.add(1, ts(2026, 9, 1), "决定", "项目为什么做", project=project)
    store.add(10, ts(2026, 10, 1), "尝试", "高相关但已失效的旧尝试", project=project)
    store.add(20, ts(2026, 10, 2), "尝试", "取代旧尝试的当前值", project=project)
    store.add_edge(20, 10, "改变")
    for eid in (30, 40, 50, 60, 70, 80, 90):
        store.add(eid, ts(2026, 10, eid // 10), "尝试", "活跃命中 %d" % eid, project=project)

    # max_items=7：当前值 + 排名 1–5 的活跃命中 + 惩罚后的 #10；排名 6/7 的弱命中被挤出。
    out = recall(store, None, "q", budget_tokens=600, max_items=7)
    lines = body_lines(out)
    ids = [int(m) for line in lines for m in re.findall(r"#(\d+)", line)]
    assert 20 in ids and 10 in ids, "高相关失效命中应留下，当前值也应在：\n" + out
    assert 90 not in ids and 80 not in ids, "更弱的活跃命中不该占掉高相关旧值的槽位：\n" + out
    line20 = next(line for line in lines if re.search(r"(?:^|\s)#20\s", line) and "当前" in line)
    line10 = next(line for line in lines if re.search(r"(?:^|\s)#10\s", line))
    assert lines.index(line10) < lines.index(line20), "渲染按时间正序，旧值应排在当前值前：\n" + out


@test
def test_low_relevance_stale_hit_is_squeezed_out_by_active_hits():
    """秩偏移软降权：低相关失效命中在预算紧张时被活跃命中挤出，预算充足时仍可输出。"""
    store = FakeStore(fts_override={"q": [
        (30, 10.0), (40, 9.0), (50, 8.0), (60, 7.0),
        (70, 6.0), (80, 5.0), (90, 4.0), (10, 3.0),
    ]})
    project = "P"
    store.add(1, ts(2026, 9, 1), "决定", "项目为什么做", project=project)
    store.add(10, ts(2026, 10, 1), "尝试", "低相关且已失效的旧尝试", project=project)
    store.add(20, ts(2026, 10, 2), "尝试", "取代旧尝试的当前值", project=project)
    store.add_edge(20, 10, "改变")
    for eid in (30, 40, 50, 60, 70, 80, 90):
        store.add(eid, ts(2026, 10, eid // 10), "尝试", "活跃命中 %d" % eid, project=project)

    tight = recall(store, None, "q", budget_tokens=600, max_items=5)
    tight_ids = {int(m) for line in body_lines(tight) for m in re.findall(r"#(\d+)", line)}
    assert 10 not in tight_ids, "低相关失效命中不该占活跃命中的槽位：\n" + tight
    assert {30, 40, 50, 60, 70}.issubset(tight_ids), "活跃命中应占满预算槽位：\n" + tight

    roomy = recall(store, None, "q", budget_tokens=600, max_items=20)
    roomy_ids = {int(m) for line in body_lines(roomy) for m in re.findall(r"#(\d+)", line)}
    assert 10 in roomy_ids and 20 in roomy_ids, "预算充足时旧值和当前值都应输出：\n" + roomy


@test
def test_chain_negative_relation_marks_old_end():
    store = FakeStore()
    store.add(30, ts(2026, 10, 20), "教训", "以为 USB 盘能当训练盘", project="小主机")
    store.add(40, ts(2026, 11, 2), "结果", "实测 IO 抖动，方案作废", project="小主机")
    store.add_edge(40, 30, "否定")
    out = recall(store, None, "IO 抖动", budget_tokens=400)
    assert "#30" in out and "#40" in out, "否定链没有整条带出:\n" + out
    line30 = next(line for line in out.split("\n") if "#30" in line)
    assert "已失效·被#40(11-02)否定" in line30, line30


@test
def test_superseded_by_embedded_in_chain_is_used():
    """真实 Store 的 chain() 自带 superseded_by；此时不应再依赖 edges_into。"""
    store = FakeStore()
    store.add(50, ts(2026, 10, 25), "决定", "只有 256G", project="小主机")
    store.add(60, ts(2026, 11, 6), "变更", "换 2T NVMe", project="小主机")

    def chain(eid, rels=("改变", "否定"), max_depth=20):
        rows = [dict(store.events[50]), dict(store.events[60])]
        for row in rows:
            row["superseded_by"] = []
        rows[0]["superseded_by"] = [{"id": 60, "ts": store.events[60]["ts"], "rel": "改变"}]
        rows[0]["invalidated"] = True
        return rows

    def boom(_eid):
        raise RuntimeError("edges_into must not be needed when chain() embeds the relation")

    store.chain = chain
    store.edges_into = boom
    out = recall(store, None, "256G", budget_tokens=400)
    line50 = next(line for line in out.split("\n") if "#50" in line)
    assert "已失效·被#60(11-06)取代" in line50, line50


@test
def test_artifact_marker_only_on_that_line():
    store = FakeStore(fts_override={"q": [(1, 2.0), (2, 1.0)]})
    store.add(1, ts(2026, 10, 29), "尝试", "启动第三阶段精修，long_budget 设 3072",
              project="Qwen训练", art_id=88)
    store.add(2, ts(2026, 10, 28), "结果", "两条路线都撞在 0.7301", project="Qwen训练")
    out = recall(store, None, "q", budget_tokens=400)
    line1 = next(line for line in out.split("\n") if "#1" in line)
    line2 = next(line for line in out.split("\n") if "#2" in line)
    assert line1.rstrip().endswith("📎"), line1
    assert not line2.rstrip().endswith("📎"), line2


@test
def test_session_neighbours_added_last():
    store = FakeStore()
    store.add(1, ts(2026, 10, 5, 9), "决定", "XQZ 方案定为纯本地", project="小主机", session="sess-a")
    store.add(2, ts(2026, 10, 5, 10), "结果", "顺带观察到风扇转速曲线很平", project="小主机", session="sess-a")
    store.add(3, ts(2026, 10, 5, 11), "教训", "另一个会话里的无关条目", project="小主机", session="sess-b")
    out = recall(store, None, "XQZ", budget_tokens=400)
    assert "#1" in out, out
    assert "#2" in out, "同会话邻居没带出:\n" + out
    assert "#3" not in out, "不同会话的条目不该被带出:\n" + out


@test
def test_rrf_merges_vector_and_fts_arms():
    encoder = FakeEncoder(64)
    store = FakeStore()
    # 1 只有向量臂能命中（字面完全不同，但向量就是那句话）
    store.add(1, ts(2026, 10, 2), "结果", "语义相近但一个字都不重样的记录",
              project="Qwen训练", vec=vec_bytes(encoder, "两条路线都撞在 0.7301"))
    # 2 只有 FTS 臂能命中（没有 vec）
    store.add(2, ts(2026, 10, 3), "结果", "两条路线都撞在 0.7301", project="Qwen训练")
    out = recall(store, encoder, "两条路线都撞在 0.7301", budget_tokens=400,
                 policy=RecallPolicy(rrf_vec_weight=1.0, rrf_fts_weight=0.30))
    assert "#1" in out, "向量臂命中丢失:\n" + out
    assert "#2" in out, "FTS 臂命中丢失:\n" + out


@test
def test_rrf_weights_prefer_vector_over_fts_at_equal_rank():
    """同排名时向量权重 1.0 应压过 FTS 0.30；改成 FTS 优先后顺序反转。"""
    store = FakeStore(fts_override={"q": [(2, 2.0), (1, 1.0)]})
    store.add(1, ts(2026, 10, 2), "结果", "向量 rank 1", project="Qwen训练",
              vec=struct.pack("<2f", 1.0, 0.0))
    store.add(2, ts(2026, 10, 3), "结果", "字面 rank 1", project="Qwen训练",
              vec=struct.pack("<2f", 0.8, 0.6))

    ids = [eid for eid, _score in recall_mod._fuse(
        store, None, "q", 10, qvec=[1.0, 0.0], fts_weight=0.30)]
    assert ids == [1, 2], ids

    fts_first = [eid for eid, _score in recall_mod._fuse(
        store, None, "q", 10, qvec=[1.0, 0.0], vec_weight=0.0, fts_weight=1.0)]
    assert fts_first == [2, 1], fts_first


@test
def test_rrf_zero_weight_channels_are_skipped():
    """权重为 0 的通道不进入融合；两路都为 0 时没有候选。"""
    store = FakeStore(fts_override={"q": [(1, 9.0)]})
    store.add(1, ts(2026, 10, 2), "结果", "记录", project="Qwen训练",
              vec=struct.pack("<2f", 1.0, 0.0))

    assert recall_mod._fuse(store, None, "q", 10, qvec=[1.0, 0.0],
                            vec_weight=0.0, fts_weight=0.0) == []
    ids = [eid for eid, _score in recall_mod._fuse(
        store, None, "q", 10, qvec=[1.0, 0.0], vec_weight=0.0, fts_weight=1.0)]
    assert ids == [1], ids


@test
def test_rrf_pure_fts_order_is_unchanged_by_weight():
    """没有向量时只有 FTS 一路；权重只是统一缩放，排序必须原样保留。"""
    store = FakeStore(fts_override={"q": [(3, 9.0), (1, 5.0), (2, 1.0)]})
    for eid in (1, 2, 3):
        store.add(eid, ts(2026, 10, eid), "结果", "记录 %d" % eid, project="Qwen训练")

    ids = [eid for eid, _score in recall_mod._fuse(store, None, "q", 10)]
    assert ids == [3, 1, 2], ids
    scores = [score for _eid, score in recall_mod._fuse(store, None, "q", 10)]
    assert scores[0] > scores[1] > scores[2], scores


@test
def test_recall_passes_configured_rrf_weights():
    store = FakeStore(fts_override={"q": [(1, 1.0)]})
    store.add(1, ts(2026, 10, 2), "结果", "记录", project="Qwen训练")
    captured = {}
    real = recall_mod._fuse

    def spy(*args, **kwargs):
        captured.update(kwargs)
        return []

    recall_mod._fuse = spy
    try:
        out = recall(store, None, "q", policy=RecallPolicy(
            rrf_vec_weight=0.4, rrf_fts_weight=0.7))
    finally:
        recall_mod._fuse = real
    assert out == "", out
    assert captured["vec_weight"] == 0.4, captured
    assert captured["fts_weight"] == 0.7, captured


@test
def test_vector_path_pure_python_matches_numpy():
    encoder = FakeEncoder(64)
    store = FakeStore()
    store.add(1, ts(2026, 10, 1), "决定", "只有 256G，训练数据不能放这儿",
              project="小主机", vec=vec_bytes(encoder, "只有 256G，训练数据不能放这儿"))
    store.add(2, ts(2026, 10, 2), "结果", "两条路线都撞在 0.7301",
              project="Qwen训练", vec=vec_bytes(encoder, "两条路线都撞在 0.7301"))
    store.add(3, ts(2026, 10, 3), "教训", "USB 盘不能当训练盘",
              project="小主机", vec=vec_bytes(encoder, "USB 盘不能当训练盘"))

    with_np = recall(store, encoder, "训练数据 放哪儿", budget_tokens=400, min_score=0.0)
    saved = recall_mod._np
    recall_mod._np = None
    try:
        without_np = recall(store, encoder, "训练数据 放哪儿", budget_tokens=400, min_score=0.0)
    finally:
        recall_mod._np = saved
    ids_np = {int(m) for m in re.findall(r"#(\d+)", with_np)}
    ids_py = {int(m) for m in re.findall(r"#(\d+)", without_np)}
    assert ids_np == ids_py, (with_np, without_np)
    assert 1 in ids_np and ids_np, (with_np, without_np)


@test
def test_token_estimate_counts_cjk_as_one():
    assert estimate_tokens("中文") == 2
    assert estimate_tokens("abcd") == 1
    assert estimate_tokens("") == 0
    assert estimate_tokens("中文abcd") == 3


# --------------------------------------------------------------------------- 跨轮状态（会话内不重复）


@test
def test_repeat_items_become_same_as_above_pointers():
    """同会话第二次命中同一批条目：只留编号 + 同上文，不再重复正文。"""
    store = FakeStore()
    store.add(1, ts(2026, 11, 8, 10, 1), "结果", "游标改成高水位，先开始的 pass 后结束不会改回去", project="eventmem")
    store.add(2, ts(2026, 11, 8, 10, 2), "结果", "游标只在变大时更新，多进程各跑一份也安全", project="eventmem")
    store.add(3, ts(2026, 11, 8, 10, 3), "结果", "游标落后不等于卡住，一轮 pass 可能跑半小时", project="eventmem")

    state = recall_mod.RecallState()
    first = recall(store, None, "游标", budget_tokens=400, state=state)
    ids_first = {int(m) for m in re.findall(r"#(\d+)", first)}
    assert ids_first, "首轮应有内容:\n" + first

    second = recall(store, None, "游标", budget_tokens=400, state=state)
    assert "同上文" in second, "重复条目必须给出指针:\n" + second
    for eid in ids_first:
        assert ("#%d" % eid) in second, "指针里应保留编号 #%d:\n%s" % (eid, second)
    bodies = [ln for ln in body_lines(second) if ln and "同上文" not in ln]
    assert not bodies, "全部重复时不该再渲染正文:\n" + second


@test
def test_repeat_pointer_does_not_consume_item_slots():
    """指针行不占条目配额：上一轮没给过的条目仍按 max_items 正常装填。"""
    store = FakeStore(fts_override={"盘": [(1, 4.0), (2, 3.0), (3, 2.0), (4, 1.0)]})
    for i in range(1, 5):
        store.add(i, ts(2026, 11, 1, 9) + i * 60, "结果", "盘容量与温度观测 第 %d 次" % i, project="小主机")

    state = recall_mod.RecallState()
    first = recall(store, None, "盘", budget_tokens=600, max_items=2, state=state)
    ids_first = {int(m) for m in re.findall(r"#(\d+)", first)}
    assert len(ids_first) <= 2, first

    second = recall(store, None, "盘", budget_tokens=600, max_items=2, state=state)
    bodies = [ln for ln in body_lines(second) if ln and "同上文" not in ln]
    assert len(bodies) == 2, "重复条目占了条目配额:\n" + second
    for line in bodies:
        eid = int(re.search(r"#(\d+)", line).group(1))
        assert eid not in ids_first, "这一轮装的应该是没给过的条目:\n" + second


@test
def test_default_budget_is_700():
    assert recall_mod.DEFAULT_BUDGET == 700


@test
def test_repeat_pointer_stays_within_budget():
    """指针行也要算进 token 预算，块总开销不许超。"""
    store = FakeStore()
    for i in range(1, 4):
        store.add(i, ts(2026, 11, 8, 10, i), "结果",
                  "游标的实现细节与多进程并发时的边界条件第 %d 次记录" % i, project="eventmem")
    state = recall_mod.RecallState()
    for _ in range(3):
        out = recall(store, None, "游标", budget_tokens=200, state=state)
        used = sum(estimate_tokens(line) + 1 for line in out.split("\n"))
        assert used <= 200, "估算 %d 超过 200:\n%s" % (used, out)


@test
def test_repeat_pointer_is_capped_and_never_renders_bodies():
    """重复条目超过 REPEAT_MAX 时：指针只列前 8 个，其余也不再渲染正文。"""
    store = FakeStore()
    for i in range(1, 13):
        store.add(i, ts(2026, 11, 8, 9) + i * 60, "结果", "观测记录 第 %d 条" % i, project="小主机")
    state = recall_mod.RecallState()
    state.seen_ids.update(range(1, 13))

    out = recall(store, None, "观测记录", budget_tokens=850, state=state)
    pointer = [ln for ln in body_lines(out) if "同上文" in ln]
    assert len(pointer) == 1, "重复条目应合成一行指针:\n" + out
    assert len(re.findall(r"#\d+", pointer[0])) == recall_mod.REPEAT_MAX, pointer[0]
    bodies = [ln for ln in body_lines(out) if ln and "同上文" not in ln]
    assert not bodies, "超出 REPEAT_MAX 的重复条目不该再渲染正文:\n" + out


# --------------------------------------------------------------------------- runner


@test
def test_vector_floor_drops_weak_hits():
    """向量下限：没有它，库里有 vec 时任何 query 都会命中，记忆块永远不为空。"""
    store = FakeStore()
    # 事件向量与查询向量正交 → 余弦 0
    store.add(1, ts(2026, 10, 25), "决定", "完全无关的闲聊内容",
              project="杂项", vec=struct.pack("<3f", 0.0, 1.0, 0.0))

    class FixedEncoder:
        dim = 3

        def encode(self, text, is_query=False):
            return [1.0, 0.0, 0.0]

    assert recall(store, FixedEncoder(), "zzzqqq") == "", "余弦 0 应被 0.35 的下限挡掉"
    assert "#1" in recall(store, FixedEncoder(), "zzzqqq", min_score=0.0), \
        "下限放到 0 后同一条应能进来（证明是下限在起作用）"


@test
def test_max_items_cap():
    """条数上限：600 token 里不该塞进四十行。"""
    store = FakeStore()
    for i in range(1, 31):
        store.add(i, ts(2026, 10, 25) + i, "结果", "训练结果 第%d 次" % i, project="Qwen训练")
    state = recall_mod.RecallState()
    out = recall(store, None, "训练结果", budget_tokens=3000, max_items=5, state=state)
    lines = body_lines(out)
    assert 0 < len(lines) <= 5, "max_items 没生效：%d 行\n%s" % (len(lines), out)


@test
def test_vectors_of_another_dimension_are_ignored():
    """换 embedding 模型后，旧维度的向量不能按前缀比余弦（那排的是前段能量）。"""
    store = FakeStore(fts_override={"NVMe 系统盘": []})  # 只看向量臂
    enc64 = FakeEncoder(64)
    enc32 = FakeEncoder(32)
    good = store.add(1, ts(2026, 11, 1), "变更", "小主机换 2T NVMe 系统盘",
                     project="小主机", vec=vec_bytes(enc64, "小主机换 2T NVMe 系统盘"))
    stale = store.add(2, ts(2026, 11, 2), "变更", "小主机换 2T NVMe 系统盘 备份盘",
                      project="小主机", vec=vec_bytes(enc32, "小主机换 2T NVMe 系统盘 备份盘"))

    out = recall(store, enc64, "NVMe 系统盘", min_score=0.0)
    ids = [int(m) for m in re.findall(r"#(\d+)", out)]
    assert good in ids, out
    assert stale not in ids, "32 维的旧向量必须被跳过，而不是按前 32 维算余弦\n%s" % out


@test
def test_neighbours_renders_both_directions():
    """mem_neighbors 的渲染：入边/出边/同会话分段，默认不跟细化。"""
    store = FakeStore()
    store.add(1, ts(2026, 11, 1), "决定", "先不做 7 天窗口", project="小主机", session="s1")
    store.add(2, ts(2026, 11, 2), "变更", "候选改为活跃链头", project="小主机", session="s1")
    store.add(3, ts(2026, 11, 3), "结果", "回放只有 113 对", project="小主机", session="s1")
    store.add(4, ts(2026, 11, 4), "教训", "阈值要看了分布再定", project="小主机", session="s1")
    store.add_edge(2, 1, "改变", 0.9)
    store.add_edge(3, 2, "细化", 0.8)
    store.add_edge(4, 2, "否定", 0.7)

    block = recall_mod.neighbours(store, 2)
    assert "#2" in block and "后来的事件" in block and "#4" in block, block
    assert "更早的事件" in block and "#1" in block, block
    assert "细化" not in block, "细化默认不跟：" + block
    assert "同会话" in block and "#3" in block, block

    with_refine = recall_mod.neighbours(store, 2, rels=["细化"])
    assert "#3" in with_refine and "更早的事件" not in with_refine, with_refine

    assert recall_mod.neighbours(store, 999) == "", "不存在的事件返回空串"


@test
def test_project_hint_ranks_by_centroid():
    """项目候选：与本回合最像的项目排前面（模型只看到标题，选或新建）。"""
    class _OneHot:
        def encode(self, text, is_query=False):
            return [1.0, 0.0, 0.0] if ("盘" in text or "主机" in text) else [0.0, 1.0, 0.0]

    store = FakeStore()
    store.add(1, ts(2026, 11, 1), "决定", "系统盘换 2T", project="小主机", vec=[1.0, 0.0, 0.0])
    store.add(2, ts(2026, 11, 2), "结果", "换盘完成", project="小主机", vec=[0.9, 0.1, 0.0])
    store.add(3, ts(2026, 11, 3), "结果", "实验报告交了", project="有机实验", vec=[0.0, 1.0, 0.0])

    line = recall_mod.project_hint(store, _OneHot(), "主机 系统盘")
    assert line.startswith("[eventmem] 可用项目"), line
    assert line.index("小主机") < line.index("有机实验"), "相关项目必须排前面：" + line
    assert "proj_add" in line, "必须告诉模型怎么新建：" + line

    # 编码器不可用：仍然给名字（按活跃度），不报错、不返回空
    plain = recall_mod.project_hint(store, None, "随便什么")
    assert "小主机" in plain and "有机实验" in plain, plain
    assert "相关度" not in plain, "没排序就不要自称相关度：" + plain


@test
def test_project_hint_limit_and_empty_store():
    store = FakeStore()
    assert recall_mod.project_hint(store, None, "q") == "", "没有项目就没有候选行"
    for i in range(7):
        store.add(i + 1, ts(2026, 11, 1, 9, i), "决定", "第 %d 件事" % i, project="项目%d" % i)
    line = recall_mod.project_hint(store, None, "q")
    names = [part.strip() for part in line.split("：", 1)[1].split("；")[0].split("/")]
    assert len(names) == 5, line
    assert "共 7 个" in line, line


@test
def test_qvec_is_reused_and_empty_projects_fall_back_to_their_name():
    class _Stub:
        def __init__(self):
            self.calls = []

        def encode(self, text, is_query=False):
            self.calls.append(text)
            return [1.0, 0.0, 0.0] if "盘" in text else [0.0, 1.0, 0.0]

    recall_mod._NAME_VECS.clear()
    recall_mod._SUMMARY_VECS.clear()
    store = FakeStore()
    store.add(1, ts(2026, 11, 1), "决定", "系统盘换 2T", project="小主机", vec=[1.0, 0.0, 0.0])
    store.projects["空项目"] = 99          # 注册了但一条事件都没有
    qv = [0.0, 1.0, 0.0]                   # 「像空项目、不像小主机」

    enc = _Stub()
    line = recall_mod.project_hint(store, enc, "忽略这段文字", qvec=qv)
    assert set(enc.calls) == {"[小主机]", "[空项目]"}, "每个项目名都参与 10% 分量：" + repr(enc.calls)
    assert line.index("空项目") < line.index("小主机"), "名字向量应该把空项目排上来：" + line

    again = recall_mod.project_hint(store, enc, "忽略这段文字", qvec=qv)
    assert len(enc.calls) == 2, "名字向量要缓存，别每回合重编：" + repr(enc.calls)
    assert again == line


@test
def test_project_vectors_use_document_encoding_and_support_legacy_encoder():
    class Encoder:
        def __init__(self):
            self.calls = []

        def encode(self, text, is_query=False):
            self.calls.append((text, is_query))
            return [1.0, 0.0]

    recall_mod._NAME_VECS.clear()
    recall_mod._SUMMARY_VECS.clear()
    encoder = Encoder()
    assert recall_mod._encode_query(encoder, "query") == [1.0, 0.0]
    assert recall_mod._name_vector(encoder, "doc", 2) == [1.0, 0.0]
    assert recall_mod._summary_vector(encoder, "doc", "summary", 2) == [1.0, 0.0]
    assert encoder.calls == [("query", True), ("[doc]", False), ("summary", False)]

    class LegacyEncoder:
        def encode(self, text):
            return [0.0, 1.0]

    assert recall_mod._encode_doc(LegacyEncoder(), "legacy") == [0.0, 1.0]


@test
def test_summary_vector_is_weighted_and_rebuilt_after_edit():
    """summary.md 是 30% 分量；改简介后下一次 project_hint 才重编，不在保存时编码。"""
    class _Stub:
        def __init__(self):
            self.calls = []

        def encode(self, text, is_query=False):
            self.calls.append(text)
            if "盘" in text or "存储" in text:
                return [1.0, 0.0, 0.0]
            return [0.0, 1.0, 0.0]

    recall_mod._NAME_VECS.clear()
    recall_mod._SUMMARY_VECS.clear()
    store = FakeStore()
    store.add(1, ts(2026, 11, 1), "决定", "别的项目", project="小主机", vec=[0.0, 1.0, 0.0])
    with tempfile.TemporaryDirectory() as tmp:
        front = Path(tmp)
        summary_file = front / "projects" / "小主机" / "summary.md"
        summary_file.parent.mkdir(parents=True)
        summary_file.write_text("系统盘扩容\n第二行只展示不参与路由\n", encoding="utf-8")
        enc = _Stub()
        line = recall_mod.project_hint(store, enc, "q", qvec=[1.0, 0.0, 0.0],
                                       front_root=str(front))
        assert "系统盘扩容" in enc.calls, "简介要进入编码：" + repr(enc.calls)
        assert "第二行只展示不参与路由" not in enc.calls, "路由只用一句话简介"
        assert "小主机（系统盘扩容）" in line, line

        summary_file.write_text("实验报告\n", encoding="utf-8")
        enc2 = _Stub()
        recall_mod.project_hint(store, enc2, "q", qvec=[1.0, 0.0, 0.0],
                                front_root=str(front))
        assert "实验报告" in enc2.calls, "改简介后应重编新内容：" + repr(enc2.calls)
        assert "系统盘扩容" not in enc2.calls, "不能复用旧简介向量：" + repr(enc2.calls)


@test
def test_project_vector_caches_are_bounded_lru():
    class Encoder:
        def encode(self, text, is_query=False):
            return [1.0, 0.0]

    encoder = Encoder()
    recall_mod._NAME_VECS.clear()
    recall_mod._SUMMARY_VECS.clear()
    limit = recall_mod._VECTOR_CACHE_LIMIT
    for i in range(limit):
        recall_mod._name_vector(encoder, str(i), 2)
        recall_mod._summary_vector(encoder, "p", str(i), 2)
    # Touch the oldest entry: the *next* oldest, not the touched one, is evicted.
    recall_mod._name_vector(encoder, "0", 2)
    recall_mod._summary_vector(encoder, "p", "0", 2)
    recall_mod._name_vector(encoder, "new", 2)
    recall_mod._summary_vector(encoder, "p", "new", 2)
    assert len(recall_mod._NAME_VECS) == len(recall_mod._SUMMARY_VECS) == limit
    assert ("0", 2) in recall_mod._NAME_VECS and ("1", 2) not in recall_mod._NAME_VECS
    assert ("p", "0", 2) in recall_mod._SUMMARY_VECS
    assert ("p", "1", 2) not in recall_mod._SUMMARY_VECS


@test
def test_centroid_cache_tracks_own_and_other_connection_writes():
    from eventmem_core.store import Store

    def blob(a, b):
        return struct.pack("<2f", a, b)

    recall_mod._CENTROID_VECS.clear()
    with tempfile.TemporaryDirectory() as tmp, Store(Path(tmp) / "events.db") as store:
        pid_a = store.add_project("A")
        pid_b = store.add_project("B")
        first = store.add_event("结果", "first", project="A", vec=blob(1, 0))
        second = store.add_event("结果", "second", project="A", extra_projects=["B"], vec=blob(0, 1))
        original = store.project_events
        calls = []

        def counted(pid):
            calls.append(pid)
            return original(pid)

        store.project_events = counted

        def centroid(pid):
            # 衰减权重是另一条测试的主题；这里固定等权，断言才能写成精确值。
            return recall_mod._project_centroid(store, pid, half_life_days=0)
        assert centroid(pid_a) == ([0.5, 0.5], 2)
        assert centroid(pid_a) == ([0.5, 0.5], 2)
        assert calls == [pid_a], "unchanged project must not reload all events"
        assert centroid(pid_b) == ([0.0, 1.0], 1)

        # The count and max event id stay unchanged for both vector-only and GUI edits.
        store.update_vec(first, blob(0, 2))
        assert centroid(pid_a) == ([0.0, 1.5], 2)
        assert store.update_event(second, text="edited", vec=blob(4, 0))
        assert centroid(pid_a) == ([2.0, 1.0], 2)
        assert centroid(pid_b) == ([4.0, 0.0], 1)

        # Moving the primary project changes membership on both sides.
        assert store.update_event(first, project_id=pid_b)
        assert centroid(pid_a) == ([4.0, 0.0], 1)
        assert centroid(pid_b) == ([2.0, 1.0], 2)

        # Other SQLite connections (including other processes) don't increment our
        # total_changes; PRAGMA data_version must detect their commits.
        with Store(Path(tmp) / "events.db") as other:
            other.update_vec(first, blob(0, 4))
            assert centroid(pid_b) == ([2.0, 2.0], 2)
            other.forget(second)
            assert centroid(pid_a) == ([], 0)
            assert centroid(pid_b) == ([0.0, 4.0], 1)
            other.add_event("结果", "new", project="A", vec=blob(2, 0))
            assert centroid(pid_a) == ([2.0, 0.0], 1)


@test
def test_centroid_cache_ignores_uncommitted_transactions():
    from eventmem_core.store import Store

    recall_mod._CENTROID_VECS.clear()
    with tempfile.TemporaryDirectory() as tmp, Store(Path(tmp) / "events.db") as store:
        pid = store.add_project("A")
        eid = store.add_event("结果", "event", project="A", vec=struct.pack("<2f", 1, 0))
        assert recall_mod._project_centroid(store, pid) == ([1.0, 0.0], 1)
        with store._lock:
            store._db.execute("UPDATE events SET vec=? WHERE id=?", (struct.pack("<2f", 0, 1), eid))
            assert store.cache_version() is None
            assert recall_mod._project_centroid(store, pid) == ([0.0, 1.0], 1)
            store._db.rollback()
        assert recall_mod._project_centroid(store, pid) == ([1.0, 0.0], 1)


@test
def test_centroid_cache_is_bounded_and_does_not_cache_unversioned_or_racing_reads():
    class Versioned:
        def __init__(self):
            self.version = 0
            self.calls = 0
            self.race = False

        def cache_version(self):
            return self.version

        def project_events(self, pid):
            self.calls += 1
            old = self.version
            if self.race:
                self.version += 1
                self.race = False
            return [{"vec": [float(old), 1.0]}]

    recall_mod._CENTROID_VECS.clear()
    store = Versioned()
    store.race = True
    assert recall_mod._project_centroid(store, 0) == ([0.0, 1.0], 1)
    assert recall_mod._project_centroid(store, 0) == ([1.0, 1.0], 1)
    assert store.calls == 2, "a read concurrent with a write must not be cached"
    assert recall_mod._project_centroid(store, 0) == ([1.0, 1.0], 1)
    assert store.calls == 2
    for pid in range(1, recall_mod._VECTOR_CACHE_LIMIT):
        recall_mod._project_centroid(store, pid)
    recall_mod._project_centroid(store, 0)  # make the first entry MRU
    recall_mod._project_centroid(store, recall_mod._VECTOR_CACHE_LIMIT)
    assert len(recall_mod._CENTROID_VECS) == recall_mod._VECTOR_CACHE_LIMIT
    recent_default = recall_mod._POLICY.project_centroid_recent
    assert (id(store), 0, recent_default) in recall_mod._CENTROID_VECS
    assert (id(store), 1, recent_default) not in recall_mod._CENTROID_VECS

    # A duck-typed store without a trustworthy version is always read afresh.
    fake = FakeStore()
    fake.add(1, 1, "结果", "x", project="A", vec=[1.0, 0.0])
    assert recall_mod._project_centroid(fake, 1) == ([1.0, 0.0], 1)
    fake.events[1]["vec"] = [0.0, 1.0]
    assert recall_mod._project_centroid(fake, 1) == ([0.0, 1.0], 1)


@test
def test_centroid_numpy_and_python_match_with_mixed_dimensions():
    store = FakeStore()
    store.add(1, 1, "结果", "x", project="A", vec=[1.0, 0.0])
    store.add(2, 2, "结果", "y", project="A", vec=[0.0, 1.0])
    store.add(3, 3, "结果", "old dimension", project="A", vec=[1.0, 0.0, 0.0])
    np = recall_mod._np
    try:
        numpy_result = recall_mod._project_centroid(store, 1, half_life_days=0)
        recall_mod._np = None
        python_result = recall_mod._project_centroid(store, 1, half_life_days=0)
    finally:
        recall_mod._np = np
    assert numpy_result == python_result == ([0.5, 0.5], 2)


@test
def test_name_vector_does_not_cache_empty_on_dimension_mismatch():
    class BadThenGood:
        def __init__(self):
            self.calls = 0

        def encode(self, text, is_query=False):
            self.calls += 1
            if self.calls == 1:
                return [1.0, 0.0, 0.0]  # mismatch for dim=2
            return [0.0, 1.0]

    recall_mod._NAME_VECS.clear()
    enc = BadThenGood()
    assert recall_mod._name_vector(enc, "Alpha", 2) == []
    assert ("Alpha", 2) not in recall_mod._NAME_VECS, "dimension mismatch must not cache []"
    assert recall_mod._name_vector(enc, "Alpha", 2) == [0.0, 1.0]
    assert ("Alpha", 2) in recall_mod._NAME_VECS
    assert recall_mod._name_vector(enc, "Alpha", 2) == [0.0, 1.0]
    assert enc.calls == 2


@test
def test_project_centroid_uses_newest_n_vector_events_and_caches_per_recent():
    from eventmem_core.store import Store

    def blob(a, b):
        return struct.pack("<2f", a, b)

    recall_mod._CENTROID_VECS.clear()
    with tempfile.TemporaryDirectory() as tmp, Store(Path(tmp) / "events.db") as store:
        pid = store.add_project("RecentProj")
        # Old event + unvectorized newest event + 2 recent vector events
        store.add_event("决定", "old", project="RecentProj", ts=10.0, vec=blob(1, 0))
        store.add_event("结果", "mid", project="RecentProj", ts=20.0, vec=blob(0, 1))
        store.add_event("结果", "new", project="RecentProj", ts=30.0, vec=blob(0, 1))
        store.add_event("教训", "no-vec", project="RecentProj", ts=40.0, vec=None)

        calls = []
        original = store.project_events

        def counted(project_id):
            calls.append(project_id)
            return original(project_id)

        store.project_events = counted

        assert recall_mod._project_centroid(store, pid, recent=2, half_life_days=0) == ([0.0, 1.0], 2)
        assert recall_mod._project_centroid(store, pid, recent=2, half_life_days=0) == ([0.0, 1.0], 2)
        assert calls == [pid], "same recent value should hit centroid LRU cache"

        # Different recent value uses a distinct cache key and computes over 3 vectors.
        vec3, count3 = recall_mod._project_centroid(store, pid, recent=3, half_life_days=0)
        assert count3 == 3
        assert abs(vec3[0] - (1.0 / 3.0)) < 1e-6 and abs(vec3[1] - (2.0 / 3.0)) < 1e-6
        assert calls == [pid, pid]
        assert (id(store), pid, 2) in recall_mod._CENTROID_VECS
        assert (id(store), pid, 3) in recall_mod._CENTROID_VECS


@test
def test_rank_projects_scoring_lexical_rules_and_limit():
    from eventmem_core.settings import RecallPolicy

    recall_mod._NAME_VECS.clear()
    recall_mod._SUMMARY_VECS.clear()
    recall_mod._CENTROID_VECS.clear()

    class _Enc:
        def encode(self, text, is_query=False):
            if text == "[go]":
                return [1.0, 0.0]
            if text == "[other]":
                return [0.8, 0.6]  # cos with [1, 0] is 0.8
            if text == "[小主机]":
                return [0.0, 1.0]
            return [0.0, 1.0]

    store = FakeStore()
    store.projects = {"go": 1, "other": 2, "小主机": 3, "a": 4, "c++": 5}
    store.add(1, ts(2026, 11, 1), "决定", "archived?", project="go", vec=[1.0, 0.0])
    store.add(2, ts(2026, 11, 2), "结果", "other", project="other", vec=[0.8, 0.6])
    store.add(3, ts(2026, 11, 3), "结果", "box", project="小主机", vec=[0.0, 1.0])
    store.add(4, ts(2026, 11, 4), "结果", "short", project="a", vec=[0.0, 1.0])
    store.add(5, ts(2026, 11, 5), "结果", "cpp", project="c++", vec=[0.0, 1.0])

    with tempfile.TemporaryDirectory() as tmp:
        front = Path(tmp)
        sfile = front / "projects" / "go" / "summary.md"
        sfile.parent.mkdir(parents=True)
        sfile.write_text("Go service", encoding="utf-8")

        # qvec=[1, 0]: "go" has semantic ~0.714 + lexical 0.35 -> capped at 1.0;
        # "other" has semantic 0.8, lexical 0.0 -> 0.8;
        # "a" is length 1 (<2) so no lexical match;
        # "good" must NOT trigger ASCII word-boundary match for "go";
        # "GO" triggers case-insensitive match; "在c++里" matches "c++";
        # "我的小主机" matches non-ASCII substring "小主机".
        ranked = recall_mod.rank_projects(
            store, _Enc(), "GO in 在c++里 good 我的小主机 a",
            qvec=[1.0, 0.0],
            policy=RecallPolicy(),
            front_root=str(front),
        )
        by_name = {item["name"]: item for item in ranked}
        assert set(by_name) == {"go", "other", "小主机", "a", "c++"}
        assert list(by_name["go"]) == ["name", "summary", "score", "semantic", "lexical",
                                       "context_lexical", "count"]
        assert by_name["go"]["summary"] == "Go service"
        assert by_name["go"]["lexical"] == 0.35
        assert by_name["go"]["score"] == 1.0, "vector score must cap at 1.0"
        assert by_name["other"]["lexical"] == 0.0
        assert abs(by_name["other"]["score"] - 0.8) < 1e-6
        assert by_name["小主机"]["lexical"] == 0.35
        assert abs(by_name["小主机"]["score"] - 0.35) < 1e-6
        assert by_name["c++"]["lexical"] == 0.35
        assert by_name["a"]["lexical"] == 0.0, "length < 2 must not lexically match"

        # Word boundary checks: "good" and "go_2" must not match "go"
        no_boundary = recall_mod.rank_projects(store, None, "good go_2 a")
        nb = {item["name"]: item for item in no_boundary}
        assert nb["go"]["lexical"] == 0.0 and nb["go"]["score"] == -2.0
        assert nb["go"]["semantic"] == -2.0

        # Absent qvec: lexical only gets 0.35, others -2.0, sorted
        lex_only = recall_mod.rank_projects(store, None, "我的小主机", limit=2)
        assert len(lex_only) == 2
        assert lex_only[0]["name"] == "小主机" and lex_only[0]["score"] == 0.35
        assert lex_only[0]["lexical"] == 0.35 and lex_only[0]["semantic"] == -2.0
        assert lex_only[1]["score"] == -2.0


@test
def test_project_hint_selection_rules_and_endings():
    from eventmem_core.settings import RecallPolicy

    recall_mod._NAME_VECS.clear()
    recall_mod._SUMMARY_VECS.clear()
    recall_mod._CENTROID_VECS.clear()

    class _FixedVec:
        def __init__(self, mapping):
            self.mapping = mapping

        def encode(self, text, is_query=False):
            return self.mapping.get(text)

    # 1. Threshold 0.45 + margin 0.06 vs valid runner-up (including float precision 0.46 - 0.40)
    store = FakeStore()
    store.add(1, 1.0, "结果", "p1", project="Alpha", vec=[0.46, (1 - 0.46 ** 2) ** 0.5])
    store.add(2, 2.0, "结果", "p2", project="Beta", vec=[0.40, (1 - 0.40 ** 2) ** 0.5])
    enc = _FixedVec({
        "[Alpha]": [0.46, (1 - 0.46 ** 2) ** 0.5],
        "[Beta]": [0.40, (1 - 0.40 ** 2) ** 0.5],
    })
    selected: list[str] = []
    line = recall_mod.project_hint(store, enc, "unrelated", qvec=[1.0, 0.0],
                                   policy=RecallPolicy(), selected=selected)
    assert selected == ["Alpha"], f"0.46 vs 0.40 should pass margin 0.06: {selected}"
    assert '；属于以上项目请填对应名，一次性日常/杂项填 "unfiled"，仅长期持续推进的新主题才先 proj_add' in line

    # 2. Margin too small (0.50 vs 0.46, gap 0.04 < 0.06) -> no selection
    store2 = FakeStore()
    store2.add(1, 1.0, "结果", "p1", project="Alpha", vec=[0.50, (1 - 0.50 ** 2) ** 0.5])
    store2.add(2, 2.0, "结果", "p2", project="Beta", vec=[0.46, (1 - 0.46 ** 2) ** 0.5])
    enc2 = _FixedVec({
        "[Alpha]": [0.50, (1 - 0.50 ** 2) ** 0.5],
        "[Beta]": [0.46, (1 - 0.46 ** 2) ** 0.5],
    })
    selected2: list[str] = []
    recall_mod.project_hint(store2, enc2, "unrelated", qvec=[1.0, 0.0],
                            policy=RecallPolicy(), selected=selected2)
    assert selected2 == [], f"gap 0.04 < 0.06 must not select: {selected2}"

    # 3. Below threshold 0.45 without unique lexical -> no selection
    store3 = FakeStore()
    store3.add(1, 1.0, "结果", "p1", project="Alpha", vec=[0.44, (1 - 0.44 ** 2) ** 0.5])
    enc3 = _FixedVec({"[Alpha]": [0.44, (1 - 0.44 ** 2) ** 0.5]})
    selected3: list[str] = []
    recall_mod.project_hint(store3, enc3, "unrelated", qvec=[1.0, 0.0],
                            policy=RecallPolicy(), selected=selected3)
    assert selected3 == [], f"0.44 < 0.45 must not select: {selected3}"

    # 4. Unique lexical match selects even without vector (score 0.35 < 0.45)
    selected4: list[str] = []
    recall_mod.project_hint(store2, None, "check Alpha status", selected=selected4)
    assert selected4 == ["Alpha"], f"unique lexical match without vector must select: {selected4}"

    # 5. Non-unique lexical match (both Alpha and Beta match) without vector -> no selection
    selected5: list[str] = []
    recall_mod.project_hint(store2, None, "compare Alpha and Beta", selected=selected5)
    assert selected5 == [], f"non-unique lexical match must not select: {selected5}"


@test
def test_eventmem_rank_projects_delegates_settings_and_front_root():
    from eventmem_core.core import EventMem
    from eventmem_core.settings import CoreSettings, apply
    from eventmem_core.store import Store

    recall_mod._NAME_VECS.clear()
    recall_mod._SUMMARY_VECS.clear()
    recall_mod._CENTROID_VECS.clear()

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        db = root / "events.db"
        front = root / "front"
        sfile = front / "projects" / "Alpha" / "summary.md"
        sfile.parent.mkdir(parents=True)
        sfile.write_text("Alpha notes", encoding="utf-8")

        with Store(db) as store:
            store.add_project("Alpha")
            store.add_project("Beta")

        settings = apply(CoreSettings(db_path=str(db), front_memory_root=str(front)), {})
        mem = EventMem(settings, encoder=None)
        try:
            ranked = mem.rank_projects("Alpha question", limit=1)
            assert len(ranked) == 1
            assert ranked[0]["name"] == "Alpha"
            assert ranked[0]["summary"] == "Alpha notes"
            assert ranked[0]["lexical"] == 0.35
            assert ranked[0]["score"] == 0.35
        finally:
            mem.close()


@test
def test_rank_projects_activity_count_is_not_capped_by_centroid_window():
    from eventmem_core.store import Store
    from eventmem_core.settings import RecallPolicy

    with tempfile.TemporaryDirectory() as tmp, Store(Path(tmp) / "events.db") as store:
        store.add_project("A")
        store.add_project("B")
        for idx in range(3):
            store.add_event("结果", f"a{idx}", project="A", ts=float(idx), vec=struct.pack("<2f", 1, 0))
        for idx in range(4):
            store.add_event("结果", f"b{idx}", project="B", ts=float(idx), vec=struct.pack("<2f", 1, 0))
        ranked = recall_mod.rank_projects(store, None, "no match", policy=RecallPolicy(project_centroid_recent=2))
        assert [(p["name"], p["count"], p["score"]) for p in ranked] == [("B", 4, -2.0), ("A", 3, -2.0)]


@test
def test_same_timestamp_id_order_marks_superseded():
    """同 ts 下 #2 改变 #1：必须按 (ts,id) 把 #1 标失效。"""
    store = FakeStore()
    project = "P"
    t = ts(2026, 9, 1)
    store.add(1, t, "结果", "同刻但旧的 #1", project=project)
    store.add(2, t, "变更", "同刻但新的 #2", project=project)
    store.add(3, t - 1, "结果", "更早的活跃结果", project=project)
    store.add_edge(2, 1, "改变")

    marks: dict[int, str] = {}
    recall_mod._mark_superseded(store, store.chain(1), marks)
    assert 1 in marks, "同 ts、更大 id 的改变边必须把 #1 标失效: %r" % marks
    assert "已失效" in marks[1], marks

    store.fts_override["q"] = [(1, 9.0)]
    out = recall(store, None, "q", budget_tokens=600)
    line1 = next(line for line in out.split("\n") if line.startswith("#1 ") or "] #1 " in line)
    assert "已失效" in line1, line1


@test
def test_resolve_current_does_not_overwrite_a_stale_mark():
    """FakeStore 的 resolve_head 不查否定；recall 的防御必须拦住已失效的 B。"""
    store = FakeStore()
    project = "P"
    store.add(1, ts(2026, 9, 1), "决定", "A", project=project)
    store.add(2, ts(2026, 9, 2), "变更", "B", project=project)
    store.add(3, ts(2026, 9, 3), "结果", "C 否定 B", project=project)
    store.add_edge(2, 1, "改变")
    store.add_edge(3, 2, "否定")
    store.fts_override["q"] = [(1, 9.0)]
    out = recall(store, None, "q", budget_tokens=600)
    assert "当前" not in out, "[当前] 不能盖到被否定的 B 上:\n" + out
    line2 = next(line for line in out.split("\n") if line.startswith("#2 ") or "] #2 " in line)
    assert "已失效" in line2, line2


# ------------------------------------------------------------------ v0.6.5 回归


def _line_for(out, eid):
    """取块里带 ``#<eid> `` 的那一行（行首可能是 ``[项目]`` / ``[时间]`` 前缀）。"""
    needle = "#%d " % eid
    for line in out.splitlines():
        if needle in line:
            return line
    raise AssertionError("块里没有 #%d:\n%s" % (eid, out))


def _ids_in(out):
    return [int(m) for m in re.findall(r"#(\d+) ", out)]


@test
def test_real_store_marks_middle_node_negated_beyond_chain_depth():
    """#1 →#2(改变) →#3(否定)：命中 #1 时，1 跳之外的否定也必须标到 #2 上。

    真 SQLite：``chain(depth=1)`` 给 #2 的 ``superseded_by`` 是空列表，有效性
    校验必须走整库入边，不能让 #2 以「未失效普通事实」的身份露给主模型。
    """
    from eventmem_core.store import Store
    with tempfile.TemporaryDirectory() as tmp:
        with Store(Path(tmp) / "events.db") as store:
            store.add_project("P")
            e1 = store.add_event("决定", "系统盘 kvalpha 256G", project="P",
                                 ts=ts(2026, 9, 1))
            e2 = store.add_event("变更", "系统盘 kvbeta 1T NVMe", project="P",
                                 ts=ts(2026, 10, 1))
            e3 = store.add_event("结果", "kvgammamarker 1T 其实没装成",
                                 project="P", ts=ts(2026, 11, 1))
            store.add_edge(e2, e1, "改变", 1.0, "human")
            store.add_edge(e3, e2, "否定", 1.0, "human")
            out = recall(store, None, "kvalpha", budget_tokens=800)
    assert "#%d " % e1 in out, out
    line2 = _line_for(out, e2)
    assert "已失效" in line2, "1 跳外的否定没有标到 #2 上:\n" + out
    assert "否定" in line2, line2
    assert "当前" not in line2, line2


@test
def test_cross_turn_state_rerenders_after_background_negation():
    """首轮把 #1 当活跃事实展示，次轮后台补了「否定」边 → 必须重新展开纠正文案。"""
    from eventmem_core.store import Store
    with tempfile.TemporaryDirectory() as tmp:
        with Store(Path(tmp) / "events.db") as store:
            store.add_project("P")
            e1 = store.add_event("决定", "训练数据 kvtraindata 放 D 盘", project="P",
                                 ts=ts(2026, 10, 1))
            state = recall_mod.RecallState()
            first = recall(store, None, "kvtraindata", budget_tokens=700, state=state)
            assert "#%d " % e1 in first, first
            assert state.seen_state.get(e1, (None,))[0] == "active", state.seen_state
            e2 = store.add_event("变更", "训练数据 kvtraindata 改放外置 SSD",
                                 project="P", ts=ts(2026, 10, 2))
            store.add_edge(e2, e1, "否定", 1.0, "human")
            second = recall(store, None, "kvtraindata", budget_tokens=700, state=state)
            line1 = _line_for(second, e1)
            assert "同上文" not in line1, line1
            assert "已失效" in line1, line1
            assert state.seen_state.get(e1, (None,))[0] != "active", state.seen_state


@test
def test_cross_turn_budget_trim_does_not_mark_as_shown():
    """预算裁掉的条目不能写进 seen_state，否则下一轮会被「同上文」吞掉。"""
    store = FakeStore()
    store.add(1, ts(2026, 9, 1), "结果", "one " * 60)
    store.add(2, ts(2026, 9, 2), "结果", "two " * 60)
    store.fts_override["q"] = [(1, 9.0), (2, 8.0)]
    state = recall_mod.RecallState()
    out = recall(store, None, "q", budget_tokens=700, max_items=1, state=state)
    ids = _ids_in(out)
    assert len(ids) == 1, out
    assert set(state.seen_state) == set(ids), (state.seen_state, out)


@test
def test_project_centroid_decays_relative_to_newest_event():
    """离最新事件越远权重越小；零点取项目内最新 ts（不是 now）。"""
    recall_mod._CENTROID_VECS.clear()
    store = FakeStore()
    base = 1_700_000_000.0
    store.add(1, base, "结果", "old", project="A", vec=[1.0, 0.0])
    store.add(2, base + 14 * 86400.0, "结果", "new", project="A", vec=[0.0, 1.0])
    pid = store.projects["A"]
    centroid, n = recall_mod._project_centroid(store, pid, half_life_days=14.0)
    assert n == 2, n
    assert abs(centroid[0] - 1.0 / 3.0) < 1e-9, centroid
    assert abs(centroid[1] - 2.0 / 3.0) < 1e-9, centroid


@test
def test_project_centroid_cache_hits_and_reacts_to_half_life():
    """同一半衰期命中 LRU；换半衰期 = 另一套权重，必须重算。"""
    from eventmem_core.store import Store
    recall_mod._CENTROID_VECS.clear()
    with tempfile.TemporaryDirectory() as tmp:
        with Store(Path(tmp) / "events.db") as store:
            pid = store.add_project("A")
            store.add_event("结果", "a", project="A", ts=1000.0,
                            vec=struct.pack("<2f", 1.0, 0.0))
            store.add_event("结果", "b", project="A", ts=1000.0 + 86400.0,
                            vec=struct.pack("<2f", 0.0, 1.0))
            calls = []
            original = store.project_events
            store.project_events = lambda p: (calls.append(p), original(p))[1]
            first, n1 = recall_mod._project_centroid(store, pid, half_life_days=14.0)
            assert n1 == 2, n1
            second, _ = recall_mod._project_centroid(store, pid, half_life_days=14.0)
            assert first == second, (first, second)
            assert len(calls) == 1, calls
            recall_mod._project_centroid(store, pid, half_life_days=7.0)
            assert len(calls) == 2, calls


@test
def test_rank_projects_renormalizes_without_context_md():
    """没有 summary.md / context.md 时只对存在的分量归一化，分数不能塌到 -2。"""
    from eventmem_core.store import Store
    enc = FakeEncoder(4)
    qvec = list(enc.encode("alpha"))
    with tempfile.TemporaryDirectory() as tmp:
        with Store(Path(tmp) / "events.db") as store:
            pid = store.add_project("Alpha")
            store.add_event("结果", "alpha 计划", project="Alpha", ts=1000.0,
                            vec=vec_bytes(enc, "alpha"))
            ranked = recall_mod.rank_projects(
                store, enc, "alpha", qvec=qvec,
                front_root=str(Path(tmp) / "front"))
            row = ranked[0]
            name_vec = recall_mod._name_vector(enc, "Alpha", len(qvec))
            centroid, n = recall_mod._project_centroid(store, pid, encoder=enc)
            assert n == 1, n
            expected = (0.12 * recall_mod._cosine(qvec, name_vec)
                        + 0.55 * recall_mod._cosine(qvec, centroid)) / 0.67
            assert abs(row["semantic"] - expected) < 1e-9, (row, expected)


@test
def test_context_lexical_bonus_skips_generic_words_and_rewards_unique_ones():
    """多项目共有的端口/泛词不加分；只有 1 个项目独有的代号才加分。"""
    from eventmem_core.front_memory import FrontMemory
    from eventmem_core.store import Store
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "front"
        front = FrontMemory(str(root))
        with Store(Path(tmp) / "events.db") as store:
            store.add_project("Alpha")
            store.add_project("Beta")
            front.write_context("Alpha", "端口 9123 挂着 KoharuPet 桌宠")
            front.write_context("Beta", "端口 9123 挂着 Grafana 面板")
            ranked = recall_mod.rank_projects(
                store, None, "端口 9123 KoharuPet", front_root=str(root))
    by_name = {row["name"]: row for row in ranked}
    # context.md 的弱词法分独立成 context_lexical，不混进「显式项目名」的 lexical。
    assert by_name["Alpha"]["context_lexical"] > 0.05, by_name["Alpha"]
    assert by_name["Alpha"]["lexical"] == 0.0, by_name["Alpha"]
    assert by_name["Beta"]["context_lexical"] == 0.0, by_name["Beta"]


@test
def test_rank_projects_keeps_context_local_for_remote_encoder():
    """HTTP/remote encoders must not send project context.md unless explicitly opted in."""
    from eventmem_core.front_memory import FrontMemory
    from eventmem_core.store import Store

    class RecordingEncoder(FakeEncoder):
        def __init__(self, dim: int = 4, *, is_remote: bool = False,
                     send_project_context: bool = False) -> None:
            super().__init__(dim)
            self.is_remote = is_remote
            self.send_project_context = send_project_context
            self.seen: list[str] = []

        def encode(self, text: str, is_query: bool = False):
            self.seen.append(str(text))
            return super().encode(text, is_query=is_query)

    secret_ctx = "SECRET_CONTEXT_BODY_99123 KoharuPet"
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "front"
        front = FrontMemory(str(root))
        with Store(Path(tmp) / "events.db") as store:
            pid = store.add_project("Alpha")
            front.write_summary("Alpha", "alpha summary")
            front.write_context("Alpha", secret_ctx)
            base_enc = FakeEncoder(8)
            store.add_event("结果", "alpha event", project="Alpha", ts=1000.0,
                            vec=vec_bytes(base_enc, "alpha event"))
            qvec = list(base_enc.encode("KoharuPet"))
            dim = len(qvec)

            # Remote encoder without opt-in: never encodes context.md, keeps local lexical score.
            remote_off = RecordingEncoder(dim, is_remote=True, send_project_context=False)
            recall_mod.clear_vector_caches()
            ranked_off = recall_mod.rank_projects(
                store, remote_off, "KoharuPet", qvec=qvec, front_root=str(root))
            assert not any(secret_ctx in t for t in remote_off.seen), remote_off.seen
            assert recall_mod._context_vector(remote_off, "Alpha", secret_ctx, dim) == []
            assert not any(secret_ctx in t for t in remote_off.seen), remote_off.seen
            name_vec = recall_mod._name_vector(base_enc, "Alpha", dim)
            summary_vec = recall_mod._summary_vector(base_enc, "Alpha", "alpha summary", dim)
            centroid, n = recall_mod._project_centroid(store, pid, encoder=base_enc)
            assert n == 1, n
            expected_off = (
                0.12 * recall_mod._cosine(qvec, name_vec)
                + 0.15 * recall_mod._cosine(qvec, summary_vec)
                + 0.55 * recall_mod._cosine(qvec, centroid)
            ) / 0.82
            assert abs(ranked_off[0]["semantic"] - expected_off) < 1e-9, (ranked_off[0], expected_off)
            assert ranked_off[0]["context_lexical"] > 0.0, ranked_off[0]

            # Remote encoder with explicit opt-in: encodes context.md and includes its weight.
            remote_on = RecordingEncoder(dim, is_remote=True, send_project_context=True)
            recall_mod.clear_vector_caches()
            ranked_on = recall_mod.rank_projects(
                store, remote_on, "KoharuPet", qvec=qvec, front_root=str(root))
            assert any(secret_ctx in t for t in remote_on.seen), remote_on.seen
            ctx_vec = recall_mod._context_vector(base_enc, "Alpha", secret_ctx, dim)
            expected_on = (
                0.12 * recall_mod._cosine(qvec, name_vec)
                + 0.15 * recall_mod._cosine(qvec, summary_vec)
                + 0.18 * recall_mod._cosine(qvec, ctx_vec)
                + 0.55 * recall_mod._cosine(qvec, centroid)
            )
            assert abs(ranked_on[0]["semantic"] - expected_on) < 1e-9, (ranked_on[0], expected_on)

            # Local encoder: keeps embedding context.md by default.
            local_enc = RecordingEncoder(dim, is_remote=False)
            recall_mod.clear_vector_caches()
            recall_mod.rank_projects(store, local_enc, "KoharuPet", qvec=qvec, front_root=str(root))
            assert any(secret_ctx in t for t in local_enc.seen), local_enc.seen


@test
def test_recall_after_before_are_inclusive_and_dated():
    """after/before 是闭区间：日期字符串按当天 00:00:00 / 23:59:59 处理。"""
    store = FakeStore()
    def at(*args):
        return _dt.datetime(*args).timestamp()
    store.add(1, at(2026, 11, 2, 23, 59, 59), "结果", "edge1")
    store.add(2, at(2026, 11, 3, 0, 0, 0), "结果", "edge2")
    store.add(3, at(2026, 11, 3, 23, 59, 59), "结果", "edge3")
    store.add(4, at(2026, 11, 4, 0, 0, 0), "结果", "edge4")
    store.fts_override["q"] = [(1, 9.0), (2, 8.0), (3, 7.0), (4, 6.0)]
    out = recall(store, None, "q", budget_tokens=600,
                 after="2026-11-03", before="2026-11-03")
    assert sorted(_ids_in(out)) == [2, 3], out
    try:
        recall(store, None, "q", after="not-a-date")
    except ValueError:
        pass
    else:
        raise AssertionError("非法日期必须报错，不能静默忽略")


@test
def test_recall_around_prefers_relevant_over_same_day_noise():
    """around 模式：2 天前的高相关事件必须压过当天完全不相关的杂项。"""
    store = FakeStore()
    around = ts(2026, 11, 10)
    store.add(1, around - 2 * 86400.0, "结果", "kvdisk 扩容到 512G")
    store.add(2, around + 0.1 * 86400.0, "结果", "lunch note 无关键")
    store.fts_override["q"] = [(1, 9.0), (2, 8.0)]
    out = recall(store, None, "q", budget_tokens=600,
                 around="2026-11-10", window_days=7.0)
    assert "#1 " in out and "#2 " in out, out
    assert out.index("#1 ") < out.index("#2 "), out


@test
def test_include_stale_skips_penalty_and_current_rewrite():
    """include_stale=True：失效项按原始相关度排序，且不再被 [当前] 改写。"""
    store = FakeStore()
    store.add(1, ts(2026, 9, 1), "结果", "A")
    store.add(2, ts(2026, 9, 2), "决定", "B old")
    store.add(3, ts(2026, 9, 3), "结果", "C")
    store.add(4, ts(2026, 9, 4), "变更", "B new")
    store.add_edge(4, 2, "改变")
    store.fts_override["q"] = [(1, 9.0), (2, 8.0), (3, 7.0), (4, 6.0)]
    default = recall(store, None, "q", budget_tokens=900, max_items=2)
    historic = recall(store, None, "q", budget_tokens=900, max_items=2,
                      include_stale=True)
    assert "当前" in default, default
    assert "当前" not in historic, historic
    # 默认：#2 被 +6 惩罚压到队尾，2 个槽位给 #1 与解析出的当前值 #4。
    assert "#2 " not in default, default
    # 历史视角：不降权，#2 按原 RRF 顺位留在槽位里，并如实标注失效。
    assert "#2 " in historic, historic
    assert "已失效" in _line_for(historic, 2), historic


@test
def test_recall_time_window_is_pushed_into_both_retrieval_arms():
    """50 条「更近且更相似」的事件不能把历史时间窗挤出候选池。

    没有下推时 ``recall`` 先取全局 top-40 再按 after/before 过滤：近期事件一多，
    几个月前的窗口整段为空。真 SQLite Store 上同时验证向量路与 FTS 路。
    """
    from eventmem_core.store import Store
    enc = FakeEncoder(dim=16)
    query = "kvalpha 训练数据 归档 冷盘"
    hist_in = ts(2025, 10, 2)
    hist_end = ts(2025, 10, 5)

    with tempfile.TemporaryDirectory() as tmp:
        with Store(Path(tmp) / "events.db") as store:
            hist = [
                store.add_event("结果", query + " 第 1 批", ts=hist_in,
                                session="s", vec=vec_bytes(enc, query + " 第 1 批")),
                store.add_event("结果", query + " 第 2 批", ts=hist_end,
                                session="s", vec=vec_bytes(enc, query + " 第 2 批")),
            ]
            # 近期事件与 query 逐字相同：向量 cos=1.0，bm25 也因文档更短而更靠前。
            recent = [
                store.add_event("结果", query, ts=ts(2026, 11, 1 + (i % 27)),
                                session="s", vec=vec_bytes(enc, query))
                for i in range(50)
            ]

            # 前提：不下推时历史事件确实被挤在候选池外（否则本测试证明不了什么）。
            now_vecs = {eid for eid, _score in store.fts_search(query, limit=40)}
            assert not (set(hist) & now_vecs), "50 条近期事件没有挤掉历史事件，前提不成立"

            # 两路下推的结果都必须正好是历史事件。
            assert [eid for eid, _s in store.fts_search(
                query, limit=10, after_ts=ts(2025, 10, 1), before_ts=ts(2025, 10, 6),
            )] == sorted(hist), store.fts_search(query, limit=10)
            assert [eid for eid, _blob in store.iter_vecs(
                after_ts=ts(2025, 10, 1), before_ts=ts(2025, 10, 6),
            )] == sorted(hist)

            out = recall(store, enc, query, budget_tokens=900,
                         after="2025-10-01", before="2025-10-07")

    assert "#%d " % hist[0] in out, out
    assert "#%d " % hist[1] in out, out
    for eid in recent[:5]:
        dated = re.search(r"\[20\d\d-\d\d-\d\d\] #%d " % eid, out)
        assert dated is None, "近期事件越过了时间窗:\n" + out


@test
def test_context_lexical_scores_respect_ascii_word_boundaries():
    """ASCII token 走词边界：query 的 go/id 不该命中 good/video 的内部子串。"""
    contexts = {
        "Alpha": "koharupet 用 go 启动，端口 8123",   # 独立词 go
        "Beta": "构建 good video 面板，端口 9000",   # good / video 里含 go、id
        "Gamma": "只读 id 字段与 port",              # 独立词 id
    }
    scores = recall_mod._context_lexical_scores("go id", contexts)
    assert scores.get("Alpha", 0.0) > 0.0, scores          # 词边界内的 go 正常加分
    assert scores.get("Gamma", 0.0) > 0.0, scores          # 独立 id 正常加分
    assert "Beta" not in scores, "go/id 误命中了 good/video:\n%s" % scores

    # 中文仍走子串匹配（2 字词在 4 字词里出现算命中）。
    zh = recall_mod._context_lexical_scores("显存", {"甲": "显存爆了", "乙": "内存不足"})
    assert zh.get("甲", 0.0) > 0.0, zh
    assert "乙" not in zh, zh


@test
def test_strict_window_drops_chain_and_session_neighbours():
    """after/before 锁死一天：窗外的取代者与会话邻居不得进块，#1 仍带失效标记。

    回归点：时间窗以前只过滤 ``hits``，链邻居（``pull_chain``）和会话邻居经
    ``push()`` 从别的路径混进输出块，预算紧时还会挤掉窗内命中。
    """
    from eventmem_core.store import Store
    with tempfile.TemporaryDirectory() as tmp:
        with Store(Path(tmp) / "events.db") as store:
            store.add_project("P")
            e1 = store.add_event("决定", "训练数据 kvtraindata 放 D 盘", project="P",
                                 session="s1", ts=ts(2026, 12, 1))
            e2 = store.add_event("变更", "训练数据 kvtraindata 改放外置 SSD", project="P",
                                 session="s1", ts=ts(2026, 12, 2))
            e3 = store.add_event("结果", "kvtraindata 备份完成", project="P",
                                 session="s1", ts=ts(2026, 12, 3))
            store.add_edge(e2, e1, "改变", 1.0, "human")
            out = recall(store, None, "kvtraindata", budget_tokens=900,
                         after="2026-12-01", before="2026-12-01")
    line = _line_for(out, e1)
    assert "已失效" in line, line
    assert _ids_in(out) == [e1], out
    assert "#%d " % e2 not in out and "#%d " % e3 not in out, out


@test
def test_cross_turn_rerenders_after_background_negation_from_window_query():
    """首轮看过 #1、后台补了否定边，次轮再命中时 #1 必须重新展开并标注已失效。

    回归点：``shown = seen_shown()`` 在批量失效校验之前计算，status 还全是 ACTIVE，
    于是 #1 被当成「未变条目」只给 ``#1 同上文``，纠正被吞掉。
    """
    from eventmem_core.store import Store
    with tempfile.TemporaryDirectory() as tmp:
        with Store(Path(tmp) / "events.db") as store:
            store.add_project("P")
            e1 = store.add_event("决定", "训练数据 kvtraindata 放 D 盘", project="P",
                                 ts=ts(2026, 10, 1))
            state = recall_mod.RecallState()
            first = recall(store, None, "kvtraindata", budget_tokens=700, state=state,
                           after="2026-10-01", before="2026-10-01")
            assert "#%d " % e1 in first, first
            e2 = store.add_event("变更", "kvtraindata 方案作废", project="P",
                                 ts=ts(2026, 10, 2))
            store.add_edge(e2, e1, "否定", 1.0, "human")
            store.add_event("结果", "kvtraindata 备份脚本写完", project="P",
                            ts=ts(2026, 10, 3))
            second = recall(store, None, "kvtraindata", budget_tokens=700, state=state)
    line = _line_for(second, e1)
    assert "同上文" not in line, line
    assert "已失效" in line, line


@test
def test_rank_projects_passes_half_life_to_centroid():
    """``project_centroid_half_life_days`` 必须透传到质心：1 天 vs 365 天分数不同。"""
    recall_mod._CENTROID_VECS.clear()
    store = FakeStore()
    store.projects = {"P": 1}
    store.add(1, ts(2026, 1, 1), "结果", "old", project="P", vec=[1.0, 0.0])
    store.add(2, ts(2026, 6, 1), "结果", "new", project="P", vec=[0.0, 1.0])
    fast = recall_mod.rank_projects(
        store, None, "q", qvec=[1.0, 0.0],
        policy=RecallPolicy(project_centroid_half_life_days=1.0))[0]
    slow = recall_mod.rank_projects(
        store, None, "q", qvec=[1.0, 0.0],
        policy=RecallPolicy(project_centroid_half_life_days=365.0))[0]
    assert fast["score"] < slow["score"], (fast, slow)
    assert abs(fast["score"]) < 0.05, fast       # 1 天半衰期：旧向量权重≈0
    assert slow["score"] > 0.5, slow             # 365 天：旧向量仍占约 3/4


@test
def test_around_ranks_whole_pool_before_truncating():
    """第 21 位的当天事件要参与融合并进前排：不能在 ``_rank_near`` 之前截成 20。"""
    store = FakeStore()
    near_id = 21
    far_ts = ts(2025, 1, 1)
    fts = []
    for eid in range(1, 41):
        t = ts(2026, 11, 10) if eid == near_id else far_ts
        store.add(eid, t, "结果", "q event %d" % eid)
        fts.append((eid, float(41 - eid)))
    store.fts_override["q"] = fts
    out = recall(store, None, "q", budget_tokens=1200, around="2026-11-10", top_k=12)
    _line_for(out, near_id)                       # 不在块里就直接抛 AssertionError
    ids = _ids_in(out)
    assert ids.index(near_id) <= 2, (ids, out)


@test
def test_project_hint_ignores_weak_context_lexical_hit():
    """只命中 context.md 的弱词法（0.09）不能触发「唯一字面命中」免阈值特权。"""
    from eventmem_core.front_memory import FrontMemory
    from eventmem_core.store import Store
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "front"
        front = FrontMemory(str(root))
        with Store(Path(tmp) / "events.db") as store:
            store.add_project("Alpha")
            store.add_project("Beta")
            front.write_context("Alpha", "KoharuPet 桌宠用 8123 端口")
            front.write_context("Beta", "Grafana 面板用 9000 端口")
            selected: list[str] = []
            line = recall_mod.project_hint(store, None, "KoharuPet", front_root=str(root),
                                           selected=selected)
            ranked = recall_mod.rank_projects(store, None, "KoharuPet", front_root=str(root))
    top = ranked[0]
    assert top["name"] == "Alpha", ranked
    assert 0.0 < top["context_lexical"] < 0.45, top
    assert top["lexical"] == 0.0, top
    assert selected == [], selected
    assert line, "候选行仍应给出，只是不自动选定项目"


@test
def test_project_hint_deduplicates_per_session_state():
    """project_hint 按会话状态去重，目录变化/切换至未见项目/重置后仍会补发。"""
    from eventmem_core.front_memory import FrontMemory
    from eventmem_core.store import Store

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "front"
        front = FrontMemory(str(root))
        with Store(Path(tmp) / "events.db") as store:
            store.add_project("Alpha")
            store.add_project("Beta")
            store.add_project("Gamma")
            front.write_summary("Alpha", "Alpha summary")
            front.write_summary("Beta", "Beta summary")
            front.write_summary("Gamma", "Gamma summary")

            state = recall_mod.RecallState()
            sel1: list[str] = []
            first = recall_mod.project_hint(
                store, None, "check Alpha status", limit=2,
                front_root=str(root), selected=sel1, state=state,
            )
            assert first.startswith("[eventmem] 可用项目"), first
            assert sel1 == ["Alpha"], sel1

            # 同一目录摘要下，即使查询导致候选顺序变化也去重，且 selected 仍照常产出。
            sel2: list[str] = []
            second = recall_mod.project_hint(
                store, None, "check Beta status", limit=2,
                front_root=str(root), selected=sel2, state=state,
            )
            assert second == "", second
            assert sel2 == ["Beta"], sel2

            # 会话中途明确切换到未在首轮 top-2 出现过的 Gamma，应补发一次，下轮再去重。
            sel3: list[str] = []
            switched = recall_mod.project_hint(
                store, None, "check Gamma status", limit=2,
                front_root=str(root), selected=sel3, state=state,
            )
            assert switched.startswith("[eventmem] 可用项目"), switched
            assert "Gamma" in switched, switched
            assert sel3 == ["Gamma"], sel3

            sel4: list[str] = []
            after_switch = recall_mod.project_hint(
                store, None, "check Gamma again", limit=2,
                front_root=str(root), selected=sel4, state=state,
            )
            assert after_switch == "", after_switch
            assert sel4 == ["Gamma"], sel4

            # 更新项目简介或新增项目会改变目录摘要，补发一次。
            front.write_summary("Alpha", "Alpha summary v2")
            edited = recall_mod.project_hint(
                store, None, "check Alpha status", limit=2,
                front_root=str(root), state=state,
            )
            assert edited.startswith("[eventmem] 可用项目"), edited
            assert "Alpha summary v2" in edited, edited
            assert recall_mod.project_hint(
                store, None, "check Alpha status", limit=2,
                front_root=str(root), state=state,
            ) == ""

            store.add_project("Delta")
            front.write_summary("Delta", "Delta summary")
            added = recall_mod.project_hint(
                store, None, "check Alpha status", limit=2,
                front_root=str(root), state=state,
            )
            assert added.startswith("[eventmem] 可用项目"), added

            # 新 RecallState（新会话/压缩/重置）与无状态调用（state=None）均会正常输出。
            fresh = recall_mod.project_hint(
                store, None, "check Alpha status", limit=2,
                front_root=str(root), state=recall_mod.RecallState(),
            )
            assert fresh.startswith("[eventmem] 可用项目"), fresh
            stateless1 = recall_mod.project_hint(
                store, None, "check Alpha status", limit=2, front_root=str(root),
            )
            stateless2 = recall_mod.project_hint(
                store, None, "check Alpha status", limit=2, front_root=str(root),
            )
            assert stateless1.startswith("[eventmem] 可用项目") and stateless1 == stateless2


@test
def test_recall_omits_unmatched_project_skeleton():
    """移除项目骨架后，未命中的最早决定不再被强塞进召回块，且兼容旧 skeleton_budget 参数。"""
    store = FakeStore(fts_override={"NVMe 系统盘": [(5, 5.0), (6, 4.0), (7, 3.0), (8, 2.0), (9, 1.0)]})
    store.add(1, ts(2026, 10, 1), "决定", "当初只批了 5000 块预算", project="小主机")
    store.add(5, ts(2026, 11, 6, 10), "变更", "换成 2T NVMe 系统盘", project="小主机")
    store.add(6, ts(2026, 11, 6, 11), "结果", "NVMe 装好后开机 8 秒", project="小主机")
    store.add(7, ts(2026, 11, 6, 12), "教训", "NVMe 别用杂牌", project="小主机")
    store.add(8, ts(2026, 11, 6, 13), "尝试", "NVMe 温度压测", project="小主机")
    store.add(9, ts(2026, 11, 6, 14), "结果", "NVMe 待机 41 度", project="小主机")

    out = recall(store, None, "NVMe 系统盘", budget_tokens=400, skeleton_budget=850)
    segs = segments(out)
    assert len(segs) == 1, "应只返回单段命中:\n" + out
    assert "#1 " not in out, "未命中的最早决定不应再作为骨架强行注入:\n" + out
    assert "#5 " in out and "#9 " in out, out


@test
def test_default_pure_vector_skips_fts_and_degrades_without_encoder():
    """默认 rrf_fts_weight=0.0 时有向量则完全跳过 fts_search；无 encoder 时退回纯 FTS。"""
    encoder = FakeEncoder(64)
    store = FakeStore()
    store.add(1, ts(2026, 10, 2), "结果", "语义相近但字面不同",
              project="P", vec=vec_bytes(encoder, "pure vector query"))
    store.add(2, ts(2026, 10, 3), "结果", "pure vector query", project="P")

    calls = 0
    real_fts = store.fts_search

    def spy_fts(*args, **kwargs):
        nonlocal calls
        calls += 1
        return real_fts(*args, **kwargs)

    store.fts_search = spy_fts
    out = recall(store, encoder, "pure vector query", budget_tokens=400)
    assert calls == 0, f"fts_search must be skipped when fts_weight=0.0, got {calls}"
    assert "#1 " in out and "#2 " not in out, out

    degraded = recall(store, None, "pure vector query", budget_tokens=400)
    assert calls >= 1, "without encoder, pure FTS fallback must run"
    assert "#2 " in degraded, degraded


@test
def test_recency_rank_decay_and_exempt_kinds():
    """项目内序号衰减仅对非 决定/教训 事件生效，且时间查询/include_stale 关闭。"""
    import math
    from eventmem_core.store import Store

    def pack_cos(cos_val: float) -> bytes:
        s = math.sqrt(max(0.0, 1.0 - cos_val * cos_val))
        return struct.pack("<2f", cos_val, s)

    class TwoDimEnc:
        dim = 2

        def encode(self, text, is_query=False):
            return [1.0, 0.0]

    enc = TwoDimEnc()
    with tempfile.TemporaryDirectory() as tmp:
        with Store(Path(tmp) / "events.db") as store:
            store.add_project("P")
            base = ts(2026, 1, 1)
            old_res = store.add_event("结果", "old result", project="P", ts=base, vec=pack_cos(0.52))
            old_dec = store.add_event("决定", "old decision", project="P", ts=base + 1, vec=pack_cos(0.52))
            old_les = store.add_event("教训", "old lesson", project="P", ts=base + 2, vec=pack_cos(0.52))
            strong_old = store.add_event("结果", "strong old result", project="P", ts=base + 3, vec=pack_cos(0.90))
            for i in range(160):
                store.add_event("尝试", f"filler {i}", project="P", ts=base + 10 + i, vec=pack_cos(0.0))
            new_res = store.add_event("结果", "new result", project="P", ts=base + 500, vec=pack_cos(0.48))
            u_old = store.add_event("结果", "unfiled old", ts=base, vec=pack_cos(0.0))
            u_new = store.add_event("结果", "unfiled new", ts=base + 100, vec=pack_cos(0.0))

            ranks = store.project_event_ranks([old_res, new_res, u_old, u_new])
            assert ranks[new_res] == 0 and ranks[old_res] >= 160, ranks
            assert ranks[u_new] == 0 and ranks[u_old] == 1, ranks

            # 验证 _apply_recency_decay 精确排序（避免渲染层按 ts 倒序掩盖优先级）
            raw_hits = [(strong_old, 0.90), (old_res, 0.52), (old_dec, 0.52), (old_les, 0.52), (new_res, 0.48)]
            ev_map = {e["id"]: e for e in store.get_events([eid for eid, _ in raw_hits])}
            vs = {eid: sc for eid, sc in raw_hits}
            decayed = [eid for eid, _ in recall_mod._apply_recency_decay(store, raw_hits, ev_map, vec_scores=vs)]
            assert decayed[0] == strong_old, decayed
            assert decayed.index(old_dec) < decayed.index(new_res), decayed
            assert decayed.index(old_les) < decayed.index(new_res), decayed
            assert decayed.index(new_res) < decayed.index(old_res), decayed

            # 在紧预算 recall 里：new_res（0.48）应挤掉 old_res（0.52*0.775=0.403）
            # 而 include_stale=True 与时间查询（关闭衰减）下 old_res 应优先于 new_res。
            tight = recall(store, enc, "q", budget_tokens=45, max_items=1, min_score=0.35,
                           policy=RecallPolicy(rrf_vec_weight=1.0, rrf_fts_weight=0.0))
            # strong_old 占 1 位；再给 3 位验证 dec/les/new_res 挤掉 old_res
            top4 = recall(store, enc, "q", budget_tokens=500, max_items=4, min_score=0.35, top1_margin=0.0)
            assert f"#{strong_old} " in top4 and f"#{old_dec} " in top4 and f"#{old_les} " in top4, top4
            assert f"#{new_res} " in top4 and f"#{old_res} " not in top4, top4

            hist = recall(store, enc, "q", budget_tokens=500, max_items=4, min_score=0.35, top1_margin=0.0,
                          include_stale=True)
            assert f"#{old_res} " in hist and f"#{new_res} " not in hist, hist

            win = recall(store, enc, "q", budget_tokens=500, max_items=4, min_score=0.35,
                         after="2025-12-31", before="2026-01-02")
            assert f"#{old_res} " in win and f"#{new_res} " not in win, win


@test
def test_user_cue_render_and_embed_text() -> None:
    """user_cue renders as 问：<cue>｜<text> and feeds _event_embed_text; absent stays identical."""
    from eventmem_core.core import EventMem
    from eventmem_core.recall import _render_body

    line_plain = _render_body({"id": 7, "kind": "结果", "text": "已修复"})
    assert line_plain == "#7 结果 已修复", f"plain render unchanged: {line_plain!r}"
    line_cue = _render_body({"id": 7, "kind": "结果", "user_cue": "  为什么   崩溃 ", "text": "已修复"})
    assert line_cue == "#7 结果 问：为什么 崩溃｜已修复", f"user_cue rendered concisely: {line_cue!r}"
    assert EventMem._event_embed_text("结果", "已修复", "eventmem") == "[eventmem] 结果 已修复", "plain embed"
    assert EventMem._event_embed_text("结果", "已修复", "eventmem", user_cue="为什么崩溃") == "[eventmem] 结果 问：为什么崩溃｜已修复", "embed text includes user_cue"


@test
def test_min_score_and_top1_margin_cutoff() -> None:
    """Default min_score=0.60 and top1_margin=0.05 enforce absolute + relative cutoff (disabled on time queries)."""
    import math
    from eventmem_core.settings import RecallPolicy

    pol = RecallPolicy()
    assert pol.min_score == 0.60, pol.min_score
    assert pol.top1_margin == 0.05, pol.top1_margin

    def make_vec(cos_val: float) -> list[float]:
        return [cos_val, math.sqrt(max(0.0, 1.0 - cos_val * cos_val))]

    class FixedQ:
        def encode(self, text: str, is_query: bool = False) -> list[float]:
            return [1.0, 0.0]

    store = FakeStore()
    store.add(1, 1700000100.0, "结果", "c80", project="p", vec=make_vec(0.80))
    store.add(2, 1700000200.0, "结果", "c76", project="p", vec=make_vec(0.76))
    store.add(3, 1700000300.0, "结果", "c75", project="p", vec=make_vec(0.75))
    store.add(4, 1700000400.0, "结果", "c74", project="p", vec=make_vec(0.74))
    store.add(5, 1700000500.0, "结果", "c65", project="p", vec=make_vec(0.65))

    out_default = recall(store, FixedQ(), "q", budget_tokens=500, policy=pol)
    assert "#1" in out_default and "#2" in out_default and "#3" in out_default, out_default
    assert "#4" not in out_default and "#5" not in out_default, out_default

    out_no_margin = recall(store, FixedQ(), "q", budget_tokens=500, policy=pol, top1_margin=0.0)
    assert "#4" in out_no_margin and "#5" in out_no_margin, out_no_margin

    out_time = recall(store, FixedQ(), "q", budget_tokens=500, policy=pol, after=1700000000.0)
    assert "#4" in out_time and "#5" in out_time, out_time

    store_low = FakeStore()
    store_low.add(9, 1700000100.0, "结果", "c58", project="p", vec=make_vec(0.58))
    assert recall(store_low, FixedQ(), "q", budget_tokens=500, policy=pol) == ""


@test
def test_v071_high3_np_vector_search_rejects_nan():
    import math
    if recall_mod._np is None:
        return
    rows = [
        (1, [1.0, 0.0, 0.0]),
        (2, [math.nan, 0.0, 0.0]),
    ]
    out_q = recall_mod._np_vector_search(rows, [math.nan, 0.0, 0.0], 5, 0.0)
    assert out_q == [], f"expected empty on NaN query, got {out_q}"
    out_db = recall_mod._np_vector_search(rows, [1.0, 0.0, 0.0], 5, 0.0)
    assert all(math.isfinite(score) for _eid, score in out_db), f"non-finite score in {out_db}"
    assert len(out_db) == 1 and out_db[0][0] == 1, f"expected only normal vector, got {out_db}"


@test
def test_v071_medium2_recall_hybrid_flag_when_qvec_none():
    class FakeEncoder:
        def encode(self, text: str, is_query: bool = False) -> list[float]:
            return [1.0, 0.0]

    st = FakeStore()
    st.add(1, 1700000100.0, "结果", "alpha beta gamma", project="p", vec=[1.0, 0.0])
    captured = {}
    orig = recall_mod._apply_recency_decay
    def spy(store, hits, events, **kwargs):
        captured.update(kwargs)
        return orig(store, hits, events, **kwargs)
    recall_mod._apply_recency_decay = spy
    try:
        pol = recall_mod.RecallPolicy(rrf_vec_weight=1.0, rrf_fts_weight=0.5, min_score=0.0)
        recall_mod.recall(st, FakeEncoder(), "alpha beta gamma", qvec=None, policy=pol)
    finally:
        recall_mod._apply_recency_decay = orig
    assert captured.get("hybrid") is True, f"expected hybrid=True, got {captured}"


@test
def test_p2_neighbours_reverse_bfs_marks_visited():
    class CountingStore:
        def __init__(self):
            self.into_calls = []

        def edges_into(self, eid):
            self.into_calls.append(eid)
            # Diamond/cycle: 1 <- 2, 1 <- 3, 2 <- 3, 3 <- 2
            return {
                1: [{"src": 2, "dst": 1, "rel": "因为", "conf": 0.9},
                    {"src": 3, "dst": 1, "rel": "因为", "conf": 0.8}],
                2: [{"src": 3, "dst": 2, "rel": "因为", "conf": 0.7}],
                3: [{"src": 2, "dst": 3, "rel": "因为", "conf": 0.6}],
            }.get(eid, [])

        def edges_from(self, eid):
            return []

        def get_events(self, ids):
            return [{"id": i, "kind": "结果", "text": f"e{i}", "ts": float(i)} for i in ids]

    cs = CountingStore()
    recall_mod.neighbours(cs, 1, depth=3, rels=["因为"])
    assert len(cs.into_calls) == len(set(cs.into_calls)), f"duplicate BFS visits: {cs.into_calls}"


@test
def test_chronological_interleaved_projects_and_neighbours_mark():
    """多项目渲染按全局 (ts, id) 正序交错；neighbours 的失效标记同样带 #id。"""
    store = FakeStore(fts_override={"q": [(30, 10.0), (10, 9.0), (20, 8.0), (40, 7.0)]})
    store.add(10, ts(2026, 10, 1), "决定", "项目 A 初始方案", project="ProjA")
    store.add(20, ts(2026, 10, 2), "变更", "项目 B 跟进调整", project="ProjB")
    store.add(30, ts(2026, 10, 3), "结果", "项目 A 更新方案", project="ProjA")
    store.add(40, ts(2026, 10, 4), "变更", "项目 B 再次调整", project="ProjB")
    store.add_edge(30, 10, "改变")
    out = recall(store, None, "q", budget_tokens=500)
    lines = body_lines(out)
    row_ids = [int(re.search(r"#(\d+)", line).group(1)) for line in lines]
    assert row_ids == [10, 20, 30, 40], "应按全局时间正序交错：\n" + out
    assert "[ProjA]" in lines[0] and "[ProjB]" in lines[1] and "[ProjA]" in lines[2] and "[ProjB]" in lines[3], out
    assert "已失效·被#30(10-03)取代" in lines[0], lines[0]

    nb = recall_mod.neighbours(store, 10, depth=1, rels=["改变"])
    assert "已失效·被#30(10-03)取代" in nb, nb


@test
def test_around_mode_preserves_fused_rank_order():
    """around 模式（sort_rows=False）保留融合顺位，不被全局正序重排。"""
    store = FakeStore(fts_override={"q": [(10, 10.0), (20, 9.0), (30, 8.0)]})
    store.add(10, ts(2026, 10, 1), "结果", "十月一日事件", project="ProjA")
    store.add(20, ts(2026, 10, 20), "结果", "十月二十日事件", project="ProjB")
    store.add(30, ts(2026, 10, 10), "结果", "十月十日事件", project="ProjA")
    out = recall(store, None, "q", budget_tokens=500, around="2026-10-20", window_days=3.0)
    lines = body_lines(out)
    row_ids = [int(re.search(r"#(\d+)", line).group(1)) for line in lines]
    assert row_ids[0] == 20 or row_ids.index(20) < row_ids.index(30), "around 模式不应按旧→新重排：\n" + out


@test
def test_chart_uses_unpacked_priorities_and_is_stateless():
    store = FakeStore(fts_override={"ask": [(1, 10.0), (2, 9.0)]})
    store.add(1, 1, "决定", "old " * 500)
    store.add(2, 2, "决定", "still relevant")
    store.add(3, 3, "变更", "replacement")
    store.add_edge(3, 1, "改变")
    policy = RecallPolicy(budget_tokens=100, max_items=1)
    rows = recall_mod.graph_hits(store, None, "ask", policy=policy, top=3)
    assert len(rows) == 3 and rows[-1] == {"id": 1, "related": False, "stale": True}, rows
    assert next(row for row in rows if row["id"] == 3)["related"]
    assert recall_mod.graph_hits(store, None, "ask", policy=policy, top=1) == rows[:1]
    assert recall_mod.graph_hits(store, None, "ask", policy=policy, top=3) == rows


@test
def test_low_conf_change_edge_does_not_mark_or_demote():
    """conf < 0.70 的弱 改变/否定 边不标 [已失效] 也不降权。"""
    store = FakeStore(fts_override={"ask": [(1, 10.0), (2, 9.0), (3, 8.0)]})
    store.add(1, ts(2026, 10, 1), "结果", "旧节点一", project="P")
    store.add(2, ts(2026, 10, 2), "结果", "无关事件二", project="P")
    store.add(3, ts(2026, 10, 3), "变更", "弱边来源三", project="P")
    store.add_edge(3, 1, "改变", conf=0.55)
    out = recall(store, None, "ask", budget_tokens=500, max_items=10)
    assert "#1" in out and "已失效" not in out and "当前" not in out, out
    rows = recall_mod.graph_hits(store, None, "ask", policy=RecallPolicy(), top=3)
    assert rows[0] == {"id": 1, "related": False, "stale": False}, rows


@test
def test_mid_conf_change_edge_applies_soft_penalty():
    """0.70 <= conf < 0.85 标失效并按置信度线性软降权（低于满额 STALE_RANK_PENALTY）。"""
    assert recall_mod._stale_penalty_for_conf(0.55, 6) == 0.0
    mid = recall_mod._stale_penalty_for_conf(0.75, 6)
    high = recall_mod._stale_penalty_for_conf(0.90, 6)
    assert 0.0 < mid < high == 6.0, (mid, high)

    store = FakeStore(fts_override={"ask": [(1, 10.0), (2, 9.0), (3, 8.0), (4, 7.0), (5, 6.0), (6, 5.0)]})
    for i in range(1, 7):
        store.add(i, ts(2026, 10, i), "结果", f"事件{i}", project="P")
    store.add(7, ts(2026, 10, 7), "变更", "中置信取代", project="P")
    store.add(8, ts(2026, 10, 8), "变更", "高置信取代", project="P")
    store.add_edge(7, 1, "改变", conf=0.75)  # eff_rank = 0 + ~2.67
    store.add_edge(8, 2, "改变", conf=0.90)  # eff_rank = 1 + 6.0 = 7.0
    rows = recall_mod.graph_hits(store, None, "ask", policy=RecallPolicy(), top=10)
    ids = [r["id"] for r in rows]
    assert ids.index(1) < ids.index(2), ids
    assert next(r for r in rows if r["id"] == 1)["stale"] is True
    assert next(r for r in rows if r["id"] == 2)["stale"] is True


@test
def test_context_edges_expand_tier1_and_annotate_in_block():
    """高置信 因为/细化 进 Tier 1 不抢 Tier 0 槽位，双端入块时渲染短锚（中英双语），低置信/悬空不渲染。"""
    store = FakeStore(fts_override={"ask": [(1, 10.0), (2, 9.0)]})
    store.add(1, ts(2026, 10, 1), "决定", "主决定一", project="P")
    store.add(2, ts(2026, 10, 2), "结果", "主结果二", project="P")
    store.add(3, ts(2026, 10, 3), "细化", "高置信细化三", project="P")
    store.add(4, ts(2026, 10, 4), "结果", "低置信背景四", project="P")
    store.add(5, ts(2026, 10, 5), "结果", "被截断五", project="P")
    store.add_edge(3, 1, "细化", conf=0.85)  # seed #1 选出最高置信 #3
    store.add_edge(2, 1, "因为", conf=0.80)  # 双端都在 Tier-0
    store.add_edge(4, 2, "因为", conf=0.60)  # 低置信，忽略
    store.add_edge(1, 5, "细化", conf=0.80)  # seed #1 已有更高 #3，#5 未被拉入 → 不得出现悬空锚

    out = recall(store, None, "ask", budget_tokens=600, max_items=10)
    assert "#1" in out and "#2" in out and "#3" in out, out
    assert "#4" not in out, "低置信 因为 边不应被拉入:\n" + out
    assert "#5" not in out, "次高 未拉入事件不应出现悬空锚:\n" + out
    line2 = next(ln for ln in body_lines(out) if "#2 " in ln)
    line3 = next(ln for ln in body_lines(out) if "#3 " in ln)
    assert "[因为 #1]" in line2, line2
    assert "[细化 #1]" in line3, line3

    # max_items=2 时只留 Tier-0 的 #1/#2，Tier-1 绝不抢占主槽位
    tight = recall(store, None, "ask", budget_tokens=600, max_items=2)
    assert "#1" in tight and "#2" in tight and "#3" not in tight and "#5" not in tight, tight

    # 英文模式下渲染 [because #1] / [refines #1]
    import os
    old_lang = os.environ.get("EVENTMEM_LANG")
    os.environ["EVENTMEM_LANG"] = "en"
    try:
        out_en = recall(store, None, "ask", budget_tokens=600, max_items=10)
    finally:
        if old_lang is None:
            os.environ.pop("EVENTMEM_LANG", None)
        else:
            os.environ["EVENTMEM_LANG"] = old_lang
    assert "[because #1]" in out_en and "[refines #1]" in out_en, out_en


def main() -> int:
    passed = 0
    failed = 0
    failures = []
    for fn in TESTS:
        try:
            fn()
        except Exception:  # noqa: BLE001 - 测试脚本：打印上下文并继续
            failed += 1
            failures.append(fn.__name__)
            print("FAIL %s" % fn.__name__)
            traceback.print_exc()
        else:
            passed += 1
            print("PASS %s" % fn.__name__)
    print("\nPASS %d / FAIL %d" % (passed, failed))
    if failures:
        print("failed: " + ", ".join(failures))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
