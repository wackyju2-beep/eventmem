"""eventmem_core.core — the one object an adapter talks to.

Everything below this line is memory logic: append-only events, project membership,
hybrid recall, the graph around one event, and the nightly edge pass.  Everything an
adapter does — turning a tool call into a dict, prompting a model, rendering a file,
reading a host's config — happens above it.

The facade exists so an adapter never has to import :mod:`eventmem_core.store` or know
which corner of the schema a column lives in.  It is intentionally small and stable;
new capabilities get a method here rather than a public module.
"""

from __future__ import annotations

import hashlib
import inspect
import logging
import time
from pathlib import Path
from typing import Any, Iterable, Optional

from . import recall as R
from .embed import Encoder, build_encoder
from .front_memory import FrontMemory
from .jev import JevClient
from .settings import CoreSettings, RecallPolicy
from .store import UNFILED, Store

__all__ = ["EventMem", "UNFILED", "check_vector_compat"]

logger = logging.getLogger(__name__)


def _vector_bytes(vec: Any) -> Optional[bytes]:
    """float32 bytes for ``events.vec``; ``None`` when the value is unusable."""
    if vec is None:
        return None
    try:
        import numpy as np

        return np.asarray(vec, dtype=np.float32).tobytes()
    except Exception:  # noqa: BLE001 - numpy may be absent on a launcher interpreter
        pass
    try:
        import array

        return array.array("f", [float(x) for x in vec]).tobytes()
    except Exception:  # noqa: BLE001
        return None


def _fmt_ts(ts: Any) -> str:
    try:
        return time.strftime("%Y-%m-%d", time.localtime(float(ts)))
    except (TypeError, ValueError, OSError, OverflowError):
        return ""


def check_vector_compat(store: Any, encoder: Any, *, write_meta: bool = False) -> dict[str, Any]:
    """Check whether stored event vectors match *encoder*."""
    stats_fn = getattr(store, "vector_stats", None)
    if not callable(stats_fn):
        return {"status": "ok", "detail": "ok", "stats": {}}
    stats = stats_fn()
    dims = stats.get("dims") or {}
    total = int(stats.get("events_with_vec") or 0)
    rec_sig = str(stats.get("embed_signature") or "")
    rec_dim = int(stats.get("embed_dim") or 0)

    if total == 0:
        return {"status": "ok", "detail": "no stored vectors", "stats": stats}
    if len(dims) > 1 or 0 in dims:
        return {
            "status": "mismatch",
            "detail": f"mixed stored vector dimensions {sorted(dims)}; run reembed",
            "stats": stats,
        }

    single_dim = next(iter(dims))
    enc_avail = False
    if encoder is not None:
        avail_fn = getattr(encoder, "available", None)
        enc_avail = bool(avail_fn()) if callable(avail_fn) else True

    if not enc_avail:
        if rec_dim > 0 and rec_dim != single_dim:
            return {
                "status": "mismatch",
                "detail": f"stored {single_dim}-d vectors differ from recorded {rec_dim}-d; run reembed",
                "stats": stats,
            }
        return {"status": "ok", "detail": "encoder unavailable", "stats": stats}

    enc_sig = str(getattr(encoder, "signature", "") or "")
    enc_dim = int(getattr(encoder, "dim", 0) or getattr(encoder, "actual_dim", 0) or 0)

    if rec_sig:
        if enc_sig and rec_sig != enc_sig:
            return {
                "status": "mismatch",
                "detail": f"embedding signature changed ({rec_sig} != {enc_sig}); run reembed",
                "stats": stats,
            }
        if enc_dim > 0 and single_dim != enc_dim:
            return {
                "status": "mismatch",
                "detail": f"stored {single_dim}-d vectors do not match encoder {enc_dim}-d; run reembed",
                "stats": stats,
            }
        return {"status": "ok", "detail": "ok", "stats": stats}

    # No embed_signature recorded yet: compatible iff stored dim matches encoder dim.
    if enc_dim > 0:
        if single_dim == enc_dim:
            if write_meta and rec_dim != single_dim:
                setter = getattr(store, "set_meta", None)
                if callable(setter):
                    setter("embed_dim", str(single_dim))
                    stats = {**stats, "embed_dim": single_dim}
            return {"status": "ok", "detail": f"matched stored {single_dim}-d vectors", "stats": stats}
        return {
            "status": "mismatch",
            "detail": f"stored {single_dim}-d vectors do not match encoder {enc_dim}-d; run reembed",
            "stats": stats,
        }

    if rec_dim > 0 and rec_dim != single_dim:
        return {
            "status": "mismatch",
            "detail": f"stored {single_dim}-d vectors differ from recorded {rec_dim}-d; run reembed",
            "stats": stats,
        }
    return {"status": "ok", "detail": "native encoder dim pending first encode", "stats": stats}


class EventMem:
    """A memory database plus the policies that govern it."""

    def __init__(self, settings: CoreSettings, *, store: Any = None,
                 encoder: Any = None, agent: str = ""):
        if store is None and not settings.db_path:
            raise ValueError("CoreSettings.db_path is empty")
        self.settings = settings
        self.store = store if store is not None else Store(str(Path(settings.db_path)))
        self._encoder = encoder
        self._explicit_encoder = encoder is not None
        self._encoder_dead = False
        self._vec_dim_warned = False
        self._vec_sig_warned = False
        self.front = FrontMemory(settings.front_memory_root, settings.recall)
        self._ensure_front_projects()
        # 这个实例代表哪个宿主（adapter 声明一次，所有写入自动带标签）。共用一个库时，
        # 「这条是谁记的」是 events.agent 的回答；空串 = 没声明（老 adapter / 一次性导入）。
        self.agent = (agent or "").strip()
        # Crash-safe dreaming repair: finish or quarantine any pending write intent
        # left by an earlier process before this instance serves reads/writes.
        if self.front.enabled:
            try:
                from .dreaming import DreamingEngine
                DreamingEngine(self).recover_pending_intents()
            except Exception:  # noqa: BLE001 - recovery must never block normal memory
                pass

    def _ensure_front_projects(self) -> None:
        """Give existing database projects, including archived ones, their missing front files."""
        if not self.front.enabled:
            return
        try:
            rows = self.store.list_projects(include_archived=True) or []
        except Exception:  # noqa: BLE001 - front files are optional
            return
        for row in rows:
            name = str(row.get("name") or "") if isinstance(row, dict) else ""
            if not name:
                continue
            try:
                self.front.ensure_project(name)
            except Exception:  # noqa: BLE001 - one bad legacy name must not block init
                continue

    # -- lifecycle -----------------------------------------------------------

    def close(self) -> None:
        close = getattr(self.store, "close", None)
        if callable(close):
            try:
                close()
            except Exception:  # noqa: BLE001 - closing is best-effort
                pass

    def __enter__(self) -> "EventMem":
        return self

    def __exit__(self, *exc: Any) -> None:
        self.close()

    @property
    def db_path(self) -> str:
        return str(getattr(self.store, "db_path", self.settings.db_path))

    # -- encoder -------------------------------------------------------------

    def encoder(self) -> Any:
        """The configured embedding encoder, or ``None`` when the vector arm is unavailable."""
        if self._encoder is not None or self._encoder_dead:
            return self._encoder
        try:
            enc = build_encoder(self.settings)
            check = getattr(enc, "available", None)
            if callable(check) and not check():
                self._encoder_dead = True
                return None
            self._encoder = enc
        except Exception:  # noqa: BLE001 - vectors are optional; FTS still works
            self._encoder_dead = True
            self._encoder = None
        return self._encoder

    def reset_encoder(self) -> None:
        """Forget cached availability and recall vector caches."""
        reset = getattr(self._encoder, "reset", None)
        if callable(reset):
            reset()
        if not self._explicit_encoder:
            self._encoder = None
        self._encoder_dead = False
        self._vec_dim_warned = False
        self._vec_sig_warned = False
        R.clear_vector_caches()

    def vector_compat(self, *, write_meta: bool = False) -> dict[str, Any]:
        """Check vector-space compatibility between the database and current encoder."""
        return check_vector_compat(self.store, self.encoder(), write_meta=write_meta)

    def load_encoder(self) -> Any:
        """Force the (slow) model load; safe to call from a background thread."""
        enc = self.encoder()
        load = getattr(enc, "load", None) if enc is not None else None
        if callable(load):
            try:
                load()
            except Exception:  # noqa: BLE001
                pass
        return enc

    def encode(self, text: str, *, is_query: bool = False) -> Optional[bytes]:
        enc = self.encoder()
        if enc is None or not text:
            return None
        try:
            vec = enc.encode(text, is_query=is_query)
        except TypeError:
            try:
                vec = enc.encode(text)
            except Exception:  # noqa: BLE001
                return None
        except Exception:  # noqa: BLE001
            return None
        return _vector_bytes(vec)

    def query_vector(self, query: str) -> Any:
        """The query side of the vector arm, for callers that reuse it twice."""
        if not query:
            return None
        return R.query_vector(self.encoder(), query)

    # -- projects ------------------------------------------------------------

    def list_projects(self, *, include_archived: bool = False) -> list[dict]:
        return list(self.store.list_projects(include_archived=include_archived) or [])

    def project_names(self) -> list[str]:
        return [str(p.get("name")) for p in self.list_projects() if p.get("name")]

    def get_project(self, name: str) -> Optional[dict]:
        return self.store.get_project(name)

    def add_project(self, name: str) -> dict:
        """Create or return a project.  The only path that may invent a name."""
        existing = self.store.get_project(name)
        if existing:
            return {
                "id": existing.get("id"),
                "name": str(existing.get("name") or name),
                "existed": True,
                "archived": str(existing.get("status") or "active") == "archived",
            }
        project_id = self.store.add_project(name)
        try:
            self.front.ensure_project(name)
        except Exception:  # noqa: BLE001 - the database project remains valid without files
            pass
        return {"id": project_id, "name": name, "existed": False,
                "archived": False}

    def session_project(self, session_id: str) -> str:
        """The project this session last wrote into (sticky default), or ``""``."""
        getter = getattr(self.store, "get_session_project", None)
        if not callable(getter) or not session_id:
            return ""
        try:
            row = getter(session_id)
        except Exception:  # noqa: BLE001
            return ""
        name = row.get("project") if isinstance(row, dict) else row
        return str(name or "")

    def set_session_project(self, session_id: str, name: Optional[str]) -> None:
        setter = getattr(self.store, "set_session_project", None)
        if not callable(setter) or not session_id:
            return
        try:
            setter(session_id, name or None)
        except Exception:  # noqa: BLE001 - stickiness is a convenience, not a guarantee
            pass

    # -- resident / front memory --------------------------------------------

    def front_system_prompt(self, *, policy: Optional[RecallPolicy] = None) -> str:
        """The stable global layer; an unreadable optional file must not break a turn."""
        try:
            front = self.front if policy is None else FrontMemory(self.settings.front_memory_root, policy)
            return front.system_prompt_block()
        except Exception:  # noqa: BLE001 - resident memory is optional
            return ""

    def front_project_context(self, project: str, *, suggested: bool = False,
                              policy: Optional[RecallPolicy] = None,
                              state: Optional[R.RecallState] = None) -> str:
        """The dynamic layer for one project (summary + basic info).

        When *state* is provided, deduplicate per session by hashing ``(project, body)``
        (excluding the first heading line so ``suggested=True -> False`` on the same
        unchanged project does not re-inject the entire block).
        """
        try:
            front = self.front if policy is None else FrontMemory(self.settings.front_memory_root, policy)
            text = front.project_context(project, suggested=suggested)
        except Exception:  # noqa: BLE001 - optional context must not discard recall
            return ""
        if not text or state is None:
            return text
        name = str(project or "").strip()
        body = text.split("\n", 1)[1] if "\n" in text else text
        digest = hashlib.sha256(f"{name}\x00{body}".encode("utf-8")).hexdigest()
        hashes = getattr(state, "front_project_hashes", None)
        if isinstance(hashes, dict):
            if hashes.get(name) == digest:
                return ""
            hashes[name] = digest
        return text

    def update_front(self, target: str, *, project: str = "", content: str = "",
                     expected: Optional[str] = None, policy: Optional[RecallPolicy] = None) -> str:
        """Write one resident file; with ``expected``, fail on a concurrent edit."""
        front = self.front if policy is None else FrontMemory(self.settings.front_memory_root, policy)
        path = front.update(target, project=project, content=content, expected=expected)
        return str(path)

    # -- writes --------------------------------------------------------------

    def add_artifact(self, kind: str, text: str) -> Optional[int]:
        if not text:
            return None
        try:
            return self.store.add_artifact(kind or "其他", text)
        except Exception:  # noqa: BLE001 - the event still matters without the blob
            return None

    @staticmethod
    def _event_embed_text(kind: str, text: str, project: Optional[str],
                          user_cue: Optional[str] = None,
                          language: Optional[str] = None) -> str:
        label = project or UNFILED
        cue = " ".join(str(user_cue or "").split())
        if cue:
            if str(language or "").lower().startswith("en"):
                return "[%s] %s Q: %s | %s" % (label, kind, cue, text)
            return "[%s] %s 问：%s｜%s" % (label, kind, cue, text)
        return "[%s] %s %s" % (label, kind, text)

    def add_event(self, kind: str, text: str, *, ts: Optional[float] = None,
                  project: Optional[str] = None, session: Optional[str] = None,
                  art_id: Optional[int] = None, art_path: Optional[str] = None,
                  extra_projects: Optional[list[str]] = None,
                  agent: Optional[str] = None, vec: Any = None, reseat: bool = False,
                  viewpoint: Optional[str] = None,
                  user_cue: Optional[str] = None) -> int:
        """Append one event; encodes the vector unless the caller already did.

        ``agent`` overrides the instance's host label for this one write (imports, backfills);
        ``None`` means "use the label this EventMem was constructed with".
        """
        if vec is None:
            vec = self.encode(self._event_embed_text(kind, text, project, user_cue=user_cue, language=getattr(self.settings, "language", "")))
        enc_sig = ""
        enc = None
        try:
            enc = self.encoder()
        except Exception:  # noqa: BLE001 - signature is an optional guard
            enc = None
        if enc is not None:
            enc_sig = str(getattr(enc, "signature", "") or "")
        getter = getattr(self.store, "get_meta", None)
        try:
            lib_sig = str(getter("embed_signature") or "") if callable(getter) else ""
        except Exception:  # noqa: BLE001
            lib_sig = ""
        new_dim = 0
        if vec is not None:
            raw_bytes = vec if isinstance(vec, (bytes, bytearray, memoryview)) else _vector_bytes(vec)
            new_dim = (len(raw_bytes) // 4) if (raw_bytes and len(raw_bytes) % 4 == 0) else 0
            stats_fn = getattr(self.store, "vector_stats", None)
            if callable(stats_fn):
                stats = stats_fn()
                dims = stats.get("dims") or {}
                if dims and (new_dim <= 0 or len(dims) > 1 or new_dim not in dims):
                    vec = None
                    if not self._vec_dim_warned:
                        self._vec_dim_warned = True
                        logger.warning(
                            "eventmem: skipping vector (%d-d) that differs from existing library %s; run reembed",
                            new_dim, sorted(dims),
                        )
            if vec is not None and lib_sig and enc_sig and lib_sig != enc_sig:
                vec = None
                if not self._vec_sig_warned:
                    self._vec_sig_warned = True
                    logger.warning(
                        "eventmem: skipping vector with embedding signature %s "
                        "that differs from existing library %s; run reembed",
                        enc_sig, lib_sig,
                    )
        write_kwargs: dict[str, Any] = {}
        if viewpoint is not None:
            write_kwargs["viewpoint"] = viewpoint
        if user_cue is not None:
            write_kwargs["user_cue"] = user_cue
        event_id = self.store.add_event(
            kind, text, ts=ts, project=project, session=session,
            art_id=art_id, art_path=art_path, extra_projects=extra_projects,
            agent=self.agent if agent is None else agent, vec=vec,
            **write_kwargs,
            **({"reseat": True} if reseat else {}),
        )
        # First vector written into a library with no signature: record what produced it.
        if vec is not None and new_dim > 0 and enc_sig and not lib_sig:
            setter = getattr(self.store, "set_meta", None)
            if callable(setter):
                try:
                    setter("embed_signature", enc_sig)
                    setter("embed_dim", str(new_dim))
                except Exception as exc:  # noqa: BLE001 - metadata is best-effort
                    logger.warning("eventmem: could not record embedding signature (%s)", exc)
        return event_id

    def _warm_project_summaries(self, encoder: Any, dim: int) -> None:
        if not self.front.enabled or encoder is None or dim <= 0:
            return
        try:
            projects = self.list_projects()
        except Exception:  # noqa: BLE001
            return
        for proj in projects:
            name = str(proj.get("name") or "") if isinstance(proj, dict) else ""
            if not name:
                continue
            try:
                summary = self.front.read_summary(name)
                if summary:
                    R._summary_vector(encoder, name, summary, dim)
            except Exception:  # noqa: BLE001
                continue

    def reembed_all(self, on_progress: Any = None, should_stop: Any = None) -> dict[str, Any]:
        """Re-encode every event in the database with the current encoder.

        Aborts without touching existing vectors if the encoder is unavailable, the first
        encode fails, or ``should_stop()`` interrupts the pass.
        """
        enc = self.encoder()
        if enc is None:
            return {"ok": False, "error": "encoder unavailable", "total": 0,
                    "updated": 0, "skipped": 0, "stopped": False}
        avail = getattr(enc, "available", None)
        if callable(avail) and not avail():
            return {"ok": False, "error": getattr(enc, "error", "") or "encoder unavailable",
                    "total": 0, "updated": 0, "skipped": 0, "stopped": False}

        iter_fn = getattr(self.store, "iter_events", None)
        if callable(iter_fn):
            events = list(iter_fn() or [])
        else:
            events = list(self.store._select_events(order="e.id ASC") or [])
        total = len(events)

        def emit(done: int, updated: int, skipped: int) -> None:
            if on_progress is None:
                return
            try:
                sig = inspect.signature(on_progress)
                pos = [p for p in sig.parameters.values()
                       if p.kind in (inspect.Parameter.POSITIONAL_ONLY,
                                     inspect.Parameter.POSITIONAL_OR_KEYWORD)]
                has_var = any(p.kind == inspect.Parameter.VAR_POSITIONAL for p in sig.parameters.values())
                if len(pos) >= 2 and not has_var:
                    on_progress(done, total)
                    return
            except (TypeError, ValueError):
                pass
            on_progress({"done": done, "total": total, "updated": updated, "skipped": skipped})

        if total == 0:
            sig = str(getattr(enc, "signature", "") or "")
            dim = int(getattr(enc, "dim", 0) or getattr(enc, "actual_dim", 0) or 0)
            setter = getattr(self.store, "set_meta", None)
            if callable(setter):
                if sig:
                    setter("embed_signature", sig)
                if dim > 0:
                    setter("embed_dim", str(dim))
            R.clear_vector_caches()
            self._warm_project_summaries(enc, dim)
            return {"ok": True, "total": 0, "updated": 0, "skipped": 0,
                    "stopped": False, "dim": dim, "signature": sig}

        first_ev = events[0]
        embed_lang = getattr(self.settings, "language", "")
        first_payload = self._event_embed_text(first_ev["kind"], first_ev["text"], first_ev.get("project"), user_cue=first_ev.get("user_cue"), language=embed_lang)
        first_vec = self.encode(first_payload, is_query=False)
        if not first_vec:
            err = str(getattr(enc, "error", "") or "first encode failed")
            return {"ok": False, "error": err, "total": total,
                    "updated": 0, "skipped": total, "stopped": False}

        updates: list[tuple[int, bytes]] = [(int(first_ev["id"]), first_vec)]
        skipped = 0
        stopped = False
        emit(1, 1, 0)

        for idx, ev in enumerate(events[1:], 2):
            if should_stop is not None and should_stop():
                stopped = True
                break
            payload = self._event_embed_text(ev["kind"], ev["text"], ev.get("project"), user_cue=ev.get("user_cue"), language=embed_lang)
            vec = self.encode(payload, is_query=False)
            if vec:
                updates.append((int(ev["id"]), vec))
            else:
                skipped += 1
                emit(idx, len(updates), skipped)
                break               # 一条失败即整体中止，不提交任何部分更新
            emit(idx, len(updates), skipped)

        if stopped:
            return {"ok": False, "error": "stopped", "total": total,
                    "updated": 0, "skipped": skipped, "stopped": True}
        if skipped:
            return {"ok": False,
                    "error": f"{skipped} event(s) failed to encode; no vectors changed",
                    "total": total, "updated": 0, "skipped": skipped, "stopped": False}

        actual_dim = len(first_vec) // 4
        sig = str(getattr(enc, "signature", "") or "")
        meta: dict[str, str] = {}
        if sig:
            meta["embed_signature"] = sig
        if actual_dim > 0:
            meta["embed_dim"] = str(actual_dim)
        batch_fn = getattr(self.store, "update_vecs", None)
        if callable(batch_fn):
            try:
                params = inspect.signature(batch_fn).parameters
                accepts_meta = "meta" in params
            except (TypeError, ValueError):
                accepts_meta = False
            if accepts_meta:
                batch_fn(updates, meta=meta)
            else:                   # 自定义 store：退化为非原子写入（真实 Store 走原子路径）
                batch_fn(updates)
                setter = getattr(self.store, "set_meta", None)
                if callable(setter):
                    for key, value in meta.items():
                        setter(key, value)
        else:
            for eid, vec in updates:
                self.store.update_vec(eid, vec)
            setter = getattr(self.store, "set_meta", None)
            if callable(setter):
                for key, value in meta.items():
                    setter(key, value)

        R.clear_vector_caches()
        self._warm_project_summaries(enc, actual_dim)
        self._vec_dim_warned = False
        self._vec_sig_warned = False
        return {"ok": True, "total": total, "updated": len(updates),
                "skipped": skipped, "stopped": False, "dim": actual_dim, "signature": sig}

    def get_event(self, event_id: int) -> Optional[dict]:
        return self.store.get_event(int(event_id))

    def get_artifact(self, art_id: int) -> Optional[dict]:
        getter = getattr(self.store, "get_artifact", None)
        if not callable(getter):
            return None
        try:
            return getter(int(art_id))
        except Exception:  # noqa: BLE001
            return None

    def forget(self, event_id: int) -> bool:
        forget = getattr(self.store, "forget", None)
        if not callable(forget):
            return False
        if self.front.enabled and self.store.get_event(int(event_id)) is not None:
            # Keep Markdown, evidence, versions and snapshots consistent with the
            # tombstone through the dreaming write-intent journal. Minimal adapter
            # copies may omit dreaming.py; fall back to the plain tombstone then.
            try:
                return bool(self.dreaming_engine().forget_event(int(event_id)))
            except ImportError:
                pass
        return bool(forget(int(event_id)))

    # -- turn-end extraction failures ---------------------------------------

    def note_extract_failure(self, reason: str, detail: str = "",
                             session: Optional[str] = None) -> Optional[int]:
        """Record a failed turn-end extraction instead of writing a mechanical event.

        Never raises: a broken notice must not break the turn either.
        """
        fn = getattr(self.store, "add_extract_failure", None)
        if not callable(fn):
            return None
        try:
            return int(fn(str(reason or "unknown"), str(detail or ""), session=session) or 0)
        except Exception as exc:  # noqa: BLE001 - a notice is best-effort
            logger.warning("eventmem: could not record extraction failure (%s)", exc)
            return None

    def extract_failures(self, limit: int = 5) -> list[dict]:
        fn = getattr(self.store, "extract_failures", None)
        if not callable(fn):
            return []
        try:
            return list(fn(int(limit)) or [])
        except Exception:  # noqa: BLE001
            return []

    def clear_extract_failures(self) -> int:
        fn = getattr(self.store, "clear_extract_failures", None)
        if not callable(fn):
            return 0
        try:
            return int(fn() or 0)
        except Exception:  # noqa: BLE001
            return 0

    def add_link(self, src: int, dst: int, rel: str, conf: float = 1.0,
                 decided_by: str = "llm_batch") -> dict:
        """Write one directed edge, with the checks that keep the graph sane."""
        from .settings import RELS

        if rel not in RELS:
            return {"ok": False, "error": f"invalid rel {rel!r}"}
        if int(src) == int(dst):
            return {"ok": False, "error": "an event cannot link to itself"}
        target = self.get_event(int(dst))
        if not target:
            return {"ok": False, "error": f"no event #{dst}"}
        source = self.get_event(int(src))
        if source:
            if (float(source.get("ts") or 0.0), int(source.get("id") or 0)) <= (
                    float(target.get("ts") or 0.0), int(target.get("id") or 0)):
                return {"ok": False, "error": f"event {dst} is not older than {src}"}
        self.store.add_edge(int(src), int(dst), rel, float(conf), decided_by)
        return {"ok": True}

    # -- reads ---------------------------------------------------------------

    def expand(self, event_id: int) -> Optional[dict]:
        """One event with its artifact text, in the shape the model expects."""
        event = self.get_event(event_id)
        if not event:
            return None
        out: dict[str, Any] = {
            "id": event.get("id", event_id),
            "date": _fmt_ts(event.get("ts")),
            "kind": event.get("kind"),
            "text": event.get("text"),
            "project": event.get("project") or UNFILED,
            "artifact": None,
        }
        art_id = event.get("art_id")
        if art_id:
            artifact = self.get_artifact(int(art_id))
            if artifact:
                out["artifact"] = {"kind": artifact.get("kind"), "text": artifact.get("text")}
            else:
                out["note"] = f"artifact #{art_id} is gone"
        else:
            out["note"] = "this event has no artifact"
        if event.get("art_path"):
            out["path"] = event["art_path"]
        # 共用一个库时才知道有这一列：单宿主的事件不回这个字段，省得每次 expand 都多一行噪声。
        if event.get("user_cue"):
            out["user_cue"] = event["user_cue"]
        if event.get("agent"):
            out["agent"] = event["agent"]
        return out

    def new_recall_state(self) -> Any:
        factory = getattr(R, "RecallState", None)
        return factory() if callable(factory) else None

    def recall(self, query: str, *, state: Any = None, budget_tokens: Optional[int] = None,
               qvec: Any = None, policy: Optional[RecallPolicy] = None,
               after: Any = None, before: Any = None, around: Any = None,
               window_days: float = 7.0, include_stale: bool = False) -> str:
        effective = policy or self.settings.recall
        try:
            budget = None if budget_tokens is None else min(effective.budget_tokens, budget_tokens)
            return R.recall(self.store, self.encoder(), query, policy=effective,
                            budget_tokens=budget, qvec=qvec, state=state,
                            after=after, before=before, around=around,
                            window_days=window_days, include_stale=include_stale) or ""
        except ValueError:
            # 时间参数非法是调用方的错，必须让 HTTP/工具层看见并回 400，不能静默吞掉。
            raise
        except Exception:  # noqa: BLE001 - recall must never fail a turn
            return ""

    def rank_projects(self, query: str, *, limit: Optional[int] = None,
                      qvec: Any = None,
                      policy: Optional[RecallPolicy] = None,
                      front_root: Optional[str] = None) -> list[dict]:
        try:
            return R.rank_projects(
                self.store, self.encoder(), query,
                limit=limit, qvec=qvec,
                policy=policy or self.settings.recall,
                front_root=self.settings.front_memory_root if front_root is None else front_root,
            )
        except Exception:  # noqa: BLE001
            return []

    def project_hint(self, query: str, *, qvec: Any = None,
                     selected: Optional[list[str]] = None,
                     policy: Optional[RecallPolicy] = None,
                     state: Optional[R.RecallState] = None) -> str:
        try:
            return R.project_hint(self.store, self.encoder(), query,
                                  policy=policy or self.settings.recall, qvec=qvec,
                                  front_root=self.settings.front_memory_root, selected=selected,
                                  state=state) or ""
        except Exception:  # noqa: BLE001
            return ""

    def neighbours(self, event_id: Any, *, rels: Optional[Iterable[str]] = None,
                   depth: int = 1) -> str:
        try:
            return R.neighbours(self.store, event_id, rels=rels, depth=depth,
                                policy=self.settings.recall) or ""
        except Exception:  # noqa: BLE001
            return ""

    # -- edges ---------------------------------------------------------------

    def build_edges(self, since_ts: float, *, client: Any = None) -> dict:
        """One nightly pass.  ``client`` defaults to a client built from the settings."""
        from .nightly import build_edges

        jev = client
        if jev is None:
            jev = JevClient(base_url=self.settings.decision.url or None,
                            timeout=self.settings.decision.timeout,
                            path=self.settings.decision.path,
                            model=self.settings.decision.model,
                            think_mode=self.settings.decision.think_mode or None)
        return build_edges(self.store, jev, since_ts, self.settings.edges)

    def cursor(self) -> Optional[float]:
        from .nightly import CURSOR_KEY

        raw = self.store.get_meta(CURSOR_KEY)
        try:
            return float(raw) if raw else None
        except (TypeError, ValueError):
            return None

    def advance_cursor(self, ts: float) -> bool:
        from .nightly import CURSOR_KEY

        return bool(self.store.advance_meta_ts(CURSOR_KEY, float(ts)))

    def dreaming_engine(self, *, client: Any = None) -> Any:
        from .dreaming import DreamingEngine

        return DreamingEngine(self, client=client)
