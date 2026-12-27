#!/usr/bin/env python3
"""eventmem — tests for edge building (§5 selection rules) and jev.JevClient.

Self-contained: FakeStore / FakeJev are defined here, nothing outside the
standard library is imported, no HTTP request is ever made.

Run directly:  python tests/test_nightly.py
"""

from __future__ import annotations

import math
import os
import struct
import sys

os.environ["EVENTMEM_LANG"] = "zh"
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.join(os.path.dirname(HERE), "core")
if PKG not in sys.path:
    sys.path.insert(0, PKG)

import eventmem_core.jev as jev_mod  # noqa: E402
import eventmem_core.nightly as nightly_mod  # noqa: E402

build_edges = nightly_mod.build_edges

T = 1_700_000_000.0

PROJ = {1: "项目甲", 2: "项目乙", 3: "项目丙", 4: "项目丁"}

#: Test values are keyed by short names; choices use the Chinese labels.
LABEL_KEY = {"重复": "dup", "改变": "change", "因为": "because", "否定": "negate", "细化": "refine"}


# --------------------------------------------------------------------------- #
# tiny test harness
# --------------------------------------------------------------------------- #

_passed = 0
_failed = 0
_failures: list[tuple[str, str]] = []


def check(name: str, cond, detail: str = "") -> None:
    global _passed, _failed
    if cond:
        _passed += 1
    else:
        _failed += 1
        _failures.append((name, detail))
        print("  FAIL %s%s" % (name, ("  <- " + detail) if detail else ""))


def run(name: str, fn) -> None:
    global _passed, _failed
    before_p, before_f = _passed, _failed
    try:
        fn()
    except Exception:  # noqa: BLE001 - a raising test is a failing test
        _failed += 1
        _failures.append((name, "exception"))
        print("FAIL %s (exception)" % name)
        print(traceback.format_exc())
        return
    ok = _passed - before_p
    bad = _failed - before_f
    print("%s %s (%d checks)" % ("PASS" if bad == 0 else "FAIL", name, ok + bad))


# --------------------------------------------------------------------------- #
# fakes
# --------------------------------------------------------------------------- #


def event_project_ids(ev) -> list[int]:
    ids = list(ev.get("project_ids") or [])
    if not ids and ev.get("project_id") is not None:
        ids = [ev["project_id"]]
    return ids


def make_event(
    eid: int,
    ts: float,
    text: str,
    project_id: int | None = None,
    *,
    session: str | None = None,
    art_id: int | None = None,
    art_path: str | None = None,
    extra_projects=(),
    kind: str = "变更",
) -> dict:
    ids = []
    if project_id is not None:
        ids.append(project_id)
    ids.extend(extra_projects)
    return {
        "id": eid,
        "ts": float(ts),
        "kind": kind,
        "text": text,
        "project": PROJ.get(project_id),
        "project_id": project_id,
        "project_ids": ids,
        "session": session,
        "art_id": art_id,
        "art_path": art_path,
        "src_msg": None,
        "vec": None,
    }


class FakeStore:
    """The store surface build_edges touches, including the head/closure queries."""

    def __init__(self, events=(), vecs=None, artifacts=None):
        self.events = {e["id"]: dict(e) for e in events}
        self._vecs = dict(vecs or {})
        self.artifacts = dict(artifacts or {})
        self.edges: list[dict] = []
        self.pair_evals: list[dict] = []
        self.recent_calls = 0
        self.get_events_calls = 0

    # --- reads
    def recent_events(self, since_ts):
        self.recent_calls += 1
        return [dict(e) for e in self.events.values() if e["ts"] > since_ts]

    def get_events(self, ids):
        self.get_events_calls += 1
        return [dict(self.events[i]) for i in ids if i in self.events]

    def event_project_ids(self, eid):
        return event_project_ids(self.events[eid])

    def list_projects(self, include_archived=False):
        return [{"id": pid, "name": PROJ.get(pid, "p%d" % pid), "status": "active"}
                for pid in sorted({p for e in self.events.values() for p in event_project_ids(e)})]

    def iter_vecs(self):
        return list(self._vecs.items())

    def get_artifact(self, aid):
        return self.artifacts.get(aid)

    def head_ids(self):
        dead = {e["dst"] for e in self.edges if e["rel"] in ("改变", "否定", "重复")}
        return {i for i in self.events if i not in dead}

    def _older(self, ev, ts, eid):
        return (ev["ts"], ev["id"]) < (float(ts), int(eid))

    def session_before(self, session, ts, eid, limit, kinds=None):
        if not session:
            return []
        rows = [
            e for e in self.events.values()
            if e.get("session") == session and self._older(e, ts, eid)
            and (not kinds or e["kind"] in kinds)
        ]
        rows.sort(key=lambda e: (e["ts"], e["id"]), reverse=True)
        return [dict(e) for e in rows[: max(0, int(limit))]]

    def unclosed_lessons(self, ts, eid, limit=2, scan=30):
        rows = [
            e for e in self.events.values()
            if e["kind"] == "教训" and self._older(e, ts, eid)
        ]
        rows.sort(key=lambda e: (e["ts"], e["id"]), reverse=True)
        out = []
        for ev in rows[:scan]:
            closed = any(
                x["ts"] > ev["ts"] and x["kind"] in ("结果", "变更")
                and (
                    (ev["project_id"] is not None and x["project_id"] == ev["project_id"])
                    or (ev["project_id"] is None and x.get("session") == ev.get("session"))
                )
                for x in self.events.values()
            )
            if closed:
                continue
            out.append(dict(ev))
            if len(out) >= limit:
                break
        return out

    def active_decisions(self, project_ids, ts, eid, limit=5):
        ids = set(int(p) for p in project_ids or ())
        dead = {e["dst"] for e in self.edges if e["rel"] in ("改变", "否定")}
        rows = [
            e for e in self.events.values()
            if e["kind"] == "决定" and self._older(e, ts, eid)
            and (set(event_project_ids(e)) & ids) and e["id"] not in dead
        ]
        rows.sort(key=lambda e: (e["ts"], e["id"]), reverse=True)
        return [dict(e) for e in rows[: max(0, int(limit))]]

    # --- writes
    def add_edge(self, src, dst, rel, conf, decided_by, cross=None, probs=None, backend=""):
        for edge in self.edges:
            if edge["src"] == src and edge["dst"] == dst and edge["rel"] == rel:
                return  # contract: duplicate ignored
        if cross is None:
            a = self.events.get(src, {}).get("project_id")
            b = self.events.get(dst, {}).get("project_id")
            cross = 1 if (a is not None and b is not None and a != b) else 0
        self.edges.append(
            {
                "src": src,
                "dst": dst,
                "rel": rel,
                "conf": float(conf),
                "decided_by": decided_by,
                "cross": int(cross),
                "probs": probs,
                "backend": backend,
            }
        )

    def add_pair_eval(self, src, dst, *, axis_probs=None, detail_probs=None,
                      axis_label=None, detail_label=None, ts=None):
        self.pair_evals.append(
            {
                "src": src,
                "dst": dst,
                "axis_probs": axis_probs,
                "detail_probs": detail_probs,
                "axis_label": axis_label,
                "detail_label": detail_label,
                "ts": ts,
            }
        )

    # --- helpers
    def rels(self):
        return [(e["src"], e["dst"], e["rel"]) for e in self.edges]


class FakeJev:
    def __init__(self, values=None, *, available=True, default=0.0, responder=None,
                 none_values=None):
        self._available = available
        self.values = dict(values or {})
        self.default = default
        self.responder = responder
        self.none_values = dict(none_values or {})
        self.calls: list[list[str]] = []
        self.states: list[str] = []

    def available(self):
        return self._available

    def decide(self, state, questions):
        keys = [k for k, _text in questions]
        self.calls.append(keys)
        self.states.append(state)
        return [float(self.values.get(key, self.default)) for key in keys]

    def decide_choice(self, state, questions):
        keys = [k for k, _text, _criteria in questions]
        index = len(self.calls)
        self.calls.append(keys)
        self.states.append(state)
        out = []
        for key, _text, criteria in questions:
            probs = {}
            for label in criteria:
                short = LABEL_KEY.get(label, label)
                if self.responder is not None:
                    value = self.responder(index, short, state)
                else:
                    value = self.values.get(short, self.default)
                probs[label] = float(value)
            none = float(self.none_values.get(key, 0.0))
            if "都不是" in criteria:
                # 4 标签问法：都不是 是**真标签**，服务端不再回 none_probability。
                probs["都不是"] = max(probs.get("都不是", 0.0), none)
                none = 0.0
                best = max(probs, key=probs.get)
                top = probs[best]
                abstain = best == "都不是" or top <= 0.0
                reported_none = 0.0
            else:
                best = max(probs, key=probs.get) if probs else None
                top = probs.get(best, 0.0) if best is not None else 0.0
                # 「都不是」赢了时真实服务返回 choice=null；这里用 none 概率模拟。
                abstain = top <= 0.0 or none > top
                reported_none = max(none, top) if abstain else none
            out.append(
                {
                    "choice": None if abstain else best,
                    "confidence": 0.0 if abstain else top,
                    "probabilities": probs,
                    "none": reported_none,
                }
            )
        return out


class ExplodingJev(FakeJev):
    def decide(self, state, questions):
        self.calls.append([k for k, _t in questions])
        raise RuntimeError("jev died")

    def decide_choice(self, state, questions):
        self.calls.append([k for k, _t, _c in questions])
        raise RuntimeError("jev died")


class NoneJev(FakeJev):
    def decide(self, state, questions):
        self.calls.append([k for k, _t in questions])
        return None

    def decide_choice(self, state, questions):
        self.calls.append([k for k, _t, _c in questions])
        return None


# --------------------------------------------------------------------------- #
# vectors
# --------------------------------------------------------------------------- #


def vec(*xs) -> bytes:
    return struct.pack("<%df" % len(xs), *[float(x) for x in xs])


def unit(i: int, dim: int = 8) -> bytes:
    xs = [0.0] * dim
    xs[i] = 1.0
    return vec(*xs)


def at_cos(cos: float, dim: int = 8) -> bytes:
    """A unit vector at cosine ``cos`` from ``unit(0)``."""
    cos = max(-1.0, min(1.0, float(cos)))
    xs = [0.0] * dim
    xs[0] = cos
    xs[1] = math.sqrt(max(0.0, 1.0 - cos * cos))
    return vec(*xs)


# --------------------------------------------------------------------------- #
# selection — Q1 (active heads by vector)
# --------------------------------------------------------------------------- #


def test_jev_unavailable_short_circuits():
    store = FakeStore([make_event(1, T, "旧", 1), make_event(2, T + 60, "新", 1)])
    jev = FakeJev(available=False)
    res = build_edges(store, jev, T - 1)
    check("unavailable: skipped", res["skipped"] == "jev-unavailable", repr(res))
    check("unavailable: no calls", jev.calls == [], repr(jev.calls))
    check("unavailable: no edges", store.edges == [], repr(store.edges))


def test_q1_asks_two_questions_and_writes_change():
    store = FakeStore(
        [make_event(1, T, "盘 256G", 1), make_event(2, T + 60, "盘 2T", 1)],
        vecs={1: unit(0), 2: unit(0)},
    )
    jev = FakeJev({"change": 0.9})
    res = build_edges(store, jev, T - 1)
    check("q1: one pair", res["pairs"] == 1, repr(res))
    check("q1: two questions in one call", jev.calls == [["axis", "detail"]], repr(jev.calls))
    check("q1: one edge", store.rels() == [(2, 1, "改变")], repr(store.rels()))
    probs = store.edges[0]["probs"] or {}
    check("q1: probs stored (4 entries)", len(probs) == 4 and "都不是" in probs, repr(probs))
    check("q1: probs keeps the raw share", abs(probs.get("改变", 0) - 0.9) < 1e-9, repr(probs))


def test_q1_heads_only():
    # 2 改变了 1 → 1 不再是 head；3 与 1 向量相同也不该跟 1 比
    store = FakeStore(
        [
            make_event(1, T, "盘 256G", 1),
            make_event(2, T + 10, "盘 2T", 1),
            make_event(3, T + 20, "又回到 256G", 1),
        ],
        vecs={1: unit(0), 2: unit(1), 3: unit(0)},
    )
    store.add_edge(2, 1, "改变", 0.9, "jev")
    jev = FakeJev({"change": 0.9})
    build_edges(store, jev, T + 15)
    asked = [(e["src"], e["dst"]) for e in store.edges if e["decided_by"] == "jev" and e["src"] == 3]
    check("heads: superseded event not asked", asked == [], repr(asked))
    check("heads: only the seeded edge exists", store.rels() == [(2, 1, "改变")], repr(store.rels()))


def test_q1_negate_and_repeat_kill_head():
    for rel in ("否定", "重复"):
        store = FakeStore(
            [make_event(1, T, "旧", 1), make_event(2, T + 10, "评", 1),
             make_event(3, T + 20, "新", 1)],
            vecs={1: unit(0), 2: unit(1), 3: unit(0)},
        )
        store.add_edge(2, 1, rel, 0.9, "jev")
        jev = FakeJev({"change": 0.9})
        build_edges(store, jev, T + 15)
        asked = [(e["src"], e["dst"]) for e in store.edges if e["decided_by"] == "jev" and e["src"] == 3]
        check("%s: dst is not a head" % rel, asked == [], repr(asked))


def test_q1_cosine_floor():
    for cos, expected in ((0.30, 0), (0.40, 1)):
        store = FakeStore(
            [make_event(1, T, "旧", 1), make_event(2, T + 60, "新", 1)],
            vecs={1: at_cos(cos), 2: unit(0)},
        )
        jev = FakeJev({"change": 0.9})
        res = build_edges(store, jev, T - 1)
        check("cos %.2f -> %d pairs" % (cos, expected), res["pairs"] == expected, repr(res))


def test_q1_top10_cap():
    events = [make_event(1, T, "新", 1)]
    vecs = {1: unit(0)}
    for i in range(12):
        eid = 10 + i
        events.append(make_event(eid, T - 100 + i, "旧%d" % i, 1))
        vecs[eid] = unit(0)
    store = FakeStore(events, vecs=vecs)
    jev = FakeJev({"change": 0.9})
    res = build_edges(store, jev, T - 1)
    check("top10: at most ten pairs", res["pairs"] == 10, repr(res))


# --------------------------------------------------------------------------- #
# selection — tier 2 bridges
# --------------------------------------------------------------------------- #


def test_tier2_session_heads():
    store = FakeStore(
        [make_event(1, T, "旧事", 1, session="s1"),
         make_event(2, T + 60, "新事", 1, session="s1")],
        vecs={1: unit(0), 2: unit(1)},  # 正交：Q1 不会碰它
    )
    jev = FakeJev({"change": 0.9})
    res = build_edges(store, jev, T - 1)
    check("session: head asked despite cos 0", res["pairs"] == 1, repr(res))
    check("session: edge written", store.rels() == [(2, 1, "改变")], repr(store.rels()))


def test_tier2_artifact_bridge():
    store = FakeStore(
        [make_event(1, T, "旧", 2, art_id=77), make_event(2, T + 60, "新", 1, art_id=77)],
        vecs={1: unit(0), 2: unit(1)},
    )
    jev = FakeJev({"change": 0.9})
    res = build_edges(store, jev, T - 1)
    check("artifact: bridged pair asked", res["pairs"] == 1, repr(res))
    check("artifact: cross edge", store.edges[0]["cross"] == 1, repr(store.edges))


def test_tier2_art_path_bridge():
    """同一份文件改两次：内容不同 → 两个 art_id、两个 sha，只有路径相同。"""
    path = "/home/u/.config/app.yaml"
    store = FakeStore(
        [make_event(1, T, "旧配置", 2, art_id=11, art_path=path),
         make_event(2, T + 60, "新配置", 1, art_id=12, art_path=path)],
        vecs={1: unit(0), 2: unit(1)},
        artifacts={11: {"id": 11, "sha": "aaa", "text": "a: 1"},
                   12: {"id": 12, "sha": "bbb", "text": "a: 2"}},
    )
    jev = FakeJev({"change": 0.9})
    res = build_edges(store, jev, T - 1)
    check("path: bridged pair asked", res["pairs"] == 1, repr(res))
    check("path: edge written", store.rels() == [(2, 1, "改变")], repr(store.rels()))


def test_tier2_art_path_does_not_cross_files():
    store = FakeStore(
        [make_event(1, T, "甲文件", 2, art_id=11, art_path="/x/a.yaml"),
         make_event(2, T + 60, "乙文件", 1, art_id=12, art_path="/x/b.yaml")],
        vecs={1: unit(0), 2: unit(1)},
        artifacts={11: {"id": 11, "sha": "aaa"}, 12: {"id": 12, "sha": "bbb"}},
    )
    jev = FakeJev({"change": 0.9})
    res = build_edges(store, jev, T - 1)
    check("path: different files never bridge", res["pairs"] == 0, repr(res))


# --------------------------------------------------------------------------- #
# selection — tier 3
# --------------------------------------------------------------------------- #


def test_tier3_adds_cross_project_beyond_top10():
    events = [make_event(1, T, "新值", 1)]
    vecs = {1: unit(0)}
    for i in range(10):  # 把 top-10 占满（同项目、cos 1.0）
        eid = 10 + i
        events.append(make_event(eid, T - 100 + i, "同项目 %d" % i, 1))
        vecs[eid] = unit(0)
    events.append(make_event(30, T - 50, "别的项目改了值", 2, kind="变更"))
    vecs[30] = at_cos(0.8)
    events.append(make_event(31, T - 40, "别的项目一条结果", 2, kind="结果"))
    vecs[31] = at_cos(0.75)
    store = FakeStore(events, vecs=vecs)
    jev = FakeJev({"change": 0.9})
    res = build_edges(store, jev, T - 1)
    pairs = [(e["src"], e["dst"]) for e in store.edges if e["decided_by"] == "jev"]
    check("tier3: 10 + 1 cross-project pair", res["pairs"] == 11, repr(res))
    check("tier3: cross-project 变更 asked", (1, 30) in pairs, repr(pairs))
    check("tier3: 结果 not pulled in", (1, 31) not in pairs, repr(pairs))


def test_tier3_cosine_floor():
    events = [make_event(1, T, "新值", 1)]
    vecs = {1: unit(0)}
    for i in range(10):
        eid = 10 + i
        events.append(make_event(eid, T - 100 + i, "同项目 %d" % i, 1))
        vecs[eid] = unit(0)
    events.append(make_event(30, T - 50, "别项目 0.6", 2, kind="变更"))
    vecs[30] = at_cos(0.6)
    store = FakeStore(events, vecs=vecs)
    jev = FakeJev({"change": 0.9})
    res = build_edges(store, jev, T - 1)
    pairs = [(e["src"], e["dst"]) for e in store.edges if e["decided_by"] == "jev"]
    check("tier3: cos 0.6 rejected", (1, 30) not in pairs, repr(pairs))
    check("tier3: only the ten heads", res["pairs"] == 10, repr(res))


# --------------------------------------------------------------------------- #
# selection — Q2 sets
# --------------------------------------------------------------------------- #


def test_q2_session_recent_includes_non_heads():
    store = FakeStore(
        [make_event(1, T, "旧", 1, session="s1"),
         make_event(2, T + 10, "否掉它", 1, session="s1"),
         make_event(3, T + 20, "新", 1, session="s1")],
        vecs={1: unit(0), 2: unit(1), 3: unit(2)},
    )
    store.add_edge(2, 1, "否定", 0.9, "jev")
    jev = FakeJev({"change": 0.9})
    build_edges(store, jev, T + 15)
    asked = [(e["src"], e["dst"]) for e in store.edges if e["decided_by"] == "jev"]
    check("q2: superseded session event still asked", (3, 1) in asked, repr(asked))
    check("q2: recent head asked too", (3, 2) in asked, repr(asked))


def test_q2_unclosed_lessons_only():
    store = FakeStore(
        [make_event(1, T, "教训A（后来有结果）", 1, kind="教训"),
         make_event(2, T + 10, "结果", 1, kind="结果"),
         make_event(3, T + 20, "教训B（没闭环）", 1, kind="教训"),
         make_event(4, T + 30, "教训C（没闭环）", 1, kind="教训"),
         make_event(5, T + 40, "新事件", 2)],
        vecs={1: unit(0), 2: unit(1), 3: unit(2), 4: unit(3), 5: at_cos(0.1)},
    )
    jev = FakeJev({"change": 0.9})
    build_edges(store, jev, T + 35)
    asked = [(e["src"], e["dst"]) for e in store.edges if e["decided_by"] == "jev"]
    check("q2: open lesson C asked", (5, 4) in asked, repr(asked))
    check("q2: open lesson B asked", (5, 3) in asked, repr(asked))
    check("q2: closed lesson A skipped", (5, 1) not in asked, repr(asked))


def test_q2_decision_skeleton():
    events = [make_event(1, T, "决定1", 1, kind="决定")]
    for i in range(2, 8):
        events.append(make_event(i, T + i, "决定%d" % i, 1, kind="决定"))
    events.append(make_event(20, T + 30, "新事件", 1))
    vecs = {20: unit(0)}
    for ev in events:  # 与 Q1 正交，只让 Q2 的骨架把它带进来
        vecs.setdefault(ev["id"], unit(1))
    store = FakeStore(events, vecs=vecs)
    store.add_edge(8, 2, "改变", 0.9, "jev")  # 决定2 被取代
    jev = FakeJev({"change": 0.9})
    build_edges(store, jev, T + 25)
    asked = [(e["src"], e["dst"]) for e in store.edges
             if e["decided_by"] == "jev" and e["src"] == 20]
    check("q2: latest five decisions asked", len(asked) == 5, repr(asked))
    check("q2: superseded decision skipped", (20, 2) not in asked, repr(asked))
    check("q2: newest decision asked", (20, 7) in asked, repr(asked))


# --------------------------------------------------------------------------- #
# margin
# --------------------------------------------------------------------------- #


def test_margin_boundary():
    cases = [
        ({"change": 0.55, "negate": 0.40}, 1, "exactly 0.15 passes"),
        ({"change": 0.549, "negate": 0.40}, 0, "0.149 fails"),
        ({"change": 0.42, "negate": 0.38}, 0, "0.04 fails"),
    ]
    for values, expected, label in cases:
        store = FakeStore(
            [make_event(1, T, "旧", 1), make_event(2, T + 60, "新", 1)],
            vecs={1: unit(0), 2: unit(0)},
        )
        jev = FakeJev(values)
        res = build_edges(store, jev, T - 1)
        check("margin: %s -> %d edges" % (label, expected), res["edges"] == expected, repr(res))


def test_margin_float_boundary_and_ties():
    labels = nightly_mod._AXIS_RELS
    def answer(change, negate, none=0.0):
        return {"probabilities": {"重复": 0.0, "改变": change, "否定": negate}, "none": none}
    exact = nightly_mod._accepted(answer(0.6, 0.45), labels, 0.15)
    check("margin: floating equal boundary passes", exact is not None, repr(exact))
    check("margin: meaningfully below boundary fails",
          nightly_mod._accepted(answer(0.449999, 0.30), labels, 0.15) is None)
    check("margin: real tie rejected at zero margin",
          nightly_mod._accepted(answer(0.5, 0.5), labels, 0.0) is None)
    check("margin: none tie rejected at zero margin",
          nightly_mod._accepted(answer(0.5, 0.0, 0.5), labels, 0.0) is None)


def test_margin_none_wins():
    store = FakeStore(
        [make_event(1, T, "旧", 1), make_event(2, T + 60, "新", 1)],
        vecs={1: unit(0), 2: unit(0)},
    )
    jev = FakeJev({"change": 0.42}, none_values={"axis": 0.45})
    res = build_edges(store, jev, T - 1)
    check("none: 0.45 beats 0.42 -> no edge", res["edges"] == 0, repr(res))


def test_every_asked_pair_is_archived():
    """灰线的数据源：问过的对都留一份两问分布，不管最后连不连边。"""
    store = FakeStore(
        [make_event(1, T, "旧", 1), make_event(2, T + 60, "新", 1)],
        vecs={1: unit(0), 2: unit(0)},
    )
    jev = FakeJev({"change": 0.42}, none_values={"axis": 0.45})
    build_edges(store, jev, T - 1)

    check("archive: no edge but one pair", not store.edges and len(store.pair_evals) == 1,
          repr(store.pair_evals))
    row = store.pair_evals[0]
    check("archive: axis distribution keeps 都不是",
          set(row["axis_probs"]) == {"重复", "改变", "否定", "都不是"}, repr(row))
    check("archive: detail distribution asked too",
          set(row["detail_probs"]) == {"因为", "细化", "都不是"}, repr(row))
    check("archive: labels stay null when none wins", row["axis_label"] is None, repr(row))


def test_repeat_suppresses_detail():
    store = FakeStore(
        [make_event(1, T, "旧", 1), make_event(2, T + 60, "同一句", 1)],
        vecs={1: unit(0), 2: unit(0)},
    )
    jev = FakeJev({"dup": 0.9, "refine": 0.9})
    build_edges(store, jev, T - 1)
    check("repeat: only one edge", store.rels() == [(2, 1, "重复")], repr(store.rels()))


def test_two_axes_two_edges():
    store = FakeStore(
        [make_event(1, T, "旧", 1), make_event(2, T + 60, "新", 1)],
        vecs={1: unit(0), 2: unit(0)},
    )
    jev = FakeJev({"change": 0.8, "because": 0.7})
    build_edges(store, jev, T - 1)
    check("axes: two edges",
          sorted(store.rels()) == sorted([(2, 1, "改变"), (2, 1, "因为")]), repr(store.rels()))
    detail_probs = [e["probs"] for e in store.edges if e["rel"] == "因为"][0] or {}
    check("axes: detail probs (3 entries)", len(detail_probs) == 3 and "都不是" in detail_probs,
          repr(detail_probs))


# --------------------------------------------------------------------------- #
# direction / dedupe / replay
# --------------------------------------------------------------------------- #


def test_direction_only_older():
    store = FakeStore(
        [make_event(1, T, "旧", 1), make_event(2, T + 60, "新", 1)],
        vecs={1: unit(0), 2: unit(0)},
    )
    jev = FakeJev({"change": 0.9})
    build_edges(store, jev, T - 1)
    check("direction: src is the later event", store.edges[0]["src"] == 2, repr(store.edges))
    check("direction: dst is the earlier event", store.edges[0]["dst"] == 1, repr(store.edges))


def test_pair_asked_once_across_sets():
    store = FakeStore(
        [make_event(1, T, "旧", 1, session="s1"), make_event(2, T + 60, "新", 1, session="s1")],
        vecs={1: unit(0), 2: unit(0)},
    )
    jev = FakeJev({"change": 0.9})
    res = build_edges(store, jev, T - 1)
    check("dedupe: one request", len(jev.calls) == 1, repr(jev.calls))
    check("dedupe: one pair", res["pairs"] == 1, repr(res))


def test_replay_evolves_heads():
    # 2 否掉 1；3 与新事件向量相同，只该跟仍然生效的 2 比
    store = FakeStore(
        [make_event(1, T, "旧", 1), make_event(2, T + 10, "否", 1),
         make_event(3, T + 20, "新", 1)],
        vecs={1: unit(0), 2: unit(0), 3: unit(0)},
    )

    def responder(index, short, state):
        if index == 0:  # 2 vs 1
            return 0.9 if short == "negate" else 0.0
        return 0.9 if short == "change" else 0.0

    jev = FakeJev(responder=responder)
    res = build_edges(store, jev, T - 1)
    asked = [(e["src"], e["dst"]) for e in store.edges if e["decided_by"] == "jev"]
    check("replay: 2 negates 1", (2, 1, "否定") in store.rels(), repr(store.rels()))
    check("replay: 3 pairs with 2 only", (3, 2) in asked and (3, 1) not in asked, repr(asked))
    check("replay: two pairs total", res["pairs"] == 2, repr(res))


def test_no_new_events():
    store = FakeStore([make_event(1, T, "旧", 1)])
    jev = FakeJev({"change": 0.9})
    res = build_edges(store, jev, T + 10)
    check("no new: skipped", res["skipped"] == "no-new-events", repr(res))


def test_decide_none_is_tolerated():
    store = FakeStore(
        [make_event(1, T, "旧", 1), make_event(2, T + 60, "新", 1)],
        vecs={1: unit(0), 2: unit(0)},
    )
    res = build_edges(store, NoneJev(), T - 1)
    check("none: one failed pair prevents cursor advancement", res["pairs"] == 1 and res["skipped"] == "jev-error", repr(res))
    check("none: no edge", store.edges == [], repr(store.edges))


def test_jev_errors_abort_after_three():
    events = [make_event(1, T, "新", 1)]
    vecs = {1: unit(0)}
    for i in range(2, 7):
        events.append(make_event(i, T - 10 * i, "旧%d" % i, 1))
        vecs[i] = unit(0)
    store = FakeStore(events, vecs=vecs)
    res = build_edges(store, ExplodingJev(), T - 1)
    check("abort: three failures then stop", res["pairs"] == 3, repr(res))
    check("abort: skipped jev-error", res["skipped"] == "jev-error", repr(res))
    check("abort: no edges", store.edges == [], repr(store.edges))


def test_real_store_rerun_preserves_archive_and_deleted_edge():
    from eventmem_core.store import Store
    store = Store(":memory:")
    try:
        old = store.add_event("变更", "old", ts=T, session="s")
        new = store.add_event("变更", "new", ts=T + 60, session="s")
        first = FakeJev({"change": 0.9, "because": 0.8})
        build_edges(store, first, T - 1)
        archive = tuple(store._db.execute("SELECT * FROM pair_evals").fetchone())
        store.delete_edge(new, old, "改变")
        second = FakeJev({"dup": 0.9, "refine": 0.9})
        ticks = []
        result = build_edges(store, second, T - 1, on_progress=ticks.append)
        check("rerun: no new request", not second.calls and result["pairs"] == 0, repr(result))
        check("rerun: no progress for skipped pair", not ticks, repr(ticks))
        check("rerun: archive unchanged", tuple(store._db.execute("SELECT * FROM pair_evals").fetchone()) == archive)
        check("rerun: no resurrection or contradiction", [r[0] for r in store._db.execute("SELECT rel FROM edges")] == ["因为"])
    finally:
        store.close()


def test_manual_edge_and_malformed_archive_are_protected():
    from eventmem_core.store import Store
    store = Store(":memory:")
    try:
        old = store.add_event("变更", "old", ts=T, session="s")
        new = store.add_event("变更", "new", ts=T + 60, session="s")
        store.set_edge(new, old, "改变")
        before = tuple(store._db.execute("SELECT * FROM edges").fetchone())
        jev = FakeJev({"dup": 0.9})
        build_edges(store, jev, T - 1)
        check("manual edge: no evaluation", not jev.calls, repr(jev.calls))
        check("manual edge: unchanged", tuple(store._db.execute("SELECT * FROM edges").fetchone()) == before)
        check("manual edge: no new edge", store._db.execute("SELECT COUNT(*) FROM edges").fetchone()[0] == 1)
        store.add_pair_eval(new, old, axis_probs=None, detail_probs=None)
        jev2 = FakeJev({"dup": 0.9})
        build_edges(store, jev2, T - 1)
        check("incomplete with existing edge: preserved", not jev2.calls)
    finally:
        store.close()


def test_partial_model_answer_is_retried_without_partial_writes():
    from eventmem_core.store import Store
    store = Store(":memory:")
    try:
        old = store.add_event("变更", "old", ts=T, session="s")
        new = store.add_event("变更", "new", ts=T + 60, session="s")
        class Partial(FakeJev):
            def decide_choice(self, state, questions):
                answers = super().decide_choice(state, questions)
                return [answers[0], None]
        build_edges(store, Partial({"change": 0.9}), T - 1)
        check("partial: no archived result", store._db.execute("SELECT COUNT(*) FROM pair_evals").fetchone()[0] == 0)
        check("partial: no edge", store._db.execute("SELECT COUNT(*) FROM edges").fetchone()[0] == 0)
        retry = FakeJev({"change": 0.9})
        build_edges(store, retry, T - 1)
        check("partial: next pass retries", len(retry.calls) == 1, repr(retry.calls))
        check("partial: retry produces edge", store._db.execute("SELECT rel FROM edges").fetchone()[0] == "改变")
    finally:
        store.close()


def test_concurrent_archive_winner_is_not_overwritten():
    from eventmem_core.store import Store
    store = Store(":memory:")
    try:
        old = store.add_event("变更", "old", ts=T, session="s")
        new = store.add_event("变更", "new", ts=T + 60, session="s")
        class Racing(FakeJev):
            def decide_choice(self, state, questions):
                answers = super().decide_choice(state, questions)
                store.add_pair_eval(new, old, axis_probs={"other": 1}, detail_probs={"other": 1})
                store.set_edge(new, old, "改变")
                return answers
        build_edges(store, Racing({"dup": 0.9}), T - 1)
        row = store._db.execute("SELECT axis_probs FROM pair_evals").fetchone()[0]
        check("race: winner archive preserved", "other" in row, row)
        check("race: no conflicting edge", [r[0] for r in store._db.execute("SELECT rel FROM edges")] == ["改变"])
    finally:
        store.close()


def test_concurrent_event_removal_does_not_create_pair():
    from eventmem_core.store import Store
    store = Store(":memory:")
    try:
        old = store.add_event("变更", "old", ts=T, session="s")
        new = store.add_event("变更", "new", ts=T + 60, session="s")
        class Forgetting(FakeJev):
            def decide_choice(self, state, questions):
                result = super().decide_choice(state, questions)
                store._db.execute("DELETE FROM events WHERE id=?", (old,))
                store._db.commit()
                return result
        result = build_edges(store, Forgetting({"change": 0.9}), T - 1)
        check("forgotten: no pair archive", store._db.execute("SELECT COUNT(*) FROM pair_evals").fetchone()[0] == 0)
        check("forgotten: no dangling edge", store._db.execute("SELECT COUNT(*) FROM edges").fetchone()[0] == 0)
        check("forgotten: cursor not advanced", result["skipped"] == "jev-error", repr(result))
    finally:
        store.close()


def test_concurrent_event_edit_does_not_commit_stale_decision():
    from eventmem_core.store import Store
    store = Store(":memory:")
    try:
        old = store.add_event("变更", "old", ts=T, session="s")
        store.add_event("变更", "new", ts=T + 60, session="s")
        class Editing(FakeJev):
            def decide_choice(self, state, questions):
                answers = super().decide_choice(state, questions)
                store.update_event(old, text="changed after request")
                return answers
        result = build_edges(store, Editing({"change": 0.9}), T - 1)
        check("edited: no stale archive", store._db.execute("SELECT COUNT(*) FROM pair_evals").fetchone()[0] == 0)
        check("edited: no stale edge", store._db.execute("SELECT COUNT(*) FROM edges").fetchone()[0] == 0)
        check("edited: retryable", result["skipped"] == "jev-error", repr(result))
    finally:
        store.close()


def test_sqlite_write_failure_rolls_back_pair_and_edges():
    from eventmem_core.store import Store
    store = Store(":memory:")
    try:
        store.add_event("变更", "old", ts=T, session="s")
        store.add_event("变更", "new", ts=T + 60, session="s")
        store._db.execute("CREATE TRIGGER fail_edge BEFORE INSERT ON edges BEGIN SELECT RAISE(ABORT, 'test failure'); END")
        store._db.commit()
        result = build_edges(store, FakeJev({"change": 0.9}), T - 1)
        check("write failure: no partial archive", store._db.execute("SELECT COUNT(*) FROM pair_evals").fetchone()[0] == 0)
        check("write failure: no partial edges", store._db.execute("SELECT COUNT(*) FROM edges").fetchone()[0] == 0)
        check("write failure: cursor retained", result["skipped"] == "jev-error", repr(result))
    finally:
        store.close()


def test_rerun_is_idempotent():
    store = FakeStore(
        [make_event(1, T, "旧", 1), make_event(2, T + 60, "新", 1)],
        vecs={1: unit(0), 2: unit(0)},
    )
    jev = FakeJev({"change": 0.9})
    build_edges(store, jev, T - 10)
    build_edges(store, jev, T - 10)
    check("rerun: store keeps one edge", len(store.edges) == 1, repr(store.rels()))


# --------------------------------------------------------------------------- #
# jev client (no sockets: _post is monkeypatched)
# --------------------------------------------------------------------------- #


def test_jev_default_is_noop():
    client = jev_mod.JevClient()
    check("jev default: unavailable", client.available() is False)
    check("jev default: decide None", client.decide("state", [("q", "问题")]) is None)

    client2 = jev_mod.JevClient(base_url="   ")
    check("jev blank url: unavailable", client2.available() is False)


def test_jev_payload_and_parsing():
    client = jev_mod.JevClient(base_url="http://127.0.0.1:9/", model="jev-style", timeout=1.5)
    captured = {}

    def fake_post(payload):
        captured.update(payload)
        return {"answers": {"a": {"noul": 0.8}, "b": {"probability": 0.25}, "c": 0.5}}

    client._post = fake_post
    out = client.decide("前一条：甲\n后一条：乙", [("a", "问题一"), ("b", "问题二"), ("c", "问题三")])

    check("jev payload: model", captured.get("model") == "jev-style", repr(captured.get("model")))
    check("jev payload: state", captured.get("state", "").startswith("前一条") is True,
          repr(captured.get("state")))
    qs = captured.get("questions", {})
    check("jev payload: keys", sorted(qs) == ["a", "b", "c"], repr(qs))
    check("jev payload: type noul", all(v.get("type") == "noul" for v in qs.values()), repr(qs))
    check("jev payload: instructions", qs.get("a", {}).get("instructions") == "问题一", repr(qs.get("a")))
    check("jev payload: criteria", "true" in qs.get("a", {}).get("criteria", {}), repr(qs.get("a")))
    # Instant 模型一次出结果，服务端会拒绝 think_mode=auto/always（422）：默认一个控制字段都不发。
    check("jev payload: no think controls",
          all(k not in captured for k in ("think_mode", "gate", "think_budget")),
          repr({k: captured.get(k) for k in ("think_mode", "gate", "think_budget")}))
    check("jev parse: noul/probability/bare", out == [0.8, 0.25, 0.5], repr(out))

    # explicit controls: single read-out and a tight budget are both sent when asked for
    bare = jev_mod.JevClient(base_url="http://127.0.0.1:9/", think_mode="never", think_budget=None)
    seen = {}
    bare._post = lambda p: seen.update(p) or {"answers": {"a": {"noul": 0.5}}}
    bare.decide("x", [("a", "q")])
    check("jev payload: never mode", seen.get("think_mode") == "never", repr(seen.get("think_mode")))
    check("jev payload: budget omitted", "think_budget" not in seen, repr(seen))

    tight = jev_mod.JevClient(base_url="http://127.0.0.1:9/", think_budget=512)
    seen2 = {}
    tight._post = lambda p: seen2.update(p) or {"answers": {"a": {"noul": 0.5}}}
    tight.decide("x", [("a", "q")])
    check("jev payload: explicit budget", seen2.get("think_budget") == 512, repr(seen2.get("think_budget")))

    # two-question design: one choice call carries the axis and the detail question
    captured2 = {}
    choice = jev_mod.JevClient(base_url="http://127.0.0.1:9/")
    choice._post = lambda p: captured2.update(p) or {
        "answers": {
            "axis": {"choice": "改变", "confidence": 0.77,
                     "probabilities": {"重复": 0.01, "改变": 0.78, "否定": 0.21},
                     "none_probability": 0.017},
            "detail": {"choice": None, "confidence": 0.03,
                       "probabilities": {"因为": 0.03, "细化": 0.02},
                       "none_probability": 0.95},
        }
    }
    got = choice.decide_choice(
        "前一条：甲\n后一条：乙",
        [("axis", "关系？", {"重复": "甲", "改变": "乙", "否定": "丙"}),
         ("detail", "补充？", {"因为": "甲", "细化": "乙"})],
    )
    qs2 = captured2.get("questions", {})
    check("choice payload: keys", sorted(qs2) == ["axis", "detail"], repr(qs2))
    check("choice payload: type", qs2.get("axis", {}).get("type") == "choice", repr(qs2.get("axis")))
    check("choice payload: allow_none", qs2.get("axis", {}).get("allow_none") is True,
          repr(qs2.get("axis")))
    check("choice payload: criteria",
          qs2.get("axis", {}).get("criteria") == {"重复": "甲", "改变": "乙", "否定": "丙"},
          repr(qs2.get("axis")))
    check("choice payload: no think controls",
          all(k not in captured2 for k in ("think_mode", "gate", "think_budget")),
          repr({k: captured2.get(k) for k in ("think_mode", "gate", "think_budget")}))
    check("choice parse: chosen + probabilities",
          got and got[0]["choice"] == "改变" and abs(got[0]["confidence"] - 0.77) < 1e-9
          and abs(got[0]["none"] - 0.017) < 1e-9 and got[0]["probabilities"]["否定"] == 0.21, repr(got))
    check("choice parse: null choice", got and got[1] and got[1]["choice"] is None
          and abs(got[1]["none"] - 0.95) < 1e-9, repr(got))


def test_jev_choice_parsing():
    def one(payload):
        c = jev_mod.JevClient(base_url="http://127.0.0.1:9")
        c._post = lambda _p: {"answers": {"a": payload}}
        return c.decide_choice("s", [("a", "q", {"change": "x", "negate": "y"})])

    # The protocol requires a complete, normalized distribution.
    valid = {"choice": "change", "probabilities": {"change": 0.66, "negate": 0.24},
             "none_probability": 0.1}
    answer = one(valid)
    check("choice parse: confidence from probabilities",
          bool(answer and answer[0] and answer[0]["confidence"] == 0.66), repr(answer))
    assert answer and answer[0] and answer[0]["confidence"] == 0.66
    check("choice parse: unknown label -> None",
          one({"choice": "maybe", "confidence": 0.9}) == [None],
          repr(one({"choice": "maybe", "confidence": 0.9})))
    check("choice parse: bad confidence -> None",
          one({**valid, "confidence": "nope"}) == [None],
          repr(one({**valid, "confidence": "nope"})))
    check("choice parse: missing choice -> None",
          one({"confidence": 0.9}) == [None], repr(one({"confidence": 0.9})))

    c = jev_mod.JevClient(base_url="http://127.0.0.1:9")
    c._post = lambda _p: (_ for _ in ()).throw(TimeoutError("boom"))
    check("choice exception -> None", c.decide_choice("s", [("a", "q", {"change": "x"})]) is None)


def test_jev_malformed_responses():
    def client_with(payload):
        c = jev_mod.JevClient(base_url="http://127.0.0.1:9")
        c._post = lambda _p: payload
        return c

    cases = {
        "no answers": ({"result": {}}, [("a", "q")]),
        "missing key": ({"answers": {"a": {"noul": 0.5}}}, [("a", "q"), ("b", "q2")]),
        "out of range": ({"answers": {"a": {"noul": 2.0}}}, [("a", "q")]),
        "junk value": ({"answers": {"a": {"noul": "nope"}}}, [("a", "q")]),
        "not a dict": (["nope"], [("a", "q")]),
    }
    for label, (payload, questions) in cases.items():
        out = client_with(payload).decide("s", questions)
        check("jev malformed (%s) -> None" % label, out is None, repr(out))

    c = jev_mod.JevClient(base_url="http://127.0.0.1:9")
    c._post = lambda _p: (_ for _ in ()).throw(TimeoutError("boom"))
    check("jev exception -> None", c.decide("s", [("a", "q")]) is None)


def test_jev_probability_helper():
    prob = jev_mod._probability
    check("probability: noul", prob({"noul": 0.7}) == 0.7)
    check("probability: probability", prob({"probability": 0.1}) == 0.1)
    check("probability: bool", prob(True) == 1.0 and prob(False) == 0.0)
    check("probability: bare float", prob(0.42) == 0.42)
    check("probability: range reject", prob({"noul": -0.5}) is None)
    check("probability: empty", prob({}) is None and prob(None) is None)


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #

# --------------------------------------------------------------------------- #
# progress + graceful stop (the console's live counter and its two buttons)
# --------------------------------------------------------------------------- #

def _three_events():
    return FakeStore(
        [make_event(1, T, "盘 256G", 1), make_event(2, T + 60, "盘 2T", 1),
         make_event(3, T + 120, "再买一块", 1)],
        vecs={1: unit(0), 2: unit(0), 3: unit(0)},
    )


def test_progress_hook_fires_once_per_answered_pair():
    """The console's +1 comes from here, after the pair is decided — not before."""
    store = _three_events()
    jev = FakeJev({"change": 0.9})
    ticks: list[dict] = []
    res = build_edges(store, jev, T - 1, on_progress=ticks.append)
    check("progress: one tick per pair", len(ticks) == res["pairs"], f"{len(ticks)} vs {res['pairs']}")
    check("progress: the counter climbs", [t["pairs"] for t in ticks] == list(range(1, len(ticks) + 1)),
          repr([t["pairs"] for t in ticks]))
    check("progress: edges are counted", ticks[-1]["edges"] == res["edges"], repr(ticks[-1]))


def test_progress_reports_the_backend_in_use():
    class Named(FakeJev):
        active_name = "win-autothink"

    store = _three_events()
    ticks: list[dict] = []
    build_edges(store, Named({"change": 0.9}), T - 1, on_progress=ticks.append)
    check("progress: backend named", ticks and ticks[-1]["backend"] == "win-autothink", repr(ticks[-1:]))


def test_the_plan_is_published_before_the_first_pair():
    """概览那块「待判」倒计时的分母：pass 一开始只读算一遍，不调模型、不写库。

    同一张图不变时它必须**正好**等于这一轮问的对数；写边会退休链头，真实值只会更少，
    所以面板上标的是「预计」。这里用一个永远答「都不是」的模型把图冻住来做等号。
    """
    store = _three_events()
    ticks: list[dict] = []
    jev = FakeJev(default=0.0, none_values={"axis": 0.97, "detail": 0.97})
    res = build_edges(store, jev, T - 1, on_progress=ticks.append, plan=True)
    head = next((tick for tick in ticks if tick.get("pairs_planned") is not None), {})
    check("plan: 计划在问第一对之前就发出", head.get("pairs") == 0 and head.get("pairs_planned") is not None,
          repr(ticks[:2]))
    check("plan: 报这一轮要走几个事件", ticks and ticks[0].get("events_total") == 3, repr(ticks[:1]))
    check("plan: 与真正问掉的对数相等（图没变）", head.get("pairs_planned") == res["pairs"],
          f"{head.get('pairs_planned')} vs {res['pairs']}")
    check("plan: 这一轮没写边", res["edges"] == 0, repr(res))
    check("progress: 最后一条带走了事件位置", ticks[-1].get("event_index") == 3, repr(ticks[-1]))


def test_a_broken_progress_hook_costs_nothing():
    store = _three_events()

    def boom(_state):
        raise RuntimeError("the UI went away")

    res = build_edges(store, FakeJev({"change": 0.9}), T - 1, on_progress=boom)
    check("broken hook: the pass still runs", res["pairs"] >= 1 and res["skipped"] is None, repr(res))


def test_a_stop_before_the_first_pair_asks_nothing():
    store = _three_events()
    jev = FakeJev({"change": 0.9})
    res = build_edges(store, jev, T - 1, should_stop=lambda: True)
    check("stop: reported as stopped", res["skipped"] == "stopped", repr(res))
    check("stop: flagged", res.get("stopped") is True, repr(res))
    check("stop: no request was made", jev.calls == [], repr(jev.calls))


def test_a_stop_after_one_pair_keeps_that_pair():
    """Graceful by construction: the pair in flight lands, the rest waits for the next pass."""
    store = _three_events()
    asked = {"n": 0}

    def should_stop():
        asked["n"] += 1
        return asked["n"] > 1

    res = build_edges(store, FakeJev({"change": 0.9}), T - 1, should_stop=should_stop)
    check("stop: one pair done", res["pairs"] == 1, repr(res))
    check("stop: then stopped", res["skipped"] == "stopped", repr(res))
    check("stop: the pair was kept", len(store.edges) >= 1, repr(store.edges))


def test_v071_high3_nan_vectors_do_not_score_one():
    import math
    assert nightly_mod._decode_vec([math.nan, 1.0, 0.0]) is None
    assert nightly_mod._decode_vec([math.inf, 1.0, 0.0]) is None
    assert nightly_mod._cos((math.nan, 1.0), (1.0, 0.0)) == 0.0
    assert nightly_mod._cos((math.inf, 1.0), (1.0, 0.0)) == 0.0


def test_v071_describe_includes_user_cue() -> None:
    desc = nightly_mod._describe({
        "ts": T,
        "project": "eventmem",
        "kind": "结果",
        "user_cue": "  精准更新 README  ",
        "text": "同步完成",
    })
    check("with user_cue", "结果 问：精准更新 README｜同步完成" in desc, repr(desc))
    desc_empty = nightly_mod._describe({
        "ts": T,
        "project": "eventmem",
        "kind": "结果",
        "user_cue": "   ",
        "text": "同步完成",
    })
    check("blank user_cue omitted", "结果：同步完成" in desc_empty and "问：" not in desc_empty, repr(desc_empty))
    desc_missing = nightly_mod._describe({
        "ts": T,
        "project": "eventmem",
        "kind": "结果",
        "text": "同步完成",
    })
    check("missing user_cue omitted", "结果：同步完成" in desc_missing and "问：" not in desc_missing, repr(desc_missing))



def test_superseded_supplement_rules_and_cap() -> None:
    """Partial 改变/否定 events are recovered up to superseded_top_k=3; 重复 and cos>=0.90 stay out."""
    import math
    import struct
    from eventmem_core.store import Store

    def pack(vec):
        return struct.pack(f"<{len(vec)}f", *vec)

    def vec2(cos_val):
        sin_val = math.sqrt(max(0.0, 1.0 - cos_val * cos_val))
        return (cos_val, sin_val, 0.0, 0.0)

    def vec_axis(i):
        v = [0.0, 0.0, 0.0, 0.0]
        v[i] = 1.0
        return tuple(v)

    with Store(":memory:") as store:
        store.add_project("p")
        base_ts = T
        # Qualifying superseded events (incoming 否定/改变 with cos(killer, old) < 0.90)
        # Rank their cos(new, old) as: e4 (0.95) > e3 (0.88) > e2 (0.80) > e1 (0.72)
        e1 = store.add_event("决定", "old1", project="p", ts=base_ts + 1, vec=pack(vec2(0.72)))
        e2 = store.add_event("决定", "old2", project="p", ts=base_ts + 2, vec=pack(vec2(0.80)))
        e3 = store.add_event("决定", "old3", project="p", ts=base_ts + 3, vec=pack(vec2(0.88)))
        e4 = store.add_event("决定", "old4", project="p", ts=base_ts + 4, vec=pack(vec2(0.95)))
        # Killer with low cos to old1..old4 (orthogonal axis 2)
        k_low = store.add_event("教训", "partial killer", project="p", ts=base_ts + 5, vec=pack(vec_axis(2)))
        store.add_edge(k_low, e1, "否定", 0.8, "jev")
        store.add_edge(k_low, e2, "改变", 0.8, "jev")
        store.add_edge(k_low, e3, "否定", 0.8, "jev")
        store.add_edge(k_low, e4, "改变", 0.8, "jev")

        # Excluded: high-similarity replacement (cos(k_high, e_same) >= 0.90)
        e_same = store.add_event("决定", "same old", project="p", ts=base_ts + 6, vec=pack(vec2(0.99)))
        k_high = store.add_event("变更", "same new", project="p", ts=base_ts + 7, vec=pack(vec2(0.99)))
        store.add_edge(k_high, e_same, "改变", 0.9, "jev")

        # Excluded: superseded by 重复 even if cos(k_rep, e_rep) < 0.90
        e_rep = store.add_event("决定", "rep old", project="p", ts=base_ts + 8, vec=pack(vec2(0.98)))
        k_rep = store.add_event("教训", "rep new", project="p", ts=base_ts + 9, vec=pack(vec_axis(3)))
        store.add_edge(k_rep, e_rep, "重复", 0.9, "jev")

        # New query event aligned with axis 0
        e_new = store.add_event("变更", "query", project="p", ts=base_ts + 20, vec=pack(vec_axis(0)))

        # Isolate supplement from Q1 active heads by using heads_vec_top_k=1? No, check _scored_superseded
        # directly AND verify build_edges picks exactly the top 3 qualifying superseded events.
        from eventmem_core.settings import EdgePolicy
        pol = EdgePolicy(
            heads_cos_min=1.01,   # disable Q1 active heads
            session_recent=0,
            unclosed_lessons=0,
            decision_skeleton=0,
            cross_top_k=1,
            cross_cos_min=1.01,   # disable tier3
            superseded_same_cos_min=0.90,
            superseded_cos_min=0.70,
            superseded_top_k=3,
        )
        jev = FakeJev({"change": 0.9})
        res = build_edges(store, jev, base_ts + 15, policy=pol)
        asked = sorted(e["dst"] for e in store.edges_from(e_new))
        want = sorted([e2, e3, e4])
        check("top 3 qualifying superseded picked", asked == want, f"got {asked}, want {want}, res={res}")
        check("excluded: e1 (capped), e_same (cos>=0.90), e_rep (repeat)",
              e1 not in asked and e_same not in asked and e_rep not in asked, repr(asked))
        check("count is 3 pairs", res["pairs"] == 3, repr(res))

TESTS = [
    ("jev unavailable", test_jev_unavailable_short_circuits),
    ("q1 two questions", test_q1_asks_two_questions_and_writes_change),
    ("q1 heads only", test_q1_heads_only),
    ("q1 negate/repeat kill head", test_q1_negate_and_repeat_kill_head),
    ("q1 cosine floor", test_q1_cosine_floor),
    ("q1 top10 cap", test_q1_top10_cap),
    ("tier2 session heads", test_tier2_session_heads),
    ("tier2 artifact bridge", test_tier2_artifact_bridge),
    ("tier2 art_path bridge", test_tier2_art_path_bridge),
    ("tier2 art_path isolation", test_tier2_art_path_does_not_cross_files),
    ("tier3 beyond top10", test_tier3_adds_cross_project_beyond_top10),
    ("tier3 cosine floor", test_tier3_cosine_floor),
    ("q2 session recent", test_q2_session_recent_includes_non_heads),
    ("q2 unclosed lessons", test_q2_unclosed_lessons_only),
    ("q2 decision skeleton", test_q2_decision_skeleton),
    ("margin boundary", test_margin_boundary),
    ("margin float boundary and ties", test_margin_float_boundary_and_ties),
    ("margin none wins", test_margin_none_wins),
    ("pair archive", test_every_asked_pair_is_archived),
    ("repeat suppresses detail", test_repeat_suppresses_detail),
    ("two axes two edges", test_two_axes_two_edges),
    ("direction older only", test_direction_only_older),
    ("pair asked once", test_pair_asked_once_across_sets),
    ("replay evolves heads", test_replay_evolves_heads),
    ("no new events", test_no_new_events),
    ("decide None", test_decide_none_is_tolerated),
    ("jev errors abort", test_jev_errors_abort_after_three),
    ("real store rerun preservation", test_real_store_rerun_preserves_archive_and_deleted_edge),
    ("manual edge protection", test_manual_edge_and_malformed_archive_are_protected),
    ("partial answer retry", test_partial_model_answer_is_retried_without_partial_writes),
    ("concurrent archive winner", test_concurrent_archive_winner_is_not_overwritten),
    ("concurrent event removal", test_concurrent_event_removal_does_not_create_pair),
    ("concurrent event edit", test_concurrent_event_edit_does_not_commit_stale_decision),
    ("atomic sqlite failure", test_sqlite_write_failure_rolls_back_pair_and_edges),
    ("rerun idempotent", test_rerun_is_idempotent),
    ("jev default noop", test_jev_default_is_noop),
    ("jev payload/parsing", test_jev_payload_and_parsing),
    ("jev malformed", test_jev_malformed_responses),
    ("jev probability helper", test_jev_probability_helper),
    ("progress per pair", test_progress_hook_fires_once_per_answered_pair),
    ("progress backend", test_progress_reports_the_backend_in_use),
    ("pass plan", test_the_plan_is_published_before_the_first_pair),
    ("progress hook broken", test_a_broken_progress_hook_costs_nothing),
    ("stop before first pair", test_a_stop_before_the_first_pair_asks_nothing),
    ("stop after one pair", test_a_stop_after_one_pair_keeps_that_pair),
    ("nan vectors rejected", test_v071_high3_nan_vectors_do_not_score_one),
    ("describe user_cue", test_v071_describe_includes_user_cue),
    ("superseded supplement cap=3", test_superseded_supplement_rules_and_cap),
]


def main() -> int:
    print("eventmem nightly/jev tests")
    print("-" * 60)
    for name, fn in TESTS:
        run(name, fn)
    print("-" * 60)
    if _failures:
        print("failed checks:")
        for name, detail in _failures:
            print("  - %s%s" % (name, ("  <- " + detail) if detail else ""))
    print("PASS %d / FAIL %d" % (_passed, _failed))
    return 0 if _failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
