#!/usr/bin/env python3
"""LoCoMo retrieval + relation-edge ablation benchmark for eventmem.

This is an *offline* benchmark: it builds one SQLite database per LoCoMo
conversation from the official atomic observations, then measures recall over a
fixed matrix of retrieval arms.  It deliberately does not touch ``core/`` or the
existing CI benchmark in ``benchmarks/run.py``.

Run it with an interpreter that can import onnxruntime (the eventmem daemon
venv is the easy choice), for example::

    ~/.hermes/installs/1d0cfabb786aaee1/environments/39d19d86140e4670982e06917e52491a/venv/bin/python \
        benchmarks/locomo/run.py --samples 2 --skip-edges
        benchmarks/locomo/run.py --plan-sweep

See ``benchmarks/locomo/README.md`` for the arm definitions and outputs.
"""

from __future__ import annotations

import argparse
import hashlib
from contextlib import contextmanager
import json
import os
import re
import sqlite3
import sys
import time
from dataclasses import replace
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable, Optional

# The host config is Chinese; the benchmark (and the 4B nightly prompt) must be English.
# ``CoreSettings.language`` alone does not drive ``eventmem_core.i18n``: its first
# resolution step is this environment variable.  Set it before importing the core.
os.environ["EVENTMEM_LANG"] = "en"

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
for _extra in (ROOT / "core", ROOT / "adapters" / "hermes"):
    if str(_extra) not in sys.path:
        sys.path.insert(0, str(_extra))

from eventmem_core import recall as R  # noqa: E402
from eventmem_core.core import EventMem  # noqa: E402
from eventmem_core.decision import from_settings as build_decision_chain  # noqa: E402
from eventmem_core.embed import build_encoder  # noqa: E402
from eventmem_core.settings import (  # noqa: E402
    CoreSettings,
    RecallPolicy,
    apply as apply_settings,
)
from eventmem_core.store import Store  # noqa: E402
import eventmem.settings as host_settings  # noqa: E402

DATA = HERE / "data" / "locomo10.json"
CACHE = HERE / "cache"
RESULTS = HERE / "results"
DEFAULT_OUT = RESULTS / "report.json"
MISSES_OUT = RESULTS / "misses.json"

LINE_ID = re.compile(r"(?:^|\] )#(\d+)", re.MULTILINE)
DIA_RE = re.compile(r"D(\d+):(\d+)")
SESSION_OBS_RE = re.compile(r"session_(\d+)_observation\Z")
SESSION_DATE_RE = re.compile(r"session_(\d+)_date_time\Z")
SUPERSEDED_RE = re.compile(r"\[superseded by [^\]]+\]")
NEGATED_RE = re.compile(r"\[negated by [^\]]+\]")
CURRENT_RE = re.compile(r"\[current\]")

REL_NAMES = ("改变", "否定", "重复", "因为", "细化")

#: name -> fixed retrieval configuration.  ``encoder=False`` means a null encoder
#: (the vector arm is absent); ``fts=False`` masks ``Store.fts_search`` through a
#: read-only proxy; ``edges=False`` masks the graph methods through the same proxy.
ARM_SPECS: dict[str, dict[str, Any]] = {
    "fts_only": dict(budget=600, max_items=12, top_k=20, encoder=False, fts=True, edges=False),
    "vec_only": dict(budget=600, max_items=12, top_k=20, encoder=True, fts=False, edges=False),
    "hybrid_default": dict(budget=600, max_items=12, top_k=20, encoder=True, fts=True, edges=False),
    "hybrid_wide": dict(budget=2000, max_items=24, top_k=20, encoder=True, fts=True, edges=False),
    "hybrid_topk40": dict(budget=2000, max_items=24, top_k=40, encoder=True, fts=True, edges=False),
    "full_default": dict(budget=600, max_items=12, top_k=20, encoder=True, fts=True, edges=True),
    "full_wide": dict(budget=2000, max_items=24, top_k=20, encoder=True, fts=True, edges=True),
}
ARM_ORDER = tuple(ARM_SPECS)

SPLITS = (
    ("overall", "Overall"),
    ("cat1", "C1 multi-hop"),
    ("cat2", "C2 temporal"),
    ("cat3", "C3 open-domain"),
    ("cat4", "C4 single-hop"),
    ("adversarial", "C5 adversarial"),
)
CATEGORY_LABEL = {1: "cat1", 2: "cat2", 3: "cat3", 4: "cat4", 5: "adversarial"}

#: Read-only plan sweep: heads-cosine thresholds and the measured 4B pair latency.
PLAN_THRESHOLDS = (0.35, 0.50, 0.55, 0.60, 0.65, 0.70, 0.75)
DEFAULT_SWEEP_SAMPLE = "conv-26"
SECONDS_PER_PAIR = 1.6


# --------------------------------------------------------------------------- #
# small utilities
# --------------------------------------------------------------------------- #


def eprint(*args: Any) -> None:
    print(*args, file=sys.stderr, flush=True)


def mean(values: Iterable[float]) -> float:
    rows = list(values)
    return sum(rows) / len(rows) if rows else 0.0


def recall_ids(block: str) -> list[int]:
    """Event IDs in display order (first occurrence wins), same as benchmarks/run.py."""
    seen: list[int] = []
    for match in LINE_ID.finditer(block or ""):
        value = int(match.group(1))
        if value not in seen:
            seen.append(value)
    return seen


def evidence_dias(raw: Any) -> list[str]:
    """Extract ``D<session>:<turn>`` from an evidence list, keeping order.

    LoCoMo strings are usually one ID, but some contain several separated by
    ``;`` or spaces, and a few are malformed (``"D"``, ``"D:11:26"``); the
    regex deliberately ignores those.
    """
    out: list[str] = []
    if not isinstance(raw, list):
        return out
    for item in raw:
        for session, turn in DIA_RE.findall(str(item or "")):
            value = f"D{int(session)}:{int(turn)}"
            if value not in out:
                out.append(value)
    return out


def parse_session_ts(text: str) -> float:
    """``1:56 pm on 8 May, 2023`` -> Unix timestamp in local time."""
    return datetime.strptime(text, "%I:%M %p on %d %B, %Y").timestamp()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


# --------------------------------------------------------------------------- #
# data + ingest
# --------------------------------------------------------------------------- #


def load_dataset(path: Path) -> list[dict]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        raise SystemExit(f"{path}: expected a JSON list of conversations")
    return raw


def ordered_observations(sample: dict) -> list[dict]:
    """Flatten ``observation`` into chronological rows.

    The official file groups observations by session and then by speaker.  We
    recover turn order from the ``D<session>:<turn>`` id (stable within a turn,
    preserving the file's speaker order), which is the closest thing the file
    gives to a chronology.
    """
    obs = sample.get("observation") or {}
    conversation = sample.get("conversation") or {}
    sessions: list[int] = []
    for key in obs:
        match = SESSION_OBS_RE.fullmatch(str(key))
        if match:
            sessions.append(int(match.group(1)))
    sessions.sort()

    rows: list[dict] = []
    for session_num in sessions:
        bucket = obs.get(f"session_{session_num}_observation") or {}
        if not isinstance(bucket, dict):
            continue
        date_key = f"session_{session_num}_date_time"
        date_text = conversation.get(date_key)
        if not date_text:
            raise SystemExit(f"missing {date_key} in sample {sample.get('sample_id')!r}")
        base_ts = parse_session_ts(str(date_text))
        ordered: list[tuple[int, int, str, str, str]] = []
        serial = 0
        for speaker, items in bucket.items():
            if not isinstance(items, list):
                continue
            for item in items:
                if not isinstance(item, (list, tuple)) or len(item) < 2:
                    continue
                text, dia_id = str(item[0]), str(item[1])
                match = DIA_RE.fullmatch(dia_id)
                turn = int(match.group(2)) if match else 10**9
                ordered.append((turn, serial, str(speaker), text, dia_id))
                serial += 1
        ordered.sort(key=lambda row: (row[0], row[1]))
        for offset, (_turn, _serial, speaker, text, dia_id) in enumerate(ordered):
            rows.append({
                "session_num": session_num,
                "speaker": speaker,
                "text": text,
                "dia_id": dia_id,
                "ts": base_ts + offset,
            })
    return rows


def cache_paths(sample_id: str) -> tuple[Path, Path]:
    return CACHE / f"{sample_id}.db", CACHE / f"{sample_id}.meta.json"


def _read_meta(meta_path: Path) -> Optional[dict]:
    try:
        return json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def cache_is_valid(sample: dict, db_path: Path, meta_path: Path, source_hash: str,
                   embed_signature: str = "", embed_dim: int = 0) -> bool:
    if not db_path.is_file() or not meta_path.is_file():
        return False
    meta = _read_meta(meta_path)
    if not meta or meta.get("sample_id") != sample.get("sample_id"):
        return False
    if meta.get("source_sha256") != source_hash:
        return False
    if str(meta.get("embed_signature") or "") != str(embed_signature or ""):
        return False
    try:
        if int(meta.get("embed_dim") or 0) != int(embed_dim or 0):
            return False
    except (TypeError, ValueError):
        return False
    events = meta.get("events")
    if not isinstance(events, dict) or not events:
        return False
    try:
        con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        try:
            count = int(con.execute("SELECT COUNT(*) FROM events").fetchone()[0])
        finally:
            con.close()
    except sqlite3.Error:
        return False
    return count == len(events)


def remove_db(db_path: Path) -> None:
    for suffix in ("", "-wal", "-shm"):
        try:
            Path(str(db_path) + suffix).unlink()
        except FileNotFoundError:
            pass


def write_meta(meta_path: Path, data: dict) -> None:
    tmp = meta_path.with_suffix(meta_path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, meta_path)


def ingest_sample(
    sample: dict,
    *,
    settings: CoreSettings,
    encoder: Any,
    source: Path,
    source_hash: str,
    embed_signature: str,
    embed_dim: int,
    rebuild: bool,
) -> tuple[dict, bool, float]:
    """Build (or reuse) one sample cache.  Returns (meta, reused, seconds)."""
    sample_id = str(sample.get("sample_id") or "")
    if not sample_id:
        raise SystemExit("sample without sample_id")
    db_path, meta_path = cache_paths(sample_id)

    if not rebuild and cache_is_valid(sample, db_path, meta_path, source_hash,
                                      embed_signature, embed_dim):
        return _read_meta(meta_path) or {}, True, 0.0

    started = time.perf_counter()
    CACHE.mkdir(parents=True, exist_ok=True)
    remove_db(db_path)
    try:
        meta_path.unlink()
    except FileNotFoundError:
        pass

    rows = ordered_observations(sample)
    events: dict[str, dict] = {}
    mem = EventMem(
        replace(settings, db_path=str(db_path)),
        encoder=encoder,
        agent="locomo-bench",
    )
    try:
        mem.add_project(sample_id)
        for row in rows:
            event_id = mem.add_event(
                "结果",
                f"{row['speaker']}: {row['text']}",
                ts=row["ts"],
                project=sample_id,
                session=f"s{row['session_num']}",
            )
            events[str(int(event_id))] = {
                "dia_id": row["dia_id"],
                "session_num": row["session_num"],
                "speaker": row["speaker"],
                "text": row["text"],
            }
    except BaseException:
        mem.close()
        remove_db(db_path)
        raise
    mem.close()

    meta = {
        "sample_id": sample_id,
        "source": str(source),
        "source_sha256": source_hash,
        "embed_signature": str(embed_signature or ""),
        "embed_dim": int(embed_dim or 0),
        "built_at": datetime.now().isoformat(timespec="seconds"),
        "event_count": len(events),
        "events": events,
    }
    write_meta(meta_path, meta)
    return meta, False, time.perf_counter() - started


def edge_stats(db_path: Path) -> dict:
    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        counts = {name: 0 for name in REL_NAMES}
        for rel, count in con.execute("SELECT rel, COUNT(*) FROM edges GROUP BY rel"):
            counts[str(rel)] = int(count)
        pairs = int(con.execute("SELECT COUNT(*) FROM pair_evals").fetchone()[0])
        total = int(con.execute("SELECT COUNT(*) FROM edges").fetchone()[0])
    finally:
        con.close()
    return {"pairs": pairs, "edges": total, "by_rel": counts}


# --------------------------------------------------------------------------- #
# read-only ablation proxies
# --------------------------------------------------------------------------- #


class NullEncoder:
    """Explicit encoder that produces no vectors, so the vector arm is absent."""

    def encode(self, text: str, is_query: bool = False) -> None:  # noqa: ARG002
        return None

    def available(self) -> bool:
        return True

    def reset(self) -> None:
        return None


class MaskedStore:
    """Read-only Store proxy used to remove one retrieval arm without core edits."""

    def __init__(self, store: Any, *, mask_fts: bool = False, mask_edges: bool = False):
        object.__setattr__(self, "_store", store)
        object.__setattr__(self, "_mask_fts", bool(mask_fts))
        object.__setattr__(self, "_mask_edges", bool(mask_edges))

    def __getattr__(self, name: str) -> Any:
        return getattr(object.__getattribute__(self, "_store"), name)

    def fts_search(self, *args: Any, **kwargs: Any) -> list[Any]:  # noqa: ARG002
        if object.__getattribute__(self, "_mask_fts"):
            return []
        return object.__getattribute__(self, "_store").fts_search(*args, **kwargs)

    def chain(self, *args: Any, **kwargs: Any) -> list[Any]:  # noqa: ARG002
        if object.__getattribute__(self, "_mask_edges"):
            return []
        return object.__getattribute__(self, "_store").chain(*args, **kwargs)

    def edges_into(self, *args: Any, **kwargs: Any) -> list[Any]:  # noqa: ARG002
        if object.__getattribute__(self, "_mask_edges"):
            return []
        return object.__getattribute__(self, "_store").edges_into(*args, **kwargs)

    def inbound_degree(self, *args: Any, **kwargs: Any) -> int:  # noqa: ARG002
        if object.__getattribute__(self, "_mask_edges"):
            return 0
        return object.__getattribute__(self, "_store").inbound_degree(*args, **kwargs)

    def resolve_head(self, *args: Any, **kwargs: Any) -> None:  # noqa: ARG002
        if object.__getattribute__(self, "_mask_edges"):
            return None
        return object.__getattribute__(self, "_store").resolve_head(*args, **kwargs)

    def close(self) -> None:
        object.__getattribute__(self, "_store").close()


def make_arm(
    name: str,
    *,
    base_settings: CoreSettings,
    db_path: Path,
    encoder: Any,
) -> dict:
    spec = ARM_SPECS[name]
    recall_policy = replace(
        base_settings.recall,
        budget_tokens=int(spec["budget"]),
        max_items=int(spec["max_items"]),
        top_k=int(spec["top_k"]),
    )
    settings = replace(base_settings, db_path=str(db_path), recall=recall_policy)
    store = Store(str(db_path))
    masked = MaskedStore(store, mask_fts=not spec["fts"], mask_edges=not spec["edges"])
    arm_encoder = encoder if spec["encoder"] else NullEncoder()
    mem = EventMem(settings, store=masked, encoder=arm_encoder)
    return {
        "name": name,
        "mem": mem,
        "settings": settings,
        "policy": recall_policy,
        "use_vec": bool(spec["encoder"]),
        "spec": spec,
    }


# --------------------------------------------------------------------------- #
# scoring
# --------------------------------------------------------------------------- #


def _rank_view(
    ids: list[int],
    events: dict[int, dict],
    dia_to_session: dict[str, int],
) -> tuple[dict[str, int], dict[int, int], list[str]]:
    """First display position of each dia_id/session in an ordered id list."""
    dia_rank: dict[str, int] = {}
    sess_rank: dict[int, int] = {}
    ordered_dias: list[str] = []
    for position, event_id in enumerate(ids, 1):
        meta = events.get(int(event_id))
        if not meta:
            continue
        dia = str(meta.get("dia_id") or "")
        if dia:
            if dia not in dia_rank:
                dia_rank[dia] = position
                ordered_dias.append(dia)
        try:
            session_num = int(meta.get("session_num"))
        except (TypeError, ValueError):
            session_num = dia_to_session.get(dia)  # type: ignore[assignment]
        if session_num is not None:
            try:
                sess_rank.setdefault(int(session_num), position)
            except (TypeError, ValueError):
                pass
    return dia_rank, sess_rank, ordered_dias


def _first_rank(ranks: dict, values: Iterable) -> Optional[int]:
    present = [ranks[value] for value in values if value in ranks]
    return min(present) if present else None


def score_question(
    *,
    sample_id: str,
    qa_index: int,
    category: int,
    question: str,
    evidence: list[str],
    block: str,
    ranked: list[int],
    fused: list[tuple[int, float]],
    events: dict[int, dict],
    dia_to_session: dict[str, int],
    dia_to_eids: dict[str, list[int]],
) -> dict:
    """Score one QA at the raw fuse layer and at the full rendered-block layer.

    ``fused`` is the exact list returned by ``recall._fuse`` for this call;
    ``ranked`` is the full display-order list parsed from ``mem.recall()``'s
    block, not a prefix.  The two orders differ because ``_render`` sorts rows
    by ``ts`` descending within a project.
    """
    fuse_ids = [int(event_id) for event_id, _score in fused]
    block_ids = [int(event_id) for event_id in ranked]
    fuse_dia, fuse_sess, _ = _rank_view(fuse_ids, events, dia_to_session)
    block_dia, block_sess, ranked_dias = _rank_view(block_ids, events, dia_to_session)

    reachable = [dia for dia in evidence if dia in dia_to_eids]
    evidence_sessions = sorted({dia_to_session[dia] for dia in evidence if dia in dia_to_session})
    reachable_sessions = sorted({dia_to_session[dia] for dia in reachable if dia in dia_to_session})

    def hit(ranks: dict, values: Iterable, k: int) -> bool:
        rank = _first_rank(ranks, values)
        return rank is not None and rank <= k

    def mrr(ranks: dict, values: Iterable) -> float:
        rank = _first_rank(ranks, values)
        return (1.0 / rank) if rank else 0.0

    def sess_hit(ranks: dict, sessions: Iterable, k: int = 10) -> bool:
        rank = _first_rank(ranks, sessions)
        return rank is not None and rank <= k

    inblock_hit_all = any(dia in block_dia for dia in evidence)
    inblock_hit_reachable = any(dia in block_dia for dia in reachable)
    # InBlock-Full deliberately uses the evidence that actually exists in the
    # cache; official observations sometimes omit a dia_id and that is an ingest
    # limitation, not a retrieval miss.
    inblock_full_reachable = bool(reachable) and all(dia in block_dia for dia in reachable)

    superseded_hits = SUPERSEDED_RE.findall(block or "")
    negated_hits = NEGATED_RE.findall(block or "")
    current_hits = CURRENT_RE.findall(block or "")

    return {
        "sample_id": sample_id,
        "qa_index": qa_index,
        "category": category,
        "question": question,
        "evidence": evidence,
        "ranked_ids": ranked,
        "ranked_dias": ranked_dias,
        "n_ranked": len(ranked),
        "n_reachable": len(reachable),
        "tokens": R.estimate_tokens(block),
        "fuse_hit5_all": hit(fuse_dia, evidence, 5),
        "fuse_hit10_all": hit(fuse_dia, evidence, 10),
        "fuse_hit20_all": hit(fuse_dia, evidence, 20),
        "fuse_mrr_all": mrr(fuse_dia, evidence),
        "fuse_hit5_reachable": hit(fuse_dia, reachable, 5),
        "fuse_hit10_reachable": hit(fuse_dia, reachable, 10),
        "fuse_hit20_reachable": hit(fuse_dia, reachable, 20),
        "fuse_mrr_reachable": mrr(fuse_dia, reachable),
        "fuse_sess_hit10_all": sess_hit(fuse_sess, evidence_sessions),
        "fuse_sess_hit10_reachable": sess_hit(fuse_sess, reachable_sessions),
        "inblock_hit_all": inblock_hit_all,
        "inblock_hit_reachable": inblock_hit_reachable,
        "inblock_full_reachable": inblock_full_reachable,
        "sess_inblock_hit_all": any(sess in block_sess for sess in evidence_sessions),
        "sess_inblock_hit_reachable": any(sess in block_sess for sess in reachable_sessions),
        "superseded": bool(superseded_hits),
        "superseded_n": len(superseded_hits),
        "negated": bool(negated_hits),
        "negated_n": len(negated_hits),
        "current": bool(current_hits),
        "current_n": len(current_hits),
    }


def aggregate(records: list[dict], *, scope: str = "all") -> dict:
    """Aggregate one split at both layers.

    ``scope="all"`` keeps every question; ``scope="reachable"`` keeps only
    questions with at least one evidence dia_id present in the cache.  The
    InBlock-Full denominator is the reachable evidence set in both scopes.
    """
    rows = records if scope == "all" else [row for row in records if row.get("n_reachable", 0) > 0]
    suffix = "all" if scope == "all" else "reachable"
    n = len(rows)
    return {
        "n": n,
        "n_reachable": sum(1 for row in rows if row.get("n_reachable", 0) > 0),
        "fuse": {
            "hit@5": round(mean(1.0 if row[f"fuse_hit5_{suffix}"] else 0.0 for row in rows), 4),
            "hit@10": round(mean(1.0 if row[f"fuse_hit10_{suffix}"] else 0.0 for row in rows), 4),
            "hit@20": round(mean(1.0 if row[f"fuse_hit20_{suffix}"] else 0.0 for row in rows), 4),
            "mrr": round(mean(row[f"fuse_mrr_{suffix}"] for row in rows), 4),
        },
        "fuse_session": {
            "hit@10": round(mean(1.0 if row[f"fuse_sess_hit10_{suffix}"] else 0.0 for row in rows), 4),
        },
        "inblock": {
            "hit": round(mean(1.0 if row[f"inblock_hit_{suffix}"] else 0.0 for row in rows), 4),
            "full": round(mean(1.0 if row["inblock_full_reachable"] else 0.0 for row in rows), 4),
        },
        "inblock_session": {
            "hit": round(mean(1.0 if row[f"sess_inblock_hit_{suffix}"] else 0.0 for row in rows), 4),
        },
        "avg_recall": round(mean(row["n_ranked"] for row in rows), 2),
        "avg_tokens": round(mean(row["tokens"] for row in rows), 2),
    }


def marker_summary(records: list[dict]) -> dict:
    """Question-level marker coverage and raw marker occurrences."""
    def one(flag: str, count: str) -> dict:
        return {
            "questions": sum(1 for row in records if row[flag]),
            "occurrences": sum(int(row.get(count) or 0) for row in records),
        }

    return {
        "superseded_by": one("superseded", "superseded_n"),
        "negated_by": one("negated", "negated_n"),
        "current": one("current", "current_n"),
    }


# --------------------------------------------------------------------------- #
# miss attribution
# --------------------------------------------------------------------------- #


def _best_cosine(values: list[Optional[float]]) -> Optional[float]:
    present = [float(value) for value in values if value is not None]
    return max(present) if present else None


def fusion_snapshot(
    *,
    store: Any,
    encoder: Any,
    question: str,
    qvec: Optional[list[float]],
    top_k: int,
    min_score: float,
    rrf_k: int,
    vec_weight: float,
    fts_weight: float,
) -> dict:
    """One raw ``_fuse()`` view, shared by the two arms that need attribution."""
    if qvec is None:
        return {"fused_rank": {}, "fts_ids": set(), "vec_scores": {}}
    fused = R._fuse(
        store, encoder, question, top_k,
        min_score=min_score, qvec=qvec, rrf_k=rrf_k,
        vec_weight=vec_weight, fts_weight=fts_weight,
    )
    return {
        "fused_rank": {int(eid): rank for rank, (eid, _score) in enumerate(fused)},
        "fts_ids": {eid for eid, _score in R._fts_search(store, question, top_k)},
        "vec_scores": dict(R._vector_search(store, qvec, top_k=10**9, min_score=-1.0)),
    }


def attribute_question(
    *,
    arm_name: str,
    record: dict,
    snapshot: dict,
    dia_to_eids: dict[str, list[int]],
    top_k: int,
    min_score: float,
) -> Optional[dict]:
    """Explain evidence that is absent from the rendered block.

    The four buckets deliberately mirror the user-facing specification; an
    evidence that *is* rendered but sits outside the top 10 is not a recall
    miss and is therefore not attributed here.
    """
    if not record.get("evidence"):
        return None
    rendered = set(int(event_id) for event_id in record.get("ranked_ids") or [])
    missing = [dia for dia in record["evidence"] if not any(eid in rendered for eid in dia_to_eids.get(dia, []))]
    if not missing:
        return None

    fused_rank = snapshot["fused_rank"]
    fts_ids = snapshot["fts_ids"]
    vec_scores = snapshot["vec_scores"]

    details: list[dict] = []
    for dia in missing:
        eids = dia_to_eids.get(dia, [])
        if not eids:
            details.append({
                "dia_id": dia,
                "cause": "no_obs_for_evidence",
                "cosine": None,
                "fts_hit": False,
                "fused_rank": None,
                "n_events": 0,
            })
            continue

        cosines = [vec_scores.get(eid) for eid in eids]
        best_cos = _best_cosine(cosines)
        fts_hit = any(eid in fts_ids for eid in eids)
        ranks = [fused_rank[eid] for eid in eids if eid in fused_rank]
        best_rank = min(ranks) if ranks else None

        if best_rank is not None and best_rank < top_k:
            cause = "budget_trimmed"
        elif ranks or fts_hit or (best_cos is not None and best_cos >= min_score):
            cause = "outside_top_k"
        else:
            cause = "below_min_score"

        details.append({
            "dia_id": dia,
            "cause": cause,
            "cosine": round(best_cos, 4) if best_cos is not None else None,
            "fts_hit": bool(fts_hit),
            "fused_rank": (best_rank + 1) if best_rank is not None else None,
            "n_events": len(eids),
        })

    return {
        "arm": arm_name,
        "sample_id": record["sample_id"],
        "qa_index": record["qa_index"],
        "category": record["category"],
        "question": record["question"],
        "evidence": record["evidence"],
        "missing": details,
        "ranked_dias": record.get("ranked_dias", [])[:10],
        "n_ranked": record.get("n_ranked", 0),
    }


def summarise_misses(questions: list[dict]) -> dict:
    counts = {
        "no_obs_for_evidence": 0,
        "below_min_score": 0,
        "outside_top_k": 0,
        "budget_trimmed": 0,
    }
    by_category: dict[str, dict[str, int]] = {}
    for question in questions:
        bucket = by_category.setdefault(str(question["category"]), {
            "questions": 0, "no_obs_for_evidence": 0, "below_min_score": 0,
            "outside_top_k": 0, "budget_trimmed": 0,
        })
        bucket["questions"] += 1
        for item in question["missing"]:
            counts[item["cause"]] = counts.get(item["cause"], 0) + 1
            bucket[item["cause"]] = bucket.get(item["cause"], 0) + 1
    total = sum(counts.values())
    return {
        "questions": len(questions),
        "missing_evidence": total,
        "causes": counts,
        "shares": {
            key: round(value / total, 4) if total else 0.0
            for key, value in counts.items()
        },
        "by_category": by_category,
    }


# --------------------------------------------------------------------------- #
# settings / encoder
# --------------------------------------------------------------------------- #


def load_base_settings(args: argparse.Namespace) -> CoreSettings:
    settings = host_settings.build()
    if args.settings:
        path = Path(args.settings).expanduser()
        if not path.is_file():
            raise SystemExit(f"--settings: no such file: {path}")
        try:
            import yaml
        except ImportError as exc:  # pragma: no cover - environment specific
            raise SystemExit(f"--settings needs PyYAML: {exc}") from exc
        raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        if not isinstance(raw, dict):
            raise SystemExit(f"--settings: expected a YAML mapping in {path}")
        settings = apply_settings(
            settings, raw,
            warn=lambda message: eprint(f"settings: {message}"),
        )

    settings = replace(settings, language="en", front_memory_root="")
    if args.models_root:
        settings = replace(settings, models_root=str(Path(args.models_root).expanduser()))

    decision = settings.decision
    if args.decision_url:
        decision = replace(decision, url=args.decision_url, backends=())
    if args.decision_pack:
        names = tuple(
            part.strip() for part in str(args.decision_pack).split(",") if part.strip()
        )
        decision = replace(decision, backends=names)
    settings = replace(settings, decision=decision)
    return settings


def encoder_or_die(settings: CoreSettings) -> Any:
    encoder = build_encoder(settings)
    if not encoder.available():
        reason = encoder.reason() if hasattr(encoder, "reason") else "unavailable"
        raise SystemExit(
            "embedding encoder unavailable: %s\n"
            "Run with an interpreter that has onnxruntime/tokenizers (the eventmem "
            "daemon venv), or pass --models-root explicitly. Current interpreter: %s"
            % (reason, sys.executable)
        )
    if hasattr(encoder, "load") and not encoder.load():
        reason = encoder.reason() if hasattr(encoder, "reason") else "load failed"
        raise SystemExit(f"embedding encoder failed to load: {reason}")
    return encoder


# --------------------------------------------------------------------------- #
# evaluation
# --------------------------------------------------------------------------- #


@contextmanager
def capture_fusion(capture: list[list[tuple[int, float]]]):
    """Temporarily wrap ``recall._fuse`` to keep the exact fused list per recall.

    Calling ``_fuse`` a second time would duplicate embedding/FTS work and could
    disagree with the block if the store changed; this wrapper observes the one
    call that actually produced the block.
    """
    original = R._fuse

    def wrapper(*args: Any, **kwargs: Any):
        fused = original(*args, **kwargs)
        capture.append(fused)
        return fused

    R._fuse = wrapper  # type: ignore[assignment]
    try:
        yield
    finally:
        R._fuse = original  # type: ignore[assignment]


def evaluate(
    samples: list[dict],
    metas: dict[str, dict],
    *,
    base_settings: CoreSettings,
    encoder: Any,
    arm_names: list[str],
    edge_ready: bool,
) -> tuple[dict[str, list[dict]], dict[str, list[dict]], int, int]:
    records: dict[str, list[dict]] = {name: [] for name in arm_names}
    misses: dict[str, list[dict]] = {
        name: [] for name in arm_names if name in ("hybrid_default", "full_default")
    }
    skipped_no_evidence = 0
    scored = 0

    for sample in samples:
        sample_id = str(sample.get("sample_id") or "")
        meta = metas.get(sample_id) or {}
        raw_events = meta.get("events") or {}
        events = {int(key): value for key, value in raw_events.items()}
        dia_to_eids: dict[str, list[int]] = {}
        dia_to_session: dict[str, int] = {}
        for event_id, item in events.items():
            dia = str(item.get("dia_id") or "")
            if not dia:
                continue
            dia_to_eids.setdefault(dia, []).append(event_id)
            try:
                dia_to_session[dia] = int(item.get("session_num"))
            except (TypeError, ValueError):
                pass

        db_path, _meta_path = cache_paths(sample_id)
        arms = {
            name: make_arm(
                name,
                base_settings=base_settings,
                db_path=db_path,
                encoder=encoder,
            )
            for name in arm_names
            if edge_ready or name not in ("full_default", "full_wide")
        }
        eprint(f"[{sample_id}] evaluating {len(sample.get('qa') or [])} QA with {len(arms)} arms")

        try:
            for qa_index, qa in enumerate(sample.get("qa") or []):
                question = str(qa.get("question") or "")
                evidence = evidence_dias(qa.get("evidence"))
                if not evidence:
                    skipped_no_evidence += 1
                    continue
                try:
                    category = int(qa.get("category") or 0)
                except (TypeError, ValueError):
                    category = 0
                qvec = R.query_vector(encoder, question) if question else None
                snapshot: Optional[dict] = None

                for name, arm in arms.items():
                    started = time.perf_counter()
                    captured: list[list[tuple[int, float]]] = []
                    with capture_fusion(captured):
                        block = arm["mem"].recall(
                            question,
                            state=None,
                            qvec=qvec if arm["use_vec"] else None,
                        )
                    elapsed = time.perf_counter() - started
                    fused = captured[-1] if captured else []
                    ranked = recall_ids(block)
                    record = score_question(
                        sample_id=sample_id,
                        qa_index=qa_index,
                        category=category,
                        question=question,
                        evidence=evidence,
                        block=block,
                        ranked=ranked,
                        fused=fused,
                        events=events,
                        dia_to_session=dia_to_session,
                        dia_to_eids=dia_to_eids,
                    )
                    record["elapsed_sec"] = round(elapsed, 4)
                    records[name].append(record)

                    if name in ("hybrid_default", "full_default"):
                        if snapshot is None:
                            snapshot = fusion_snapshot(
                                store=arm["mem"].store,
                                encoder=encoder,
                                question=question,
                                qvec=qvec,
                                top_k=arm["policy"].top_k,
                                min_score=arm["policy"].min_score,
                                rrf_k=arm["policy"].rrf_k,
                                vec_weight=arm["policy"].rrf_vec_weight,
                                fts_weight=arm["policy"].rrf_fts_weight,
                            )
                        attributed = attribute_question(
                            arm_name=name,
                            record=record,
                            snapshot=snapshot,
                            dia_to_eids=dia_to_eids,
                            top_k=arm["policy"].top_k,
                            min_score=arm["policy"].min_score,
                        )
                        if attributed is not None:
                            misses[name].append(attributed)
                scored += 1
        finally:
            for arm in arms.values():
                arm["mem"].close()

    return records, misses, scored, skipped_no_evidence


# --------------------------------------------------------------------------- #
# reporting
# --------------------------------------------------------------------------- #


def _split_rows(rows: list[dict], key: str) -> list[dict]:
    if key == "overall":
        return [row for row in rows if row["category"] != 5]
    if key == "adversarial":
        return [row for row in rows if row["category"] == 5]
    category = int(key[3:])
    return [row for row in rows if row["category"] == category]


def print_table(records: dict[str, list[dict]], arm_names: list[str], *, scope: str) -> None:
    reachable = scope == "reachable"
    title = (
        "REACHABLE-ONLY (questions with >=1 evidence dia_id in the cache)"
        if reachable
        else "ALL questions (Overall excludes C5; C5 shown separately)"
    )
    note = (
        "Fuse = raw _fuse order; InBlock = full rendered block (not truncated); "
        "IB-Full = all cache-reachable evidence is in the block"
    )
    print()
    print("=" * 128)
    print(f"{title}")
    print(note)
    print("=" * 128)
    header = (
        f"{'Arm':<16} {'Split':<15} {'N':>4} {'F@5':>5} {'F@10':>5} {'F@20':>5} "
        f"{'F-MRR':>6} {'SF@10':>6} {'IBHit':>6} {'IBFull':>6} {'S-IB':>5} "
        f"{'AvgN':>5} {'AvgTok':>6}"
    )
    print(header)
    print("-" * len(header))
    for name in arm_names:
        rows = records[name]
        for key, label in SPLITS:
            agg = aggregate(_split_rows(rows, key), scope=scope)
            fuse = agg["fuse"]
            fuse_session = agg["fuse_session"]
            inblock = agg["inblock"]
            inblock_session = agg["inblock_session"]
            print(
                f"{name:<16} {label:<15} {agg['n']:>4} "
                f"{100 * fuse['hit@5']:>5.1f} {100 * fuse['hit@10']:>5.1f} "
                f"{100 * fuse['hit@20']:>5.1f} {fuse['mrr']:>6.3f} "
                f"{100 * fuse_session['hit@10']:>6.1f} "
                f"{100 * inblock['hit']:>6.1f} {100 * inblock['full']:>6.1f} "
                f"{100 * inblock_session['hit']:>5.1f} "
                f"{agg['avg_recall']:>5.1f} {agg['avg_tokens']:>6.1f}"
            )
        print()


def print_markers(records: dict[str, list[dict]], arm_names: list[str]) -> None:
    for name in arm_names:
        if name not in ("full_default", "full_wide"):
            continue
        main_rows = [row for row in records[name] if row["category"] != 5]
        summary = marker_summary(main_rows)
        print(
            f"[{name}] markers (main): "
            f"superseded_by {summary['superseded_by']['questions']}q; "
            f"negated_by {summary['negated_by']['questions']}q; "
            f"current {summary['current']['questions']}q"
        )


def print_miss_summary(misses: dict[str, list[dict]]) -> None:
    if not misses:
        print("Miss attribution: skipped (no hybrid/full arm ran)")
        return
    print()
    print("Miss attribution (evidence dia_id absent from the rendered block)")
    for name, rows in misses.items():
        payload = summarise_misses(rows)
        causes = payload.get("causes") or {}
        total = sum(causes.values())
        print(
            f"  {name}: {payload.get('questions', 0)} questions, "
            f"{total} missing evidence"
        )
        for cause in (
            "no_obs_for_evidence",
            "below_min_score",
            "outside_top_k",
            "budget_trimmed",
        ):
            count = int(causes.get(cause, 0))
            share = (100.0 * count / total) if total else 0.0
            print(f"    {cause:<22} {count:>5}  {share:>6.1f}%")


def build_report(
    *,
    args: argparse.Namespace,
    samples: list[dict],
    records: dict[str, list[dict]],
    misses: dict[str, list[dict]],
    edge_results: dict[str, dict],
    edge_ready: bool,
    scored: int,
    skipped: int,
    elapsed: float,
) -> dict:
    arm_report: dict[str, dict] = {}
    for name in records:
        rows = records[name]
        metrics: dict[str, dict[str, dict]] = {"all": {}, "reachable": {}}
        for scope in ("all", "reachable"):
            for key, _label in SPLITS:
                metrics[scope][key] = aggregate(_split_rows(rows, key), scope=scope)
        spec = ARM_SPECS[name]
        arm_report[name] = {
            "config": {
                "budget_tokens": spec["budget"],
                "max_items": spec["max_items"],
                "top_k": spec["top_k"],
                "encoder": bool(spec["encoder"]),
                "fts": bool(spec["fts"]),
                "edges": bool(spec["edges"]),
            },
            "metrics": metrics,
            "markers": marker_summary([row for row in rows if row["category"] != 5]),
            "elapsed_sec": round(sum(float(row.get("elapsed_sec") or 0.0) for row in rows), 2),
        }

    return {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "elapsed_sec": round(elapsed, 2),
        "dataset": str(args.data),
        "samples": [str(sample.get("sample_id")) for sample in samples],
        "n_questions": sum(len(sample.get("qa") or []) for sample in samples),
        "n_scored": scored,
        "n_skipped_no_evidence": skipped,
        "edge_ready": edge_ready,
        "edges": edge_results,
        "arms": arm_report,
        "misses": {
            name: summarise_misses(rows)
            for name, rows in misses.items()
        },
    }


# --------------------------------------------------------------------------- #
# read-only plan sweep
# --------------------------------------------------------------------------- #


def _percentile(values: list[float], fraction: float) -> Optional[float]:
    if not values:
        return None
    ordered = sorted(values)
    if len(ordered) == 1:
        return ordered[0]
    position = (len(ordered) - 1) * fraction
    low = int(position)
    high = min(low + 1, len(ordered) - 1)
    weight = position - low
    return ordered[low] * (1.0 - weight) + ordered[high] * weight


def _fmt_duration(seconds: float) -> str:
    if seconds >= 3600:
        return f"{seconds / 3600:.1f}h"
    if seconds >= 60:
        return f"{seconds / 60:.1f}m"
    return f"{seconds:.0f}s"


def run_plan_sweep(
    samples: list[dict],
    base_settings: CoreSettings,
    args: argparse.Namespace,
) -> int:
    """Count candidate pairs per heads-cosine threshold without calling the 4B model."""
    from eventmem_core.nightly import _Nightly

    sample_id = str(args.sweep_sample)
    available = [str(item.get("sample_id")) for item in samples]
    if sample_id not in available:
        raise SystemExit(f"--sweep-sample: {sample_id!r} not found; available: {', '.join(available)}")
    db_path, _meta_path = cache_paths(sample_id)
    if not db_path.is_file():
        raise SystemExit(
            f"--plan-sweep: no cache for {sample_id}: {db_path}\n"
            "Run the benchmark once without --plan-sweep to ingest it first."
        )

    store = Store(str(db_path))
    try:
        events = sorted(
            store.iter_events(),
            key=lambda event: (float(event.get("ts") or 0.0), int(event.get("id") or 0)),
        )
        if not events:
            raise SystemExit(f"--plan-sweep: cache has no events: {db_path}")
        event_by_id = {int(event["id"]): event for event in events}
        print(
            f"Plan sweep (read-only, no 4B calls, no DB writes): sample={sample_id} "
            f"events={len(events)} heads_vec_top_k={base_settings.edges.heads_vec_top_k}"
        )

        baseline = replace(base_settings.edges, heads_cos_min=min(PLAN_THRESHOLDS))
        planner = _Nightly(store, None, policy=baseline, plan=True)
        cosines: list[float] = []
        for event in events:
            eid = int(event["id"])
            ets = float(event.get("ts") or 0.0)
            heads = planner._heads()
            eligible = 0
            for cosine, oid in planner._scored_heads(eid, heads):
                other = event_by_id.get(int(oid))
                if other is None:
                    continue
                ots = float(other.get("ts") or 0.0)
                if (ots, int(oid)) >= (ets, eid):
                    continue
                cosines.append(float(cosine))
                eligible += 1
                if eligible >= int(baseline.heads_vec_top_k):
                    break

        quantiles = {
            "P25": _percentile(cosines, 0.25),
            "P50": _percentile(cosines, 0.50),
            "P75": _percentile(cosines, 0.75),
            "P90": _percentile(cosines, 0.90),
        }
        print(
            "heads cosine quantiles (top-%d eligible earlier heads per event, N=%d): "
            % (int(baseline.heads_vec_top_k), len(cosines))
            + "  ".join(
                f"{key}={value:.4f}" if value is not None else f"{key}=n/a"
                for key, value in quantiles.items()
            )
        )
        print()
        header = f"{'heads_cos_min':>13} {'pairs':>8} {'est_seconds':>12} {'est_time':>10}"
        print(header)
        print("-" * len(header))
        for threshold in PLAN_THRESHOLDS:
            policy = replace(base_settings.edges, heads_cos_min=float(threshold))
            threshold_planner = _Nightly(store, None, policy=policy, plan=True)
            pairs = int(threshold_planner.plan(events).get("pairs") or 0)
            seconds = pairs * SECONDS_PER_PAIR
            print(
                f"{threshold:>13.2f} {pairs:>8d} {seconds:>12.1f} "
                f"{_fmt_duration(seconds):>10}"
            )
    finally:
        store.close()
    return 0


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #


def parse_args(argv: Optional[list[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="benchmarks/locomo/run.py",
        description="Offline LoCoMo retrieval + edge ablation benchmark for eventmem.",
    )
    parser.add_argument("--data", default=str(DATA), help="locomo10.json path (default: %(default)s)")
    parser.add_argument("--samples", type=int, default=0,
                        help="first N conversations; 0 = all 10 (default: 0)")
    parser.add_argument("--skip-edges", action="store_true",
                        help="skip the 4B edge pass and the full_default/full_wide arms")
    parser.add_argument("--plan-sweep", action="store_true",
                        help="read-only: count candidate pairs per heads_cos_min; no 4B calls")
    parser.add_argument("--sweep-sample", default=DEFAULT_SWEEP_SAMPLE,
                        help="sample id for --plan-sweep (default: %(default)s)")
    parser.add_argument("--rebuild", action="store_true",
                        help="rebuild every per-sample cache (discards its edges)")
    parser.add_argument("--out", default=str(DEFAULT_OUT),
                        help="report JSON path (default: %(default)s)")
    parser.add_argument("--models-root", default=None,
                        help="override the embedding models directory")
    parser.add_argument("--settings", default=None,
                        help="extra eventmem settings YAML applied over the host config")
    parser.add_argument("--decision-url", default=None,
                        help="override the 4B decision URL (bypasses decision packs)")
    parser.add_argument("--decision-pack", default=None,
                        help="comma-separated decision pack name(s), in chain order")
    return parser.parse_args(argv)


def main(argv: Optional[list[str]] = None) -> int:
    args = parse_args(argv)
    started = time.perf_counter()

    data_path = Path(args.data).expanduser()
    if not data_path.is_file():
        raise SystemExit(
            f"dataset not found: {data_path}\n"
            "Download it first:\n"
            "  curl -L https://raw.githubusercontent.com/snap-research/locomo/main/data/locomo10.json "
            f"-o {data_path}"
        )
    if args.decision_url and args.decision_pack:
        raise SystemExit("--decision-url and --decision-pack are mutually exclusive")
    if args.samples < 0:
        raise SystemExit("--samples must be >= 0")

    all_samples = load_dataset(data_path)
    if not all_samples:
        raise SystemExit("no samples in dataset")
    base_settings = load_base_settings(args)

    if args.plan_sweep:
        if args.rebuild:
            raise SystemExit("--plan-sweep is read-only and cannot be combined with --rebuild")
        return run_plan_sweep(all_samples, base_settings, args)

    samples = all_samples[: args.samples] if args.samples else all_samples
    if not samples:
        raise SystemExit("no samples selected")
    CACHE.mkdir(parents=True, exist_ok=True)
    RESULTS.mkdir(parents=True, exist_ok=True)
    source_hash = sha256_file(data_path)

    encoder = encoder_or_die(base_settings)
    embed_signature = str(getattr(encoder, "signature", "") or "")
    embed_dim = int(getattr(encoder, "dim", 0) or getattr(encoder, "actual_dim", 0) or 0)
    print(
        f"dataset={data_path} samples={len(samples)} "
        f"models_root={base_settings.models_root} interpreter={sys.executable}"
    )

    metas: dict[str, dict] = {}
    for sample in samples:
        sample_id = str(sample.get("sample_id") or "")
        meta, reused, seconds = ingest_sample(
            sample,
            settings=base_settings,
            encoder=encoder,
            source=data_path,
            source_hash=source_hash,
            embed_signature=embed_signature,
            embed_dim=embed_dim,
            rebuild=args.rebuild,
        )
        metas[sample_id] = meta
        state = "cache hit" if reused else f"ingested in {seconds:.1f}s"
        print(f"[{sample_id}] {state}: {meta.get('event_count', 0)} events -> {cache_paths(sample_id)[0]}")

    edge_results: dict[str, dict] = {}
    edge_ready = not args.skip_edges
    if args.skip_edges:
        print("edges: skipped (--skip-edges); full_default/full_wide will not run")
    else:
        client = build_decision_chain(
            base_settings,
            warn=lambda message: eprint(f"decision: {message}"),
        )
        if not client.available():
            eprint("decision: no 4B backend is available; full arms will be skipped")
            edge_ready = False
        else:
            for sample in samples:
                sample_id = str(sample.get("sample_id") or "")
                db_path, _ = cache_paths(sample_id)
                mem = EventMem(
                    replace(base_settings, db_path=str(db_path)),
                    encoder=encoder,
                    agent="locomo-bench",
                )
                print(f"[{sample_id}] building relation edges ...", flush=True)
                begin = time.perf_counter()
                try:
                    result = mem.build_edges(since_ts=0.0, client=client)
                finally:
                    mem.close()
                elapsed_edge = time.perf_counter() - begin
                stats = edge_stats(db_path)
                edge_results[sample_id] = {
                    **stats,
                    "build": result,
                    "elapsed_sec": round(elapsed_edge, 2),
                }
                print(
                    f"[{sample_id}] edges: pairs={stats['pairs']} edges={stats['edges']} "
                    f"{stats['by_rel']} skipped={result.get('skipped')} "
                    f"({elapsed_edge:.1f}s)"
                )
                if result.get("skipped") in ("jev-unavailable", "jev-error"):
                    edge_ready = False
            if not edge_ready:
                eprint("decision: edge pass failed; full arms will be skipped")

    arm_names = list(ARM_ORDER)
    if not edge_ready:
        arm_names = [name for name in arm_names if name not in ("full_default", "full_wide")]

    records, misses, scored, skipped = evaluate(
        samples,
        metas,
        base_settings=base_settings,
        encoder=encoder,
        arm_names=arm_names,
        edge_ready=edge_ready,
    )

    print()
    print("=" * 132)
    print("LoCoMo retrieval ablation — percentages are question-level; MRR is mean reciprocal rank")
    print("=" * 132)
    for name in arm_names:
        spec = ARM_SPECS[name]
        print(
            f"[{name}] budget={spec['budget']} max_items={spec['max_items']} "
            f"top_k={spec['top_k']} "
            f"encoder={'on' if spec['encoder'] else 'off'} fts={'on' if spec['fts'] else 'off'} "
            f"edges={'on' if spec['edges'] else 'off'}"
        )
    print()
    print_table(records, arm_names, scope="all")
    print_table(records, arm_names, scope="reachable")
    print_markers(records, arm_names)
    print_miss_summary(misses)

    report = build_report(
        args=args,
        samples=samples,
        records=records,
        misses=misses,
        edge_results=edge_results,
        edge_ready=edge_ready,
        scored=scored,
        skipped=skipped,
        elapsed=time.perf_counter() - started,
    )
    out_path = Path(args.out).expanduser()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    misses_payload = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "top_k": base_settings.recall.top_k,
        "min_score": base_settings.recall.min_score,
        "budget_tokens": ARM_SPECS["hybrid_default"]["budget"],
        "max_items": ARM_SPECS["hybrid_default"]["max_items"],
        "arms": {
            name: {
                "summary": summarise_misses(rows),
                "questions": rows,
            }
            for name, rows in misses.items()
        },
    }
    MISSES_OUT.parent.mkdir(parents=True, exist_ok=True)
    MISSES_OUT.write_text(json.dumps(misses_payload, ensure_ascii=False, indent=2), encoding="utf-8")

    print()
    print(f"report: {out_path}")
    print(f"misses: {MISSES_OUT}")
    print(
        f"done in {report['elapsed_sec']:.1f}s — {scored} scored, "
        f"{skipped} skipped (no evidence), {len(samples)} samples, {len(arm_names)} arms"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())