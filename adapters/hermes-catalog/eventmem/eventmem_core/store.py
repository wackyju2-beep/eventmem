"""All SQL for eventmem: events, projects, artifacts, edges, FTS5, forget.


Caller-visible guarantees that are easy to get wrong:

* **Event dicts** always have the contract shape
  ``{id, ts, kind, text, project, project_id, session, art_id, src_msg, vec}``.
* **``add_event(project=...)``** refuses names that are not in ``projects`` (``UnknownProject``);
  ``None`` (or ``"unfiled"``, the vocabulary word from §4.3) means unclassified.
* **``add_edge``** is idempotent on ``(src, dst, rel)``: a second insert is ignored, the first
  ``conf``/``decided_by`` win. Nothing is ever duplicated.
* **``chain``** walks 改变/否定 edges in *both* directions (back to predecessors, forward to the
  replacement), with a visited set and a depth cap, so a cyclic graph can never hang recall.
  Events come back sorted by ``(ts, id)``; each carries ``superseded_by`` (later events that
  replaced it, with their ts) and ``invalidated``.
* **``fts_search``** returns SQLite ``bm25()`` scores as-is: **more negative = more relevant**
  (SQLite's own convention). It ORs extracted terms — never the whole query as one phrase, which
  would demand a verbatim match. The trigram tokenizer has a 3-character floor, so a query that
  yields no usable term (e.g. two Chinese characters) falls back to a LIKE scan scored ``-1e-12``,
  same trick localmem's lexical arm uses.
* **``forget``** is physical: event, its edges both ways, its event_projects and its exclusive
  artifact are deleted, the WAL is truncated, and a text-free tombstone (id + sha256) is left.

The connection is WAL, ``foreign_keys=ON``, ``check_same_thread=False`` and guarded by a
re-entrant lock: Hermes prefetches on a worker thread while the agent thread writes events.
"""

from __future__ import annotations

import array
import hashlib
import json
import math
import os
import re
import sqlite3
import threading
from contextlib import contextmanager
import time
from typing import Any, Callable, Iterable, Mapping, Optional, Sequence

try:  # imported as ``eventmem.store`` (package) …
    from .schema import ensure_schema
    from .wakeup import notify as notify_daemon
except ImportError:  # … or as a top-level module by the test scripts / direct import
    from schema import ensure_schema  # type: ignore[no-redef]
    from wakeup import notify as notify_daemon  # type: ignore[no-redef]

KINDS = ("决定", "尝试", "结果", "变更", "教训")
RELS = ("改变", "否定", "重复", "因为", "细化")
VIEWPOINTS = ("user", "agent", "joint", "observed", "unknown")

REL_CHANGE = "改变"
REL_DENY = "否定"
REL_REPEAT = "重复"
#: 入边里有这几种就不再是「活跃链头」（设计 §5，v5）：被取代、被否决、被重复过。
HEAD_KILL_RELS = (REL_CHANGE, REL_DENY, REL_REPEAT)
UNFILED = "unfiled"  # §4.3: the one name that means "no project"

#: Sentinel for "leave this column alone" (``None`` is a real value: 未归类).
_KEEP = object()


_EVENT_COLS = ("e.id, e.ts, e.kind, e.text, e.project_id, e.art_id, e.art_path, "
               "e.src_msg, e.session, e.agent, e.vec, e.user_cue")
_EVENT_SELECT = (
    f"SELECT {_EVENT_COLS}, p.name AS project_name "
    "FROM events e LEFT JOIN projects p ON p.id = e.project_id"
)

# Latin/number runs (keep ``.``/``+``/``#``/``-`` inside, e.g. ``2T``, ``qwen3.5``, ``C++``) and CJK runs.
_TERM_RE = re.compile(r"[A-Za-z0-9_]+(?:[.+#\-][A-Za-z0-9_]+)*|[\u3400-\u9fff]+")


class UnknownProject(Exception):
    """Raised when a project name was not registered. The write is rejected, not silently dropped."""


def _clean_user_cue(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    cleaned = " ".join(value.split())
    return cleaned or None


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _chunks(seq: Sequence[Any], size: int) -> Iterable[Sequence[Any]]:
    for i in range(0, len(seq), size):
        yield seq[i:i + size]


def _placeholders(n: int) -> str:
    return ",".join("?" * n)


def _ts_window(after_ts: "float | None", before_ts: "float | None",
               alias: str = "e") -> tuple[str, list[float]]:
    """闭区间时间窗的 SQL 片段 + 参数（``alias`` 是 events 表别名）。

    返回 ``("", [])`` 时调用方拼出的语句与不带时间窗的版本逐字节相同，老行为不变。
    """
    sql = ""
    params: list[float] = []
    if after_ts is not None:
        sql += f" AND {alias}.ts >= ?"
        params.append(float(after_ts))
    if before_ts is not None:
        sql += f" AND {alias}.ts <= ?"
        params.append(float(before_ts))
    return sql, params


def _ranked(scores: dict[int, float], limit: int) -> list[tuple[int, float]]:
    """``{id: bm25}`` → ``[(id, score)]`` best first (bm25 is negative, so ascending)."""
    return sorted(scores.items(), key=lambda kv: (kv[1], kv[0]))[:limit]


def _event_row(row: sqlite3.Row) -> dict:
    """Map one joined events row to the contract's event dict."""
    vec = row["vec"]
    return {
        "id": int(row["id"]),
        "ts": float(row["ts"]),
        "kind": row["kind"],
        "text": row["text"],
        "project": row["project_name"],
        "project_id": row["project_id"],
        "session": row["session"],
        "agent": row["agent"],
        "art_id": row["art_id"],
        "art_path": row["art_path"],
        "src_msg": row["src_msg"],
        "vec": bytes(vec) if vec is not None else None,
        "user_cue": row["user_cue"],
    }


def _is_newer(a: dict, b: dict) -> bool:
    """True when event ``a`` is strictly later than event ``b`` (ts, then id)."""
    return (float(a.get("ts") or 0.0), int(a.get("id") or 0)) > (
        float(b.get("ts") or 0.0), int(b.get("id") or 0))


def _unit_vector(raw: Any) -> Optional[list[float]]:
    """``events.vec`` (float32 blob) as a unit vector; ``None`` when absent/unusable."""
    if not raw:
        return None
    try:
        values = array.array("f")
        values.frombytes(bytes(raw))
    except (TypeError, ValueError):
        return None
    norm = math.sqrt(sum(v * v for v in values))
    if not norm or not math.isfinite(norm):
        return None
    return [v / norm for v in values]


def _cosine(a: list[float], b: list[float]) -> float:
    """Cosine of two unit vectors (0.0 when the dimensions do not match)."""
    if len(a) != len(b):
        return 0.0
    return float(sum(x * y for x, y in zip(a, b)))


def _as_bytes(vec: Any) -> Optional[bytes]:
    if vec is None:
        return None
    if isinstance(vec, (bytes, bytearray, memoryview)):
        return bytes(vec)
    tobytes = getattr(vec, "tobytes", None)  # numpy arrays are accepted without importing numpy
    if callable(tobytes):
        return tobytes()
    if isinstance(vec, (list, tuple, array.array)):
        # 编码器可以回 list[float]（依赖实现），向量列要的是 float32 字节。
        values = array.array("f", [float(x) for x in vec])
        return values.tobytes()
    raise TypeError(f"vec must be bytes-like, got {type(vec).__name__}")


def _json_dict(raw: Any) -> Optional[dict]:
    """A JSON object column (``probs`` / ``axis_probs``) as a dict; anything else is ``None``."""
    if not raw:
        return None
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def _fts_terms(q: str, max_terms: int = 24) -> list[str]:
    """FTS5 trigram terms: latin tokens as-is, CJK runs as sliding 3-grams.

    A CJK run shorter than 3 characters is dropped — the trigram index has nothing to match it
    against; ``Store.fts_search`` covers that case with a LIKE fallback.
    """
    out: list[str] = []
    for tok in _TERM_RE.findall(q or ""):
        if tok[0].isascii():
            if len(tok) >= 2:
                out.append(tok)
        elif len(tok) < 3:
            continue
        elif len(tok) == 3:
            out.append(tok)
        else:
            out.extend(tok[i:i + 3] for i in range(len(tok) - 2))
    seen: list[str] = []
    for t in out:
        if t not in seen:
            seen.append(t)
    return seen[:max_terms]


class Store:
    """One SQLite connection + every query eventmem needs."""

    def __init__(self, db_path: str | os.PathLike[str]):
        self.db_path = str(db_path)
        if self.db_path != ":memory:":
            parent = os.path.dirname(os.path.abspath(self.db_path))
            if parent:
                os.makedirs(parent, exist_ok=True)
        self._lock = threading.RLock()
        self._dream_tx_depth = 0
        self._conn: Optional[sqlite3.Connection] = sqlite3.connect(
            self.db_path, timeout=10.0, check_same_thread=False
        )
        self._conn.row_factory = sqlite3.Row
        ensure_schema(self._conn)

    # ------------------------------------------------------------------ plumbing

    @property
    def _db(self) -> sqlite3.Connection:
        if self._conn is None:
            raise RuntimeError("Store is closed")
        return self._conn

    def _commit(self) -> None:
        # Dreaming write-intents commit Markdown + metadata as one logical unit: nested
        # dream calls must not commit early while a transaction is active.
        if self._dream_tx_depth <= 0:
            self._db.commit()

    @contextmanager
    def dream_transaction(self):
        """Defer dream mutator commits so an intent's plan lands atomically."""
        with self._lock:
            outer = self._dream_tx_depth == 0
            self._dream_tx_depth += 1
            try:
                if outer and not self._db.in_transaction:
                    self._db.execute("BEGIN IMMEDIATE")
                yield
                if outer:
                    self._db.commit()
            except BaseException:
                if outer:
                    try:
                        self._db.rollback()
                    except sqlite3.Error:
                        pass
                raise
            finally:
                self._dream_tx_depth -= 1

    def cache_version(self) -> Optional[tuple[int, int]]:
        """Cheap connection-local token for cached database-derived results.

        SQLite data_version observes commits from other connections; total_changes
        observes writes through this connection (including vector-only edits). An open
        transaction is not cacheable: a rollback does not undo total_changes.
        """
        with self._lock:
            db = self._db
            if db.in_transaction:
                return None
            return int(db.execute("PRAGMA data_version").fetchone()[0]), db.total_changes

    def close(self) -> None:
        with self._lock:
            if self._conn is not None:
                try:
                    self._conn.commit()
                except sqlite3.Error:
                    pass
                self._conn.close()
                self._conn = None

    def __enter__(self) -> "Store":
        return self

    def __exit__(self, *exc_info: Any) -> None:
        self.close()

    def _select_events(
        self,
        where: str = "",
        params: Sequence[Any] = (),
        order: str = "e.ts ASC, e.id ASC",
        limit: Optional[int] = None,
    ) -> list[dict]:
        sql = _EVENT_SELECT
        if where:
            sql += " WHERE " + where
        sql += " ORDER BY " + order
        if limit is not None:
            sql += " LIMIT ?"
            params = (*params, int(limit))
        return [_event_row(r) for r in self._db.execute(sql, params).fetchall()]

    def _events_by_ids(self, ids: Iterable[int]) -> list[dict]:
        ids = [int(i) for i in ids]
        out: list[dict] = []
        for chunk in _chunks(ids, 400):
            out.extend(self._select_events(f"e.id IN ({_placeholders(len(chunk))})", tuple(chunk)))
        out.sort(key=lambda e: (e["ts"], e["id"]))
        return out

    # ------------------------------------------------------------------ projects

    def add_project(self, name: str) -> int:
        """Register a project. Idempotent: an existing name returns its id unchanged."""
        name = (name or "").strip()
        if not name:
            raise ValueError("project name must be non-empty")
        with self._lock:
            row = self._db.execute("SELECT id FROM projects WHERE name = ?", (name,)).fetchone()
            if row is not None:
                return int(row["id"])
            cur = self._db.execute(
                "INSERT INTO projects(name, status, created_ts) VALUES(?, 'active', ?)",
                (name, time.time()),
            )
            self._db.commit()
            return int(cur.lastrowid)

    def get_project(self, name: str) -> Optional[dict]:
        with self._lock:
            row = self._db.execute(
                "SELECT id, name, status, created_ts FROM projects WHERE name = ?", (name,)
            ).fetchone()
        if row is None:
            return None
        return {"id": int(row["id"]), "name": row["name"], "status": row["status"],
                "created_ts": float(row["created_ts"])}

    def list_projects(self, include_archived: bool = False) -> list[dict]:
        sql = (
            "SELECT p.id, p.name, p.status, p.created_ts, "
            "       (SELECT count(*) FROM event_projects ep WHERE ep.project_id = p.id) AS event_count "
            "FROM projects p"
        )
        params: tuple = ()
        if not include_archived:
            sql += " WHERE p.status != 'archived'"
        sql += " ORDER BY CASE WHEN p.status = 'archived' THEN 1 ELSE 0 END, p.name"
        with self._lock:
            rows = self._db.execute(sql, params).fetchall()
        return [
            {"id": int(r["id"]), "name": r["name"], "status": r["status"],
             "created_ts": float(r["created_ts"]), "event_count": int(r["event_count"])}
            for r in rows
        ]

    def archive_project(self, name: str) -> None:
        with self._lock:
            cur = self._db.execute("UPDATE projects SET status = 'archived' WHERE name = ?", (name,))
            self._db.commit()
        if cur.rowcount == 0:
            raise UnknownProject(name)

    def require_project(self, name: str) -> int:
        """Id of an existing project; ``UnknownProject`` otherwise."""
        with self._lock:
            row = self._db.execute("SELECT id FROM projects WHERE name = ?", ((name or "").strip(),)).fetchone()
        if row is None:
            raise UnknownProject(f"unknown project: {name!r}")
        return int(row["id"])

    def _resolve_project(self, name: Optional[str]) -> Optional[int]:
        """``None``/``""``/``unfiled`` → NULL; an existing name → id; anything else → UnknownProject."""
        if name is None:
            return None
        name = str(name).strip()
        if not name:
            return None
        row = self._db.execute("SELECT id FROM projects WHERE name = ?", (name,)).fetchone()
        if row is not None:
            return int(row["id"])
        if name.lower() == UNFILED:
            return None
        raise UnknownProject(f"unknown project: {name!r}")

    # ------------------------------------------------------- session stickiness
    # Not in the contract's Store list, but §3's session_project table has no other owner.

    def set_session_project(self, session_id: str, project: Optional[str]) -> None:
        with self._lock:
            pid = self._resolve_project(project)
            self._db.execute(
                "INSERT INTO session_project(session_id, project_id, ts) VALUES(?,?,?) "
                "ON CONFLICT(session_id) DO UPDATE SET project_id = excluded.project_id, ts = excluded.ts",
                (session_id, pid, time.time()),
            )
            self._db.commit()

    def get_session_project(self, session_id: str) -> Optional[dict]:
        with self._lock:
            row = self._db.execute(
                "SELECT sp.session_id, sp.project_id, p.name AS project_name "
                "FROM session_project sp LEFT JOIN projects p ON p.id = sp.project_id "
                "WHERE sp.session_id = ?",
                (session_id,),
            ).fetchone()
        if row is None:
            return None
        return {"session_id": row["session_id"], "project_id": row["project_id"],
                "project": row["project_name"]}

    # ------------------------------------------------------------------ events

    def add_event(
        self,
        kind: str,
        text: str,
        *,
        ts: Optional[float] = None,
        project: Optional[str] = None,
        session: Optional[str] = None,
        src_msg: Optional[int] = None,
        art_id: Optional[int] = None,
        art_path: Optional[str] = None,
        extra_projects: Optional[list[str]] = None,
        agent: Optional[str] = None,
        vec: Optional[bytes] = None,
        reseat: bool = False,
        viewpoint: Optional[str] = None,
        user_cue: Optional[str] = None,
    ) -> int:
        """Append one event. ``project`` must already exist (or be None/``unfiled``)."""
        if kind not in KINDS:
            raise ValueError(f"kind must be one of {KINDS}, got {kind!r}")
        text = (text or "").strip()
        if not text:
            raise ValueError("event text must be non-empty")
        ts = float(ts) if ts is not None else time.time()
        art_path = (art_path or "").strip() or None
        viewpoint = str(viewpoint or "unknown").strip().lower() or "unknown"
        if viewpoint not in VIEWPOINTS:
            raise ValueError(f"viewpoint must be one of {VIEWPOINTS}, got {viewpoint!r}")
        cue = _clean_user_cue(user_cue)

        # 墓碑只拦「从旧消息重新抽取」这条路（src_msg 非空 = backfill/回填）；模型在当下
        # 重新写下同一句话是合法的新事件，不能因为曾经忘过就永远拒绝。
        if src_msg is not None and self.is_tombstoned_text(text):
            raise ValueError("event text was forgotten (tombstone); refusing to re-add it")

        with self._lock:
            try:
                pid = self._resolve_project(project)
                extra_ids: list[int] = []
                for name in extra_projects or ():
                    xid = self._resolve_project(name)
                    if xid is not None and xid != pid and xid not in extra_ids:
                        extra_ids.append(xid)

                cur = self._db.execute(
                    "INSERT INTO events(ts, kind, text, project_id, art_id, art_path, src_msg, session, agent, vec, viewpoint, user_cue) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
                    (ts, kind, text, pid, art_id, art_path, src_msg, session,
                     (agent or "").strip() or None, _as_bytes(vec), viewpoint, cue),
                )
                eid = int(cur.lastrowid)
                if pid is not None:
                    self._db.execute(
                        "INSERT INTO event_projects(event_id, project_id, is_primary) VALUES(?,?,1)",
                        (eid, pid),
                    )
                for xid in extra_ids:
                    self._db.execute(
                        "INSERT INTO event_projects(event_id, project_id, is_primary) VALUES(?,?,0)",
                        (eid, xid),
                    )
                if reseat:
                    self.mark_reseat([eid])
                self._db.commit()
            except BaseException:
                self._db.rollback()
                raise
            notify_daemon(self.db_path)
            return eid

    def get_event(self, eid: int) -> Optional[dict]:
        with self._lock:
            row = self._db.execute(_EVENT_SELECT + " WHERE e.id = ?", (eid,)).fetchone()
        return _event_row(row) if row is not None else None

    def get_events(self, ids: list[int]) -> list[dict]:
        """Events for ``ids``, in the order given, missing ids skipped."""
        if not ids:
            return []
        found = {e["id"]: e for e in self._events_by_ids(ids)}
        out: list[dict] = []
        for i in ids:
            ev = found.get(int(i))
            if ev is not None:
                out.append(ev)
        return out

    def update_vec(self, eid: int, vec: bytes) -> None:
        """Set/replace the embedding. Unknown ids are a no-op (background passes race forgets)."""
        with self._lock:
            self._db.execute("UPDATE events SET vec = ? WHERE id = ?", (_as_bytes(vec), eid))
            self._db.commit()

    def update_vecs(self, pairs: Sequence[tuple[int, Optional[bytes]]],
                    *, meta: Optional[Mapping[str, str]] = None) -> int:
        """Batch-update embeddings (and optional meta keys) in one transaction.

        ``meta`` is written in the same SQLite transaction as the vector updates so a
        re-embed pass can commit its signature/dimension atomically with the vectors.
        """
        rows = [(_as_bytes(vec), int(eid)) for eid, vec in pairs]
        if not rows:
            return 0
        with self._lock:
            try:
                self._db.executemany("UPDATE events SET vec = ? WHERE id = ?", rows)
                if meta:
                    self._db.executemany(
                        "INSERT INTO meta(key, value) VALUES(?, ?) "
                        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                        [(str(k), str(v)) for k, v in meta.items()],
                    )
                self._db.commit()
            except Exception:
                self._db.rollback()
                raise
        return len(rows)

    def iter_events(self) -> list[dict]:
        """All events in ascending id order (used by reembed)."""
        with self._lock:
            return self._select_events(order="e.id ASC")

    def vector_stats(self) -> dict[str, Any]:
        """Return stored vector counts/dims and recorded embedding metadata."""
        with self._lock:
            rows = self._db.execute(
                "SELECT length(vec) AS nbytes, count(*) AS cnt "
                "FROM events WHERE vec IS NOT NULL GROUP BY length(vec)"
            ).fetchall()
            dims: dict[int, int] = {}
            total = 0
            for r in rows:
                nbytes = int(r["nbytes"] or 0)
                cnt = int(r["cnt"] or 0)
                total += cnt
                if nbytes > 0 and nbytes % 4 == 0:
                    dim = nbytes // 4
                    dims[dim] = dims.get(dim, 0) + cnt
                else:
                    dims[0] = dims.get(0, 0) + cnt
            sig = self.get_meta("embed_signature", "") or ""
            raw_dim = self.get_meta("embed_dim", "") or ""
            try:
                embed_dim = int(raw_dim) if raw_dim else 0
            except (TypeError, ValueError):
                embed_dim = 0
        return {
            "events_with_vec": total,
            "dims": dims,
            "embed_signature": sig,
            "embed_dim": embed_dim,
        }

    def session_window(
        self, session: str, center_id: int, before: int = 2, after: int = 2
    ) -> list[dict]:
        """``before`` events + ``center_id`` + ``after`` events, same session, ts ascending."""
        if session is None:
            return []
        before = max(0, int(before))
        after = max(0, int(after))
        with self._lock:
            center = self._db.execute(
                _EVENT_SELECT + " WHERE e.id = ? AND e.session = ?", (center_id, session)
            ).fetchone()
            if center is None:
                return []
            cts = float(center["ts"])
            earlier = self._select_events(
                "e.session = ? AND (e.ts < ? OR (e.ts = ? AND e.id < ?))",
                (session, cts, cts, int(center_id)),
                order="e.ts DESC, e.id DESC",
                limit=before,
            )
            later = self._select_events(
                "e.session = ? AND (e.ts > ? OR (e.ts = ? AND e.id > ?))",
                (session, cts, cts, int(center_id)),
                order="e.ts ASC, e.id ASC",
                limit=after,
            )
            out = earlier + [_event_row(center)] + later
            out.sort(key=lambda e: (e["ts"], e["id"]))
            return out

    def project_events(self, project_id: int) -> list[dict]:
        """Every event touching ``project_id`` — primary or secondary — ts ascending."""
        with self._lock:
            return self._select_events(
                "e.project_id = ? OR e.id IN "
                "(SELECT event_id FROM event_projects WHERE project_id = ?)",
                (int(project_id), int(project_id)),
            )

    def project_event_ranks(self, event_ids: Iterable[int]) -> dict[int, int]:
        """Map each event id to its 0-based newest-first rank within its primary project."""
        wanted: list[int] = []
        seen: set[int] = set()
        for raw in event_ids:
            try:
                eid = int(raw)
            except (TypeError, ValueError):
                continue
            if eid not in seen:
                seen.add(eid)
                wanted.append(eid)
        if not wanted:
            return {}
        placeholders = ",".join("?" * len(wanted))
        by_project: dict[Optional[int], set[int]] = {}
        with self._lock:
            rows = self._db.execute(
                f"SELECT id, project_id FROM events WHERE id IN ({placeholders})",
                wanted,
            ).fetchall()
            for r in rows:
                pid = None if r["project_id"] is None else int(r["project_id"])
                by_project.setdefault(pid, set()).add(int(r["id"]))
            ranks: dict[int, int] = {}
            for pid, targets in by_project.items():
                if pid is None:
                    cur = self._db.execute(
                        "SELECT id FROM events WHERE project_id IS NULL ORDER BY ts DESC, id DESC"
                    )
                else:
                    cur = self._db.execute(
                        "SELECT id FROM events WHERE project_id = ? ORDER BY ts DESC, id DESC",
                        (pid,),
                    )
                remaining = set(targets)
                for idx, row in enumerate(cur):
                    rid = int(row["id"])
                    if rid in remaining:
                        ranks[rid] = idx
                        remaining.remove(rid)
                        if not remaining:
                            break
        return ranks

    def recent_events(self, since_ts: float) -> list[dict]:
        with self._lock:
            return self._select_events("e.ts >= ?", (float(since_ts),))

    # ----------------------------------------------------------------- artifacts

    def add_artifact(self, kind: str, text: str, src_msg: Optional[int] = None) -> int:
        """Store raw text once per sha256 — the same command/log gets one id forever."""
        text = text if isinstance(text, str) else str(text)
        sha = _sha256(text)
        with self._lock:
            row = self._db.execute("SELECT id FROM artifacts WHERE sha = ?", (sha,)).fetchone()
            if row is not None:
                return int(row["id"])
            cur = self._db.execute(
                "INSERT INTO artifacts(sha, kind, text, src_msg) VALUES(?,?,?,?)",
                (sha, kind, text, src_msg),
            )
            self._db.commit()
            return int(cur.lastrowid)

    def get_artifact(self, aid: int) -> Optional[dict]:
        with self._lock:
            row = self._db.execute(
                "SELECT id, sha, kind, text, src_msg FROM artifacts WHERE id = ?", (aid,)
            ).fetchone()
        if row is None:
            return None
        return {"id": int(row["id"]), "sha": row["sha"], "kind": row["kind"],
                "text": row["text"], "src_msg": row["src_msg"]}

    # --------------------------------------------------------------------- meta

    def count_events_since(self, ts: float) -> int:
        """How many events are strictly newer than ``ts``.

        The link worker's "is there anything to do?" probe: a cheap count that lets it
        return to sleep without starting the decision service.
        """
        with self._lock:
            row = self._db.execute(
                "SELECT count(*) FROM events WHERE ts > ?", (float(ts),)
            ).fetchone()
        return int(row[0]) if row else 0

    def get_meta(self, key: str, default: Optional[str] = None) -> Optional[str]:
        """Read one ``meta`` value (schema version, nightly cursor); ``default`` when absent."""
        with self._lock:
            row = self._db.execute("SELECT value FROM meta WHERE key = ?", (str(key),)).fetchone()
        return default if row is None else str(row["value"])

    def set_meta(self, key: str, value: str) -> None:
        """Insert or replace one ``meta`` value."""
        with self._lock:
            self._db.execute(
                "INSERT INTO meta(key, value) VALUES(?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (str(key), str(value)),
            )
            self._db.commit()

    def advance_meta_ts(self, key: str, value: float) -> bool:
        """Move a timestamp cursor forward only; returns True when it moved.

        Several Hermes processes (dashboard, gateway, per-session backend) each run a link
        worker against the same database, so a pass that started earlier can finish later.
        A plain write would let the older pass rewind the cursor and make the next one redo
        work that is already done; the cursor is a high-water mark, never a last-writer.
        """
        val = float(value)
        if not math.isfinite(val) or val <= 0.0:
            return False
        formatted = "%.6f" % val
        with self._lock:
            cur = self._db.execute(
                "INSERT INTO meta(key, value) VALUES(?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value "
                "WHERE CAST(meta.value AS REAL) < CAST(excluded.value AS REAL)",
                (str(key), formatted),
            )
            moved = bool(cur.rowcount and cur.rowcount > 0)
            self._db.commit()
        return moved

    def wal_truncate(self) -> None:
        """Best-effort WAL truncate after a committed forget transaction."""
        with self._lock:
            if self._dream_tx_depth <= 0:
                try:
                    self._db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                except sqlite3.Error:
                    pass

    def clear_meta_if(self, key: str, expect: str) -> bool:
        """Compare-and-set delete: drop the row only while it still holds ``expect``.

        The graph leaves a "reseat" marker (``nightly.RESEAT_KEY``) when a batch edit changes a
        project; the worker consumes it and clears it here.  Clearing unconditionally would
        throw away a marker written *during* the pass it just ran.
        """
        with self._lock:
            cur = self._db.execute(
                "DELETE FROM meta WHERE key = ? AND value = ?", (str(key), str(expect))
            )
            self._db.commit()
        return bool(cur.rowcount)

    # --------------------------------------------------------------------- edges

    def add_edge(
        self,
        src: int,
        dst: int,
        rel: str,
        conf: float,
        decided_by: str,
        cross: Optional[int] = None,
        probs: Optional[dict] = None,
        backend: str = "",
    ) -> None:
        """Insert a relation; a repeated ``(src, dst, rel)`` is ignored, never duplicated.

        ``probs`` is the raw distribution the chosen label came from (axis: 4 entries with the
        server's none option; detail: 3).  It is kept so a later margin/selection change can be
        re-evaluated from the database instead of re-running the model.

        ``backend`` is *which* decision backend produced it (a pack name, or ``default`` for the
        legacy single endpoint).  Two models answer differently, so a threshold recomputed over
        one distribution must not silently absorb the other's edges.
        """
        if rel not in RELS:
            raise ValueError(f"rel must be one of {RELS}, got {rel!r}")
        blob = json.dumps(probs, ensure_ascii=False, sort_keys=True) if probs else None
        with self._lock:
            if cross is None:
                cross = self._infer_cross(int(src), int(dst))
            self._db.execute(
                "INSERT OR IGNORE INTO edges(src, dst, rel, conf, decided_by, cross, probs, backend) "
                "SELECT ?,?,?,?,?,?,?,? WHERE ? != 'jev' OR NOT EXISTS "
                "(SELECT 1 FROM edge_deletions WHERE src=? AND dst=?)",
                (int(src), int(dst), rel, float(conf), decided_by, int(cross), blob, str(backend),
                 decided_by, int(src), int(dst)),
            )
            self._db.commit()

    def recalibrate(self, policy, *, token=None, historical_scale=None):
        """Preview or atomically apply a snapshot. No model calls or schema changes.

        A whole pair is skipped on incomplete distributions, missing/edited events, or any
        human/other/manual edge. This prevents contradictory partial updates of either axis.
        ``historical_scale='conditional'`` explicitly opts into interpreting complete
        conditional-form archives; provenance is otherwise unknown. The option is bound
        into the preview token. Original archive and edge distributions remain unchanged.
        """
        import hashlib
        import math
        from dataclasses import asdict
        from .nightly import _accepted, _AXIS_RELS, _DETAIL_RELS, NONE_LABEL
        from .providers import probability_scale
        if historical_scale not in (None, 'conditional'):
            raise ValueError('historical_scale must be None or conditional')

        def distribution(raw, labels):
            try:
                obj = json.loads(raw)
                if not isinstance(obj, dict) or set(obj) != set(labels) | {NONE_LABEL}:
                    return None
                if any(isinstance(v, bool) or not isinstance(v, (int, float)) or
                       not math.isfinite(v) or v < 0 or v > 1 for v in obj.values()):
                    return None
                scale = probability_scale((obj[k] for k in labels), obj[NONE_LABEL])
                if scale is None or (scale == 'conditional' and historical_scale != 'conditional'):
                    return None
                return obj
            except (TypeError, ValueError):
                return None

        def answer(dist):
            probs = {k: v for k, v in dist.items() if k != NONE_LABEL}
            return {'probabilities': probs, 'none': dist[NONE_LABEL],
                    'probability_scale': probability_scale(probs.values(), dist[NONE_LABEL])}

        with self._lock:
            db = self._db
            db.execute('BEGIN IMMEDIATE' if token is not None else 'BEGIN')
            try:
                pairs = [dict(r) for r in db.execute('SELECT * FROM pair_evals ORDER BY src,dst')]
                edges = [dict(r) for r in db.execute('SELECT * FROM edges ORDER BY src,dst,rel')]
                deletions = [dict(r) for r in db.execute('SELECT * FROM edge_deletions ORDER BY src,dst,rel')]
                events = [dict(r) for r in db.execute('SELECT id, project_id, edited_ts FROM events ORDER BY id')]
                snapshot = {'pairs': pairs, 'edges': edges, 'deletions': deletions,
                            'events': events, 'policy': asdict(policy),
                            'historical_scale': historical_scale}
                digest = hashlib.sha256(json.dumps(snapshot, ensure_ascii=False, sort_keys=True,
                                                     separators=(',', ':'), allow_nan=False).encode()).hexdigest()
                if token is not None and token != digest:
                    raise ValueError('stale preview')
                by_pair = {}
                for edge in edges:
                    by_pair.setdefault((edge['src'], edge['dst']), []).append(edge)
                by_id = {e['id']: e for e in events}
                added = {r: 0 for r in RELS}
                removed = {r: 0 for r in RELS}
                skipped = 0
                deleted_pairs = {(d['src'], d['dst']) for d in deletions}
                manual_deletion_pairs = 0
                deletes, inserts, labels_update, conf_updates = [], [], [], []
                for pair in pairs:
                    src, dst = pair['src'], pair['dst']
                    old = by_pair.get((src, dst), [])
                    a, b = by_id.get(src), by_id.get(dst)
                    axis = distribution(pair['axis_probs'], _AXIS_RELS)
                    detail = distribution(pair['detail_probs'], _DETAIL_RELS)
                    def matches_eval(edge):
                        labels, expected = ((_AXIS_RELS, axis) if edge['rel'] in _AXIS_RELS
                                            else (_DETAIL_RELS, detail))
                        if expected is None:
                            return False
                        return distribution(edge['probs'], labels) == expected
                    expected_old = {pair['axis_label']} if pair['axis_label'] else set()
                    if pair['axis_label'] != '重复' and pair['detail_label']:
                        expected_old.add(pair['detail_label'])
                    if (src, dst) in deleted_pairs or (dst, src) in deleted_pairs:
                        manual_deletion_pairs += 1
                        skipped += 1
                        continue
                    if (not a or not b or a['edited_ts'] is not None or b['edited_ts'] is not None
                            or axis is None or (detail is None and pair['axis_label'] != '重复')
                            or not expected_old.issubset({e['rel'] for e in old}) or any(
                                e['decided_by'] != 'jev' or e['edited_ts'] is not None
                                or not matches_eval(e) for e in old)):
                        skipped += 1
                        continue
                    axis_hit = _accepted(answer(axis), _AXIS_RELS, policy.margin, policy)
                    detail_hit = None if (detail is None or (axis_hit and axis_hit[0] == '重复')) else _accepted(
                        answer(detail), _DETAIL_RELS, policy.margin, policy)
                    desired = {h[0]: h for h in (axis_hit, detail_hit) if h is not None}
                    labels_update.append((axis_hit[0] if axis_hit else None,
                                          detail_hit[0] if detail_hit else None, src, dst))
                    existing = {e['rel']: e for e in old}
                    for rel in existing.keys() & desired.keys():
                        dist = axis if rel in _AXIS_RELS else detail
                        if (historical_scale == 'conditional' and
                                probability_scale((dist[k] for k in (_AXIS_RELS if rel in _AXIS_RELS else _DETAIL_RELS)),
                                                  dist[NONE_LABEL]) == 'conditional' and
                                existing[rel]['conf'] != desired[rel][1]):
                            conf_updates.append((desired[rel][1], src, dst, rel))
                    for rel in existing.keys() - desired.keys():
                        removed[rel] += 1
                        deletes.append((src, dst, rel))
                    for rel in desired.keys() - existing.keys():
                        hit = desired[rel]
                        added[rel] += 1
                        cross = int(a['project_id'] is not None and b['project_id'] is not None
                                    and a['project_id'] != b['project_id'])
                        inserts.append((src, dst, rel, hit[1], 'jev', cross,
                                        json.dumps(hit[2], ensure_ascii=False, sort_keys=True), ''))
                if token is not None:
                    db.executemany('DELETE FROM edges WHERE src=? AND dst=? AND rel=?', deletes)
                    db.executemany('INSERT INTO edges(src,dst,rel,conf,decided_by,cross,probs,backend) '
                                   'VALUES(?,?,?,?,?,?,?,?)', inserts)
                    db.executemany('UPDATE pair_evals SET axis_label=?, detail_label=? '
                                   'WHERE src=? AND dst=?', labels_update)
                    db.executemany('UPDATE edges SET conf=? WHERE src=? AND dst=? AND rel=?', conf_updates)
                db.commit()
                archived = {(p['src'], p['dst']) for p in pairs}
                uncovered = sum(1 for e in edges if e['decided_by'] == 'jev'
                                and (e['src'], e['dst']) not in archived)
                return {'token': digest, 'added': added, 'removed': removed, 'skipped': skipped,
                        'confidence_updates': len(conf_updates),
                        'uncovered_jev_edges': uncovered, 'manual_deletion_pairs': manual_deletion_pairs,
                        'legacy_deletions_unknown': True}
            except Exception:
                db.rollback()
                raise

    # ------------------------------------------------ 当前状态解析（v10 之后）

    def resolve_head(self, eid: int, *, max_hops: int = 3, min_cos: float = 0.0,
                     rels: Sequence[str] = (REL_CHANGE,)) -> Optional[dict]:
        """Follow 改变 successors to the current value of the same slot.

        Only 改变 (a 否定 offers no replacement, so it is not a value to walk to), only a
        **single** successor per step (two successors = we cannot tell which branch is the
        value), and only while the two events look like the same thing (``cos >= min_cos``).
        Returns ``{"event", "hops"}`` when the walk moved at least one hop, else ``None`` —
        a refused walk must leave the caller on exactly the behaviour it had before.

        This is deliberately *not* transitive closure: in the production graph 改变/否定 is
        one 356-node blob, and walking it returns "whatever happened last", which is worse
        than the one hop recall already gives.
        """
        rels = tuple(r for r in (rels or ()) if r in RELS) or (REL_CHANGE,)
        with self._lock:
            cur = self.get_event(int(eid))
            if not cur:
                return None
            hops = 0
            seen = {int(cur["id"])}
            cur_vec = _unit_vector(cur.get("vec"))
            cap = max(0, int(max_hops))
            while True:
                rows = self._db.execute(
                    "SELECT g.src FROM edges g JOIN events s ON s.id = g.src "
                    "JOIN events d ON d.id = g.dst "
                    f"WHERE g.dst = ? AND g.rel IN ({_placeholders(len(rels))}) "
                    "AND (s.ts > d.ts OR (s.ts = d.ts AND s.id > d.id))",
                    (int(cur["id"]), *rels),
                ).fetchall()
                nxt = sorted({int(r[0]) for r in rows} - seen)
                if not nxt:
                    break                  # 没有后继：这就是当前值
                if len(nxt) != 1:
                    return None            # 分叉：不知道哪条是当前值，什么都不宣称
                if hops >= cap:
                    return None            # 还没走到尽头：可能是中间态，不宣称
                cand = self.get_event(nxt[0])
                if not cand or not _is_newer(cand, cur):
                    break
                cand_vec = _unit_vector(cand.get("vec"))
                if min_cos and cur_vec and cand_vec and _cosine(cur_vec, cand_vec) < float(min_cos):
                    return None            # 换了别的东西：中间态不是当前值
                cur, cur_vec = cand, cand_vec
                seen.add(int(cand["id"]))
                hops += 1
            if hops == 0:
                return None
            # 被否定的末端没有「当前值」可宣称：A ←B(改变)←C(否定) 时 B 已失效。
            negated = self._db.execute(
                "SELECT 1 FROM edges g JOIN events s ON s.id = g.src "
                "JOIN events d ON d.id = g.dst "
                "WHERE g.dst = ? AND g.rel = ? "
                "AND (s.ts > d.ts OR (s.ts = d.ts AND s.id > d.id)) LIMIT 1",
                (int(cur["id"]), REL_DENY),
            ).fetchone()
            if negated is not None:
                return None
            return {"event": cur, "hops": hops}

    def clear_edges(self) -> int:
        """Delete every edge (the graph's bulk "start over").  Tombstones are untouched."""
        with self._lock:
            cur = self._db.execute("DELETE FROM edges")
            self._db.commit()
        return int(cur.rowcount or 0)

    # ------------------------------------------------ 回合抽取失败（v10）

    def add_extract_failure(self, reason: str, detail: str = "", *, session: Optional[str] = None,
                            ts: Optional[float] = None, keep: int = 200) -> int:
        """Record one failed turn-end extraction; no event is written for that turn.

        Kept as a *notice*, not an event: the turn produced nothing worth remembering, and
        what an operator needs to see is the failure (a broken aux model), not a mechanical
        restatement of the question.  Retention is capped so a permanently broken model
        cannot grow the file without bound.
        """
        stamp = float(ts if ts is not None else time.time())
        with self._lock:
            cur = self._db.execute(
                "INSERT INTO extract_failures(ts, session, reason, detail) VALUES(?,?,?,?)",
                (stamp, session or None, str(reason or "unknown"), (detail or "")[:400]),
            )
            cap = max(1, int(keep))
            self._db.execute(
                "DELETE FROM extract_failures WHERE id NOT IN "
                "(SELECT id FROM extract_failures ORDER BY id DESC LIMIT ?)",
                (cap,),
            )
            self._db.commit()
        return int(cur.lastrowid or 0)

    def extract_failures(self, limit: int = 5) -> list[dict]:
        """Newest first: ``{id, ts, session, reason, detail}``."""
        with self._lock:
            rows = self._db.execute(
                "SELECT id, ts, session, reason, detail FROM extract_failures "
                "ORDER BY ts DESC, id DESC LIMIT ?", (max(1, int(limit)),),
            ).fetchall()
        return [{"id": int(r["id"]), "ts": float(r["ts"]), "session": r["session"],
                 "reason": r["reason"], "detail": r["detail"]} for r in rows]

    def clear_extract_failures(self) -> int:
        with self._lock:
            cur = self._db.execute("DELETE FROM extract_failures")
            self._db.commit()
        return int(cur.rowcount or 0)

    # ------------------------------------------------ manual edits (可视化界面)

    def update_event(
        self,
        eid: int,
        *,
        text: Optional[str] = None,
        kind: Optional[str] = None,
        project_id: Any = _KEEP,
        edited_ts: Optional[float] = None,
        vec: Any = None,
        viewpoint: Optional[str] = None,
        user_cue: Any = _KEEP,
    ) -> bool:
        """Edit an event's text/kind/project and stamp ``edited_ts`` (rainbow highlight in the graph).

        The FTS trigger keeps the lexical index in sync.  ``vec`` is optional on purpose: a
        typo fix does not have to evict the event from the vector arm, so the caller decides
        whether to re-encode (the graph's editor always does — its button says so).

        ``project_id`` is a sentinel-guarded column: omit it to leave the project alone, pass
        ``None`` for 未归类.  Moving the project also moves the ``is_primary`` membership row in
        the same transaction — candidate selection reads ``event_projects``, and the partial
        unique index allows exactly one primary row per event.
        """
        sets: list[str] = []
        params: list[Any] = []
        if text is not None:
            text = text.strip()
            if not text:
                raise ValueError("text must be non-empty")
            sets.append("text = ?")
            params.append(text)
        if kind is not None:
            if kind not in KINDS:
                raise ValueError(f"kind must be one of {KINDS}, got {kind!r}")
            sets.append("kind = ?")
            params.append(kind)
        move_project = project_id is not _KEEP
        if move_project:
            sets.append("project_id = ?")
            params.append(None if project_id is None else int(project_id))
        if viewpoint is not None:
            viewpoint = str(viewpoint).strip().lower()
            if viewpoint not in VIEWPOINTS:
                raise ValueError(f"viewpoint must be one of {VIEWPOINTS}, got {viewpoint!r}")
            sets.append("viewpoint = ?")
            params.append(viewpoint)
        if user_cue is not _KEEP:
            sets.append("user_cue = ?")
            params.append(_clean_user_cue(user_cue))
        if not sets:
            return False
        if vec is not None:
            sets.append("vec = ?")
            params.append(_as_bytes(vec))
        sets.append("edited_ts = ?")
        params.append(float(edited_ts if edited_ts is not None else time.time()))
        params.append(int(eid))
        with self._lock:
            try:
                cur = self._db.execute(f"UPDATE events SET {', '.join(sets)} WHERE id = ?", params)
                if move_project and cur.rowcount > 0:
                    self._db.execute(
                        "DELETE FROM event_projects WHERE is_primary = 1 AND event_id = ?", (int(eid),)
                    )
                    if project_id is not None:
                        self._db.execute(
                            "INSERT INTO event_projects(event_id, project_id, is_primary) "
                            "VALUES(?,?,1) ON CONFLICT(event_id, project_id) DO UPDATE SET is_primary = 1",
                            (int(eid), int(project_id)),
                        )
                self._db.commit()
            except BaseException:
                self._db.rollback()
                raise
        return cur.rowcount > 0

    def set_edge(
        self,
        src: int,
        dst: int,
        rel: str,
        conf: float = 0.5,
        *,
        old_rel: Optional[str] = None,
        edited_ts: Optional[float] = None,
    ) -> None:
        """Write a human relation (``decided_by='human'``), optionally replacing ``old_rel``."""
        if rel not in RELS:
            raise ValueError(f"rel must be one of {RELS}, got {rel!r}")
        stamp = float(edited_ts if edited_ts is not None else time.time())
        with self._lock:
            try:
                cross = self._infer_cross(int(src), int(dst))
                if old_rel and old_rel != rel:
                    self._db.execute(
                        "INSERT OR REPLACE INTO edge_deletions(src,dst,rel,ts) "
                        "SELECT src,dst,rel,? FROM edges WHERE src=? AND dst=? AND rel=?",
                        (stamp, int(src), int(dst), old_rel),
                    )
                    self._db.execute(
                        "DELETE FROM edges WHERE src = ? AND dst = ? AND rel = ?",
                        (int(src), int(dst), old_rel),
                    )
                self._db.execute(
                    "INSERT INTO edges(src, dst, rel, conf, decided_by, cross, probs, edited_ts) "
                    "VALUES(?,?,?,?, 'human', ?, NULL, ?) "
                    "ON CONFLICT(src, dst, rel) DO UPDATE SET "
                    "conf = excluded.conf, decided_by = 'human', cross = excluded.cross, "
                    "probs = NULL, edited_ts = excluded.edited_ts",
                    (int(src), int(dst), rel, float(conf), int(cross), stamp),
                )
                self._db.commit()
            except BaseException:
                self._db.rollback()
                raise

    def delete_edge(self, src: int, dst: int, rel: str) -> bool:
        with self._lock:
            try:
                self._db.execute(
                    "INSERT OR REPLACE INTO edge_deletions(src,dst,rel,ts) "
                    "SELECT src,dst,rel,? FROM edges WHERE src=? AND dst=? AND rel=?",
                    (time.time(), int(src), int(dst), rel),
                )
                cur = self._db.execute(
                    "DELETE FROM edges WHERE src = ? AND dst = ? AND rel = ?",
                    (int(src), int(dst), rel),
                )
                self._db.commit()
            except Exception:
                self._db.rollback()
                raise
        return cur.rowcount > 0

    def add_pair_eval(
        self,
        src: int,
        dst: int,
        *,
        axis_probs: Optional[dict] = None,
        detail_probs: Optional[dict] = None,
        axis_label: Optional[str] = None,
        detail_label: Optional[str] = None,
        ts: Optional[float] = None,
    ) -> None:
        """Record one evaluated pair — including the ones that produced no edge (grey lines)."""
        with self._lock:
            self._db.execute(
                "INSERT INTO pair_evals(src, dst, axis_probs, detail_probs, axis_label, "
                "detail_label, ts) VALUES(?,?,?,?,?,?,?) "
                "ON CONFLICT(src, dst) DO UPDATE SET axis_probs = excluded.axis_probs, "
                "detail_probs = excluded.detail_probs, axis_label = excluded.axis_label, "
                "detail_label = excluded.detail_label, ts = excluded.ts",
                (
                    int(src),
                    int(dst),
                    json.dumps(axis_probs, ensure_ascii=False, sort_keys=True) if axis_probs else None,
                    json.dumps(detail_probs, ensure_ascii=False, sort_keys=True) if detail_probs else None,
                    axis_label,
                    detail_label,
                    float(ts if ts is not None else time.time()),
                ),
            )
            self._db.commit()

    def _infer_cross(self, src: int, dst: int) -> int:
        """Cross-project when both events have a primary project and those differ."""
        with self._lock:
            rows = self._db.execute(
                "SELECT id, project_id FROM events WHERE id IN (?, ?)", (src, dst)
            ).fetchall()
        by_id = {int(r["id"]): r["project_id"] for r in rows}
        a, b = by_id.get(src), by_id.get(dst)
        return 1 if (a is not None and b is not None and a != b) else 0

    # ---------------------------------------------------------------- graph (可视化)

    def graph_view(self) -> dict[str, Any]:
        """Everything the 3D graph draws, in one read.

        The recall queries are all top-k, so the graph is the one caller that needs the whole
        event and edge tables.  ``pairs`` is capped: only the most recent judgements are worth
        drawing as grey lines, and a full ``pair_evals`` scan is the payload's biggest term.
        """
        with self._lock:
            events = [
                {
                    "id": int(r["id"]),
                    "ts": float(r["ts"]),
                    "kind": r["kind"],
                    "text": r["text"],
                    "project": r["project"],
                    "project_id": r["project_id"],
                    "session": r["session"],
                    "edited_ts": r["edited_ts"],
                    "user_cue": r["user_cue"],
                }
                for r in self._db.execute(
                    "SELECT e.id, e.ts, e.kind, e.text, e.project_id, e.session, e.edited_ts, e.user_cue, "
                    "       p.name AS project "
                    "FROM events e LEFT JOIN projects p ON p.id = e.project_id "
                    "ORDER BY e.id ASC"
                )
            ]
            known = {e["id"] for e in events}
            edges = [
                {
                    "src": int(r["src"]),
                    "dst": int(r["dst"]),
                    "rel": r["rel"],
                    "conf": float(r["conf"]),
                    "decided_by": r["decided_by"],
                    "cross": int(r["cross"]),
                    "probs": _json_dict(r["probs"]),
                    "edited_ts": r["edited_ts"],
                }
                for r in self._db.execute(
                    "SELECT src, dst, rel, conf, decided_by, cross, probs, edited_ts "
                    "FROM edges ORDER BY src ASC, dst ASC"
                )
                if int(r["src"]) in known and int(r["dst"]) in known
            ]
            pairs = [
                {
                    "src": int(r["src"]),
                    "dst": int(r["dst"]),
                    "axis_probs": _json_dict(r["axis_probs"]),
                    "detail_probs": _json_dict(r["detail_probs"]),
                    "axis_label": r["axis_label"],
                    "detail_label": r["detail_label"],
                    "ts": float(r["ts"]),
                }
                for r in self._db.execute(
                    "SELECT src, dst, axis_probs, detail_probs, axis_label, detail_label, ts "
                    "FROM pair_evals ORDER BY ts DESC LIMIT 4000"
                )
                if int(r["src"]) in known and int(r["dst"]) in known
            ]
            projects = [
                {"id": int(r["id"]), "name": r["name"], "status": r["status"],
                 "created_ts": float(r["created_ts"])}
                for r in self._db.execute("SELECT id, name, status, created_ts FROM projects ORDER BY name")
            ]
            sessions = [
                {
                    "id": r["session"],
                    "count": int(r["n"]),
                    "first": float(r["first_ts"]),
                    "last": float(r["last_ts"]),
                }
                for r in self._db.execute(
                    "SELECT session, count(*) AS n, min(ts) AS first_ts, max(ts) AS last_ts "
                    "FROM events WHERE session IS NOT NULL AND session != '' "
                    "GROUP BY session ORDER BY last_ts DESC"
                )
            ]
            try:
                positions = [
                    {"id": int(r["id"]), "x": float(r["x"]), "y": float(r["y"]), "z": float(r["z"])}
                    for r in self._db.execute("SELECT id, x, y, z FROM atom_pos")
                    if int(r["id"]) in known
                ]
            except sqlite3.Error:
                # A database opened before ``atom_pos`` landed: no saved positions, still drawable.
                positions = []
            vec = self._db.execute(
                "SELECT count(vec) AS n, max(length(vec)) AS bytes FROM events"
            ).fetchone()
        return {
            "ok": True,
            "db": self.db_path,
            "generated_at": time.time(),
            "events": events,
            "edges": edges,
            "pairs": pairs,
            "positions": positions,
            "projects": projects,
            "sessions": sessions,
            "kinds": list(KINDS),
            "rels": list(RELS),
            # 语义筛选的前提：已经有事件向量。空表 / 全 NULL 时前端会把入口标成不可用。
            "vectors": {"events": int(vec["n"] or 0), "dim": int((vec["bytes"] or 0) // 4)},
        }

    def refresh_cross(self, ids: Iterable[int]) -> int:
        """Re-mark ``edges.cross`` for the edges touching ``ids`` — the flag follows the projects.

        Moving an atom into its partner's project has to clear the cross mark, and moving it out
        has to set it.  The relation itself is untouched: a human edit is never destroyed by a
        re-mark.
        """
        ids = [int(i) for i in ids]
        if not ids:
            return 0
        ph = _placeholders(len(ids))
        changed = 0
        with self._lock:
            rows = self._db.execute(
                "SELECT e.src AS src, e.dst AS dst, e.rel AS rel, e.cross AS cross, "
                "       a.project_id AS pa, b.project_id AS pb "
                "FROM edges e JOIN events a ON a.id = e.src JOIN events b ON b.id = e.dst "
                f"WHERE e.src IN ({ph}) OR e.dst IN ({ph})",
                (*ids, *ids),
            ).fetchall()
            for row in rows:
                pa, pb = row["pa"], row["pb"]
                want = 1 if (pa is not None and pb is not None and pa != pb) else 0
                if int(row["cross"] or 0) != want:
                    self._db.execute(
                        "UPDATE edges SET cross = ? WHERE src = ? AND dst = ? AND rel = ?",
                        (want, int(row["src"]), int(row["dst"]), str(row["rel"])),
                    )
                    changed += 1
            if changed:
                self._db.commit()
        return changed

    def mark_reseat(self, ids: Iterable[int]) -> float:
        """Ask the next link pass to start before the oldest touched event (0 = already covered).

        Candidate selection depends on the projects, so a project edit invalidates the
        *candidates* of every event from here on — but not the judgments already in
        ``pair_evals``.  The pass therefore re-selects (cheap) and asks the model only about pairs
        it has never seen.  Never moves forward: an earlier pending marker wins.
        """
        from .nightly import RESEAT_KEY

        ids = [int(i) for i in ids]
        if not ids:
            return 0.0
        ph = _placeholders(len(ids))
        with self._lock:
            row = self._db.execute(f"SELECT min(ts) AS ts FROM events WHERE id IN ({ph})", ids).fetchone()
            stamp = row["ts"] if row is not None else None
            if stamp is None:
                return 0.0
            want = float(stamp) - 1.0
            current = self._db.execute(
                "SELECT value FROM meta WHERE key = ?", (RESEAT_KEY,)
            ).fetchone()
            try:
                have = float(current["value"]) if current is not None else 0.0
            except (TypeError, ValueError):
                have = 0.0
            if 0 < have <= want:
                return have
            self._db.execute(
                "INSERT INTO meta(key, value) VALUES(?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (RESEAT_KEY, "%.3f" % want),
            )
            self._db.commit()
        return want

    def save_atom_positions(self, rows: Iterable[Sequence[Any]]) -> int:
        """Persist dragged positions (``(id, x, y, z)``); the next load starts where they were left."""
        stamp = time.time()
        items = [(int(r[0]), float(r[1]), float(r[2]), float(r[3]), stamp) for r in rows]
        if not items:
            return 0
        with self._lock:
            self._db.executemany(
                "INSERT INTO atom_pos(id, x, y, z, updated_ts) VALUES(?,?,?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET x=excluded.x, y=excluded.y, z=excluded.z, "
                "updated_ts=excluded.updated_ts",
                items,
            )
            self._db.commit()
        return len(items)

    def clear_atom_positions(self) -> int:
        with self._lock:
            cur = self._db.execute("DELETE FROM atom_pos")
            self._db.commit()
        return int(cur.rowcount or 0)

    def semantic_hits(
        self, qvec: Any, *, top: int = 16, min_score: Optional[float] = None
    ) -> dict[str, Any]:
        """Rank events by cosine similarity to one query vector.

        Stored ``events.vec`` are already L2-normalised, so a dot product is the cosine.  Runs
        without numpy: a few hundred vectors is not worth the import, and the daemon should not
        grow a hard dependency for one page.
        """
        query = _unit_vector(_as_bytes(qvec))
        if not query:
            raise ValueError("query vector is empty")
        dim = len(query)
        hits: list[tuple[int, float]] = []
        scanned = skipped = 0
        for eid, blob in self.iter_vecs():
            scanned += 1
            if not blob or len(blob) % 4:
                skipped += 1
                continue
            values = array.array("f")
            try:
                values.frombytes(bytes(blob))
            except (TypeError, ValueError):
                skipped += 1
                continue
            if len(values) != dim:
                # 维度不同的旧向量不参与排序（编码器换代时会是这样），但不能当成 0 分。
                skipped += 1
                continue
            score = float(sum(x * y for x, y in zip(values, query)))
            if not math.isfinite(score):
                skipped += 1
                continue
            if min_score is not None and score < min_score:
                continue
            hits.append((int(eid), score))
        hits.sort(key=lambda item: (-item[1], item[0]))
        return {
            "hits": [{"id": eid, "score": round(score, 4)} for eid, score in hits[:top]],
            "scanned": scanned,
            "skipped": skipped,
            "dim": dim,
        }

    def _neighbors(self, ids: Iterable[int], rels: Sequence[str]) -> set[int]:
        ids = sorted({int(i) for i in ids})
        rel_ph = _placeholders(len(rels))
        out: set[int] = set()
        with self._lock:
            for chunk in _chunks(ids, 400):
                ph = _placeholders(len(chunk))
                rows = self._db.execute(
                    f"SELECT src, dst FROM edges WHERE rel IN ({rel_ph}) AND src IN ({ph})",
                    (*rels, *chunk),
                ).fetchall()
                out.update(int(r["dst"]) for r in rows)
                rows = self._db.execute(
                    f"SELECT src, dst FROM edges WHERE rel IN ({rel_ph}) AND dst IN ({ph})",
                    (*rels, *chunk),
                ).fetchall()
                out.update(int(r["src"]) for r in rows)
        return out

    def chain(
        self, eid: int, rels: Sequence[str] = (REL_CHANGE, REL_DENY), max_depth: int = 20
    ) -> list[dict]:
        """The whole 改变/否定 connected chain containing ``eid``, ts ascending.

        Traversal is bidirectional (a hit on an old event must drag its replacement in, and a hit
        on the new one must drag the dead value in), bounded by ``max_depth`` hops and a visited
        set, so cycles terminate. Each returned event gains:

        * ``superseded_by`` — ``[{"id", "ts", "rel"}]`` of later in-chain events pointing at it
        * ``invalidated``   — True when at least one of those relations is ``改变``
        """
        rels = tuple(r for r in (rels or ()) if r in RELS)
        with self._lock:
            start = self._db.execute(_EVENT_SELECT + " WHERE e.id = ?", (int(eid),)).fetchone()
            if start is None:
                return []
            if not rels:
                return [_event_row(start)]

            seen: set[int] = {int(eid)}
            frontier: set[int] = {int(eid)}
            depth = 0
            cap = max(0, int(max_depth))
            while frontier and depth < cap:
                nxt = self._neighbors(frontier, rels) - seen
                if not nxt:
                    break
                seen |= nxt
                frontier = nxt
                depth += 1

            events = self._events_by_ids(sorted(seen))
            by_id = {e["id"]: e for e in events}
            for e in events:
                e["superseded_by"] = []
                e["invalidated"] = False

            rel_ph = _placeholders(len(rels))
            for chunk in _chunks(sorted(seen), 400):
                ph = _placeholders(len(chunk))
                rows = self._db.execute(
                    f"SELECT src, dst, rel, conf FROM edges WHERE rel IN ({rel_ph}) AND dst IN ({ph})",
                    (*rels, *chunk),
                ).fetchall()
                for r in rows:
                    src, dst = int(r["src"]), int(r["dst"])
                    if src not in by_id or dst not in by_id:
                        continue  # edge leaving the depth-limited component
                    if not _is_newer(by_id[src], by_id[dst]):
                        continue  # 反向边是坏数据：不能把更早的一条标成「被取代」
                    by_id[dst]["superseded_by"].append(
                        {"id": src, "ts": by_id[src]["ts"], "rel": r["rel"],
                         "conf": float(r["conf"])}
                    )

            for e in events:
                e["superseded_by"].sort(key=lambda x: (x["ts"], x["id"]))
                e["invalidated"] = any(x["rel"] == REL_CHANGE for x in e["superseded_by"])
            return events

    def inbound_degree(self, eid: int) -> int:
        with self._lock:
            row = self._db.execute("SELECT count(*) FROM edges WHERE dst = ?", (int(eid),)).fetchone()
        return int(row[0])

    def edges_into(self, eid: int) -> list[dict]:
        """Edges pointing at ``eid``, each joined with the source event's ts/kind/text."""
        with self._lock:
            rows = self._db.execute(
                "SELECT g.src, g.dst, g.rel, g.conf, g.decided_by, g.cross, g.backend, "
                "       e.ts AS src_ts, e.kind AS src_kind, e.text AS src_text "
                "FROM edges g LEFT JOIN events e ON e.id = g.src "
                "WHERE g.dst = ? ORDER BY e.ts ASC, g.src ASC",
                (int(eid),),
            ).fetchall()
        return [
            {"src": int(r["src"]), "dst": int(r["dst"]), "rel": r["rel"], "conf": float(r["conf"]),
             "decided_by": r["decided_by"], "cross": int(r["cross"]), "backend": r["backend"],
             "src_ts": float(r["src_ts"]) if r["src_ts"] is not None else None,
             "src_kind": r["src_kind"], "src_text": r["src_text"]}
            for r in rows
        ]

    def batch_edges_into(self, eids: Iterable[int],
                         rels: Sequence[str] = (REL_CHANGE, REL_DENY)) -> dict[int, list[dict]]:
        """Edges pointing at any of ``eids``, grouped by dst — one query, no N+1.

        Same payload as :meth:`edges_into`, but ``WHERE dst IN (...)`` in chunks of 400.
        Recall needs the inbound 改变/否定 edges of every candidate it may render; asking
        one row at a time was the reason a chain member whose replacement lived outside
        the depth-limited component looked alive.
        """
        ids: list[int] = []
        for raw in eids or ():
            try:
                ids.append(int(raw))
            except (TypeError, ValueError):
                continue
        ids = sorted(set(ids))
        out: dict[int, list[dict]] = {eid: [] for eid in ids}
        if not ids:
            return out
        rels = tuple(r for r in (rels or ()) if r in RELS) or (REL_CHANGE, REL_DENY)
        rel_ph = _placeholders(len(rels))
        with self._lock:
            for chunk in _chunks(ids, 400):
                ph = _placeholders(len(chunk))
                rows = self._db.execute(
                    "SELECT g.src, g.dst, g.rel, g.conf, g.decided_by, g.cross, g.backend, "
                    "       e.ts AS src_ts, e.kind AS src_kind, e.text AS src_text "
                    "FROM edges g LEFT JOIN events e ON e.id = g.src "
                    f"WHERE g.rel IN ({rel_ph}) AND g.dst IN ({ph}) "
                    "ORDER BY e.ts ASC, g.src ASC",
                    (*rels, *chunk),
                ).fetchall()
                for r in rows:
                    out[int(r["dst"])].append({
                        "src": int(r["src"]), "dst": int(r["dst"]), "rel": r["rel"],
                        "conf": float(r["conf"]), "decided_by": r["decided_by"],
                        "cross": int(r["cross"]), "backend": r["backend"],
                        "src_ts": float(r["src_ts"]) if r["src_ts"] is not None else None,
                        "src_kind": r["src_kind"], "src_text": r["src_text"],
                    })
        return out

    def batch_edges_from(self, eids: Iterable[int],
                         rels: Sequence[str] = ("因为", "细化")) -> dict[int, list[dict]]:
        """Edges starting at any of ``eids``, grouped by src — one query, no N+1.

        Mirror of :meth:`batch_edges_into` for in-block context relations (因为/细化)
        and Tier-1 contextual expansion.
        """
        ids: list[int] = []
        for raw in eids or ():
            try:
                ids.append(int(raw))
            except (TypeError, ValueError):
                continue
        ids = sorted(set(ids))
        out: dict[int, list[dict]] = {eid: [] for eid in ids}
        if not ids:
            return out
        rels = tuple(r for r in (rels or ()) if r in RELS) or ("因为", "细化")
        rel_ph = _placeholders(len(rels))
        with self._lock:
            for chunk in _chunks(ids, 400):
                ph = _placeholders(len(chunk))
                rows = self._db.execute(
                    "SELECT g.src, g.dst, g.rel, g.conf, g.decided_by, g.cross, g.backend, "
                    "       e.ts AS dst_ts, e.kind AS dst_kind, e.text AS dst_text "
                    "FROM edges g LEFT JOIN events e ON e.id = g.dst "
                    f"WHERE g.rel IN ({rel_ph}) AND g.src IN ({ph}) "
                    "ORDER BY e.ts ASC, g.dst ASC",
                    (*rels, *chunk),
                ).fetchall()
                for r in rows:
                    out[int(r["src"])].append({
                        "src": int(r["src"]), "dst": int(r["dst"]), "rel": r["rel"],
                        "conf": float(r["conf"]), "decided_by": r["decided_by"],
                        "cross": int(r["cross"]), "backend": r["backend"],
                        "dst_ts": float(r["dst_ts"]) if r["dst_ts"] is not None else None,
                        "dst_kind": r["dst_kind"], "dst_text": r["dst_text"],
                    })
        return out

    def edges_from(self, eid: int) -> list[dict]:
        """Edges starting at ``eid`` (it points at older events), joined with the target.

        Mirror of :meth:`edges_into`: the graph has one direction (new → old), so a
        navigation tool needs both sides to show "what replaced me" and "what I explain".
        """
        with self._lock:
            rows = self._db.execute(
                "SELECT g.src, g.dst, g.rel, g.conf, g.decided_by, g.cross, g.backend, "
                "       e.ts AS dst_ts, e.kind AS dst_kind, e.text AS dst_text "
                "FROM edges g LEFT JOIN events e ON e.id = g.dst "
                "WHERE g.src = ? ORDER BY e.ts ASC, g.dst ASC",
                (int(eid),),
            ).fetchall()
        return [
            {"src": int(r["src"]), "dst": int(r["dst"]), "rel": r["rel"], "conf": float(r["conf"]),
             "decided_by": r["decided_by"], "cross": int(r["cross"]), "backend": r["backend"],
             "dst_ts": float(r["dst_ts"]) if r["dst_ts"] is not None else None,
             "dst_kind": r["dst_kind"], "dst_text": r["dst_text"]}
            for r in rows
        ]

    def head_ids(self) -> set[int]:
        """Events nothing has superseded: no incoming 改变 / 否定 / 重复.

        A retracted value (改变), a rejected approach (否定) and a restatement (重复) all stop
        being candidates for the next comparison.  They stay in the database and in recall —
        only the pairing set shrinks.
        """
        ph = _placeholders(len(HEAD_KILL_RELS))
        with self._lock:
            rows = self._db.execute(
                "SELECT e.id FROM events e WHERE NOT EXISTS ("
                f" SELECT 1 FROM edges g WHERE g.dst = e.id AND g.rel IN ({ph}))",
                HEAD_KILL_RELS,
            ).fetchall()
        return {int(r[0]) for r in rows}

    def superseded_killers(self) -> dict[int, list[tuple[int, str]]]:
        """Map each superseded event id to its incoming ``(src_id, rel)`` killer edges."""
        ph = _placeholders(len(HEAD_KILL_RELS))
        with self._lock:
            rows = self._db.execute(
                f"SELECT dst, src, rel FROM edges WHERE rel IN ({ph})",
                HEAD_KILL_RELS,
            ).fetchall()
        out: dict[int, list[tuple[int, str]]] = {}
        for r in rows:
            out.setdefault(int(r[0]), []).append((int(r[1]), str(r[2])))
        return out

    def session_before(
        self, session: Optional[str], ts: float, eid: int, limit: int,
        kinds: Optional[Sequence[str]] = None,
    ) -> list[dict]:
        """Up to ``limit`` most recent events of ``session`` strictly older than ``(ts, eid)``."""
        if not session or int(limit) <= 0:
            return []
        where = "e.session = ? AND (e.ts < ? OR (e.ts = ? AND e.id < ?))"
        params: list[Any] = [str(session), float(ts), float(ts), int(eid)]
        if kinds:
            where += f" AND e.kind IN ({_placeholders(len(kinds))})"
            params.extend(kinds)
        with self._lock:
            return self._select_events(where, tuple(params), order="e.ts DESC, e.id DESC",
                                       limit=int(limit))

    def unclosed_lessons(
        self, ts: float, eid: int, limit: int = 2, scan: int = 30,
    ) -> list[dict]:
        """The latest ``limit`` 教训 events with no later 结果/变更 in their project.

        Closed = the project (or, for an unfiled lesson, the session) produced a 结果 or 变更
        afterwards: the lesson has been acted on.  Open lessons are the ones worth re-reading
        when a new event shows up.
        """
        if int(limit) <= 0:
            return []
        with self._lock:
            rows = self._select_events(
                "e.kind = ? AND (e.ts < ? OR (e.ts = ? AND e.id < ?))",
                (KINDS[-1], float(ts), float(ts), int(eid)),
                order="e.ts DESC, e.id DESC", limit=int(scan),
            )
            out: list[dict] = []
            for ev in rows:
                closed = self._db.execute(
                    "SELECT 1 FROM events x WHERE x.ts > ? AND x.kind IN ('结果','变更') AND ("
                    " (? IS NOT NULL AND x.project_id = ?) OR (? IS NULL AND x.session = ?)) LIMIT 1",
                    (float(ev["ts"]), ev["project_id"], ev["project_id"],
                     ev["project_id"], ev["session"]),
                ).fetchone()
                if closed is not None:
                    continue
                out.append(ev)
                if len(out) >= int(limit):
                    break
        return out

    def active_decisions(
        self, project_ids: Sequence[int], ts: float, eid: int, limit: int = 5,
    ) -> list[dict]:
        """Latest ``limit`` 决定 of those projects that nothing has 改变/否定-ed."""
        ids = [int(p) for p in project_ids or ()]
        if not ids or int(limit) <= 0:
            return []
        ph = _placeholders(len(ids))
        where = (
            f"e.kind = '决定' AND (e.ts < ? OR (e.ts = ? AND e.id < ?)) "
            f"AND (e.project_id IN ({ph}) OR e.id IN "
            f"(SELECT event_id FROM event_projects WHERE project_id IN ({ph}))) "
            "AND NOT EXISTS (SELECT 1 FROM edges g WHERE g.dst = e.id "
            "AND g.rel IN ('改变','否定'))"
        )
        params: list[Any] = [float(ts), float(ts), int(eid), *ids, *ids]
        with self._lock:
            return self._select_events(where, tuple(params), order="e.ts DESC, e.id DESC",
                                       limit=int(limit))

    # ------------------------------------------------------------------- search

    def fts_search(self, query: str, limit: int = 20, *,
                   after_ts: "float | None" = None,
                   before_ts: "float | None" = None) -> list[tuple[int, float]]:
        """Lexical arm: ``[(event_id, bm25_score)]``, best first (score is negative).

        Terms are ORed: a phrase query would require the user's whole sentence to appear verbatim.
        Both lexical tables are searched — ``events.text`` directly and ``artifacts.text`` mapped
        back through ``events.art_id`` — because a command or an error code lives in the artifact
        while the event sentence only says "跑了一次训练" (design §6).

        When the query has no trigram-matchable term (two Chinese characters, say), a LIKE scan
        returns substring hits scored ``-1e-12`` so they sort after real BM25 hits.

        ``after_ts`` / ``before_ts`` are pushed into the ``WHERE`` clause (closed interval):
        filtering **after** the global top-N would let a busy recent week evict a historical
        window entirely. Both ``None`` (the default) keeps the SQL and the results identical
        to the version without a time window.
        """
        q = (query or "").strip()
        # Upper bound on one change batch; callers that need more must page.
        limit = max(1, min(10001, int(limit)))
        if not q:
            return []

        scores: dict[int, float] = {}
        win, win_params = _ts_window(after_ts, before_ts)

        def keep(eid: int, score: float) -> None:
            prev = scores.get(eid)
            scores[eid] = score if prev is None else min(prev, score)  # more negative = better

        short_cjk: list[str] = []
        for tok in _TERM_RE.findall(q):
            if not tok[0].isascii() and len(tok) < 3 and tok not in short_cjk:
                short_cjk.append(tok)

        terms = _fts_terms(q)
        if terms:
            expr = " OR ".join('"' + t.replace('"', "") + '"' for t in terms)
            try:
                with self._lock:
                    rows = self._db.execute(
                        "SELECT e.id AS eid, bm25(events_fts) AS score FROM events_fts "
                        f"JOIN events e ON e.id = events_fts.rowid "
                        f"WHERE events_fts MATCH ?{win} ORDER BY score LIMIT ?",
                        (expr, *win_params, limit),
                    ).fetchall()
                    for r in rows:
                        keep(int(r["eid"]), float(r["score"]))
                    self._artifact_hits(expr, limit, keep, after_ts=after_ts, before_ts=before_ts)
                if scores:
                    if not short_cjk:
                        return _ranked(scores, limit)
            except sqlite3.Error:
                pass  # malformed MATCH must degrade, not explode into the chat path

        like_terms = short_cjk if scores and short_cjk else [q]
        with self._lock:
            for term in like_terms:
                like = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
                rows = self._db.execute(
                    "SELECT e.id FROM events e WHERE (e.text LIKE ? ESCAPE '\\' OR COALESCE(e.user_cue, '') LIKE ? ESCAPE '\\')"
                    f"{win} ORDER BY length(e.text) ASC, e.id ASC LIMIT ?",
                    (f"%{like}%", f"%{like}%", *win_params, limit),
                ).fetchall()
                for r in rows:
                    keep(int(r["id"]), -1e-12)
                # 同样的顺序问题：LIKE 兜底臂也要先按时间窗裁掉窗外附件再 LIMIT。
                where = "text LIKE ? ESCAPE '\\'"
                params: list[object] = [f"%{like}%"]
                if win:
                    where += (" AND EXISTS (SELECT 1 FROM events e "
                              f"WHERE e.art_id = artifacts.id{win})")
                    params.extend(win_params)
                params.append(limit)
                rows = self._db.execute(
                    f"SELECT id FROM artifacts WHERE {where} "
                    "ORDER BY length(text) ASC, id ASC LIMIT ?",
                    tuple(params),
                ).fetchall()
                aids = [int(r["id"]) for r in rows]
                if aids:
                    ph = _placeholders(len(aids))
                    for ev in self._db.execute(
                        f"SELECT e.id, e.art_id FROM events e WHERE e.art_id IN ({ph}){win}",
                        (*aids, *win_params),
                    ).fetchall():
                        keep(int(ev["id"]), -1e-12)
        return _ranked(scores, limit)

    def _artifact_hits(self, expr: str, limit: int, keep: Callable[[int, float], None], *,
                       after_ts: "float | None" = None,
                       before_ts: "float | None" = None) -> None:
        """Map an ``artifacts_fts`` MATCH onto the events that carry those artifacts."""
        win, win_params = _ts_window(after_ts, before_ts)
        # 时间窗必须进 ``LIMIT`` 之前的 ``WHERE``：先取全局 Top-N 再按事件时间过滤，
        # 一屋子近期同关键词附件会把历史窗内的附件挤出榜单，历史事件于是永远不出现。
        where = "artifacts_fts MATCH ?"
        params: list[object] = [expr]
        if win:
            where += (" AND EXISTS (SELECT 1 FROM events e "
                      f"WHERE e.art_id = artifacts_fts.rowid{win})")
            params.extend(win_params)
        params.append(limit)
        rows = self._db.execute(
            "SELECT rowid AS aid, bm25(artifacts_fts) AS score FROM artifacts_fts "
            f"WHERE {where} ORDER BY score LIMIT ?",
            tuple(params),
        ).fetchall()
        if not rows:
            return
        by_aid = {int(r["aid"]): float(r["score"]) for r in rows}
        ph = _placeholders(len(by_aid))
        for ev in self._db.execute(
            f"SELECT e.id, e.art_id FROM events e WHERE e.art_id IN ({ph}){win}",
            (*by_aid, *win_params),
        ).fetchall():
            aid = ev["art_id"]
            if aid is not None:
                keep(int(ev["id"]), by_aid[int(aid)])

    def iter_vecs(self, *, after_ts: "float | None" = None,
                  before_ts: "float | None" = None) -> list[tuple[int, bytes]]:
        """``[(event_id, vec)]`` for events that have an embedding, id ascending.

        ``after_ts`` / ``before_ts`` push a closed time window into the query so a historical
        ``after=``/``before=`` recall reads only that window instead of scanning every vector
        and filtering afterwards.
        """
        win, win_params = _ts_window(after_ts, before_ts)
        with self._lock:
            rows = self._db.execute(
                f"SELECT e.id, e.vec FROM events e WHERE e.vec IS NOT NULL{win} ORDER BY e.id ASC",
                tuple(win_params),
            ).fetchall()
        return [(int(r["id"]), bytes(r["vec"])) for r in rows]

    # ------------------------------------------------------------------- forget

    def forget(self, eid: int) -> bool:
        """物理删除一条事件：事件、进出的边、event_projects、独占 artifact、墓碑。

        Tombstone stores only ``(id, sha256(text), ts)`` — never the text, so the same sentence
        cannot be re-extracted from an old message later. WAL is truncated so the deleted text
        does not linger in a side file.
        """
        eid = int(eid)
        with self._lock:
            row = self._db.execute("SELECT text, art_id FROM events WHERE id = ?", (eid,)).fetchone()
            if row is None:
                return False  # already gone — forget is idempotent
            sha = _sha256(row["text"])
            art_id = row["art_id"]

            self._db.execute("DELETE FROM edges WHERE src = ? OR dst = ?", (eid, eid))
            self._db.execute("DELETE FROM pair_evals WHERE src = ? OR dst = ?", (eid, eid))
            self._db.execute("DELETE FROM edge_deletions WHERE src = ? OR dst = ?", (eid, eid))
            self._db.execute("DELETE FROM atom_pos WHERE id = ?", (eid,))
            self._db.execute("DELETE FROM event_projects WHERE event_id = ?", (eid,))
            self._db.execute("DELETE FROM dream_evidence WHERE event_id = ?", (eid,))
            self._db.execute("DELETE FROM events WHERE id = ?", (eid,))  # FTS trigger fires here
            log_rows = self._db.execute(
                "SELECT seq, payload FROM dream_change_log WHERE event_id = ?", (eid,)
            ).fetchall()
            for log_row in log_rows:
                raw = log_row["payload"]
                try:
                    payload = json.loads(raw) if raw else None
                except (TypeError, ValueError):
                    payload = None
                if isinstance(payload, dict):
                    payload.pop("text", None)
                    payload.pop("user_cue", None)
                    payload["forgotten"] = True
                    new_raw = json.dumps(payload, ensure_ascii=False, sort_keys=True)
                else:
                    new_raw = '{"forgotten": true}'
                if new_raw != raw:
                    self._db.execute(
                        "UPDATE dream_change_log SET payload = ? WHERE seq = ?",
                        (new_raw, int(log_row["seq"])),
                    )
            if art_id is not None:
                left = self._db.execute(
                    "SELECT count(*) FROM events WHERE art_id = ?", (art_id,)
                ).fetchone()[0]
                if not left:
                    self._db.execute("DELETE FROM artifacts WHERE id = ?", (art_id,))
            self._db.execute(
                "INSERT INTO tombstones(id, sha, ts) VALUES(?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET sha = excluded.sha, ts = excluded.ts",
                (eid, sha, time.time()),
            )
            self._commit()
            if self._dream_tx_depth <= 0:
                try:
                    self._db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
                except sqlite3.Error:
                    pass
            return True

    def is_tombstoned(self, eid: int) -> bool:
        with self._lock:
            row = self._db.execute("SELECT 1 FROM tombstones WHERE id = ?", (int(eid),)).fetchone()
        return row is not None

    def is_tombstoned_text(self, text: str) -> bool:
        """True when this exact text was forgotten — the backfill/re-extraction guard (design §8)."""
        with self._lock:
            row = self._db.execute(
                "SELECT 1 FROM tombstones WHERE sha = ?", (_sha256(text),)
            ).fetchone()
        return row is not None

    # ----------------------------------------------------------- dreaming (v13)

    def dream_change_cursor(self) -> int:
        with self._lock:
            row = self._db.execute("SELECT COALESCE(max(seq), 0) FROM dream_change_log").fetchone()
        return int(row[0] or 0)

    def dream_project_scope(self, project: Optional[str]) -> Optional[int]:
        """Resolve a dream scope to its project id; ``None`` means unfiled/global ``*``."""
        if not project or project == "*":
            return None
        with self._lock:
            row = self._db.execute("SELECT id FROM projects WHERE name = ?", (str(project),)).fetchone()
        return int(row["id"]) if row is not None else None

    def dream_changes_since(self, scope: str, after_seq: int = 0, limit: int = 1000) -> list[dict]:
        """Change-log rows relevant to one scope with ``seq > after_seq``."""
        project_id = self.dream_project_scope(scope)
        if scope and scope != "*" and project_id is None:
            return []
        limit = max(1, int(limit))
        with self._lock:
            if project_id is None:
                rows = self._db.execute(
                    "SELECT seq, ts, kind, event_id, project_id, payload FROM dream_change_log "
                    "WHERE project_id IS NULL AND seq > ? ORDER BY seq ASC LIMIT ?",
                    (int(after_seq), limit),
                ).fetchall()
            else:
                rows = self._db.execute(
                    "SELECT seq, ts, kind, event_id, project_id, payload FROM dream_change_log "
                    "WHERE project_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?",
                    (project_id, int(after_seq), limit),
                ).fetchall()
        out: list[dict] = []
        for r in rows:
            payload = None
            try:
                payload = json.loads(r["payload"]) if r["payload"] else None
            except (TypeError, ValueError):
                payload = None
            out.append({"seq": int(r["seq"]), "ts": float(r["ts"]), "kind": r["kind"],
                        "event_id": int(r["event_id"]) if r["event_id"] is not None else None,
                        "project_id": int(r["project_id"]) if r["project_id"] is not None else None,
                        "payload": payload})
        return out

    def dream_scopes(self) -> list[dict]:
        """Scopes that have change-log rows, with last seq and oldest/latest row times."""
        with self._lock:
            rows = self._db.execute(
                "SELECT COALESCE(p.name, '*') AS scope, max(l.seq) AS last_seq, "
                "       min(l.ts) AS first_ts, max(l.ts) AS last_ts, count(*) AS n "
                "FROM dream_change_log l LEFT JOIN projects p ON p.id = l.project_id "
                "GROUP BY COALESCE(p.name, '*')"
            ).fetchall()
            extra = self._db.execute("SELECT scope FROM dream_progress").fetchall()
        out = [{"scope": r["scope"], "last_seq": int(r["last_seq"]),
                "first_ts": float(r["first_ts"]), "last_ts": float(r["last_ts"]),
                "count": int(r["n"])} for r in rows]
        known = {x["scope"] for x in out}
        for r in extra:
            if r["scope"] not in known:
                out.append({"scope": r["scope"], "last_seq": 0, "first_ts": 0.0,
                            "last_ts": 0.0, "count": 0})
        return out

    def dream_progress_get(self, scope: str) -> dict:
        with self._lock:
            row = self._db.execute(
                "SELECT scope, cursor, pending_since, last_run_ts, updated_ts "
                "FROM dream_progress WHERE scope = ?", (str(scope),)
            ).fetchone()
        if row is None:
            return {"scope": str(scope), "cursor": 0, "pending_since": None,
                    "last_run_ts": None, "updated_ts": 0.0}
        return {"scope": row["scope"], "cursor": int(row["cursor"]),
                "pending_since": row["pending_since"], "last_run_ts": row["last_run_ts"],
                "updated_ts": float(row["updated_ts"])}

    def dream_progress_advance(self, scope: str, cursor: int, *, run_ts: float,
                               pending_since: Optional[float] = None) -> bool:
        """Monotone cursor advance. Never moves backwards."""
        with self._lock:
            current = self.dream_progress_get(scope)
            new_cursor = max(int(current["cursor"]), int(cursor))
            if new_cursor == current["cursor"] and current["updated_ts"]:
                if pending_since is not None and pending_since != current["pending_since"]:
                    self._db.execute(
                        "UPDATE dream_progress SET pending_since = ?, last_run_ts = ?, updated_ts = ? WHERE scope = ?",
                        (pending_since, float(run_ts), float(run_ts), str(scope)),
                    )
                else:
                    self._db.execute(
                        "UPDATE dream_progress SET last_run_ts = ?, updated_ts = ? WHERE scope = ?",
                        (float(run_ts), float(run_ts), str(scope)),
                    )
                self._commit()
                return False
            self._db.execute(
                "INSERT INTO dream_progress(scope, cursor, pending_since, last_run_ts, updated_ts) "
                "VALUES(?,?,?,?,?) ON CONFLICT(scope) DO UPDATE SET cursor = excluded.cursor, "
                "pending_since = excluded.pending_since, last_run_ts = excluded.last_run_ts, "
                "updated_ts = excluded.updated_ts",
                (str(scope), new_cursor, pending_since if pending_since is not None else current["pending_since"],
                 float(run_ts), float(run_ts)),
            )
            self._commit()
        return True

    def dream_claim_get(self, claim_id: str) -> Optional[dict]:
        with self._lock:
            row = self._db.execute("SELECT * FROM dream_claims WHERE id = ?", (str(claim_id),)).fetchone()
        return dict(row) if row is not None else None

    def dream_claim_list(self, *, scope: Optional[str] = None, file: Optional[str] = None,
                         statuses: Optional[Sequence[str]] = None,
                         project: Optional[str] = None) -> list[dict]:
        where: list[str] = []
        params: list[Any] = []
        if scope is not None:
            where.append("scope = ?")
            params.append(str(scope))
        if project is not None:
            where.append("project = ?")
            params.append(str(project))
        if file is not None:
            where.append("file = ?")
            params.append(str(file))
        if statuses:
            where.append(f"status IN ({_placeholders(len(statuses))})")
            params.extend(str(s) for s in statuses)
        sql = "SELECT * FROM dream_claims"
        if where:
            sql += " WHERE " + " AND ".join(where)
        sql += " ORDER BY created_ts ASC, id ASC"
        with self._lock:
            rows = self._db.execute(sql, tuple(params)).fetchall()
        return [dict(r) for r in rows]

    def dream_claim_insert(self, claim: Mapping[str, Any]) -> None:
        cols = ("id", "scope", "project", "file", "section", "text", "text_sha", "status",
                "version", "created_ts", "updated_ts", "confirmed_ts", "detached_ts",
                "last_run_id", "source", "conversation")
        values = [claim.get(c) for c in cols]
        with self._lock:
            self._db.execute(
                f"INSERT INTO dream_claims({', '.join(cols)}) VALUES({_placeholders(len(cols))})",
                tuple(values),
            )
            self._commit()

    def dream_claim_update(self, claim_id: str, **fields: Any) -> bool:
        allowed = {"scope", "project", "file", "section", "text", "text_sha", "status",
                   "version", "updated_ts", "confirmed_ts", "detached_ts", "last_run_id",
                   "source", "conversation"}
        sets = [f"{k} = ?" for k in fields if k in allowed]
        if not sets:
            return False
        params = [fields[k] for k in fields if k in allowed]
        params.append(str(claim_id))
        with self._lock:
            cur = self._db.execute(
                f"UPDATE dream_claims SET {', '.join(sets)} WHERE id = ?", tuple(params)
            )
            self._commit()
        return cur.rowcount > 0

    def dream_version_add(self, claim_id: str, version: int, text: str, status: str, *,
                          created_ts: float, run_id: Optional[int] = None,
                          reason: str = "", base_version: Optional[int] = None,
                          evidence: Any = None, ever_live: int = 1,
                          invalidated: int = 0) -> None:
        blob = json.dumps(evidence, ensure_ascii=False, sort_keys=True) if evidence is not None else None
        with self._lock:
            self._db.execute(
                "INSERT OR REPLACE INTO dream_versions(claim_id, version, text, status, created_ts, "
                "run_id, reason, base_version, evidence, ever_live, invalidated) "
                "VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (str(claim_id), int(version), str(text), str(status), float(created_ts),
                 run_id, reason, base_version, blob, int(bool(ever_live)),
                 int(bool(invalidated))),
            )
            self._commit()

    def dream_version_get(self, claim_id: str, version: int) -> Optional[dict]:
        with self._lock:
            row = self._db.execute(
                "SELECT * FROM dream_versions WHERE claim_id = ? AND version = ?",
                (str(claim_id), int(version)),
            ).fetchone()
        return dict(row) if row is not None else None

    def dream_version_update(self, claim_id: str, version: int, **fields: Any) -> bool:
        allowed = {"text", "status", "evidence", "ever_live", "invalidated",
                   "reason", "run_id", "base_version"}
        sets: list[str] = []
        params: list[Any] = []
        for key, value in fields.items():
            if key not in allowed:
                continue
            sets.append(f"{key} = ?")
            if key == "evidence" and value is not None and not isinstance(value, str):
                value = json.dumps(value, ensure_ascii=False, sort_keys=True)
            if key in ("ever_live", "invalidated"):
                value = int(bool(value))
            params.append(value)
        if not sets:
            return False
        params.extend([str(claim_id), int(version)])
        with self._lock:
            cur = self._db.execute(
                f"UPDATE dream_versions SET {', '.join(sets)} WHERE claim_id = ? AND version = ?",
                tuple(params),
            )
            self._commit()
        return cur.rowcount > 0

    def dream_versions_all(self) -> list[dict]:
        with self._lock:
            rows = self._db.execute(
                "SELECT * FROM dream_versions ORDER BY claim_id ASC, version ASC, id ASC"
            ).fetchall()
        return [dict(r) for r in rows]

    def dream_versions(self, claim_id: str) -> list[dict]:
        with self._lock:
            rows = self._db.execute(
                "SELECT * FROM dream_versions WHERE claim_id = ? ORDER BY version ASC, id ASC",
                (str(claim_id),),
            ).fetchall()
        return [dict(r) for r in rows]

    def dream_evidence_add(self, claim_id: str, claim_version: int, event_id: int, *,
                           run_id: Optional[int], ts: float, relation: str = "support",
                           upsert: bool = False) -> bool:
        """Add an independent evidence link; duplicate ``(claim_id, event_id)`` is ignored unless ``upsert=True``."""
        with self._lock:
            if upsert:
                cur = self._db.execute(
                    "INSERT INTO dream_evidence(claim_id, claim_version, event_id, run_id, ts, relation) "
                    "VALUES(?,?,?,?,?,?) "
                    "ON CONFLICT(claim_id, event_id) DO UPDATE SET "
                    "claim_version = excluded.claim_version, run_id = excluded.run_id, "
                    "ts = excluded.ts, relation = excluded.relation",
                    (str(claim_id), int(claim_version), int(event_id), run_id, float(ts), relation),
                )
            else:
                cur = self._db.execute(
                    "INSERT OR IGNORE INTO dream_evidence(claim_id, claim_version, event_id, run_id, ts, relation) "
                    "VALUES(?,?,?,?,?,?)",
                    (str(claim_id), int(claim_version), int(event_id), run_id, float(ts), relation),
                )
            self._commit()
        return cur.rowcount > 0

    def dream_evidence_set_version(self, claim_id: str, claim_version: int,
                                   event_ids: Optional[Sequence[int]] = None) -> int:
        """Re-point current-version evidence rows after a confirmation/restore."""
        with self._lock:
            if event_ids is None:
                cur = self._db.execute(
                    "UPDATE dream_evidence SET claim_version = ? WHERE claim_id = ?",
                    (int(claim_version), str(claim_id)),
                )
            else:
                ids = [int(x) for x in event_ids]
                if not ids:
                    return 0
                marks = ",".join("?" for _ in ids)
                cur = self._db.execute(
                    f"UPDATE dream_evidence SET claim_version = ? "
                    f"WHERE claim_id = ? AND event_id IN ({marks})",
                    (int(claim_version), str(claim_id), *ids),
                )
            self._commit()
        return cur.rowcount

    def dream_evidence_sync(self, claim_id: str, claim_version: int,
                            relations: Mapping[int, str]) -> None:
        """Replace the current evidence rows for one claim/version.

        The DB table is the reverse index for the claim's *current* version; older
        versions keep their own JSON lineage.  Relation semantics are preserved so
        ``oppose`` never sustains a claim on its own.
        """
        clean: dict[int, str] = {}
        for eid, rel in relations.items():
            try:
                key = int(eid)
            except (TypeError, ValueError):
                continue
            clean[key] = "oppose" if str(rel).lower() in ("oppose", "challenge") else "support"
        with self._lock:
            existing_rows = self._db.execute(
                "SELECT event_id, relation, run_id, ts FROM dream_evidence WHERE claim_id = ?",
                (str(claim_id),),
            ).fetchall()
            preserved = {
                (int(r["event_id"]), str(r["relation"])): (r["run_id"], float(r["ts"] or 0.0))
                for r in existing_rows
            }
            self._db.execute("DELETE FROM dream_evidence WHERE claim_id = ?", (str(claim_id),))
            for eid, rel in sorted(clean.items()):
                run_id, ts = preserved.get((eid, rel), (None, 0.0))
                self._db.execute(
                    "INSERT OR REPLACE INTO dream_evidence"
                    "(claim_id, claim_version, event_id, run_id, ts, relation) "
                    "VALUES(?,?,?,?,?,?)",
                    (str(claim_id), int(claim_version), eid, run_id, ts, rel),
                )
            self._commit()

    def dream_evidence_claim(self, claim_id: str) -> list[dict]:
        with self._lock:
            rows = self._db.execute(
                "SELECT id, claim_id, claim_version, event_id, run_id, ts, relation "
                "FROM dream_evidence WHERE claim_id = ? ORDER BY ts ASC, id ASC",
                (str(claim_id),),
            ).fetchall()
        return [dict(r) for r in rows]

    def dream_evidence_event(self, event_id: int) -> list[dict]:
        with self._lock:
            rows = self._db.execute(
                "SELECT id, claim_id, claim_version, event_id, run_id, ts, relation "
                "FROM dream_evidence WHERE event_id = ? ORDER BY ts ASC, id ASC",
                (int(event_id),),
            ).fetchall()
        return [dict(r) for r in rows]

    def dream_change_add(self, *, idempotency_key: str, claim_id: Optional[str], run_id: Optional[int],
                         operation: str, status: str, target_version: Optional[int] = None,
                         evidence_ids: Any = None, reason: str = "", payload: Any = None,
                         created_ts: Optional[float] = None) -> Optional[int]:
        blob = json.dumps(payload, ensure_ascii=False, sort_keys=True) if payload is not None else None
        ev = json.dumps(evidence_ids, ensure_ascii=False) if evidence_ids is not None else None
        stamp = float(created_ts if created_ts is not None else time.time())
        with self._lock:
            cur = self._db.execute(
                "INSERT OR IGNORE INTO dream_changes(idempotency_key, claim_id, run_id, operation, "
                "status, target_version, evidence_ids, reason, payload, created_ts) "
                "VALUES(?,?,?,?,?,?,?,?,?,?)",
                (str(idempotency_key), claim_id, run_id, operation, status, target_version,
                 ev, reason, blob, stamp),
            )
            self._commit()
            if cur.rowcount:
                return int(cur.lastrowid)
            row = self._db.execute(
                "SELECT id FROM dream_changes WHERE idempotency_key = ?", (str(idempotency_key),)
            ).fetchone()
        return int(row["id"]) if row is not None else None

    def dream_changes_claim(self, claim_id: str) -> list[dict]:
        with self._lock:
            rows = self._db.execute(
                "SELECT * FROM dream_changes WHERE claim_id = ? ORDER BY id ASC", (str(claim_id),)
            ).fetchall()
        return [dict(r) for r in rows]

    def dream_changes_run(self, run_id: int, *, operation: Optional[str] = None) -> list[dict]:
        with self._lock:
            if operation is None:
                rows = self._db.execute(
                    "SELECT * FROM dream_changes WHERE run_id = ? ORDER BY id DESC",
                    (int(run_id),),
                ).fetchall()
            else:
                rows = self._db.execute(
                    "SELECT * FROM dream_changes WHERE run_id = ? AND operation = ? ORDER BY id DESC",
                    (int(run_id), str(operation)),
                ).fetchall()
        out = []
        for row in rows:
            item = dict(row)
            for key in ("payload", "evidence_ids"):
                try:
                    item[key] = json.loads(item[key]) if item.get(key) else None
                except (TypeError, ValueError):
                    pass
            out.append(item)
        return out

    def dream_change_get(self, change_id: int) -> Optional[dict]:
        with self._lock:
            row = self._db.execute("SELECT * FROM dream_changes WHERE id = ?", (int(change_id),)).fetchone()
        return dict(row) if row is not None else None

    def dream_change_by_key(self, idempotency_key: str) -> Optional[dict]:
        with self._lock:
            row = self._db.execute(
                "SELECT * FROM dream_changes WHERE idempotency_key = ?", (str(idempotency_key),)
            ).fetchone()
        if row is None:
            return None
        out = dict(row)
        for key in ("payload", "evidence_ids"):
            try:
                out[key] = json.loads(out[key]) if out.get(key) else None
            except (TypeError, ValueError):
                pass
        return out

    def dream_change_resolve(self, change_id: int, status: str, *, ts: Optional[float] = None) -> bool:
        with self._lock:
            cur = self._db.execute(
                "UPDATE dream_changes SET status = ?, resolved_ts = ? WHERE id = ?",
                (str(status), float(ts if ts is not None else time.time()), int(change_id)),
            )
            self._commit()
        return cur.rowcount > 0

    def dream_run_add(self, *, started_ts: float, trigger: str, scope: str,
                      cursor_before: int, changes_count: int, kind: str = "incremental",
                      status: str = "running") -> int:
        with self._lock:
            cur = self._db.execute(
                "INSERT INTO dream_runs(kind, started_ts, status, trigger, scope, cursor_before, "
                "changes_count) VALUES(?,?,?,?,?,?,?)",
                (str(kind), float(started_ts), str(status), str(trigger), str(scope),
                 int(cursor_before), int(changes_count)),
            )
            self._commit()
        return int(cur.lastrowid)

    def dream_run_update(self, run_id: int, **fields: Any) -> bool:
        allowed = {"finished_ts", "status", "cursor_after", "model_calls", "tool_calls",
                   "intent_count", "applied_count", "error", "detail"}
        sets = [f"{k} = ?" for k in fields if k in allowed]
        if not sets:
            return False
        params = [fields[k] for k in fields if k in allowed]
        if "detail" in fields and not isinstance(fields["detail"], (str, type(None))):
            # keep JSON-compatible detail as text
            detail = json.dumps(fields["detail"], ensure_ascii=False, sort_keys=True, default=str)
            params = [detail if k == "detail" else fields[k] for k in fields if k in allowed]
        params.append(int(run_id))
        with self._lock:
            cur = self._db.execute(
                f"UPDATE dream_runs SET {', '.join(sets)} WHERE id = ?", tuple(params)
            )
            self._commit()
        return cur.rowcount > 0

    def dream_run_get(self, run_id: int) -> Optional[dict]:
        with self._lock:
            row = self._db.execute("SELECT * FROM dream_runs WHERE id = ?", (int(run_id),)).fetchone()
        if row is None:
            return None
        out = dict(row)
        try:
            out["detail"] = json.loads(out["detail"]) if out.get("detail") else None
        except (TypeError, ValueError):
            pass
        return out

    def dream_runs(self, limit: int = 50) -> list[dict]:
        with self._lock:
            rows = self._db.execute(
                "SELECT * FROM dream_runs ORDER BY id DESC LIMIT ?", (max(1, int(limit)),)
            ).fetchall()
        out: list[dict] = []
        for r in rows:
            item = dict(r)
            try:
                item["detail"] = json.loads(item["detail"]) if item.get("detail") else None
            except (TypeError, ValueError):
                pass
            out.append(item)
        return out

    def dream_event_viewpoint(self, event_id: int) -> str:
        with self._lock:
            row = self._db.execute(
                "SELECT viewpoint FROM events WHERE id = ?", (int(event_id),)
            ).fetchone()
        return str(row["viewpoint"] or "unknown") if row is not None else "unknown"

    def dream_event_in_project(self, event_id: int, project: Optional[str]) -> bool:
        if not project or project == "*":
            with self._lock:
                row = self._db.execute(
                    "SELECT 1 FROM events e WHERE e.id = ? AND e.project_id IS NULL AND NOT EXISTS "
                    "(SELECT 1 FROM event_projects ep WHERE ep.event_id = e.id)",
                    (int(event_id),),
                ).fetchone()
            return row is not None
        pid = self.dream_project_scope(project)
        if pid is None:
            return False
        with self._lock:
            row = self._db.execute(
                "SELECT 1 FROM events e WHERE e.id = ? AND (e.project_id = ? OR EXISTS "
                "(SELECT 1 FROM event_projects ep WHERE ep.event_id = e.id AND ep.project_id = ?))",
                (int(event_id), pid, pid),
            ).fetchone()
        return row is not None

    def dream_events(self, *, project: Optional[str] = None, after_ts: Optional[float] = None,
                     before_ts: Optional[float] = None, limit: int = 100) -> list[dict]:
        """Read-only event browser used by the dreaming tools (newest first returned asc)."""
        where: list[str] = []
        params: list[Any] = []
        if project and project != "*":
            pid = self.dream_project_scope(project)
            if pid is None:
                return []
            where.append("(e.project_id = ? OR EXISTS (SELECT 1 FROM event_projects ep "
                         "WHERE ep.event_id = e.id AND ep.project_id = ?))")
            params.extend([pid, pid])
        elif project == "*":
            where.append("e.project_id IS NULL AND NOT EXISTS (SELECT 1 FROM event_projects ep "
                         "WHERE ep.event_id = e.id)")
        if after_ts is not None:
            where.append("e.ts >= ?")
            params.append(float(after_ts))
        if before_ts is not None:
            where.append("e.ts <= ?")
            params.append(float(before_ts))
        sql = _EVENT_SELECT + (" WHERE " + " AND ".join(where) if where else "")
        sql += " ORDER BY e.ts DESC, e.id DESC LIMIT ?"
        # Hard upper bound: a malformed/hostile tool call can never pull the
        # whole event store in one request.  Deep Dreaming may ask for 5001
        # rows to detect overflow against MAX_DEEP_EVENTS.
        params.append(max(1, min(5001, int(limit))))
        with self._lock:
            rows = self._db.execute(sql, tuple(params)).fetchall()
        out = [_event_row(r) for r in rows]
        for ev in out:
            ev["viewpoint"] = self.dream_event_viewpoint(ev["id"])
        out.sort(key=lambda e: (e["ts"], e["id"]))
        return out

    # ------------------------------------------------------- write intents (v15)

    def dream_intent_add(self, *, ts: float, kind: str, scope: str,
                         run_id: Optional[int] = None, claim_id: Optional[str] = None,
                         files: Any, plan: Any, result: Any = None) -> int:
        stamp = float(ts)
        with self._lock:
            cur = self._db.execute(
                "INSERT INTO dream_write_intents(ts, updated_ts, kind, status, scope, run_id, "
                "claim_id, files, plan, result) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (stamp, stamp, str(kind), "pending", str(scope), run_id, claim_id,
                 json.dumps(files, ensure_ascii=False),
                 json.dumps(plan, ensure_ascii=False, sort_keys=True, default=str),
                 json.dumps(result, ensure_ascii=False, sort_keys=True, default=str)
                 if result is not None else None),
            )
            self._commit()
        return int(cur.lastrowid)

    def dream_intent_get(self, intent_id: int) -> Optional[dict]:
        with self._lock:
            row = self._db.execute(
                "SELECT * FROM dream_write_intents WHERE id = ?", (int(intent_id),)
            ).fetchone()
        if row is None:
            return None
        out = dict(row)
        for key in ("files", "plan", "result"):
            try:
                out[key] = json.loads(out[key]) if out.get(key) else None
            except (TypeError, ValueError):
                pass
        return out

    def dream_intent_update(self, intent_id: int, **fields: Any) -> bool:
        allowed = {"status", "updated_ts", "result", "error", "scope", "run_id", "claim_id", "files"}
        sets = [f"{k} = ?" for k in fields if k in allowed]
        if not sets:
            return False
        params: list[Any] = []
        for k in fields:
            if k not in allowed:
                continue
            v = fields[k]
            if k == "result" and v is not None and not isinstance(v, str):
                v = json.dumps(v, ensure_ascii=False, sort_keys=True, default=str)
            if k == "files" and v is not None and not isinstance(v, str):
                v = json.dumps(v, ensure_ascii=False, sort_keys=True, default=str)
            params.append(v)
        params.append(int(intent_id))
        with self._lock:
            cur = self._db.execute(
                f"UPDATE dream_write_intents SET {', '.join(sets)} WHERE id = ?", tuple(params)
            )
            self._commit()
        return cur.rowcount > 0

    def dream_intent_pending(self) -> list[dict]:
        with self._lock:
            rows = self._db.execute(
                "SELECT id FROM dream_write_intents WHERE status = 'pending' ORDER BY id ASC"
            ).fetchall()
        out: list[dict] = []
        for row in rows:
            item = self.dream_intent_get(int(row["id"]))
            if item is not None:
                out.append(item)
        return out

    def dream_intent_list(self, limit: int = 100) -> list[dict]:
        with self._lock:
            rows = self._db.execute(
                "SELECT id FROM dream_write_intents ORDER BY id DESC LIMIT ?",
                (max(1, int(limit)),),
            ).fetchall()
        out: list[dict] = []
        for row in rows:
            item = self.dream_intent_get(int(row["id"]))
            if item is not None:
                out.append(item)
        return out

    # --------------------------------------------------- forget / history scrub

    def dream_claim_delete(self, claim_id: str) -> None:
        with self._lock:
            self._db.execute("DELETE FROM dream_claims WHERE id = ?", (str(claim_id),))
            self._commit()

    def dream_claim_delete_related(self, claim_id: str) -> None:
        cid = str(claim_id)
        with self._lock:
            self._db.execute("DELETE FROM dream_evidence WHERE claim_id = ?", (cid,))
            self._db.execute("DELETE FROM dream_versions WHERE claim_id = ?", (cid,))
            self._db.execute("DELETE FROM dream_changes WHERE claim_id = ?", (cid,))
            self._db.execute("DELETE FROM dream_claims WHERE id = ?", (cid,))
            self._commit()

    def dream_change_payload_update(self, change_id: int, payload: Any, reason: Optional[str] = None) -> None:
        with self._lock:
            if reason is None:
                self._db.execute(
                    "UPDATE dream_changes SET payload = ? WHERE id = ?",
                    (json.dumps(payload, ensure_ascii=False, sort_keys=True), int(change_id)),
                )
            else:
                self._db.execute(
                    "UPDATE dream_changes SET payload = ?, reason = ? WHERE id = ?",
                    (json.dumps(payload, ensure_ascii=False, sort_keys=True), reason, int(change_id)),
                )
            self._commit()

    def dream_forget_scrub(self, event_id: int, forbidden_texts: Sequence[str],
                           delete_claim_ids: Sequence[str], *, now: float,
                           skip_intent_id: Optional[int] = None,
                           scrub_claim_ids: Optional[Sequence[str]] = None,
                           scope: Optional[str] = None,
                           project_id: Optional[int] = None) -> None:
        """Hard-isolate every dreaming artifact derived from a forgotten event.

        Structured references (event/claim IDs in known fields) decide what is
        touched.  Arbitrary prose is scrubbed only inside an affected record; a
        numeric substring in another project's text is never treated as a match.
        """
        eid = int(event_id)
        texts = [str(t) for t in forbidden_texts if isinstance(t, str) and t]
        delete_ids = {str(c) for c in delete_claim_ids}
        scrub_ids = delete_ids | {str(c) for c in (scrub_claim_ids or ())}

        event_keys = {
            "event_id", "event_ids", "evidence", "evidence_ids", "support",
            "oppose", "support_ids", "oppose_ids", "support_event_ids",
            "oppose_event_ids", "new_event_ids", "old_event_ids", "read_event_ids",
            "selected_event_ids", "forget_event_ids", "source_event_ids",
            "target_event_ids", "event_fps", "events",
        }
        claim_keys = {
            "claim_id", "claim_ids", "target_claim_id", "target_claim_ids",
            "delete_claim_ids", "scrub_claim_ids", "applied_ids",
            "applied_claim_ids", "merged_from", "merged_into", "proposed_claim_id",
            "claims",
        }

        def is_eid_ref(value: Any) -> bool:
            if isinstance(value, bool):
                return False
            if isinstance(value, int):
                return value == eid
            if isinstance(value, float):
                return math.isfinite(value) and value.is_integer() and int(value) == eid
            if isinstance(value, str):
                return value.strip().isdigit() and int(value.strip()) == eid
            if isinstance(value, dict):
                return any(is_eid_ref(v) for v in value.values())
            if isinstance(value, (list, tuple)):
                return any(is_eid_ref(v) for v in value)
            return False

        def is_claim_ref(value: Any, claim_ids: set[str]) -> bool:
            if isinstance(value, str):
                return value in claim_ids
            if isinstance(value, dict):
                return (any(str(k) in claim_ids for k in value.keys())
                        or any(is_claim_ref(v, claim_ids) for v in value.values()))
            if isinstance(value, (list, tuple)):
                return any(is_claim_ref(v, claim_ids) for v in value)
            return False

        def refs_event(value: Any) -> bool:
            if isinstance(value, dict):
                for key, item in value.items():
                    k = str(key)
                    if k == "events" and isinstance(item, (list, tuple)):
                        if any(isinstance(x, dict) and is_eid_ref(x.get("id")) for x in item):
                            return True
                    if k in event_keys and is_eid_ref(item):
                        return True
                    if refs_event(item):
                        return True
            elif isinstance(value, (list, tuple)):
                return any(refs_event(v) for v in value)
            return False

        def refs_claim(value: Any) -> bool:
            if isinstance(value, dict):
                for key, item in value.items():
                    k = str(key)
                    if k in claim_keys and is_claim_ref(item, scrub_ids):
                        return True
                    if refs_claim(item):
                        return True
            elif isinstance(value, (list, tuple)):
                return any(refs_claim(v) for v in value)
            return False

        def scrub(value: Any) -> Any:
            if isinstance(value, str):
                out = value
                for text in texts:
                    if text and text in out:
                        out = out.replace(text, "[forgotten]")
                return out
            if isinstance(value, list):
                return [scrub(v) for v in value]
            if isinstance(value, dict):
                return {k: scrub(v) for k, v in value.items()}
            return value

        def parts(raw: Any) -> tuple[set[int], set[int]]:
            support: set[int] = set()
            oppose: set[int] = set()
            if isinstance(raw, str) and raw.strip():
                try:
                    raw = json.loads(raw)
                except (TypeError, ValueError):
                    raw = None
            if isinstance(raw, dict):
                for k, v in raw.items():
                    if not isinstance(v, (list, tuple)):
                        continue
                    target = oppose if str(k) in (
                        "oppose", "oppose_ids", "oppose_event_ids", "challenge") else support
                    for x in v:
                        try:
                            target.add(int(x))
                        except (TypeError, ValueError):
                            pass
            elif isinstance(raw, (list, tuple)):
                for x in raw:
                    try:
                        support.add(int(x))
                    except (TypeError, ValueError):
                        pass
            return support, oppose

        def prune_evidence(value: Any) -> Any:
            if isinstance(value, dict):
                out: dict[str, Any] = {}
                for k, v in value.items():
                    if isinstance(v, (list, tuple)):
                        out[k] = [x for x in v if not is_eid_ref(x)]
                    elif isinstance(v, dict):
                        out[k] = prune_evidence(v)
                    else:
                        out[k] = v
                return out
            if isinstance(value, list):
                return [x for x in value if not is_eid_ref(x)]
            return value

        with self.dream_transaction():
            current_relations: dict[str, str] = {}
            for row in self._db.execute(
                    "SELECT claim_id, relation FROM dream_evidence WHERE event_id = ?",
                    (eid,)).fetchall():
                current_relations[str(row["claim_id"])] = str(row["relation"] or "support")
            self._db.execute("DELETE FROM dream_evidence WHERE event_id = ?", (eid,))
            # Delete claims that lost their last independent support evidence.
            for cid in delete_ids:
                self._db.execute("DELETE FROM dream_evidence WHERE claim_id = ?", (cid,))
                self._db.execute("DELETE FROM dream_versions WHERE claim_id = ?", (cid,))
                self._db.execute("DELETE FROM dream_changes WHERE claim_id = ?", (cid,))
                self._db.execute("DELETE FROM dream_claims WHERE id = ?", (cid,))
            # Pending changes that explicitly cited the forgotten event/claims.
            rows = self._db.execute("SELECT * FROM dream_changes").fetchall()
            for row in rows:
                if str(row["claim_id"] or "") in delete_ids:
                    continue
                item = dict(row)
                payload = item.get("payload")
                try:
                    payload = json.loads(payload) if payload else None
                except (TypeError, ValueError):
                    payload = {"value": payload}
                evidence_ids = item.get("evidence_ids")
                try:
                    ev = json.loads(evidence_ids) if evidence_ids else []
                except (TypeError, ValueError):
                    ev = []
                if not isinstance(ev, list):
                    ev = []
                affected_change = (
                    str(item.get("claim_id") or "") in scrub_ids
                    or refs_event(payload) or refs_claim(payload)
                    or any(is_eid_ref(x) for x in ev)
                )
                if not affected_change:
                    continue
                before_ev = list(ev)
                ev = [x for x in ev if not is_eid_ref(x)]
                changed = ev != before_ev
                if isinstance(payload, dict):
                    new_payload = scrub(payload)
                    if new_payload != payload:
                        payload = new_payload
                        changed = True
                elif payload is not None:
                    new_payload = scrub(payload)
                    if new_payload != payload:
                        payload = new_payload
                        changed = True
                reason = scrub(str(item.get("reason") or ""))
                reason_changed = reason != str(item.get("reason") or "")
                if changed or reason_changed:
                    self._db.execute(
                        "UPDATE dream_changes SET evidence_ids = ?, payload = ?, reason = ? WHERE id = ?",
                        (json.dumps(ev, ensure_ascii=False),
                         json.dumps(payload, ensure_ascii=False, sort_keys=True)
                         if payload is not None else None,
                         reason, int(item["id"])),
                    )
                if item.get("status") == "pending_confirmation" and not ev:
                    self._db.execute(
                        "UPDATE dream_changes SET status = 'rejected', resolved_ts = ?, "
                        "reason = ? WHERE id = ?",
                        (float(now), (reason + " (evidence forgotten)").strip(), int(item["id"])),
                    )
                    if str(item.get("operation") or "").upper() == "RETIRE" and item.get("claim_id"):
                        cid = str(item["claim_id"])
                        crow = self._db.execute(
                            "SELECT status, confirmed_ts FROM dream_claims WHERE id = ?",
                            (cid,),
                        ).fetchone()
                        if crow is not None and str(crow["status"]) == "proposed":
                            prev_status = payload.get("previous_status") if isinstance(payload, dict) else None
                            if prev_status in ("pending", "human_confirmed", "deep_verified"):
                                restored = str(prev_status)
                            elif crow["confirmed_ts"] is not None:
                                restored = "human_confirmed"
                            else:
                                restored = "pending"
                            self._db.execute(
                                "UPDATE dream_claims SET status = ?, updated_ts = ? WHERE id = ?",
                                (restored, float(now), cid),
                            )
            # Change-log rows are touched only when the row's own event id or an
            # explicit reference inside its payload matches.
            log_rows = self._db.execute(
                "SELECT seq, event_id, project_id, payload FROM dream_change_log").fetchall()
            for row in log_rows:
                raw = row["payload"]
                try:
                    payload = json.loads(raw) if raw else None
                except (TypeError, ValueError):
                    payload = None
                own = row["event_id"] is not None and int(row["event_id"]) == eid
                if not own and not (refs_event(payload) or refs_claim(payload)):
                    continue
                if isinstance(payload, dict):
                    new_payload = scrub(payload)
                    if own:
                        new_payload.pop("text", None)
                        new_payload.pop("user_cue", None)
                        new_payload["forgotten"] = True
                    if new_payload != payload:
                        self._db.execute(
                            "UPDATE dream_change_log SET payload = ? WHERE seq = ?",
                            (json.dumps(new_payload, ensure_ascii=False, sort_keys=True),
                             int(row["seq"])),
                        )
                elif isinstance(raw, str):
                    new_raw = scrub(raw)
                    if new_raw != raw:
                        self._db.execute("UPDATE dream_change_log SET payload = ? WHERE seq = ?",
                                         (new_raw, int(row["seq"])))
            # Run details/proposals are touched only when they explicitly reference
            # the forgotten event or one of its claims.
            run_rows = self._db.execute(
                "SELECT id, scope, detail FROM dream_runs WHERE detail IS NOT NULL").fetchall()
            for row in run_rows:
                try:
                    detail = json.loads(row["detail"])
                except (TypeError, ValueError):
                    continue
                if not (refs_event(detail) or refs_claim(detail)):
                    continue
                new_detail = scrub(detail)
                if new_detail != detail:
                    self._db.execute(
                        "UPDATE dream_runs SET detail = ? WHERE id = ?",
                        (json.dumps(new_detail, ensure_ascii=False, sort_keys=True), int(row["id"])),
                    )
            # Write intents: structured references only.  Pending unrelated intents
            # in the same scope/file are left alone.
            def _safe_json_loads(raw: Any, default: Any) -> tuple[Any, bool]:
                if not raw:
                    return default, True
                try:
                    return json.loads(raw), True
                except (TypeError, ValueError):
                    return raw, False

            intent_rows = self._db.execute(
                "SELECT id, status, scope, claim_id, files, plan, result "
                "FROM dream_write_intents").fetchall()
            for row in intent_rows:
                row_claim = str(row["claim_id"] or "")
                files, files_ok = _safe_json_loads(row["files"], [])
                plan, plan_ok = _safe_json_loads(row["plan"], {})
                result, result_ok = _safe_json_loads(row["result"], None)
                raw_fallback = (
                    (not files_ok and any(t and t in str(row["files"] or "") for t in texts))
                    or (not plan_ok and any(t and t in str(row["plan"] or "") for t in texts))
                    or (not result_ok and any(t and t in str(row["result"] or "") for t in texts))
                )
                intent_affected = (
                    row_claim in scrub_ids
                    or refs_event([files, plan, result])
                    or refs_claim([files, plan, result])
                    or raw_fallback
                )
                if not intent_affected:
                    continue
                blob = json.dumps([files, plan, result], ensure_ascii=False, default=str)
                hit = raw_fallback or any(text and text in blob for text in texts)
                new_files = scrub(files)
                new_plan = scrub(plan)
                new_result = scrub(result) if result is not None else None
                changed = (new_files != files or new_plan != plan or new_result != result)
                is_current = skip_intent_id is not None and int(row["id"]) == int(skip_intent_id)
                should_conflict = (row["status"] == "pending" and not is_current
                                   and (row_claim in delete_ids or hit))
                if changed or should_conflict:
                    status = "conflict" if should_conflict else row["status"]
                    error = "evidence forgotten" if should_conflict else ""
                    enc_files = (json.dumps(new_files, ensure_ascii=False)
                                 if files_ok else str(new_files))
                    enc_plan = (json.dumps(new_plan, ensure_ascii=False, sort_keys=True)
                                if plan_ok else str(new_plan))
                    enc_result = (
                        None if new_result is None
                        else (json.dumps(new_result, ensure_ascii=False, sort_keys=True)
                              if result_ok else str(new_result))
                    )
                    self._db.execute(
                        "UPDATE dream_write_intents SET status = ?, updated_ts = ?, "
                        "error = CASE WHEN ? = '' THEN error ELSE ? END, files = ?, plan = ?, "
                        "result = ? WHERE id = ?",
                        (status, float(now), error, error, enc_files, enc_plan, enc_result,
                         int(row["id"])),
                    )
            # Text owned by deleted/scrubbed claims (claim rows only; kept claims'
            # unrelated content is never rewritten).
            claim_rows = self._db.execute(
                "SELECT id, text FROM dream_claims WHERE text IS NOT NULL").fetchall()
            for row in claim_rows:
                if str(row["id"]) not in scrub_ids:
                    continue
                new_text = scrub(str(row["text"]))
                if new_text != str(row["text"]):
                    self._db.execute(
                        "UPDATE dream_claims SET text = ?, text_sha = ? WHERE id = ?",
                        (new_text, hashlib.sha256(new_text.encode("utf-8")).hexdigest(),
                         str(row["id"])),
                    )
            ver_rows = self._db.execute(
                "SELECT id, claim_id, text, evidence, invalidated FROM dream_versions").fetchall()
            for row in ver_rows:
                if str(row["claim_id"]) not in scrub_ids:
                    continue
                old_text = row["text"]
                new_text = scrub(old_text)
                try:
                    ev = json.loads(row["evidence"]) if row["evidence"] else None
                except (TypeError, ValueError):
                    ev = None
                sup_before, opp_before = parts(ev)
                if (isinstance(ev, list) and current_relations.get(str(row["claim_id"])) == "oppose"
                        and eid in sup_before and eid not in opp_before):
                    sup_before.discard(eid)
                    opp_before.add(eid)
                new_ev = prune_evidence(ev)
                sup_after, _ = parts(new_ev)
                invalidated = int(row["invalidated"] or 0)
                if eid in sup_before and not sup_after:
                    invalidated = 1
                if new_text != old_text or new_ev != ev or invalidated != int(row["invalidated"] or 0):
                    self._db.execute(
                        "UPDATE dream_versions SET text = ?, evidence = ?, invalidated = ? "
                        "WHERE id = ?",
                        (new_text,
                         json.dumps(new_ev, ensure_ascii=False)
                         if new_ev is not None else None,
                         invalidated,
                         int(row["id"])),
                    )
            self._commit()
