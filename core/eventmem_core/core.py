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

import logging
import time
from pathlib import Path
from typing import Any, Iterable, Optional

from . import recall as R
from .embed import Encoder
from .front_memory import FrontMemory
from .jev import JevClient
from .settings import CoreSettings, RecallPolicy
from .store import UNFILED, Store

__all__ = ["EventMem", "UNFILED"]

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


class EventMem:
    """A memory database plus the policies that govern it."""

    def __init__(self, settings: CoreSettings, *, store: Any = None,
                 encoder: Any = None, agent: str = ""):
        if store is None and not settings.db_path:
            raise ValueError("CoreSettings.db_path is empty")
        self.settings = settings
        self.store = store if store is not None else Store(str(Path(settings.db_path)))
        self._encoder = encoder
        self._encoder_dead = False
        self.front = FrontMemory(settings.front_memory_root, settings.recall)
        self._ensure_front_projects()
        # 这个实例代表哪个宿主（adapter 声明一次，所有写入自动带标签）。共用一个库时，
        # 「这条是谁记的」是 events.agent 的回答；空串 = 没声明（老 adapter / 一次性导入）。
        self.agent = (agent or "").strip()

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
        """The ONNX encoder, or ``None`` when the vector arm is unavailable."""
        if self._encoder is not None or self._encoder_dead:
            return self._encoder
        try:
            enc = Encoder(self.settings.models_root or None)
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
        """Forget cached availability after a managed model installation."""
        reset = getattr(self._encoder, "reset", None)
        if callable(reset):
            reset()
        self._encoder_dead = False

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
                              policy: Optional[RecallPolicy] = None) -> str:
        """The dynamic layer for one project (summary + basic info)."""
        try:
            front = self.front if policy is None else FrontMemory(self.settings.front_memory_root, policy)
            return front.project_context(project, suggested=suggested)
        except Exception:  # noqa: BLE001 - optional context must not discard recall
            return ""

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

    def add_event(self, kind: str, text: str, *, ts: Optional[float] = None,
                  project: Optional[str] = None, session: Optional[str] = None,
                  art_id: Optional[int] = None, art_path: Optional[str] = None,
                  extra_projects: Optional[list[str]] = None,
                  agent: Optional[str] = None, vec: Any = None, reseat: bool = False) -> int:
        """Append one event; encodes the vector unless the caller already did.

        ``agent`` overrides the instance's host label for this one write (imports, backfills);
        ``None`` means "use the label this EventMem was constructed with".
        """
        if vec is None:
            label = project or UNFILED
            vec = self.encode("[%s] %s %s" % (label, kind, text))
        return self.store.add_event(kind, text, ts=ts, project=project, session=session,
                                    art_id=art_id, art_path=art_path,
                                    extra_projects=extra_projects,
                                    agent=self.agent if agent is None else agent, vec=vec,
                                    **({"reseat": True} if reseat else {}))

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
        forget(int(event_id))
        return True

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
        if event.get("agent"):
            out["agent"] = event["agent"]
        return out

    def new_recall_state(self) -> Any:
        factory = getattr(R, "RecallState", None)
        return factory() if callable(factory) else None

    def recall(self, query: str, *, state: Any = None, budget_tokens: Optional[int] = None,
               qvec: Any = None, policy: Optional[RecallPolicy] = None) -> str:
        effective = policy or self.settings.recall
        try:
            budget = None if budget_tokens is None else min(effective.budget_tokens, budget_tokens)
            return R.recall(self.store, self.encoder(), query, policy=effective,
                            budget_tokens=budget, qvec=qvec, state=state) or ""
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
                     policy: Optional[RecallPolicy] = None) -> str:
        try:
            return R.project_hint(self.store, self.encoder(), query,
                                  policy=policy or self.settings.recall, qvec=qvec,
                                  front_root=self.settings.front_memory_root, selected=selected) or ""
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
