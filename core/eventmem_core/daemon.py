"""eventmem_core.daemon — one resident process: passes, backend supervision, HTTP API.

The worker used to be a loop that ran a pass every ``poll_seconds``.  The daemon is that
loop plus three things a worker could not have:

* **supervision** — for every ``self`` pack listed in ``decision.backends`` it starts the
  process before a pass that has work to do (and never while idle, so an unused model
  costs nothing);
* **a management API** — ``127.0.0.1:9123`` by default, JSON, optionally bearer-token
  protected. Loopback without a token is the local trust boundary; binding a non-loopback
  address requires a token, because the same port exposes event edits and backend control;
* **the GUI** — a small static page served from the same port and nothing else.  It is a
  thin client of exactly these routes, so anything the page can do, ``curl`` can do.

The data plane used to not go through here: recall and ``evt_add`` ran inside the host
process, importing the core directly.  That is still the default (same machine, same file),
but :meth:`Daemon.data_plane` now mirrors ``EventMem`` over HTTP for a host that lives on
another machine — the database file itself never leaves this box.

Routes::

    GET  /                           the GUI (static; /ui/* for its assets)
    GET  /api/health                 identity + schema (minimal when unauthenticated)
    GET  /api/status                 health + cursor lag + last passes
    GET  /api/stats                  event/edge/pair counts, kinds, projects
    GET  /api/config                 effective settings + the file they came from
    POST /api/config                 write overrides, re-read, apply live
    GET  /api/backends               packs with their process state
    POST /api/backends/<id>/probe    one HTTP probe now
    POST /api/backends/<id>/start    launch a self pack
    POST /api/backends/<id>/stop     stop it
    GET  /api/packs                  packs incl. their config.yaml text
    POST /api/packs                  create a pack from text (validated first)
    POST /api/packs/<id>/config      save new text for an existing pack
    POST /api/packs/<id>/delete      remove the folder
    GET  /api/models                 installed runtimes / GGUFs / packs
    POST /api/install                download runtime + model into a new pack (a job)
    POST /api/embed/reembed          re-encode all event vectors in background (a job)
    GET  /api/job                    the install / reembed job's state
    GET  /api/logs                   this process's recent log lines
    POST /api/restart                gracefully restart this standalone daemon (202 accepted)
    POST /api/shutdown               gracefully stop this daemon (200 accepted)
    POST /api/run-once               run one pass now (409 if one is already running)
    GET  /api/runs                   the last few pass results
    -- data plane (a thin mirror of EventMem, for a host on another machine) --
    POST /api/mem/events             add one event (kind, text, project, session, agent…)
    POST /api/mem/links              add one validated model-supplied edge
    GET  /api/mem/events/<id>        one event + its artifact text (``EventMem.expand``)
    POST /api/mem/events/<id>/forget remove one event (``EventMem.forget``)
    POST /api/mem/neighbors          edges around one event (``EventMem.neighbours``)
    POST /api/mem/recall             recall block + project candidates for one query
    GET  /api/mem/projects           the project vocabulary
    GET  /api/mem/archive            preferences and read-only project/session summaries
    GET  /api/mem/front/user          resident user preferences as a system prompt
    POST /api/mem/front/preferences   replace user preferences (expected-text guarded)
    POST /api/mem/front/project       replace one project's summary/context (guarded)
    POST /api/mem/projects           create a project (the only way one is born)
    POST /api/mem/projects/rank      rank active projects for one query
    POST /api/mem/session/project    read the session's sticky project; send one to set it
    -- graph (the 3D view: whole tables in, human edits out) --
    GET  /api/mem/graph              events + edges + pairs + positions + facets
    POST /api/mem/graph/semantic     rank events by embedding similarity to free text
    POST /api/mem/graph/event        edit one event's text / kind / project
    POST /api/mem/graph/events       batch-edit project / kind on a selection
    POST /api/mem/graph/edge         write or re-point one human relation
    POST /api/mem/graph/edge/delete  delete one relation (tombstoned against jev)
    POST /api/mem/graph/positions    persist dragged atom positions
    POST /api/mem/graph/positions/clear  drop every saved position
"""

from __future__ import annotations

import argparse
import collections
import datetime
import hashlib
import hmac
import ipaddress
import json
import logging
import math
import mimetypes
import os
import re
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import uuid
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Optional
from urllib.parse import parse_qs, unquote, urlsplit

from . import i18n
from . import install as install_mod
from . import candidate_backfill
from . import packs as packs_mod
from . import runtime
from . import ui_strings
from . import worker as W
from .archive import read_archive
from .core import EventMem, check_vector_compat
from .decision import from_pack
from .dreaming import DreamValidationError, DreamingEngine, _conversation_entries
from .deep_dreaming import DeepDreamingEngine, DreamConflictError
from .dream_llm import DreamingLLMError, create_client
from .embed import build_encoder
from .extra_body import validate_extra_body
from .front_memory import (FrontConflict, FrontMemory, FrontPartialWrite,
                           FrontStorageError, PreferencesOverBudget)
from .graph_metadata import enrich_graph_projects
from .packs import Pack, PackError
from .recall import _encode_doc, _summary_vector, resolve_time_window
from .schema import SCHEMA_VERSION
from .service_settings import SettingsFile, append_backend, default_root
from .settings import (DREAM_PROTOCOLS, CoreSettings, DreamingLLM, _url_ok,
                       describe, resolve_dreaming_llm)
from .store import Store, KINDS, RELS, _KEEP
from .wakeup import Listener as WakeupListener

_log = logging.getLogger(__name__)

#: How long a backend that probed fine but failed every decision is skipped for.
COOLDOWN = 300

#: Data-plane recall keeps one ``RecallState`` per session id, so a remote host gets the
#: same "already shown this session" collapsing an in-process adapter would. Bounded, LRU.
RECALL_STATES = 64

#: 人工校正的边界：正文上限、一次批量最多几条、一次最多存多少个位置。
MAX_GRAPH_TEXT = 500
MAX_GRAPH_BATCH = 500
MAX_GRAPH_POSITIONS = 500


def _rendered_count(block: str) -> int:
    """Event lines in a rendered recall block (the header has no ``#id``)."""
    return sum(1 for line in block.splitlines() if re.search(r"#\d+", line))

__all__ = ["Daemon", "make_server", "acquire_lock", "serve", "main", "API_PORT", "UI_DIR",
           "NO_GUARD", "API_VERSION", "SERVICE_ID", "db_identity", "is_loopback_host",
           "read_token_file"]

#: Loopback only.  The GUI and the CLI are local by construction.
API_PORT = 9123

#: Static page served at ``/``; lives next to this module so a pip install ships it.
UI_DIR = Path(__file__).resolve().parent / "ui"

#: Data-plane protocol version reported by ``/api/health``. Adapters refuse an endpoint
#: that does not name itself and speak this version — "HTTP 200 with JSON" is not identity.
API_VERSION = 1
SERVICE_ID = "eventmem-daemon"


def db_identity(path: str) -> str:
    """Stable id for one database **location**, not its contents.

    The adapter can require this id, so a daemon on the expected port that happens to own a
    different ``events.db`` is rejected before the first write. Path is normalised and
    resolved; the first 16 hex characters are enough to tell local databases apart.
    """
    try:
        resolved = os.path.realpath(os.path.expanduser(str(path)))
    except (OSError, ValueError):
        resolved = str(path)
    if os.name == "nt":
        resolved = resolved.lower()
    return hashlib.sha256(resolved.encode("utf-8", "surrogatepass")).hexdigest()[:16]


def is_loopback_host(host: str) -> bool:
    """Whether a bind address is loopback (``localhost`` included)."""
    value = str(host or "").strip().strip("[]")
    if value.lower() == "localhost":
        return True
    try:
        addr = ipaddress.ip_address(value)
        return addr.is_loopback or (
            isinstance(addr, ipaddress.IPv6Address)
            and addr.ipv4_mapped is not None
            and addr.ipv4_mapped.is_loopback
        )
    except ValueError:
        return False


def read_token_file(path: str) -> str:
    """Read a token file, stripping trailing whitespace and a UTF-8 BOM."""
    with open(path, "r", encoding="utf-8-sig") as handle:
        return handle.read().strip()


def _warm_project_summary(front: FrontMemory, mem: EventMem,
                          project: str) -> dict[str, Any]:
    """Encode the just-saved summary into the in-process project-hint cache.

    This is deliberately after the file write: a failure here must never turn a
    saved file into a failed save.  ``_summary_vector`` is keyed by the exact
    canonical summary text, so a later edit (or another process) cannot reuse an
    old vector; failed encodes are not cached.
    """
    try:
        encoder = mem.encoder()
    except Exception as exc:  # noqa: BLE001 - vectors are optional
        return {"state": "failed", "project": project,
                "reason": "%s: %s" % (type(exc).__name__, exc)}
    if encoder is None:
        return {"state": "skipped", "project": project,
                "reason": "encoder unavailable"}
    try:
        summary = front.read_summary(project)
        if not summary:
            return {"state": "skipped", "project": project,
                    "reason": "summary is empty"}
        dim = int(getattr(encoder, "dim", 0) or getattr(encoder, "actual_dim", 0) or 0)
        if dim <= 0:
            raw = _encode_doc(encoder, summary)
            if raw:
                dim = len(raw)
        if dim <= 0:
            return {"state": "failed", "project": project,
                    "reason": "encoder dimension is unavailable"}
        vector = _summary_vector(encoder, project, summary, dim)
    except Exception as exc:  # noqa: BLE001 - the file is already saved
        return {"state": "failed", "project": project,
                "reason": "%s: %s" % (type(exc).__name__, exc)}
    if not vector:
        return {"state": "failed", "project": project,
                "reason": "encoder returned no vector"}
    return {"state": "warm", "project": project, "dim": dim}


_DREAM_CREDENTIAL_KEYS = frozenset({
    "api_key", "authorization", "bearer", "password", "secret", "token",
    "access_token", "refresh_token",
})
_DREAM_DETAIL_KEYS = frozenset({
    "base_raw", "custom_prompt", "prompt", "messages", "system_prompt",
})
_DREAM_SECRET_KEYS = _DREAM_CREDENTIAL_KEYS | _DREAM_DETAIL_KEYS
_DREAM_BEARER_RE = re.compile(r"(?i)\b(bearer\s+)[A-Za-z0-9._~+/=-]{6,}")
_DREAM_KEY_RE = re.compile(r"\bsk-[A-Za-z0-9_-]{8,}")


def _redact_dream_text(value: str) -> str:
    text = _DREAM_BEARER_RE.sub(r"\1[redacted]", value)
    text = _DREAM_KEY_RE.sub("[redacted]", text)
    return text


def _dream_leaf_key(key: Any) -> str:
    """Last path segment of a nested or dotted config key (``dreaming.llm.api_key``)."""
    return str(key or "").replace("[", ".").replace("]", "").rsplit(".", 1)[-1].strip().lower()


def _dream_credential_key(key: Any) -> bool:
    leaf = _dream_leaf_key(key)
    return leaf in _DREAM_CREDENTIAL_KEYS or leaf.endswith("_api_key")


def _scrub_dream_secrets(value: Any, secrets: set[str]) -> Any:
    """Replace literal configured/draft credentials wherever an upstream echoes them."""
    if not secrets:
        return value
    if isinstance(value, str):
        text = value
        for secret in secrets:
            if secret in text:
                text = text.replace(secret, "[redacted]")
        return text
    if isinstance(value, dict):
        return {key: _scrub_dream_secrets(item, secrets) for key, item in value.items()}
    if isinstance(value, list):
        return [_scrub_dream_secrets(item, secrets) for item in value]
    if isinstance(value, tuple):
        return [_scrub_dream_secrets(item, secrets) for item in value]
    return value


def _sanitize_dream_payload(value: Any, key: str = "") -> Any:
    """Drop private run details/credentials and redact secret-shaped strings."""
    lowered = _dream_leaf_key(key)
    if lowered in _DREAM_SECRET_KEYS or lowered.endswith("_api_key"):
        return None
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for k, v in value.items():
            leaf = _dream_leaf_key(k)
            if leaf in _DREAM_SECRET_KEYS or leaf.endswith("_api_key"):
                continue
            out[k] = _sanitize_dream_payload(v, str(k))
        return out
    if isinstance(value, list):
        return [_sanitize_dream_payload(item, key) for item in value]
    if isinstance(value, tuple):
        return [_sanitize_dream_payload(item, key) for item in value]
    if isinstance(value, str):
        return _redact_dream_text(value)
    return value


def _sanitize_dream_config(value: Any, key: str = "") -> Any:
    """Drop credentials from config echo while keeping editable settings such as custom_prompt."""
    if _dream_credential_key(key):
        return None
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        if "api_key" in value:
            out["has_api_key"] = bool(str(value.get("api_key") or "").strip())
        for k, v in value.items():
            if _dream_credential_key(k):
                continue
            out[k] = _sanitize_dream_config(v, str(k))
        return out
    if isinstance(value, list):
        return [_sanitize_dream_config(item, key) for item in value]
    if isinstance(value, tuple):
        return [_sanitize_dream_config(item, key) for item in value]
    if isinstance(value, str):
        return _redact_dream_text(value)
    return value


_ALLOWED_DREAM_API_KEY_ENVS = frozenset({
    "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY",
    "DEEPSEEK_API_KEY", "OPENROUTER_API_KEY", "GROQ_API_KEY", "MISTRAL_API_KEY",
    "COHERE_API_KEY", "XAI_API_KEY", "TOGETHER_API_KEY", "FIREWORKS_API_KEY",
    "SILICONFLOW_API_KEY", "DASHSCOPE_API_KEY", "ZHIPU_API_KEY", "MOONSHOT_API_KEY",
    "MINIMAX_API_KEY", "VOLCENGINE_API_KEY", "ARK_API_KEY", "BAICHUAN_API_KEY",
    "YI_API_KEY", "HUNYUAN_API_KEY", "QIANFAN_API_KEY", "STEPFUN_API_KEY",
    "OLLAMA_API_KEY", "LMSTUDIO_API_KEY", "VLLM_API_KEY", "DREAMING_API_KEY",
    "LLM_API_KEY",
})

_BLOCKED_DREAM_ENV_PREFIXES = (
    "EVENTMEM_", "AWS_", "AZURE_", "GCP_", "GITHUB_", "GH_", "GITLAB_",
    "NPM_", "PYPI_", "DOCKER_", "KUBE", "SSH_", "DATABASE_", "DB_",
    "PG", "MYSQL_", "REDIS_", "STRIPE_", "TWILIO_", "SLACK_", "DISCORD_",
    "TELEGRAM_", "GOOGLE_APPLICATION_CREDENTIALS",
)

_BLOCKED_DREAM_ENV_TOKENS = (
    "SECRET", "PASSWORD", "PASSWD", "PRIVATE", "TOKEN",
    "COOKIE", "SESSION", "CREDENTIAL", "AUTH",
)


def _is_blocked_dream_api_key_env(name: str) -> bool:
    upper = str(name or "").strip().upper()
    if not upper:
        return False
    if upper.startswith("EVENTMEM_"):
        return True
    if upper in _ALLOWED_DREAM_API_KEY_ENVS:
        return False
    if upper.startswith(_BLOCKED_DREAM_ENV_PREFIXES):
        return True
    return any(tok in upper for tok in _BLOCKED_DREAM_ENV_TOKENS)


_BLOCKED_METADATA_HOSTS = frozenset({
    "metadata.google.internal",
    "metadata.goog",
})


def _is_blocked_ssrf_ip(addr: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    return addr.is_link_local or addr.is_multicast or addr.is_unspecified


def _reject_metadata_ssrf(url: str) -> None:
    """Block cloud metadata / link-local / unspecified addresses while keeping loopback & LAN."""
    parsed = urlsplit(url)
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise ValueError("base_url must include a host")
    if host in _BLOCKED_METADATA_HOSTS:
        raise ValueError("base_url cannot target metadata hosts")
    try:
        addr = ipaddress.ip_address(host)
    except ValueError:
        addr = None
    if addr is not None:
        if _is_blocked_ssrf_ip(addr):
            raise ValueError("base_url cannot target link-local, multicast, or unspecified addresses")
        return
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM)
    except OSError:
        return
    for info in infos:
        raw_ip = info[4][0]
        try:
            resolved = ipaddress.ip_address(raw_ip)
        except ValueError:
            continue
        if _is_blocked_ssrf_ip(resolved):
            raise ValueError("base_url resolves to a blocked link-local, multicast, or unspecified address")


class Daemon:
    """The resident object.  Management reads open and close the database per call; the
    data plane (``/api/mem/*``) keeps one ``EventMem`` alive because loading the encoder
    costs ~1.3 s and a remote host recalls every turn."""

    def __init__(self, settings: CoreSettings, *, packs_root: str = "",
                 settings_store: Optional[Any] = None, api_token: str = "", idle_timeout: int = 0,
                 dream_client: Optional[Any] = None):
        #: *settings_store* is the adapter's ``~/.hermes/eventmem/settings.yaml`` handle: an
        #: object with ``path``, ``read() -> dict`` and ``write(mapping) -> CoreSettings``.
        #: ``None`` (tests, ``--once``) makes ``POST /api/config`` answer 501 rather than
        #: pretend it saved something.
        self.settings_store = settings_store
        self.settings = settings
        self._lang_provider = lambda: self.settings.language
        i18n.set_language_provider(self._lang_provider)
        #: When non-empty every API route except the (minimal) health probe requires
        #: ``Authorization: Bearer <token>``. Empty means loopback trust only.
        self.api_token = str(api_token or "").strip()
        self.packs_root = str(packs_root or getattr(settings.decision, "packs_dir", "") or "")
        if self.packs_root and not settings.models_root:
            self.settings = replace(settings, models_root=str(Path(self.packs_root).parent / "models"))
        self.started = time.time()
        self.instance_id = uuid.uuid4().hex
        self.idle_timeout = int(idle_timeout)
        self._lifecycle_lock = threading.Lock()
        self._last_activity = time.monotonic()
        self._active_requests = 0
        self._shutdown_requested = threading.Event()
        self._restart_requested = threading.Event()
        self._restart_enabled = False
        self._pass_lock = threading.Lock()
        self._config_lock = threading.RLock()
        #: 数据面：长驻 EventMem + 每会话的 RecallState。管理与数据面共用一把锁，
        #: 所以「reset 掉一个会话」和「同一会话同时来的两个 recall」不会打架。
        self._mem_lock = threading.RLock()
        self._mem_obj: Optional[EventMem] = None
        self.dream_client = dream_client
        self._dream_lock = threading.Lock()
        self._dream_start_lock = threading.Lock()
        self._dream_thread: Optional[threading.Thread] = None
        self._recall_states: collections.OrderedDict = collections.OrderedDict()
        self._recall_state_locks: dict[str, threading.Lock] = {}
        self._preview_tokens: set[str] = set()
        self._backfill_plans: dict[str, Any] = {}
        self._backfill: dict[str, Any] = {'state': 'idle', 'pairs': 0, 'edges': 0,
                                         'result': None, 'error': '', 'started': 0, 'finished': 0}
        self._backfill_thread: Optional[threading.Thread] = None
        self._runs: collections.deque = collections.deque(maxlen=20)
        self._stop = threading.Event()
        #: Cooperative cancellation of the *current* pass (``POST /api/stop``).  Distinct from
        #: ``_stop``, which shuts the daemon down.
        self._abort = threading.Event()
        #: Set by ``POST /api/switch`` to cut the poll short: the next pass probes the chain
        #: again, so a backend that came up mid-round gets picked immediately.
        self._wake = threading.Event()
        #: New event notification. Immediate mode uses this as its normal trigger;
        #: interval/calendar modes retain their timer semantics.
        self._event_wake = threading.Event()
        #: A backend switch queues a follow-up pass without interrupting the current one.
        self._forced_run = threading.Event()
        self._wakeup_listener: Optional[WakeupListener] = None
        #: What the current pass is doing right now — the console's live counter.
        self._live: Optional[dict[str, Any]] = None
        #: Backends that answered the probe but failed every decision, and when.  A pass
        #: skips them for COOLDOWN seconds so the chain degrades instead of stalling on a
        #: server that is up but will not serve the model.
        self._down: dict[str, float] = {}
        #: Packs this daemon started for the current pass (``release_after_pass`` stops them
        #: when the pass ends, so a GPU backend does not sit on the card between rounds).
        self._auto_started: list[Pack] = []
        self.logs: collections.deque = collections.deque(maxlen=400)
        _log_target = logging.getLogger("eventmem_core")
        _log_target.addHandler(_RingHandler(self.logs))
        self._job_lock = threading.RLock()
        self._job: dict[str, Any] = {"state": "idle", "phase": "", "done": 0, "total": 0,
                                     "step": 0, "steps_total": 0, "label": "",
                                     "error": "", "result": None, "started": 0, "finished": 0}
        self._job_thread: Optional[threading.Thread] = None
        self._embed_warn_key: Optional[str] = None
        #: When the last pass finished (0 = never).  The interval/daily/weekly schedule below
        #: compares this against the current time instead of sleeping a fixed amount, so a
        #: long pass never stacks a second one on top of itself.
        self._last_pass_end = 0.0
        #: Operator pause.  Distinct from ``_abort`` (stop *this* pass): while paused no pass
        #: starts at all, however the schedule is set, until the button is pressed again.
        #: Persisted in the database so a daemon restart does not restart the work.
        self._paused = self._read_paused()

    # ------------------------------------------------------------------ lifecycle

    def _lifecycle_view(self) -> dict[str, Any]:
        return {"mode": "on-demand" if self.idle_timeout > 0 else "persistent",
                "idle_timeout": self.idle_timeout}

    def _begin_request(self, *, lifecycle_request: bool) -> str:
        """Atomically admit an HTTP request or return the reason the service is draining."""
        with self._lifecycle_lock:
            if not lifecycle_request:
                if self._restart_requested.is_set():
                    return "restart in progress"
                if self._shutdown_requested.is_set() or self._stop.is_set():
                    return "shutdown in progress"
            self._active_requests += 1
        return ""

    def _end_request(self, valid: bool) -> None:
        with self._lifecycle_lock:
            if valid:
                self._last_activity = time.monotonic()
            self._active_requests -= 1

    def _signal_exit(self) -> None:
        if getattr(i18n, "_PROVIDER", None) is self._lang_provider:
            i18n.set_language_provider(None)
        self._stop.set()
        self._wake.set()

    def _stop_if_idle(self) -> bool:
        # Lock order: lifecycle -> job. A new HTTP request or scheduled pass and the idle
        # decision cannot cross one another; a slow admitted request is work, not idle time.
        with self._lifecycle_lock, self._job_lock:
            if (self.idle_timeout <= 0 or self._stop.is_set()
                    or self._restart_requested.is_set() or self._shutdown_requested.is_set()
                    or self._active_requests or self._pass_lock.locked()
                    or self._dream_lock.locked()
                    or (self._dream_thread is not None and self._dream_thread.is_alive())
                    or self._job["state"] == "running"
                    or time.monotonic() - self._last_activity < self.idle_timeout):
                return False
            self._shutdown_requested.set()
            self._signal_exit()
        _log.info("eventmem daemon: idle for %d seconds, shutting down", self.idle_timeout)
        return True

    def _watch_idle(self) -> None:
        while not self._stop.wait(min(1.0, self.idle_timeout)):
            if self._stop_if_idle():
                return

    # ------------------------------------------------------------------ packs

    def packs(self) -> list[Pack]:
        found, problems = packs_mod.discover(self.packs_root)
        for problem in problems:
            _log.warning("eventmem daemon: %s", problem)
        return found

    def supervised(self) -> list[Pack]:
        """Only packs named in ``decision.backends`` are ours to start, in chain order.

        Dropping a folder into ``backends/`` must not launch a model; listing it in the
        chain is the explicit opt-in.
        """
        names = tuple(getattr(self.settings.decision, "backends", ()) or ())
        if not names:
            return []
        by_name = {p.name: p for p in self.packs()}
        return [by_name[name] for name in map(str, names)
                if name in by_name and by_name[name].kind == "self"]

    def prepare(self, _settings: CoreSettings) -> None:
        """Warm the backend this pass will actually use — the first live one in the chain.

        Called by the pass, only when there is work.  The chain is a *fallback order* and
        one backend serves the whole pass, so warming every pack loads models the pass
        never asks: two GPU packs cannot even sit on the card at the same time.  Walk the
        chain in order and return at the first entry that answers (an external pack) or
        that we manage to start; a refused start (the VRAM gate) falls through to the next.
        """
        self._auto_started = []
        names = tuple(getattr(self.settings.decision, "backends", ()) or ())
        if not names:
            return
        by_name = {p.name: p for p in self.packs()}
        for name in map(str, names):
            pack = by_name.get(name)
            if pack is None:
                continue
            if pack.kind != "self":
                provider = from_pack(pack)
                try:
                    if provider is not None and provider.probe():
                        return          # an external backend is already up; nothing to warm
                except Exception:  # noqa: BLE001 - a broken probe is just "not this one"
                    pass
                continue
            if runtime.status(pack)["running"]:
                return
            try:
                runtime.start(pack, probe=_probe_of(pack))
                self._auto_started.append(pack)
                return
            except Exception as exc:  # noqa: BLE001 - a backend that will not start is skipped
                _log.warning("eventmem daemon: %s", exc)

    def release(self) -> None:
        """Stop the packs this pass started that asked to be released (VRAM back to the user).

        Only what *we* started in this pass: a backend the operator launched by hand stays up.
        """
        for pack in getattr(self, "_auto_started", ()):
            if not getattr(pack, "release_after_pass", False):
                continue
            try:
                stopped = runtime.stop(pack)
                _log.info("eventmem daemon: released %s (stopped=%s)", pack.name, stopped)
            except Exception as exc:  # noqa: BLE001 - a stuck stop must not kill the daemon
                _log.warning("eventmem daemon: release %s failed (%s)", pack.name, exc)
        self._auto_started = []

    # ------------------------------------------------------------------ passes

    def run_pass(self) -> dict[str, Any]:
        with self._lifecycle_lock:
            if self._stop.is_set() or self._shutdown_requested.is_set() or self._restart_requested.is_set():
                return {"skipped": "stopping"}
            if not self._pass_lock.acquire(blocking=False):
                return {"skipped": "busy"}
        self._abort.clear()
        started = time.time()
        self._live = {"backend": "", "pairs": 0, "edges": 0, "since": started, "updated": started,
                      "event_index": 0, "events_total": 0, "pairs_planned": None}

        def progress(state: dict[str, Any]) -> None:
            # Runs on the pass thread, between pairs; the UI reads it through /api/status.
            planned = state.get("pairs_planned")
            self._live = {
                "backend": str(state.get("backend") or ""),
                "pairs": int(state.get("pairs") or 0),
                "edges": int(state.get("edges") or 0),
                # 实时进度：走到第几个事件 / 一共几个；待判 = planned - pairs（planned 是估算）
                "event_index": int(state.get("event_index") or 0),
                "events_total": int(state.get("events_total") or 0),
                "pairs_planned": int(planned) if planned is not None else None,
                "since": started,
                "updated": time.time(),
            }

        now = time.time()
        avoid = tuple(name for name, when in self._down.items() if now - when < COOLDOWN)
        try:
            result = W.run_once(self.settings, prepare=self.prepare, on_progress=progress,
                                should_stop=self._abort.is_set, avoid=avoid)
        except Exception as exc:  # noqa: BLE001 - a broken pass must not kill the daemon
            _log.warning("eventmem daemon: pass failed (%s)", exc)
            result = {"skipped": "error", "error": f"{type(exc).__name__}: {exc}"}
        finally:
            self._live = None
            self._last_pass_end = time.time()
            self.release()          # 一轮跑完就把 GPU 让回去（只停这一轮自己拉起的 pack）
            self._pass_lock.release()
        backend = str(result.get("backend") or "")
        if backend:
            if result.get("skipped") == "jev-error":
                self._down[backend] = time.time()
                _log.warning("eventmem daemon: %s 探活通过但判定全失败，冷却 %d 秒后重试",
                             backend, COOLDOWN)
            else:
                self._down.pop(backend, None)
        entry = {"ts": time.time(), **result}
        self._runs.append(entry)
        return result

    def loop(self, poll: Optional[float] = None) -> None:
        """Run passes on the configured schedule until the daemon stops.

        ``edges.schedule`` picks the trigger — ``immediate`` (event wakeup), ``interval`` (every ``poll_seconds``),
        ``daily`` / ``weekly`` (once at ``schedule_at``) or ``off`` (button only) — and the
        pause flag vetoes all of them.  Re-read every round so the GUI can change it live.
        """
        self.recover_dreaming()
        # Process an existing cursor gap once on daemon startup in immediate mode.
        self._event_wake.set()
        while not self._stop.is_set():
            try:
                self._dream_tick_async()
            except Exception as exc:  # noqa: BLE001 - dreaming must never kill the loop
                _log.warning("eventmem daemon: dreaming tick dispatch failed (%s)",
                             _redact_dream_text(str(exc)))
            if self._due(poll):
                self._event_wake.clear()
                self._forced_run.clear()
                try:
                    result = self.run_pass()
                    if result.get("skipped") not in ("idle", "busy"):
                        _log.info("eventmem daemon: %s", result)
                except Exception as exc:  # noqa: BLE001
                    _log.warning("eventmem daemon: pass raised (%s)",
                                 _redact_dream_text(str(exc)))
            # Wake on a switch/pause request or on shutdown; otherwise sit out the interval.
            end = time.time() + self._check_every(poll)
            while not self._stop.is_set() and not self._wake.is_set() and time.time() < end:
                self._stop.wait(min(0.5, max(0.05, end - time.time())))
            self._wake.clear()

    def _dream_tick_async(self) -> None:
        """Start one non-blocking incremental Dreaming pass when enabled."""
        if not getattr(self.settings.dreaming, "enabled", False) or self._stop.is_set():
            return
        with self._dream_start_lock:
            if self._dream_thread is not None and self._dream_thread.is_alive():
                return
            if self._dream_lock.locked():
                return

            def worker() -> None:
                try:
                    with self._dream_lock:
                        self.dream_tick()
                except Exception as exc:  # noqa: BLE001 - dreaming must never kill the daemon
                    _log.warning("eventmem daemon: dreaming tick failed (%s)",
                                 _redact_dream_text(str(exc)))

            self._dream_thread = threading.Thread(target=worker, name="eventmem-dream", daemon=True)
            self._dream_thread.start()

    def recover_dreaming(self) -> list[dict[str, Any]]:
        """Replay/prepare pending dreaming write intents at startup; never fatal."""
        try:
            if not self.mem().front.enabled:
                return []
            recovered = DreamingEngine(self.mem()).recover_pending_intents()
            for item in recovered:
                if item.get("status") == "conflict":
                    _log.warning("eventmem daemon: dreaming write intent %s conflicts with external edits",
                                 item.get("id"))
            return recovered
        except Exception as exc:  # noqa: BLE001 - recovery must not stop normal memory
            _log.warning("eventmem daemon: dreaming recovery skipped (%s)",
                         _redact_dream_text(str(exc)))
            return []

    def dream_engine(self) -> DreamingEngine:
        return DreamingEngine(self.mem(), client=self.dream_client)

    def deep_dream_engine(self) -> DeepDreamingEngine:
        return DeepDreamingEngine(self.mem(), client=self.dream_client)

    def _maybe_run_scheduled_deep(self, now: Optional[float] = None) -> Optional[dict[str, Any]]:
        """Run scheduled Deep Dreaming when its calendar slot is due."""
        policy = self.settings.dreaming
        if not getattr(policy, "enabled", False) or not getattr(policy, "deep_schedule_enabled", False):
            return None
        now_ts = float(now if now is not None else time.time())
        mem = self.mem()
        last_slot = str(mem.store.get_meta("dream_sched_deep_last_slot") or "")
        slot_key = DreamingEngine.is_scheduled_slot_due(
            now_ts,
            getattr(policy, "deep_schedule_weekdays", (6,)),
            str(getattr(policy, "deep_schedule_at", "04:00") or "04:00"),
            getattr(policy, "deep_schedule_include_dates", ()),
            getattr(policy, "deep_schedule_exclude_dates", ()),
            last_slot,
        )
        if slot_key is None:
            return None
        if not mem.front.enabled:
            return {"skipped": "front-memory-unavailable", "slot": slot_key}
        deep = self.deep_dream_engine()
        if not deep._client_available({"project": "*", "allow_global_prefs": True}):
            return {"skipped": "llm-unavailable", "slot": slot_key}
        mem.store.set_meta("dream_sched_deep_last_slot", slot_key)
        has_prev = deep._last_successful_deep("*") is not None
        mode = "since_last" if has_prev else "all"
        body = {
            "project": "*",
            "mode": mode,
            "allow_global_prefs": True,
            "cross_project_read": False,
            "modify_current_project": True,
            "trigger": "scheduled",
        }
        try:
            est = deep.estimate(body)
            if int((est or {}).get("events_total") or 0) <= 0:
                return {"skipped": "no-events", "slot": slot_key}
        except Exception:  # noqa: BLE001 - fall back to create_run check
            pass
        try:
            return deep.create_run(body)
        except Exception as exc:  # noqa: BLE001 - never kill daemon tick
            _log.warning("eventmem daemon: scheduled deep dreaming failed (%s)",
                         _redact_dream_text(str(exc)))
            return {"error": str(exc), "slot": slot_key}

    def dream_tick(self, now: Optional[float] = None) -> dict[str, Any]:
        if not getattr(self.settings.dreaming, "enabled", False):
            return {"skipped": "disabled", "runs": []}
        res = self.dream_engine().maybe_run(now=now)
        deep_res = self._maybe_run_scheduled_deep(now=now)
        if deep_res is not None:
            res = dict(res)
            res["deep_scheduled"] = deep_res
        return res

    def run_dream_once(self, *, trigger: str = "manual", scope: Optional[str] = None,
                       now: Optional[float] = None, wait: bool = True) -> dict[str, Any]:
        if wait:
            with self._dream_lock:
                return self.dream_engine().run_once(trigger=trigger, scope=scope, now=now)
        if not self._dream_lock.acquire(blocking=False):
            raise DreamConflictError("dreaming is already running")
        try:
            return self.dream_engine().run_once(trigger=trigger, scope=scope, now=now)
        finally:
            self._dream_lock.release()

    def _dream_connection_config(self, body: Any, *,
                                 require_model: bool) -> tuple[DreamingLLM, str]:
        """Build a Dreaming client config from a stored provider or a draft form.

        The provider form posts exactly the fields the settings card edits. A stored
        provider's credentials are reused when the draft omits ``api_key`` so testing or
        listing models never asks the user for a key again.
        """
        raw = body if isinstance(body, dict) else {}
        policy = self.settings.dreaming
        provider_id = str(raw.get("provider_id", raw.get("provider", "")) or "").strip()
        provider = None
        if provider_id:
            provider = next((p for p in policy.providers if p.id == provider_id), None)
            if provider is None and not (raw.get("base_url") or raw.get("protocol")):
                raise ValueError(f"unknown provider: {provider_id}")
        if provider is not None:
            base = DreamingLLM(
                provider_id=provider.id,
                protocol=provider.protocol,
                base_url=provider.base_url,
                path=provider.path,
                model=provider.models[0] if provider.models else "",
                api_key=provider.api_key,
                api_key_env=provider.api_key_env,
                reasoning_effort=provider.reasoning_effort,
                timeout=provider.timeout,
                temperature=provider.temperature,
                context_tokens=provider.context_tokens,
                max_output_tokens=provider.max_output_tokens,
                extra_body=dict(provider.extra_body or {}),
            )
        elif not provider_id and not (raw.get("base_url") or raw.get("protocol")):
            base = resolve_dreaming_llm(policy, deep=bool(raw.get("deep")))
        else:
            base = DreamingLLM(model="")

        protocol = str(raw.get("protocol") or base.protocol or "openai-chat").strip()
        if protocol not in DREAM_PROTOCOLS:
            raise ValueError(f"unknown protocol: {protocol}")
        base_url = str(raw.get("base_url") or base.base_url or "").strip()
        if not base_url:
            raise ValueError("base_url is required")
        if not _url_ok(base_url):
            raise ValueError("base_url must be a valid http(s):// URL")
        _reject_metadata_ssrf(base_url)

        def _url_origin(value: str) -> tuple[str, str]:
            if not value:
                return ("", "")
            parsed = urlsplit(value)
            return (parsed.scheme.lower(), parsed.netloc.lower())

        origin_changed = bool(base.base_url) and _url_origin(base_url) != _url_origin(base.base_url)
        api_key = "" if origin_changed else str(base.api_key or "")
        new_key = str(raw.get("api_key") or "").strip()
        if new_key:
            api_key = new_key
        if raw.get("clear_api_key") and not new_key:
            api_key = ""
        env_given = "api_key_env" in raw
        base_env = "" if origin_changed else str(base.api_key_env or "").strip()
        api_key_env = str(raw.get("api_key_env") or "").strip() if env_given else base_env
        if api_key_env:
            if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", api_key_env):
                raise ValueError("api_key_env must be a valid environment variable name")
            upper_env = api_key_env.upper()
            if upper_env.startswith("EVENTMEM_"):
                raise ValueError("api_key_env cannot reference EVENTMEM_* variables")
            keep_existing_env = (not origin_changed and bool(base_env) and api_key_env == base_env)
            if not keep_existing_env and _is_blocked_dream_api_key_env(upper_env):
                raise ValueError("api_key_env references a blocked credential variable")
        # The provider form never echoes stored secrets. Switching the env var (or
        # clearing it) intentionally drops the stored literal unless a new key was
        # typed, so a probe/list call can never keep using the old credential.
        if env_given and api_key_env != base_env and not new_key:
            api_key = ""
        path = str(raw.get("path") or "") if "path" in raw else str(base.path or "")
        model = str(raw.get("model") or base.model or "").strip()
        if require_model and not model:
            raise ValueError("model is required")
        reasoning = (raw.get("reasoning_effort") if "reasoning_effort" in raw
                     else base.reasoning_effort)
        extra_body = dict(base.extra_body or {})
        if "extra_body" in raw:
            extra_body = validate_extra_body(raw.get("extra_body"), "extra_body")
        context_tokens = int(raw.get("context_tokens") or base.context_tokens or 262144)
        max_output_tokens = int(raw.get("max_output_tokens") or base.max_output_tokens or 32768)
        if context_tokens < 1024:
            raise ValueError("context_tokens must be at least 1024")
        if max_output_tokens < 64:
            raise ValueError("max_output_tokens must be at least 64")
        config = DreamingLLM(
            provider_id=provider_id or base.provider_id or "",
            protocol=protocol,
            base_url=base_url,
            path=path,
            model=model,
            api_key=api_key,
            api_key_env=api_key_env,
            reasoning_effort=str(reasoning or ""),
            timeout=float(raw.get("timeout") or base.timeout or 120),
            temperature=float(raw["temperature"]) if raw.get("temperature") is not None
            else float(base.temperature),
            context_tokens=context_tokens,
            max_output_tokens=max_output_tokens,
            extra_body=extra_body,
        )
        return config, config.provider_id

    def dream_route(self, method: str, tail: list[str],
                    body: Any = None) -> tuple[int, dict[str, Any]]:
        status, payload = self._dream_route_raw(method, tail, body)
        secrets: set[str] = set()
        policy = self.settings.dreaming
        configs = [policy.llm]
        if policy.deep_llm is not None:
            configs.append(policy.deep_llm)
        for provider in policy.providers:
            configs.append(DreamingLLM(api_key=provider.api_key,
                                       api_key_env=provider.api_key_env))
        for config in configs:
            for raw in (config.api_key,
                        os.environ.get(str(config.api_key_env or "").strip(), "")):
                text = str(raw or "").strip()
                if len(text) >= 4:
                    secrets.add(text)

        def collect(value: Any) -> None:
            if isinstance(value, dict):
                for key, item in value.items():
                    if str(key) == "api_key" and isinstance(item, str) and len(item.strip()) >= 4:
                        secrets.add(item.strip())
                    elif str(key) == "api_key_env" and isinstance(item, str) and item.strip():
                        env_val = os.environ.get(item.strip(), "").strip()
                        if len(env_val) >= 4:
                            secrets.add(env_val)
                    else:
                        collect(item)
            elif isinstance(value, (list, tuple)):
                for item in value:
                    collect(item)

        collect(body)
        payload = _scrub_dream_secrets(payload, secrets)
        return status, _sanitize_dream_payload(payload)

    def _dream_route_raw(self, method: str, tail: list[str],
                         body: Any = None) -> tuple[int, dict[str, Any]]:
        def _error(exc: Exception) -> tuple[int, dict[str, Any]]:
            message = str(exc)
            if isinstance(exc, DreamConflictError):
                err_body: dict[str, Any] = {"error": message}
                if getattr(exc, "latest_diff", ""):
                    err_body["latest_diff"] = exc.latest_diff
                details = getattr(exc, "details", None)
                if isinstance(details, dict):
                    for key, value in details.items():
                        err_body.setdefault(key, value)
                return 409, err_body
            if isinstance(exc, FrontConflict):
                return 409, {"error": message}
            if isinstance(exc, DreamingLLMError):
                return 502, {"error": message}
            if isinstance(exc, (DreamValidationError, ValueError)):
                if "not found" in message:
                    return 404, {"error": message}
                return 400, {"error": message}
            if isinstance(exc, KeyError):
                return 404, {"error": "not found"}
            return 400, {"error": message}

        engine = self.dream_engine()
        if method == "GET" and tail == ["claims"]:
            statuses = None
            scope = None
            project = None
            file = None
            limit = 200
            if isinstance(body, dict):
                raw_statuses = body.get("statuses", body.get("status"))
                if isinstance(raw_statuses, str) and raw_statuses.strip():
                    statuses = [s.strip() for s in raw_statuses.split(",") if s.strip()]
                elif isinstance(raw_statuses, list):
                    statuses = [str(s) for s in raw_statuses if str(s).strip()]
                if body.get("scope") is not None:
                    scope = str(body["scope"])
                if body.get("project") is not None:
                    project = str(body["project"])
                if body.get("file") is not None:
                    file = str(body["file"])
                if body.get("limit") is not None:
                    try:
                        limit = max(1, min(500, int(body["limit"])))
                    except (TypeError, ValueError):
                        pass
            return 200, {"claims": engine.list_claims(
                scope=scope, statuses=statuses, project=project, file=file, limit=limit)}
        if method == "GET" and tail == ["status"]:
            return 200, engine.status()
        if method == "GET" and len(tail) == 2 and tail[0] == "claims":
            claim = engine.get_claim(tail[1])
            if claim is None:
                return 404, {"error": "claim not found"}
            conversation = _conversation_entries(claim.get("conversation"))
            if not conversation:
                run_id = claim.get("last_run_id")
                if run_id is not None:
                    run = engine.store.dream_run_get(int(run_id))
                    if run is not None:
                        detail = run.get("detail") if isinstance(run.get("detail"), dict) else {}
                        conversation = _conversation_entries(detail.get("conversation"))
                        if not conversation:
                            conversation = _conversation_entries(run.get("conversation"))
            claim["conversation"] = conversation
            return 200, claim
        if method == "POST" and len(tail) == 3 and tail[0] == "claims" and tail[2] == "confirm":
            version = body.get("version") if isinstance(body, dict) else None
            if version is None and isinstance(body, dict):
                version = body.get("base_version")
            if version is None:
                return 400, {"error": "version is required"}
            try:
                return 200, {"ok": True, **engine.confirm_claim(tail[1], version=version)}
            except KeyError:
                return 404, {"error": "claim not found"}
            except DreamConflictError as exc:
                return 409, {"error": str(exc), "latest_diff": exc.latest_diff,
                             **({"details": exc.details} if exc.details else {})}
            except (DreamValidationError, ValueError) as exc:
                return 400, {"error": str(exc)}
            except FrontConflict as exc:
                return 409, {"error": str(exc)}
        if method == "POST" and len(tail) == 3 and tail[0] == "claims" and tail[2] == "restore":
            version = body.get("version") if isinstance(body, dict) else None
            try:
                return 200, {"ok": True, **engine.restore_claim(tail[1], version=version)}
            except KeyError:
                return 404, {"error": "claim not found"}
            except (DreamValidationError, ValueError) as exc:
                return 400, {"error": str(exc)}
            except FrontConflict as exc:
                return 409, {"error": str(exc)}
        if method == "POST" and len(tail) == 3 and tail[0] == "claims" and tail[2] == "reject":
            version = body.get("version") if isinstance(body, dict) else None
            if version is None:
                return 400, {"error": "version is required"}
            reason = str(body.get("reason") or "") if isinstance(body, dict) else ""
            try:
                claim = engine.reject_claim(tail[1], version=version, reason=reason)
                return 200, {"ok": True, **claim, "claim": claim}
            except KeyError:
                return 404, {"error": "claim not found"}
            except DreamConflictError as exc:
                return 409, {"error": str(exc), "latest_diff": exc.latest_diff,
                             **({"details": exc.details} if exc.details else {})}
            except (DreamValidationError, ValueError) as exc:
                return 400, {"error": str(exc)}
            except FrontConflict as exc:
                return 409, {"error": str(exc)}
        if method == "POST" and len(tail) == 3 and tail[0] == "claims" and tail[2] == "revise":
            try:
                deep = self.deep_dream_engine()
                result = deep.revise_claim(tail[1], body if isinstance(body, dict) else {})
                return 200, {"ok": True, **result}
            except KeyError:
                return 404, {"error": "claim not found"}
            except DreamConflictError as exc:
                return 409, {"error": str(exc), "latest_diff": exc.latest_diff,
                             **({"details": exc.details} if exc.details else {})}
            except DreamingLLMError as exc:
                return 502, {"error": str(exc)}
            except (DreamValidationError, ValueError) as exc:
                if "not found" in str(exc):
                    return 404, {"error": str(exc)}
                return 400, {"error": str(exc)}
            except FrontConflict as exc:
                return 409, {"error": str(exc)}
        if method == "POST" and tail == ["incremental"]:
            try:
                result = self.run_dream_once(trigger="manual", wait=False)
                if isinstance(result, dict) and result.get("skipped"):
                    skipped = str(result["skipped"])
                    resp_status = ("unavailable" if skipped in (
                        "llm-unavailable", "front-memory-unavailable", "disabled")
                        else "noop")
                    return 200, {"ok": True, "status": resp_status, "skipped": skipped, "runs": []}
                runs = result.get("runs") if isinstance(result, dict) else []
                if not isinstance(runs, list):
                    runs = []
                if not runs:
                    return 200, {"ok": True, "status": "noop", "skipped": "no-changes", "runs": []}
                return 200, {"ok": True, "status": "ok", "runs": runs}
            except DreamConflictError as exc:
                return 409, {"error": str(exc)}
            except Exception as exc:  # noqa: BLE001
                return _error(exc)
        if method == "GET" and tail == ["runs"]:
            limit = 50
            if isinstance(body, dict) and body.get("limit"):
                try:
                    limit = max(1, min(200, int(body["limit"])))
                except (TypeError, ValueError):
                    pass
            return 200, {"runs": engine.store.dream_runs(limit)}

        if method == "POST" and tail == ["models"]:
            try:
                config, provider_id = self._dream_connection_config(
                    body, require_model=False)
                models = create_client(config).list_models()
                return 200, {"ok": True, "models": models, "protocol": config.protocol,
                             "provider_id": provider_id, "count": len(models)}
            except Exception as exc:  # noqa: BLE001
                return _error(exc)
        if method == "POST" and tail == ["probe"]:
            try:
                config, provider_id = self._dream_connection_config(
                    body, require_model=True)
                result = create_client(config).probe()
                return 200, {"ok": True, **result, "provider_id": provider_id}
            except Exception as exc:  # noqa: BLE001
                return _error(exc)
        if method == "POST" and tail == ["estimate"]:
            try:
                return 200, self.deep_dream_engine().estimate(body if isinstance(body, dict) else {})
            except Exception as exc:  # noqa: BLE001
                return _error(exc)
        if method == "GET" and tail == ["estimate"]:
            try:
                return 200, self.deep_dream_engine().estimate(body if isinstance(body, dict) else {})
            except Exception as exc:  # noqa: BLE001
                return _error(exc)
        if method == "POST" and tail == ["runs"]:
            try:
                return 200, self.deep_dream_engine().create_run(body if isinstance(body, dict) else {})
            except Exception as exc:  # noqa: BLE001
                return _error(exc)
        if method == "GET" and len(tail) == 2 and tail[0] == "runs":
            try:
                run_id = int(tail[1])
            except ValueError:
                return 404, {"error": "run not found"}
            run = engine.store.dream_run_get(run_id)
            if run is None:
                return 404, {"error": "run not found"}
            detail = run.get("detail") if isinstance(run.get("detail"), dict) else {}
            conversation = _conversation_entries(detail.get("conversation"))
            if not conversation:
                conversation = _conversation_entries(run.get("conversation"))
            run["conversation"] = conversation
            return 200, run
        if method == "POST" and len(tail) == 3 and tail[0] == "runs":
            run_id_raw = tail[1]
            action = tail[2]
            if action in ("cancel", "resume", "followup", "apply", "rollback"):
                try:
                    run_id = int(run_id_raw)
                except ValueError:
                    return 404, {"error": "run not found"}
                deep = self.deep_dream_engine()
                try:
                    if action == "cancel":
                        return 200, deep.cancel_run(run_id)
                    if action == "resume":
                        return 200, deep.resume_run(
                            run_id, body=body if isinstance(body, dict) else None)
                    if action == "followup":
                        return 200, deep.followup(run_id, body if isinstance(body, dict) else {})
                    if action == "rollback":
                        return 200, deep.rollback(run_id, body if isinstance(body, dict) else {})
                    return 200, deep.apply(run_id, body if isinstance(body, dict) else {})
                except Exception as exc:  # noqa: BLE001
                    return _error(exc)
        return 404, {"error": "not found"}

    # -------------------------------------------------------------- scheduling

    def _schedule_mode(self) -> str:
        mode = str(getattr(self.settings.edges, "schedule", "interval") or "interval")
        return mode if mode in ("immediate", "interval", "daily", "weekly", "off") else "interval"

    def _today_target(self) -> Optional[float]:
        """Today's ``schedule_at`` as a timestamp; ``None`` on a day the weekly rule skips."""
        raw = str(getattr(self.settings.edges, "schedule_at", "03:30") or "03:30")
        try:
            hh, mm = [int(part) for part in raw.split(":", 1)]
        except (TypeError, ValueError):
            return None
        now = datetime.datetime.now()
        if self._schedule_mode() == "weekly":
            want = int(getattr(self.settings.edges, "schedule_weekday", 0) or 0) % 7
            if now.weekday() != want:
                return None
        try:
            return datetime.datetime(now.year, now.month, now.day, hh, mm).timestamp()
        except ValueError:
            return None

    def _due(self, poll: Optional[float] = None) -> bool:
        """True when a pass should start now."""
        if self._paused:
            return False
        if self._forced_run.is_set():
            return True
        mode = self._schedule_mode()
        if mode == "off":
            return False
        if mode == "immediate":
            return self._event_wake.is_set()
        if mode == "interval":
            interval = float(poll) if poll and poll > 0 else float(self.settings.edges.poll_seconds)
            return (time.time() - self._last_pass_end) >= max(1.0, interval)
        target = self._today_target()
        # One pass per slot: the last pass must have finished before the slot opened.
        return target is not None and self._last_pass_end < target <= time.time()

    def _check_every(self, poll: Optional[float] = None) -> float:
        """How long the loop may sleep before it looks at the clock again."""
        mode = self._schedule_mode()
        if mode in ("immediate", "off"):
            base = 3600.0
        elif mode != "interval":
            base = 30.0
        else:
            interval = float(poll) if poll and poll > 0 else float(self.settings.edges.poll_seconds)
            base = min(max(1.0, interval), 60.0)
        if getattr(self.settings.dreaming, "enabled", False):
            return min(base, 60.0)
        return base

    def _read_paused(self) -> bool:
        path = self.settings.db_path
        if not path or not os.path.exists(path):
            return False
        try:
            with Store(path) as store:
                return str(store.get_meta("schedule_paused") or "") == "1"
        except Exception:  # noqa: BLE001 - a read failure must not stop the daemon
            return False

    def set_paused(self, paused: bool) -> bool:
        """Turn the operator pause on/off; persisted so a restart keeps the choice."""
        self._paused = bool(paused)
        if self._paused:
            # Pause means pause: stop the pass that is running too, not just future ones.
            self._abort.set()
        path = self.settings.db_path
        if path and os.path.exists(path):
            try:
                with Store(path) as store:
                    store.set_meta("schedule_paused", "1" if self._paused else "0")
            except Exception as exc:  # noqa: BLE001
                _log.warning("eventmem daemon: could not persist the pause flag (%s)", exc)
        if not self._paused:
            self._wake.set()        # resume = look at the schedule now, not a minute later
        _log.info("eventmem daemon: %s", "paused" if self._paused else "resumed")
        return self._paused

    def _on_event_wakeup(self) -> None:
        self._event_wake.set()
        self._wake.set()

    def _schedule_view(self) -> dict[str, Any]:
        mode = self._schedule_mode()
        return {
            "mode": mode,
            "at": str(getattr(self.settings.edges, "schedule_at", "03:30") or "03:30"),
            "weekday": int(getattr(self.settings.edges, "schedule_weekday", 0) or 0),
            "poll_seconds": float(self.settings.edges.poll_seconds),
            "paused": self._paused,
            "last_pass": self._last_pass_end or None,
            "event_wakeup": mode == "immediate",
            "forced_run": self._forced_run.is_set(),
        }

    # ------------------------------------------------------------------ views

    def _capabilities(self) -> dict[str, Any]:
        """Cheap feature probes for the setup page (no model load, no network)."""
        with self._config_lock:
            now = time.time()
            cached = getattr(self, "_caps_cache", None)
            if cached and now - cached[0] < 30:
                return cached[1]
            try:
                embedding = bool(build_encoder(self.settings).available())
            except Exception:  # noqa: BLE001 - a broken optional runtime is just "off"
                embedding = False
            decision = bool(getattr(self.settings.decision, "backends", ())
                            or getattr(self.settings.decision, "url", ""))
            value = {"embedding": embedding, "decision": decision}
            self._caps_cache = (now, value)
            return value

    def _embedding_compat(self) -> dict[str, Any]:
        """Check whether stored vectors match the configured embedding space."""
        with self._config_lock:
            now = time.time()
            cached = getattr(self, "_compat_cache", None)
            if cached and now - cached[0] < 30:
                return cached[1]
        value = self._compute_embedding_compat()
        with self._config_lock:
            self._compat_cache = (now, value)
        return value

    def _compute_embedding_compat(self) -> dict[str, Any]:
        try:
            enc = build_encoder(self.settings)
        except Exception as exc:  # noqa: BLE001
            return {"status": "ok", "detail": f"encoder unavailable: {exc}"}
        path = self.settings.db_path
        if not path or not os.path.exists(path):
            return {"status": "ok", "detail": "no database yet"}
        try:
            with self._mem_lock:
                mem_obj = self._mem_obj
            if mem_obj is not None:
                compat = check_vector_compat(mem_obj.store, enc, write_meta=True)
            else:
                with Store(path) as store:
                    compat = check_vector_compat(store, enc, write_meta=True)
        except Exception as exc:  # noqa: BLE001
            return {"status": "ok", "detail": f"compat check skipped: {exc}"}
        status = compat.get("status", "ok")
        detail = str(compat.get("detail") or "ok")
        if status == "mismatch":
            if self._embed_warn_key != detail:
                self._embed_warn_key = detail
                _log.warning("eventmem daemon: %s", detail)
        else:
            self._embed_warn_key = None
        return {"status": status, "detail": detail}

    def health(self, *, authorized: bool = True) -> dict[str, Any]:
        body: dict[str, Any] = {
            "status": "ok",
            "service": SERVICE_ID,
            "api": API_VERSION,
            "schema": SCHEMA_VERSION,
            "instance_id": self.instance_id,
            "db_id": db_identity(self.settings.db_path),
            "uptime": round(time.time() - self.started, 1),
            "auth": "token" if self.api_token else "none",
            "capabilities": self._capabilities(),
            "embedding": self._embedding_compat(),
            "lifecycle": self._lifecycle_view(),
        }
        if authorized:
            # Paths, PIDs and pack names are for the local operator. A remote caller that
            # has not presented the token gets identity only.
            body.update({
                "pid": os.getpid(),
                "db": self.settings.db_path,
                "packs_dir": self.packs_root,
                "backends": [p.name for p in self.packs()],
                "paused": self._paused,
            })
        return body

    def backend_status(self, pack: Pack) -> dict[str, Any]:
        base: dict[str, Any] = {
            "name": pack.name,
            "kind": pack.kind,
            "protocol": pack.protocol,
            "model": pack.model,
            "license": pack.license,
            "url": pack.base_url,
            "weights": pack.weights,
            "note": pack.note,
            "has_key": bool(pack.key()),
            "needs_key": pack.needs_key,
            "check_model": pack.check_model,
        }
        if pack.kind == "self":
            base.update(runtime.status(pack))
        else:
            base.update({"configured": bool(pack.base_url), "running": None, "pid": None,
                         "port": pack.port})
        base["in_chain"] = pack.name in tuple(getattr(self.settings.decision, "backends", ()) or ())
        return base

    def status(self) -> dict[str, Any]:
        body = self.health()
        body["backends"] = [self.backend_status(p) for p in self.packs()]
        body["decision"] = {"backends": list(self.settings.decision.backends)}
        body["runs"] = list(self._runs)[-5:]
        body["cursor"] = self._cursor_view()
        # Live pass state: the console's "using <backend>, +1 per pair" strip polls this.
        body["live"] = self._live
        body["backfill"] = dict(self._backfill)
        body["busy"] = self._pass_lock.locked()
        body["stopping"] = self._abort.is_set()
        body["paused"] = self._paused
        body["schedule"] = self._schedule_view()
        body["down"] = {name: round(max(0.0, COOLDOWN - (time.time() - when)), 1)
                        for name, when in self._down.items()
                        if time.time() - when < COOLDOWN}
        return body

    def _cursor_view(self) -> dict[str, Any]:
        path = self.settings.db_path
        if not path or not os.path.exists(path):
            return {"behind": None, "events": None}
        try:
            store = Store(path)
            try:
                raw = store.get_meta("nightly_since_ts")
                cursor = float(raw) if raw else 0.0
                behind = max(0.0, time.time() - cursor) if cursor else None
                return {"behind": round(behind, 1) if behind is not None else None,
                        "events": store.count_events_since(cursor)}
            finally:
                store.close()
        except Exception as exc:  # noqa: BLE001 - status must not fail because of the db
            return {"behind": None, "events": None, "error": str(exc)}

    def stats(self) -> dict[str, Any]:
        """Counts for the overview page.  A read-only connection, so a running pass is safe."""
        path = self.settings.db_path
        empty: dict[str, Any] = {"events": 0, "edges": 0, "pairs": 0, "kinds": {},
                                 "projects": [], "newest": 0,
                                 "failures": {"count": 0, "last": []}}
        if not path or not os.path.exists(path):
            return empty
        try:
            conn = sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True, timeout=2.0)
            try:
                count = lambda sql: int(conn.execute(sql).fetchone()[0])  # noqa: E731
                kinds = dict(conn.execute(
                    "select kind, count(*) from events group by 1 order by 2 desc").fetchall())
                projects = [{"name": name or "未归类", "events": n, "last": last}
                            for name, n, last in conn.execute(
                                "select p.name, count(*), max(e.ts) from events e "
                                "left join projects p on p.id = e.project_id "
                                "group by 1 order by 2 desc limit 8").fetchall()]
                newest = conn.execute("select max(ts) from events").fetchone()[0] or 0
                # 回合末抽取失败（v10）：一次失败 = 那一轮什么都没记。概览页要能一眼看到，
                # 而不是等用户发现「怎么没记住」再翻日志。老库没有这张表时按 0 处理。
                try:
                    failures = [
                        {"ts": float(r[0]), "session": r[1], "reason": r[2], "detail": r[3]}
                        for r in conn.execute(
                            "select ts, session, reason, detail from extract_failures "
                            "order by ts desc, id desc limit 5").fetchall()
                    ]
                    failed = int(conn.execute("select count(*) from extract_failures")
                                 .fetchone()[0])
                except sqlite3.Error:
                    failures, failed = [], 0
                return {
                    "events": count("select count(*) from events"),
                    "edges": count("select count(*) from edges"),
                    "pairs": count("select count(*) from pair_evals"),
                    "kinds": kinds,
                    "projects": projects,
                    "newest": float(newest),
                    "failures": {"count": failed, "last": failures},
                }
            finally:
                conn.close()
        except Exception as exc:  # noqa: BLE001 - the page must render even if the db is busy
            return {**empty, "error": str(exc)}

    def clear_edges(self, *, rerun: bool = False) -> tuple[int, dict[str, Any]]:
        """Wipe the edge graph **and** the pair ledger, then reset the cursor.

        Deleting ``edges`` alone would rebuild nothing: the nightly pass skips any pair it
        has already evaluated, and that ledger is ``pair_evals``.  Manual deletions
        (``edge_deletions``) stay — those are the operator's decisions, not model output.
        When ``rerun=True``, also wake the background loop immediately without blocking.
        """
        if not self._pass_lock.acquire(blocking=False):
            return 409, {"error": "本轮还在跑，先 POST /api/stop 再清空"}
        try:
            path = self.settings.db_path
            if not path or not os.path.exists(path):
                edges = pairs = 0
            else:
                try:
                    conn = sqlite3.connect(path, timeout=10.0)
                    try:
                        conn.execute("PRAGMA busy_timeout=5000")
                        edges = int(conn.execute("DELETE FROM edges").rowcount or 0)
                        pairs = int(conn.execute("DELETE FROM pair_evals").rowcount or 0)
                        conn.execute(
                            "INSERT INTO meta(key, value) VALUES('nightly_since_ts', '0') "
                            "ON CONFLICT(key) DO UPDATE SET value = '0'")
                        conn.commit()
                    finally:
                        conn.close()
                except sqlite3.Error as exc:
                    return 503, {"error": f"清空失败：{exc}"}
                _log.info("eventmem daemon: cleared %d edges + %d pair evals; cursor reset", edges, pairs)
        finally:
            self._pass_lock.release()
        if rerun:
            self._down.clear()
            self._forced_run.set()
            self._event_wake.set()
            self._wake.set()
            if self._paused:
                self.set_paused(False)
        return 200, {"ok": True, "edges": edges, "pairs": pairs, "cursor": 0, "queued": bool(rerun)}

    def clear_notices(self) -> tuple[int, dict[str, Any]]:
        """Clear the extraction-failure notices (the operator fixed the model)."""
        path = self.settings.db_path
        if not path or not os.path.exists(path):
            return 200, {"ok": True, "cleared": 0}
        try:
            conn = sqlite3.connect(path, timeout=5.0)
            try:
                conn.execute("PRAGMA busy_timeout=5000")
                cur = conn.execute("DELETE FROM extract_failures")
                conn.commit()
            finally:
                conn.close()
        except sqlite3.Error as exc:
            return 503, {"error": f"清除失败：{exc}"}
        return 200, {"ok": True, "cleared": int(cur.rowcount or 0)}

    def config_view(self) -> dict[str, Any]:
        """Effective settings, the file that produced them, and whether we may write it."""
        out: dict[str, Any] = {
            "effective": _sanitize_dream_config(describe(self.settings)),
            "packs_dir": self.packs_root,
            "file": "",
            "overrides": {},
            "writable": self.settings_store is not None,
        }
        if self.settings_store is not None:
            out["file"] = str(getattr(self.settings_store, "path", "") or "")
            try:
                out["overrides"] = _sanitize_dream_config(
                    self.settings_store.read() or {})
            except Exception as exc:  # noqa: BLE001
                out["error"] = str(exc)
        return out

    # ------------------------------------------------------------------ actions

    def _backfill_policy(self, body: Any):
        from dataclasses import replace
        from .settings import KINDS
        if not isinstance(body, dict) or not isinstance(body.get('edges'), dict):
            raise ValueError('expected {edges: {...}}')
        values = body['edges']
        counts = {'heads_vec_top_k', 'superseded_top_k', 'session_heads_top_k', 'cross_top_k',
                  'session_recent', 'unclosed_lessons', 'decision_skeleton'}
        cosines = {'heads_cos_min', 'superseded_same_cos_min', 'superseded_cos_min', 'cross_cos_min'}
        ignored = {'margin', 'min_conf_change', 'min_conf_negate', 'min_conf_repeat',
                   'min_conf_because', 'min_conf_refine', 'poll_seconds',
                   'schedule', 'schedule_at', 'schedule_weekday'}
        if set(values) - counts - cosines - ignored - {'cross_kinds'}:
            raise ValueError('unknown backfill edge field')
        for key, value in values.items():
            if key == 'cross_kinds':
                if not isinstance(value, list) or any(not isinstance(v, str) or v not in KINDS for v in value):
                    raise ValueError('cross_kinds must be an array of known event kinds')
                continue
            if key in {'schedule', 'schedule_at', 'schedule_weekday'}:
                continue
            if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
                raise ValueError(f'{key} must be a finite number')
            if key in counts and (value < 0 or int(value) != value):
                raise ValueError(f'{key} must be a non-negative integer')
            if key in cosines and not -1 <= value <= 1:
                raise ValueError(f'{key} must be between -1 and 1')
            if key in ignored and (value < 0 or (key != 'poll_seconds' and value > 1)):
                raise ValueError(f'{key} out of range')
        changes = {key: int(values[key]) if key in counts else values[key]
                   for key in counts | cosines if key in values}
        if 'cross_kinds' in values:
            changes['cross_kinds'] = tuple(values['cross_kinds'])
        return replace(self.settings.edges, **changes)

    def backfill_preview(self, body: Any) -> tuple[int, dict[str, Any]]:
        try:
            with self._config_lock:
                policy = self._backfill_policy(body)
        except ValueError as exc:
            return 400, {'error': str(exc)}
        if not self._pass_lock.acquire(blocking=False):
            return 409, {'error': 'daemon pass busy'}
        try:
            if not self.settings.db_path or not os.path.exists(self.settings.db_path):
                return 400, {'error': 'database not found'}
            with Store(self.settings.db_path) as store:
                plan = candidate_backfill.preview(store, policy)
            self._backfill_plans[plan.token] = plan
            if len(self._backfill_plans) > 32:
                self._backfill_plans = {plan.token: plan}
            return 200, {'token': plan.token, 'event_count': plan.event_count,
                         'observed_pairs': len(plan.observed_pairs), 'exact_total': None}
        finally:
            self._pass_lock.release()

    def backfill_start(self, body: Any) -> tuple[int, dict[str, Any]]:
        if not self._pass_lock.acquire(blocking=False):
            return 409, {'error': 'daemon pass busy'}
        handed_off = False
        try:
            with self._config_lock:
                try:
                    policy = self._backfill_policy(body)
                except ValueError as exc:
                    return 400, {'error': str(exc)}
                token = body.get('token')
                plan = self._backfill_plans.get(token) if isinstance(token, str) else None
                if plan is None or plan.policy != policy:
                    return 409, {'error': 'preview required or policy changed'}
                settings = self.settings
                if not settings.db_path or not os.path.exists(settings.db_path):
                    return 400, {'error': 'database not found'}
                with Store(settings.db_path) as store:
                    if candidate_backfill._fingerprint(store, policy) != token:
                        return 409, {'error': 'preview is stale; preview again'}
                self._backfill_plans.clear()
                self._abort.clear()
                started = time.time()
                self._backfill = {'state': 'running', 'pairs': 0, 'edges': 0,
                                  'result': None, 'error': '', 'started': started, 'finished': 0}
                thread = threading.Thread(target=self._backfill_worker, args=(settings, plan),
                                          name='eventmem-backfill', daemon=True)
                self._backfill_thread = thread
                thread.start()
                handed_off = True
                return 202, {'ok': True, 'backfill': dict(self._backfill)}
        finally:
            if not handed_off:
                self._pass_lock.release()

    def _backfill_worker(self, settings, plan) -> None:
        started = self._backfill['started']
        prepared = False
        def progress(state):
            self._backfill.update(pairs=state['pairs'], edges=state['edges'])
            self._live = {'backend': str(getattr(client, 'active_name', '') or ''),
                          'pairs': state['pairs'], 'edges': state['edges'],
                          'since': started, 'updated': time.time()}
        try:
            self._live = {'backend': '', 'pairs': 0, 'edges': 0,
                          'since': started, 'updated': started}
            if not self._abort.is_set() and not self._stop.is_set():
                prepared = True
                self.prepare(settings)
                if not settings.decision.backends and settings.decision.url:
                    if not W.ensure_service(settings.decision.start_script, settings.decision.url):
                        result = {'status': 'jev-unavailable', 'pairs': 0, 'edges': 0}
                        self._backfill.update(state='done', result=result)
                        return
            now = time.time()
            avoid = tuple(n for n, t in self._down.items() if now - t < COOLDOWN)
            client = W.from_settings(settings, warn=_log.warning, avoid=avoid)
            with Store(settings.db_path) as store:
                result = candidate_backfill.execute(
                    store, client, plan, token=plan.token,
                    should_stop=lambda: self._abort.is_set() or self._stop.is_set(),
                    on_progress=progress)
            backend = str(getattr(client, 'active_name', '') or '')
            if backend and result['status'] == 'jev-error':
                self._down[backend] = time.time()
            elif backend and result['status'] == 'completed':
                self._down.pop(backend, None)
            self._backfill.update(state='done', result=result, pairs=result['pairs'], edges=result['edges'])
        except Exception as exc:  # noqa: BLE001
            _log.warning('eventmem daemon: backfill failed (%s)', exc)
            self._backfill.update(state='error', error=f'{type(exc).__name__}: {exc}')
        finally:
            if prepared:
                try:
                    self.release()
                except Exception as exc:  # noqa: BLE001
                    _log.warning('eventmem daemon: backfill release failed (%s)', exc)
            self._backfill['finished'] = time.time()
            self._live = None
            self._pass_lock.release()

    def save_config(self, body: Any) -> tuple[int, dict[str, Any]]:
        if self.settings_store is None:
            return 501, {"error": "这个 daemon 没有配置存储（--once 或测试模式）"}
        if not isinstance(body, dict) or not body:
            return 400, {"error": '要一个非空 JSON 对象，例如 {"edges": {"heads_vec_top_k": 8}}'}
        try:
            with self._config_lock:
                self.settings = self.settings_store.write(body)
                self._caps_cache = None
                self._compat_cache = None
                self._embed_warn_key = None
            with self._mem_lock:
                if self._mem_obj is not None:
                    from .front_memory import FrontMemory
                    self._mem_obj.settings = self.settings
                    self._mem_obj.front = FrontMemory(
                        self.settings.front_memory_root, self.settings.recall)
                    self._mem_obj.reset_encoder()
        except (PackError, ValueError) as exc:
            return 400, {"error": str(exc)}
        except Exception as exc:  # noqa: BLE001
            return 500, {"error": f"{type(exc).__name__}: {exc}"}
        _log.info("eventmem daemon: settings updated from the GUI: %s", sorted(body))
        return 200, {"ok": True, **self.config_view()}

    def recalibrate(self, body: Any, *, apply_changes: bool) -> tuple[int, dict[str, Any]]:
        from .settings import apply as apply_settings
        keys = {'margin', 'min_conf_change', 'min_conf_negate', 'min_conf_repeat',
                'min_conf_because', 'min_conf_refine'}
        if not isinstance(body, dict) or not isinstance(body.get('edges'), dict):
            return 400, {'error': 'expected {edges: {...}}'}
        historical_scale = body.get('historical_scale')
        if historical_scale is not None and historical_scale != 'conditional':
            return 400, {'error': 'historical_scale must be null or conditional'}
        values = body['edges']
        if set(values) - keys or any(isinstance(v, bool) or not isinstance(v, (int, float))
                                     for v in values.values()):
            return 400, {'error': 'edges must contain only numeric threshold fields'}
        token = body.get('token') if apply_changes else None
        if apply_changes and (not isinstance(token, str) or token not in self._preview_tokens):
            return 409, {'error': 'preview required or token expired'}
        try:
            policy = apply_settings(self.settings, {'edges': values}, strict=True).edges
        except ValueError as exc:
            return 400, {'error': str(exc)}
        if not self._pass_lock.acquire(blocking=False):
            return 409, {'error': 'daemon pass busy'}
        try:
            self._config_lock.acquire()
            if apply_changes and token not in self._preview_tokens:
                return 409, {'error': 'preview required or token expired'}
            policy = apply_settings(self.settings, {'edges': values}, strict=True).edges
            if not self.settings.db_path or not os.path.exists(self.settings.db_path):
                return 400, {'error': 'database not found'}
            with Store(self.settings.db_path) as store:
                try:
                    result = store.recalibrate(policy, token=token, historical_scale=historical_scale)
                except ValueError as exc:
                    return 409, {'error': str(exc)}
            if apply_changes:
                self._preview_tokens.clear()
                result['ok'] = True
            else:
                self._preview_tokens.add(result['token'])
                if len(self._preview_tokens) > 32:
                    self._preview_tokens = {result['token']}
            return 200, result
        finally:
            self._config_lock.release()
            self._pass_lock.release()

    def packs_view(self) -> dict[str, Any]:
        found, problems = packs_mod.discover(self.packs_root)
        items = []
        for pack in found:
            item = self.backend_status(pack)
            try:
                item["config"] = (Path(pack.path) / packs_mod.PACK_FILE).read_text(encoding="utf-8")
            except OSError as exc:
                item["config"] = ""
                item["config_error"] = str(exc)
            items.append(item)
        return {"packs": items, "problems": problems, "dir": self.packs_root}

    def _pack_text(self, body: Any) -> tuple[str, str]:
        if not isinstance(body, dict):
            raise PackError("要一个 JSON 对象")
        text = body.get("text")
        if not isinstance(text, str) or not text.strip():
            raise PackError("config 文本是空的")
        return str(body.get("name") or ""), text

    def _activate_pack(self, name: str) -> None:
        with self._config_lock:
            if self.settings_store is None:
                raise ValueError("这个 daemon 没有配置存储，无法自动激活")
            self.settings = append_backend(self.settings_store, self.settings, name)
            self._caps_cache = None
            self._down.pop(name, None)

    def create_pack(self, body: Any) -> tuple[int, dict[str, Any]]:
        if not self.packs_root or not isinstance(body, dict):
            return 400, {"error": "packs_dir 未设置" if not self.packs_root else "要一个 JSON 对象"}
        templated = "template" in body
        activate = body.get("auto_activate", templated)
        if not isinstance(activate, bool):
            return 400, {"error": "auto_activate 必须是布尔值"}
        if activate and self.settings_store is None:
            return 501, {"error": "这个 daemon 没有配置存储，无法自动激活"}
        warnings: list[str] = []
        try:
            if templated:
                template = str(body["template"])
                spec = install_mod.EXTERNAL_TEMPLATES.get(template)
                if spec is None:
                    raise ValueError(f"未知后端模板：{template}")
                name = str(body.get("name") or template)
                mapping = {k: v for k, v in spec.items() if k != "label"}
                for key in ("base_url", "model", "api_key_env"):
                    value = body.get(key, mapping.get(key, ""))
                    if not isinstance(value, str):
                        raise ValueError(f"{key} 必须是字符串")
                    mapping[key] = value.strip()
                mapping["base_url"] = install_mod.http_url(mapping["base_url"])
                env_key = mapping["api_key_env"]
                if env_key and not re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", env_key):
                    raise ValueError("api_key_env 只能填环境变量名，不要填 API key")
                import yaml

                text = yaml.safe_dump(mapping, allow_unicode=True, sort_keys=False)
            else:
                name, text = self._pack_text(body)
            name = install_mod.validate_name(name.strip())
            folder = Path(self.packs_root) / name
            with self._config_lock:
                pack = packs_mod.parse_text(name, folder, text, warn=warnings.append)
                packs_mod.save_text(folder, text, create_only=True)
                if activate:
                    try:
                        self._activate_pack(name)
                    except BaseException:
                        shutil.rmtree(folder, ignore_errors=True)
                        raise
        except ValueError as exc:
            return 400, {"error": str(exc)}
        _log.info("eventmem daemon: pack %s created (%s)", name, pack.kind)
        return 200, {"ok": True, "pack": self.backend_status(pack), "warnings": warnings}

    def save_pack(self, name: str, body: Any) -> tuple[int, dict[str, Any]]:
        try:
            name = install_mod.validate_name(str(name or "").strip())
        except ValueError as exc:
            return 400, {"error": str(exc)}
        folder = Path(self.packs_root) / name if self.packs_root else None
        if folder is None or folder.resolve().parent != Path(self.packs_root).resolve():
            return 400, {"error": "invalid pack name"}
        if not (folder / packs_mod.PACK_FILE).exists():
            return 404, {"error": f"没有后端 {name}"}
        try:
            _, text = self._pack_text(body)
        except PackError as exc:
            return 400, {"error": str(exc)}
        warnings: list[str] = []
        try:
            pack = packs_mod.parse_text(name, folder, text, warn=warnings.append)
            packs_mod.save_text(folder, text)
        except PackError as exc:
            return 400, {"error": str(exc)}
        _log.info("eventmem daemon: pack %s saved", name)
        return 200, {"ok": True, "pack": self.backend_status(pack), "warnings": warnings}

    def delete_pack(self, name: str, body: Any) -> tuple[int, dict[str, Any]]:
        import shutil

        try:
            name = install_mod.validate_name(str(name or "").strip())
        except ValueError as exc:
            return 400, {"error": str(exc)}
        folder = Path(self.packs_root) / name if self.packs_root else None
        if folder is None or folder.resolve().parent != Path(self.packs_root).resolve():
            return 400, {"error": "invalid pack name"}
        if not (folder / packs_mod.PACK_FILE).exists():
            return 404, {"error": f"没有后端 {name}"}
        chain = tuple(getattr(self.settings.decision, "backends", ()) or ())
        force = isinstance(body, dict) and bool(body.get("force"))
        if name in chain and not force:
            return 409, {"error": f"{name} 还在 decision.backends 里；先从链路里移除（或 force）"}
        try:
            pack = packs_mod.load_pack(folder)
        except PackError:
            pack = None
        if pack is not None and pack.kind == "self" and runtime.status(pack).get("running"):
            runtime.stop(pack)
        shutil.rmtree(folder)
        _log.info("eventmem daemon: pack %s deleted", name)
        return 200, {"ok": True, "deleted": name}

    def _install_paths(self, root: Path) -> install_mod.Paths:
        return install_mod.Paths(str(root), self.settings.models_root, self.packs_root)

    def models_view(self) -> dict[str, Any]:
        root = self._root()
        compat = self._embedding_compat()
        if root is None:
            emb = {"ready": False, "dir": "", "files": [], "reason": "packs_dir 未设置", **compat}
            if self.settings.embedding.backend == "openai":
                enc = build_encoder(self.settings)
                emb.update({"ready": bool(enc.available()), "reason": enc.reason(),
                            "backend": "openai", "model": self.settings.embedding.model})
            return {"root": "", "llama": {}, "models": [], "backends": [],
                    "embedding": emb,
                    "presets": install_mod.presets(), "error": "packs_dir 未设置"}
        data = install_mod.state(self._install_paths(root))
        emb = dict(data.get("embedding") or {})
        if self.settings.embedding.backend == "openai" or self.settings.embedding.model:
            enc = build_encoder(self.settings)
            emb["ready"] = bool(enc.available())
            emb["reason"] = enc.reason()
            emb["backend"] = self.settings.embedding.backend
            if self.settings.embedding.model:
                emb["model"] = self.settings.embedding.model
        emb.update(compat)
        data["embedding"] = emb
        return data

    def job_view(self) -> dict[str, Any]:
        with self._job_lock:
            job = dict(self._job)
        job["elapsed"] = round((job.get("finished") or time.time()) - job["started"], 1) \
            if job.get("started") else 0.0
        return {"job": job}

    def start_install(self, body: Any) -> tuple[int, dict[str, Any]]:
        root = self._root()
        if root is None:
            return 400, {"error": "packs_dir 未设置"}
        body = dict(body) if isinstance(body, dict) else {}
        mode = body.get("mode")
        if mode is not None and mode not in ("recommended", "embedding_only", "decision", "runtime_only"):
            return 400, {"error": "未知安装模式"}
        effective_mode = mode or ("runtime_only" if body.get("runtime_only") else "decision")
        activate = body.get("auto_activate", mode in ("recommended", "decision"))
        if not isinstance(activate, bool):
            return 400, {"error": "auto_activate 必须是布尔值"}
        activate = activate and effective_mode in ("recommended", "decision")
        if activate and self.settings_store is None:
            return 501, {"error": "这个 daemon 没有配置存储，无法自动激活"}
        with self._job_lock:
            if self._job["state"] == "running":
                return 409, {"error": "已经有一个安装任务在跑", **self.job_view()}
            self._job = {"state": "running", "phase": "准备中", "label": "", "done": 0, "total": 0,
                         "step": 0, "steps_total": 0, "error": "", "result": None,
                         "started": time.time(), "finished": 0}
            accepted = self.job_view()
            self._job_thread = threading.Thread(
                target=self._install_worker, args=(body, self._install_paths(root), effective_mode, activate),
                name="eventmem-install", daemon=True)
            self._job_thread.start()
        return 202, accepted

    def _on_stage(self, step: int, total: int, phase: str) -> None:
        with self._job_lock:
            self._job.update(step=step, steps_total=total, phase=phase, label="", done=0, total=0)

    def _on_progress(self, label: str, done: int, total: int, done_flag: bool) -> None:
        with self._job_lock:
            values = {"label": str(label), "done": int(done), "total": int(total)}
            if not self._job["step"]:  # legacy callers only reporting byte progress
                values["phase"] = str(label)
            self._job.update(values)

    def _refresh_embedding(self) -> None:
        with self._mem_lock:
            if self._mem_obj is not None:
                self._mem_obj.reset_encoder()
        with self._config_lock:
            self._caps_cache = None
            self._compat_cache = None

    def _install_worker(self, body: dict[str, Any], paths: install_mod.Paths, mode: str,
                        activate: bool) -> None:
        install_mod.set_progress(self._on_progress)
        result = None
        error = ""
        try:
            llama_url = str(body.get("llama_url") or "")
            llama_mirror = str(body.get("llama_mirror") or "")
            endpoint = str(body.get("endpoint") or "")
            kwargs = {"skip_llama": bool(body.get("skip_llama")), "llama_url": llama_url,
                      "llama_mirror": llama_mirror, "endpoint": endpoint, "force": bool(body.get("force")),
                      "on_stage": self._on_stage}
            name = "lev" if mode == "recommended" else str(body.get("name") or "lev").strip()
            if mode == "runtime_only":
                self._on_stage(1, 1, "llama.cpp")
                result = {"hardware": install_mod.probe_hardware(),
                          "llama": install_mod.install_llama(paths, asset_url=llama_url, llama_mirror=llama_mirror)}
            elif mode == "embedding_only":
                self._on_stage(1, 1, "embedding")
                result = {"embedding": install_mod.install_embedding(
                    paths, repo=str(body.get("repo") or ""), quant=str(body.get("quant") or "int8"),
                    model_file=str(body.get("model_file") or ""), tokenizer_file=str(body.get("tokenizer_file") or ""),
                    endpoint=endpoint, force=kwargs["force"])}
                self._refresh_embedding()
            elif mode == "recommended":
                result = install_mod.install_recommended(paths, on_embedding=self._refresh_embedding, **kwargs)
            else:
                result = install_mod.install(
                    paths, name, repo=str(body.get("repo") or install_mod.DEFAULT_REPO),
                    quant=str(body.get("quant") or install_mod.DEFAULT_QUANT), **kwargs)
            if activate and result.get("pack"):
                if self.find(name) is None:
                    raise PackError(f"无法读取后端 {name} 的配置")
                self._activate_pack(name)
                result["activated"] = name
        except Exception as exc:  # noqa: BLE001 - the job reports, the daemon lives on
            error = f"{type(exc).__name__}: {exc}"
            _log.warning("eventmem daemon: install failed (%s)", exc)
        finally:
            install_mod.set_progress(None)
            with self._job_lock:
                self._job.update(state="error" if error else "done", error=error,
                                 result=result, finished=time.time())
                if not error:
                    self._job["phase"] = "完成"

    def start_reembed(self) -> tuple[int, dict[str, Any]]:
        if not self.settings.db_path or not os.path.exists(self.settings.db_path):
            return 400, {"error": "database not found"}
        with self._job_lock:
            if self._job["state"] == "running":
                return 409, {"error": "已经有一个后台任务在跑", **self.job_view()}
            self._job = {"state": "running", "phase": "reembed", "label": "reembed",
                         "done": 0, "total": 0, "step": 1, "steps_total": 1,
                         "error": "", "result": None, "started": time.time(), "finished": 0}
            accepted = self.job_view()
            self._job_thread = threading.Thread(
                target=self._reembed_worker, name="eventmem-reembed", daemon=True)
            self._job_thread.start()
        return 202, accepted

    def _reembed_worker(self) -> None:
        result: Optional[dict[str, Any]] = None
        error = ""

        def progress(info: dict[str, Any]) -> None:
            with self._job_lock:
                self._job.update(
                    done=int(info.get("done") or 0),
                    total=int(info.get("total") or 0),
                    phase="reembed",
                    label=f"{int(info.get('done') or 0)}/{int(info.get('total') or 0)}",
                )

        try:
            mem = self.mem()
            with self._mem_lock:
                mem.settings = self.settings
                mem.reset_encoder()
            result = mem.reembed_all(on_progress=progress, should_stop=self._stop.is_set)
            if not result.get("ok"):
                error = str(result.get("error") or "reembed failed")
        except Exception as exc:  # noqa: BLE001
            error = f"{type(exc).__name__}: {exc}"
            _log.warning("eventmem daemon: reembed failed (%s)", exc)
        finally:
            with self._config_lock:
                self._caps_cache = None
                self._compat_cache = None
                self._embed_warn_key = None
            with self._job_lock:
                self._job.update(state="error" if error else "done", error=error,
                                 result=result, finished=time.time())
                if not error:
                    self._job["phase"] = "完成"

    def _root(self) -> Optional[Path]:
        return Path(self.packs_root).parent if self.packs_root else None

    def find(self, name: str) -> Optional[Pack]:
        for pack in self.packs():
            if pack.name == name:
                return pack
        return None

    def probe(self, name: str) -> tuple[int, dict[str, Any]]:
        pack = self.find(name)
        if pack is None:
            return 404, {"error": f"没有后端 {name}"}
        provider = from_pack(pack)
        if provider is None:
            state = runtime.status(pack)
            reason = "not-running" if pack.kind == "self" else "no-address"
            return 200, {"ok": False, "reason": reason, **state}
        ok = provider.probe()
        return 200, {"ok": ok, "reason": provider.last_error or "",
                     "url": provider.endpoint.base_url, "protocol": provider.protocol}

    def start_backend(self, name: str) -> tuple[int, dict[str, Any]]:
        pack = self.find(name)
        if pack is None:
            return 404, {"error": f"没有后端 {name}"}
        if pack.kind != "self":
            return 400, {"error": f"{name} 是 {pack.kind} 后端，不归我们启动"}
        try:
            state = runtime.start(pack, probe=_probe_of(pack))
        except Exception as exc:  # noqa: BLE001
            return 500, {"error": str(exc)}
        return 200, {"ok": True, **state}

    def stop_backend(self, name: str) -> tuple[int, dict[str, Any]]:
        pack = self.find(name)
        if pack is None:
            return 404, {"error": f"没有后端 {name}"}
        if pack.kind != "self":
            return 400, {"error": f"{name} 是 {pack.kind} 后端，不归我们停止"}
        stopped = runtime.stop(pack)
        return 200, {"ok": True, "stopped": stopped}

    # -------------------------------------------------------------- data plane
    # 数据面 = EventMem 的 REST 镜像。库文件只在本机：另一台机器上的宿主（另一个 agent）
    # 通过这里读写同一份记忆，SQLite 本身绝不放网络盘。
    # 这里**不是**工具层：批量上限、index 链接、归档提示、脱敏、项目黏性都归调用它的
    # adapter——那才是宿主相关的翻译。

    def mem(self) -> EventMem:
        """数据面用的长驻 ``EventMem``（编码器只加载一次）。"""
        with self._mem_lock:
            if self._mem_obj is None:
                self._mem_obj = EventMem(self.settings)
            return self._mem_obj

    def close_mem(self) -> None:
        with self._mem_lock:
            mem, self._mem_obj = self._mem_obj, None
        if mem is not None:
            try:
                mem.close()
            except Exception:  # noqa: BLE001 - shutdown must not raise
                pass

    def data_plane(self, method: str, tail: list[str],
                   body: Any) -> tuple[int, dict[str, Any]]:
        try:
            if tail == ["events"] and method == "POST":
                return self.mem_add(body)
            if tail == ["links"] and method == "POST":
                return self.mem_add_link(body)
            if tail == ["recall"] and method == "POST":
                return self.mem_recall(body)
            if tail == ["front", "user"] and method == "GET":
                return self.mem_front_user()
            if tail == ["front", "preferences"] and method == "GET":
                return self.mem_front_preferences_read()
            if tail == ["front", "preferences"] and method == "POST":
                return self.mem_front_preferences(body)
            if tail == ["front", "project"] and method == "POST":
                return self.mem_front_project(body)
            if tail == ["archive"] and method == "GET":
                return self.mem_archive()
            if tail == ["neighbors"] and method == "POST":
                return self.mem_neighbors(body)
            if tail == ["graph"] and method == "GET":
                return self.mem_graph()
            if tail == ["graph", "semantic"] and method == "POST":
                return self.mem_graph_semantic(body)
            if tail == ["graph", "event"] and method == "POST":
                return self.mem_graph_event(body)
            if tail == ["graph", "events"] and method == "POST":
                return self.mem_graph_events(body)
            if tail == ["graph", "edge"] and method == "POST":
                return self.mem_graph_edge(body)
            if tail == ["graph", "edge", "delete"] and method == "POST":
                return self.mem_graph_edge_delete(body)
            if tail == ["graph", "positions"] and method == "POST":
                return self.mem_graph_positions(body)
            if tail == ["graph", "positions", "clear"] and method == "POST":
                return self.mem_graph_positions_clear()
            if tail == ["projects"] and method == "GET":
                return 200, {"projects": self.mem().list_projects()}
            if tail == ["projects"] and method == "POST":
                name = str((body or {}).get("name") or "").strip() if isinstance(body, dict) else ""
                if not name:
                    return 400, {"error": "name is required"}
                return 200, {"project": self.mem().add_project(name)}
            if tail == ["projects", "rank"] and method == "POST":
                return self.mem_projects_rank(body)
            if tail == ["session", "project"] and method == "POST":
                return self.mem_session_project(body)
            if len(tail) == 2 and tail[0] == "events" and method == "GET":
                event_id = int(tail[1])
                out = self.mem().expand(event_id)
                return (200, out) if out else (404, {"error": f"no event #{event_id}"})
            if (len(tail) == 3 and tail[0] == "events" and tail[2] == "forget"
                    and method == "POST"):
                event_id = int(tail[1])
                return 200, {"id": event_id, "removed": bool(self.mem().forget(event_id))}
        except ValueError as exc:
            return 400, {"error": f"ValueError: {exc}"}
        except Exception as exc:  # noqa: BLE001 - a bad value must not 500 the daemon
            return 400, {"error": f"{type(exc).__name__}: {exc}"}
        return 404, {"error": "not found"}

    def mem_archive(self) -> tuple[int, dict[str, Any]]:
        settings = self.settings
        try:
            return 200, read_archive(settings.db_path, settings.front_memory_root)
        except sqlite3.Error as exc:
            _log.warning("eventmem daemon: archive unavailable (%s)", exc)
            return 503, {"error": "archive database unavailable"}

    def mem_front_user(self) -> tuple[int, dict[str, Any]]:
        """Match Mint's FrontMemory.system_prompt_block without loading EventMem."""
        try:
            settings = self.settings
            text = FrontMemory(settings.front_memory_root, settings.recall).system_prompt_block()
        except (OSError, RuntimeError, ValueError) as exc:
            _log.warning("eventmem daemon: resident preferences unavailable (%s)", exc)
            text = ""
        return 200, {"system_prompt": text}

    def mem_front_preferences_read(self) -> tuple[int, dict[str, Any]]:
        settings = self.settings
        front = FrontMemory(settings.front_memory_root, settings.recall)
        if not front.enabled:
            return 503, {"error": "front memory is not configured"}
        try:
            return 200, front.user_snapshot()
        except (OSError, RuntimeError, ValueError) as exc:
            _log.warning("eventmem daemon: preferences unreadable (%s)", exc)
            return 503, {"error": "front memory is not readable"}

    def mem_front_preferences(self, body: Any) -> tuple[int, dict[str, Any]]:
        """Replace the global file; ``expected`` is the exact text the client read."""
        if not isinstance(body, dict):
            return 400, {"error": "body must be a JSON object"}
        text = body.get("text")
        expected = body.get("expected")
        if not isinstance(text, str) or not isinstance(expected, str):
            return 400, {"error": "text and expected must be strings"}
        settings = self.settings
        front = FrontMemory(settings.front_memory_root, settings.recall)
        if not front.enabled:
            return 503, {"error": "front memory is not configured"}
        try:
            result = front.replace_user(text, expected)
        except FrontConflict as exc:
            return 409, {"error": "conflict", "current": exc.current}
        except PreferencesOverBudget as exc:
            return 400, exc.payload()
        except FrontStorageError as exc:
            _log.warning("eventmem daemon: preferences unreadable (%s)", exc)
            return 503, {"error": "front memory is not readable; refusing to overwrite"}
        except (ValueError, UnicodeError) as exc:
            return 400, {"error": f"ValueError: {exc}"}
        except (OSError, RuntimeError) as exc:
            _log.warning("eventmem daemon: preferences write failed (%s)", exc)
            return 503, {"error": "front memory is not writable"}
        return 200, {"ok": True, **result}

    def mem_front_project(self, body: Any) -> tuple[int, dict[str, Any]]:
        """Replace a project's summary/context; each changed file is conflict-checked."""
        if not isinstance(body, dict):
            return 400, {"error": "body must be a JSON object"}
        project = body.get("project")
        if not isinstance(project, str) or not project.strip():
            return 400, {"error": "project is required"}
        project = project.strip()
        has_summary = "summary" in body
        has_context = "context" in body
        summary = body.get("summary") if has_summary else None
        context = body.get("context") if has_context else None
        expected_summary = body.get("expected_summary") if has_summary else None
        expected_context = body.get("expected_context") if has_context else None
        if has_summary and (not isinstance(summary, str) or not isinstance(expected_summary, str)):
            return 400, {"error": "summary and expected_summary must be strings"}
        if has_context and (not isinstance(context, str) or not isinstance(expected_context, str)):
            return 400, {"error": "context and expected_context must be strings"}
        front = FrontMemory(self.settings.front_memory_root)
        if not front.enabled:
            return 503, {"error": "front memory is not configured"}
        try:
            row = self.mem().store.get_project(project)
        except ValueError as exc:
            return 400, {"error": f"ValueError: {exc}"}
        except (OSError, sqlite3.Error) as exc:
            _log.warning("eventmem daemon: project lookup failed (%s)", exc)
            return 503, {"error": "project database unavailable"}
        if row is None:
            return 404, {"error": f"unknown project: {project}"}
        try:
            if not has_summary and not has_context:
                return 200, {"ok": True, **front.project_snapshot(project)}
            result = front.replace_project(
                project, summary=summary, context=context,
                expected_summary=expected_summary, expected_context=expected_context)
        except FrontConflict as exc:
            return 409, {"error": "conflict", "current": exc.current}
        except FrontPartialWrite as exc:
            _log.error("eventmem daemon: project front write partially saved (%s)",
                       exc.error)
            saved = ", ".join(exc.saved) if exc.saved else "none"
            return 500, {
                "error": (
                    f"partial write: saved={saved}; failed={exc.failed}; "
                    "rollback also failed, so some changes may already be saved. "
                    "Reload the archive before retrying (the response also carries "
                    "saved, failed and current fields)."
                ),
                "partial": True,
                "saved": exc.saved,
                "failed": exc.failed,
                "current": exc.current,
                "detail": exc.error,
            }
        except FrontStorageError as exc:
            _log.warning("eventmem daemon: project front memory unreadable (%s)", exc)
            return 503, {"error": "front memory is not readable; refusing to overwrite"}
        except (ValueError, UnicodeError) as exc:
            return 400, {"error": f"ValueError: {exc}"}
        except (OSError, RuntimeError) as exc:
            _log.warning("eventmem daemon: project front write failed (%s)", exc)
            return 503, {"error": "front memory is not writable"}
        response: dict[str, Any] = {"ok": True, **result}
        if has_summary and summary != expected_summary:
            try:
                vector = _warm_project_summary(front, self.mem(), project)
            except Exception as exc:  # noqa: BLE001 - the file is already saved
                vector = {"state": "failed", "project": project,
                          "reason": "%s: %s" % (type(exc).__name__, exc)}
            if vector.get("state") == "failed":
                _log.warning("eventmem daemon: summary vector warm-up failed for %s (%s)",
                             project, vector.get("reason"))
            response["vector"] = vector
        else:
            response["vector"] = {"state": "skipped", "project": project,
                                  "reason": "summary unchanged"}
        return 200, response

    def mem_add(self, body: Any) -> tuple[int, dict[str, Any]]:
        if not isinstance(body, dict):
            return 400, {"error": "body must be a JSON object"}
        kind = str(body.get("kind") or "").strip()
        text = str(body.get("text") or "").strip()
        if not kind or not text:
            return 400, {"error": "kind and text are required"}
        ts = body.get("ts")
        if ts is not None:
            try:
                ts = float(ts)
            except (TypeError, ValueError):
                return 400, {"error": "ts must be a finite Unix timestamp"}
            if not math.isfinite(ts) or ts <= 1:
                return 400, {"error": "ts must be a finite Unix timestamp greater than 1"}
        mem = self.mem()
        art_id = None
        if body.get("artifact"):
            art_id = mem.add_artifact(str(body.get("artifact_kind") or "其他"),
                                      str(body["artifact"]))
        raw_cue = body.get("user_cue")
        user_cue = " ".join(raw_cue.split()) or None if isinstance(raw_cue, str) else None
        event_id = mem.add_event(
            kind, text, ts=ts,
            project=body.get("project") or None,
            session=body.get("session") or None,
            # 不传就是 NULL：跨机的写入必须自带 ``agent``，这里不替调用方猜身份。
            agent=body.get("agent") or None,
            art_id=art_id,
            art_path=str(body.get("path") or "").strip() or None,
            extra_projects=body.get("extra_projects") or None,
            reseat=ts is not None,
            **({"user_cue": user_cue} if user_cue is not None else {}),
        )
        return 200, {"ok": True, "id": event_id, "agent": body.get("agent") or None}

    def mem_add_link(self, body: Any) -> tuple[int, dict[str, Any]]:
        """Write a model-supplied edge after validating the data-plane payload."""
        if not isinstance(body, dict):
            return 400, {"error": "body must be a JSON object"}
        src, dst = body.get("src"), body.get("dst")
        if any(isinstance(value, bool) or not isinstance(value, int) or value <= 0
               for value in (src, dst)):
            return 400, {"error": "src and dst must be positive integer event ids"}
        from .settings import RELS
        rel = body.get("rel")
        if not isinstance(rel, str) or rel not in RELS:
            return 400, {"error": "invalid rel"}
        conf = body.get("conf", 1.0)
        if (isinstance(conf, bool) or not isinstance(conf, (int, float))
                or not math.isfinite(conf) or not 0 <= conf <= 1):
            return 400, {"error": "conf must be a finite number between 0 and 1"}
        mem = self.mem()
        if not mem.get_event(src):
            return 404, {"error": f"no event #{src}"}
        outcome = mem.add_link(src, dst, rel, float(conf), decided_by="llm_batch")
        return (200 if outcome.get("ok") else 400), outcome

    def mem_recall(self, body: Any) -> tuple[int, dict[str, Any]]:
        payload = body if isinstance(body, dict) else {}
        query = str(payload.get("query") or "").strip()
        if not query:
            return 400, {"error": "query is required"}
        mem = self.mem()
        session = str(payload.get("session") or "").strip()
        state = None
        state_lock = None
        if session:
            with self._mem_lock:
                locks = getattr(self, "_recall_state_locks", None)
                if locks is None:
                    locks = {}
                    self._recall_state_locks = locks
                if payload.get("reset"):
                    self._recall_states.pop(session, None)
                    locks.pop(session, None)
                state = self._recall_states.get(session)
                if state is None:
                    state = mem.new_recall_state()
                    self._recall_states[session] = state
                    locks[session] = threading.Lock()
                    while len(self._recall_states) > RECALL_STATES:
                        evicted, _ = self._recall_states.popitem(last=False)
                        locks.pop(evicted, None)
                else:
                    self._recall_states.move_to_end(session)
                state_lock = locks.setdefault(session, threading.Lock())
        budget = payload.get("budget_tokens")
        policy = self.settings.recall
        include_stale = payload.get("include_stale")
        if include_stale is None:
            include_stale = False
        elif not isinstance(include_stale, bool):
            return 400, {"error": "include_stale must be a boolean"}
        try:
            _, _, _, window_days = resolve_time_window(
                payload.get("after"), payload.get("before"),
                payload.get("around"), payload.get("window_days", 7.0))
        except ValueError as exc:
            return 400, {"error": str(exc)}
        qvec = mem.query_vector(query)
        import contextlib
        guard = state_lock if state_lock is not None else contextlib.nullcontext()
        with guard:
            try:
                block = mem.recall(query, state=state, qvec=qvec,
                                   budget_tokens=max(100, int(budget)) if budget is not None else None,
                                   policy=policy,
                                   after=payload.get("after"), before=payload.get("before"),
                                   around=payload.get("around"), window_days=window_days,
                                   include_stale=include_stale) or ""
            except ValueError as exc:
                return 400, {"error": str(exc)}
            # 项目候选与召回块分开回：宿主自己决定拼成一段还是两段（Hermes 是拼在块尾）。
            selected: list[str] = []
            hint = mem.project_hint(query, qvec=qvec, selected=selected, policy=policy, state=state) or ""
            bound = mem.session_project(session)
            project = bound or (selected[0] if selected else "")
            front = mem.front_project_context(project, suggested=not bound, policy=policy, state=state)
        return 200, {"block": block, "hint": hint, "count": _rendered_count(block),
                     "stateless": not bool(session), "project_context": front,
                     "context_project": project or "", "context_bound": bool(bound)}

    def mem_projects_rank(self, body: Any) -> tuple[int, dict[str, Any]]:
        """Rank active projects for *query*, capping ``limit`` to 1..10 (default 5)."""
        payload = body if isinstance(body, dict) else {}
        query = str(payload.get("query") or "").strip()
        if not query:
            return 400, {"error": "query is required"}
        raw_limit = payload.get("limit")
        if isinstance(raw_limit, bool) or raw_limit is None:
            limit = 5
        else:
            try:
                limit = int(raw_limit)
            except (TypeError, ValueError):
                limit = 5
        limit = max(1, min(limit, 10))
        rows = self.mem().rank_projects(query, limit=limit, policy=self.settings.recall)
        projects = [
            {
                "name": item["name"],
                "summary": item["summary"],
                "score": item["score"],
                "lexical": item["lexical"],
                "count": item["count"],
            }
            for item in rows
        ]
        return 200, {"projects": projects}

    def mem_session_project(self, body: Any) -> tuple[int, dict[str, Any]]:
        """会话的项目粘性：``{session}`` 读，``{session, project}`` 写。

        粘性本身是 adapter 的事（每次写事件时自己决定要不要带 project），但「哪个会话
        记在哪个项目」必须跟着数据库走：宿主进程重启后，同一会话的后半段才不会散到
        unfiled 里。Hermes 侧一直用同一张 ``session_project`` 表，这里只是把它开到
        数据面上，语义与 ``EventMem.session_project`` 一一对应。
        """
        payload = body if isinstance(body, dict) else {}
        session = str(payload.get("session") or "").strip()
        if not session:
            return 400, {"error": "session is required"}
        mem = self.mem()
        if "project" not in payload:
            return 200, {"session": session, "project": mem.session_project(session) or ""}
        raw = payload.get("project")
        name = "" if raw is None else str(raw).strip()
        if name.lower() in ("", "unfiled", "未归类"):
            name = ""
        if name and mem.store.get_project(name) is None:
            return 400, {"error": f"unknown project: {name!r}"}
        mem.set_session_project(session, name or None)
        return 200, {"ok": True, "session": session, "project": name}

    def mem_neighbors(self, body: Any) -> tuple[int, dict[str, Any]]:
        payload = body if isinstance(body, dict) else {}
        raw_id = payload.get("event_id")
        if raw_id is None:
            return 400, {"error": "event_id is required"}
        rels = payload.get("rels")
        if isinstance(rels, str):
            rels = [part for part in re.split(r"[,/\s]+", rels) if part]
        if not isinstance(rels, list) or not rels:
            rels = None
        event_id = int(raw_id)
        block = self.mem().neighbours(event_id, rels=rels,
                                      depth=int(payload.get("depth") or 1)) or ""
        return 200, {"event_id": event_id, "context": block, "found": bool(block.strip())}

    # -------------------------------------------------- graph (可视化 / 人工校正)
    # 图谱是**整表**读、**人工**写的另一条路径：召回都是 top-k，只有它要全库；
    # 人工修改是少数几条 UPDATE，但要顺带处理项目归属、跨项目标记和候选重选。
    # 所以它不经过工具层，和 ``/api/mem/events`` 一样是数据面的一部分。

    def mem_graph(self) -> tuple[int, dict[str, Any]]:
        graph = self.mem().store.graph_view()
        graph["projects"] = enrich_graph_projects(graph["projects"], self.settings.front_memory_root)
        return 200, graph

    def mem_graph_semantic(self, body: Any) -> tuple[int, dict[str, Any]]:
        payload = body if isinstance(body, dict) else {}
        query = str(payload.get("q") or "").strip()
        if not query:
            return 400, {"error": "q 不能为空"}
        if len(query) > MAX_GRAPH_TEXT:
            return 400, {"error": f"q 最多 {MAX_GRAPH_TEXT} 字"}
        try:
            top = int(payload.get("top") if payload.get("top") is not None else 16)
        except (TypeError, ValueError):
            top = 16
        top = max(1, min(top, 200))
        raw_min = payload.get("min_score")
        if raw_min is not None:
            if isinstance(raw_min, bool):
                return 400, {"error": "min_score 必须是有限数"}
            try:
                min_score = float(raw_min)
            except (TypeError, ValueError):
                return 400, {"error": "min_score 必须是有限数"}
            if not math.isfinite(min_score):
                return 400, {"error": "min_score 必须是有限数"}
        else:
            min_score = None
        mem = self.mem()
        if payload.get("mode") == "recall":
            from .recall import graph_hits
            hits = graph_hits(mem.store, mem.encoder(), query, policy=self.settings.recall, top=top)
            return 200, {"ok": True, "query": query, "top": top, "hits": hits}
        qvec = mem.query_vector(query)
        if qvec is None:
            return 503, {"error": "Embedding 编码器不可用（模型文件或运行时缺失）"}
        try:
            found = mem.store.semantic_hits(qvec, top=top, min_score=min_score)
        except ValueError as exc:
            return 503, {"error": str(exc)}
        return 200, {"ok": True, "query": query, "top": top, "dim": found["dim"],
                     "scanned": found["scanned"], "skipped": found["skipped"],
                     "hits": found["hits"]}

    @staticmethod
    def _graph_project_id(store: Store, name: Any) -> tuple[Optional[int], Optional[str]]:
        """``(project_id, error)``: 未归类 → ``(None, None)``; an unknown name is an error."""
        if name is None:
            return None, None
        name = str(name).strip()
        if not name or name.lower() == "unfiled" or name == "未归类":
            return None, None
        row = store.get_project(name)
        if row is None:
            return None, f"没有项目 {name!r}；先在图谱里建（proj_add）"
        return int(row["id"]), None

    def mem_graph_event(self, body: Any) -> tuple[int, dict[str, Any]]:
        """Edit one event's text / kind / project, then re-encode and re-mark its candidates."""
        payload = body if isinstance(body, dict) else {}
        try:
            raw_id = payload["id"]
            if isinstance(raw_id, bool):
                raise TypeError("bool is not a valid event id")
            event_id = int(raw_id)
        except (KeyError, TypeError, ValueError):
            return 400, {"error": "id 必须是事件编号"}
        text = payload.get("text")
        kind = payload.get("kind")
        has_project = "project" in payload
        has_user_cue = "user_cue" in payload
        user_cue_val = payload.get("user_cue")
        if has_user_cue and user_cue_val is not None:
            if not isinstance(user_cue_val, str):
                return 400, {"error": "user_cue 必须是字符串或 null"}
            if len(user_cue_val) > MAX_GRAPH_TEXT:
                return 400, {"error": f"user_cue 最多 {MAX_GRAPH_TEXT} 字"}
        if text is None and kind is None and not has_project and not has_user_cue:
            return 400, {"error": "text、kind、project、user_cue 至少要改一个"}
        if text is not None:
            if not isinstance(text, str) or not text.strip():
                return 400, {"error": "正文不能为空"}
            if len(text) > MAX_GRAPH_TEXT:
                return 400, {"error": f"正文最多 {MAX_GRAPH_TEXT} 字"}
        if kind is not None and kind not in KINDS:
            return 400, {"error": f"类型必须是 {'/'.join(KINDS)}"}

        mem = self.mem()
        store = mem.store
        event = store.get_event(event_id)
        if event is None:
            return 404, {"error": f"事件 #{event_id} 不存在"}
        pid, error = self._graph_project_id(store, payload.get("project")) if has_project else (None, None)
        if error:
            return 400, {"error": error}

        stamp = time.time()
        store.update_event(
            event_id,
            text=text,
            kind=kind,
            project_id=(pid if has_project else _KEEP),
            edited_ts=stamp,
            user_cue=(user_cue_val if has_user_cue else _KEEP),
        )
        updated = store.get_event(event_id) or event
        state, dim, note = self._reembed_event(mem, updated)
        changed_project = has_project and (updated.get("project") or "") != (event.get("project") or "")
        changed_kind = kind is not None and kind != event.get("kind")
        cross = store.refresh_cross([event_id]) if changed_project else 0
        reseat = store.mark_reseat([event_id]) if (changed_project or changed_kind) else 0.0
        return 200, {"ok": True, "id": event_id, "vector": state, "dim": int(dim), "note": note,
                     "cross": int(cross), "reseat": reseat or None}

    def _reembed_event(self, mem: EventMem, event: dict[str, Any]) -> tuple[str, int, str]:
        """Re-encode one event from its stored text/kind/project.

        Same payload as ``EventMem.add_event`` (``[项目] 类型 正文``) so an edited event keeps
        competing in the vector arm with the text a human just approved.  A missing encoder skips
        the vector only — the text edit always lands.
        """
        vec = mem.encode(mem._event_embed_text(event["kind"], event["text"], event.get("project"), user_cue=event.get("user_cue")))
        if not vec:
            # 正文已经改了，旧向量对应的是改前文本；继续留着会让旧语义阴魂不散。
            mem.store.update_vec(int(event["id"]), None)
            return "skipped", 0, "Embedding 编码器不可用（模型文件或运行时缺失）"
        mem.store.update_vec(int(event["id"]), vec)
        return "updated", len(vec) // 4, ""

    def mem_graph_events(self, body: Any) -> tuple[int, dict[str, Any]]:
        """Batch-edit ``project`` / ``kind`` on a lasso selection.

        A project is not a cosmetic label: it is part of the re-encoded vector payload
        (``[项目] 类型 正文``), it is a membership row in ``event_projects`` (that is what candidate
        selection reads) and it decides ``edges.cross``.  No edge is deleted: existing relations
        stay, only never-asked pairs can appear.
        """
        if not isinstance(body, dict):
            return 400, {"error": "要一个 JSON 对象"}
        raw = body.get("ids")
        if not isinstance(raw, list) or not raw:
            return 400, {"error": "ids 必须是非空数组"}
        ids: list[int] = []
        for value in raw:
            if isinstance(value, bool) or not isinstance(value, int):
                return 400, {"error": "ids 只能是事件编号"}
            if value not in ids:
                ids.append(value)
            if len(ids) > MAX_GRAPH_BATCH:
                return 400, {"error": f"一次最多改 {MAX_GRAPH_BATCH} 条"}
        has_project = "project" in body
        kind = body.get("kind")
        if kind is not None and kind not in KINDS:
            return 400, {"error": f"类型必须是 {'/'.join(KINDS)}"}
        if not has_project and kind is None:
            return 400, {"error": "project 或 kind 至少要改一个"}

        mem = self.mem()
        store = mem.store
        pid, error = self._graph_project_id(store, body.get("project")) if has_project else (None, None)
        if error:
            return 400, {"error": error}
        found = sorted(int(ev["id"]) for ev in store.get_events(ids))
        if not found:
            return 404, {"error": "这些事件都不存在"}
        missing = sorted(set(ids) - set(found))

        stamp = time.time()
        for event_id in found:
            store.update_event(event_id, kind=kind, project_id=(pid if has_project else _KEEP),
                               edited_ts=stamp)
        # 项目进了向量 payload，不重算等于检索还按旧项目走。
        vector = {"updated": 0, "skipped": 0, "note": ""}
        for event in store.get_events(found):
            state, _dim, note = self._reembed_event(mem, event)
            vector[state] = vector.get(state, 0) + 1
            if state == "skipped" and not vector["note"]:
                vector["note"] = note
        cross = store.refresh_cross(found)
        reseat = store.mark_reseat(found)
        return 200, {"ok": True, "updated": len(found), "missing": missing, "vector": vector,
                     "cross": int(cross), "reseat": reseat or None}

    @staticmethod
    def _parse_int_id(value: Any) -> int:
        if isinstance(value, bool) or value is None:
            raise ValueError("id must be an integer")
        if isinstance(value, float):
            if not math.isfinite(value) or not value.is_integer():
                raise ValueError("id must be an integer")
        return int(value)

    def mem_graph_edge(self, body: Any) -> tuple[int, dict[str, Any]]:
        """Create or re-point a human relation. ``old_rel`` present = replace it."""
        payload = body if isinstance(body, dict) else {}
        try:
            src, dst = self._parse_int_id(payload["src"]), self._parse_int_id(payload["dst"])
        except (KeyError, TypeError, ValueError):
            return 400, {"error": "src/dst 必须是事件编号"}
        rel = payload.get("rel")
        old_rel = payload.get("old_rel")
        if rel not in RELS:
            return 400, {"error": f"关系必须是 {'/'.join(RELS)}"}
        if old_rel is not None and old_rel not in RELS:
            return 400, {"error": "old_rel 不合法"}
        raw_conf = payload.get("conf")
        if raw_conf is not None:
            if isinstance(raw_conf, bool):
                return 400, {"error": "conf 必须是 0 到 1 之间的有限数"}
            try:
                conf = float(raw_conf)
            except (TypeError, ValueError):
                return 400, {"error": "conf 必须是 0 到 1 之间的有限数"}
            if not math.isfinite(conf) or not (0.0 <= conf <= 1.0):
                return 400, {"error": "conf 必须是 0 到 1 之间的有限数"}
        else:
            conf = 0.5
        self.mem().store.set_edge(src, dst, rel, conf, old_rel=old_rel)
        return 200, {"ok": True, "src": src, "dst": dst, "rel": rel}

    def mem_graph_edge_delete(self, body: Any) -> tuple[int, dict[str, Any]]:
        payload = body if isinstance(body, dict) else {}
        try:
            src, dst = self._parse_int_id(payload["src"]), self._parse_int_id(payload["dst"])
        except (KeyError, TypeError, ValueError):
            return 400, {"error": "src/dst 必须是事件编号"}
        rel = payload.get("rel")
        if rel not in RELS:
            return 400, {"error": f"关系必须是 {'/'.join(RELS)}"}
        removed = self.mem().store.delete_edge(src, dst, rel)
        return 200, {"ok": True, "deleted": 1 if removed else 0}

    def mem_graph_positions(self, body: Any) -> tuple[int, dict[str, Any]]:
        """摆过的位置存下来：刷新/重启后原子还在被拉到的位置。"""
        payload = body if isinstance(body, dict) else {}
        items = payload.get("positions")
        if not isinstance(items, list):
            return 400, {"error": "positions 必须是数组"}
        rows = []
        for item in items[:MAX_GRAPH_POSITIONS]:
            try:
                event_id = self._parse_int_id(item["id"])
                x, y, z = float(item["x"]), float(item["y"]), float(item["z"])
            except (KeyError, TypeError, ValueError):
                return 400, {"error": f"位置条目不合法：{item!r}"}
            if not all(map(math.isfinite, (x, y, z))):
                return 400, {"error": "坐标必须是有限数"}
            rows.append((event_id, x, y, z))
        saved = self.mem().store.save_atom_positions(rows)
        return 200, {"ok": True, "saved": saved}

    def mem_graph_positions_clear(self) -> tuple[int, dict[str, Any]]:
        return 200, {"ok": True, "cleared": self.mem().store.clear_atom_positions()}

    # ------------------------------------------------------------------ routing

    def route(self, method: str, parts: list[str],
              body: Any = None, *, authorized: bool = True) -> tuple[int, dict[str, Any]]:
        if not parts or parts[0] != "api":
            return 404, {"error": "not found"}
        tail = parts[1:]
        if not authorized and not (method == "GET" and tail == ["health"]):
            return 401, {"error": "missing or invalid API token"}

        if tail[:1] == ["mem"]:
            return self.data_plane(method, tail[1:], body)
        if tail[:1] == ["dream"]:
            return self.dream_route(method, tail[1:], body)

        if method == "POST" and tail == ["restart"]:
            with self._lifecycle_lock:
                if self._shutdown_requested.is_set():
                    return 409, {"error": "shutdown already in progress"}
                if not self._restart_enabled:
                    return 503, {"error": "restart is unavailable in this hosting mode"}
                if self._restart_requested.is_set():
                    return 409, {"error": "restart already in progress"}
                self._restart_requested.set()
            return 202, {"ok": True, "restarting": True, "instance_id": self.instance_id}
        if method == "POST" and tail == ["shutdown"]:
            with self._lifecycle_lock:
                if self._restart_requested.is_set():
                    return 409, {"error": "restart already in progress"}
                if self._shutdown_requested.is_set():
                    return 409, {"error": "shutdown already in progress"}
                self._shutdown_requested.set()
            return 200, {"ok": True, "stopping": True}
        if method == "GET" and tail == ["health"]:
            return 200, self.health(authorized=authorized)
        if method == "GET" and tail == ["status"]:
            return 200, self.status()
        if method == "GET" and tail == ["stats"]:
            return 200, self.stats()
        if method == "POST" and tail == ["notices", "clear"]:
            return self.clear_notices()
        if method == "POST" and tail == ["edges", "clear"]:
            rerun = bool(isinstance(body, dict) and body.get("rerun"))
            return self.clear_edges(rerun=rerun)
        if method == "GET" and tail == ["logs"]:
            return 200, {"logs": list(self.logs)}
        if method == "GET" and tail == ["config"]:
            return 200, self.config_view()
        if method == "GET" and tail == ["i18n"]:
            # One dictionary for both UIs (the desktop plugin and the page served here), keyed
            # by the Chinese source string, so neither has to carry a translation table.
            ui_lang = str(getattr(self.settings, "ui_language", "") or "").strip()
            prompt_lang = str(getattr(self.settings, "language", "") or "").strip()
            if ui_lang.lower() == "auto":
                ui_lang = ""
            if prompt_lang.lower() == "auto":
                prompt_lang = ""
            effective_ui = ui_lang or prompt_lang or "zh"
            effective_prompt = prompt_lang or i18n.language()
            return 200, {
                "lang": effective_ui,
                "ui_language": effective_ui,
                "prompt_language": effective_prompt,
                "map": ui_strings.strings_for(effective_ui),
            }
        if method == "POST" and tail == ["config"]:
            return self.save_config(body)
        if method == 'POST' and tail == ['recalibrate', 'preview']:
            return self.recalibrate(body, apply_changes=False)
        if method == 'POST' and tail == ['recalibrate', 'apply']:
            return self.recalibrate(body, apply_changes=True)
        if method == 'POST' and tail == ['backfill', 'preview']:
            return self.backfill_preview(body)
        if method == 'POST' and tail == ['backfill', 'start']:
            return self.backfill_start(body)
        if method == "GET" and tail == ["backends"]:
            return 200, {"backends": [self.backend_status(p) for p in self.packs()]}
        if method == "GET" and tail == ["runs"]:
            return 200, {"runs": list(self._runs)}
        if method == "GET" and tail == ["packs"]:
            return 200, self.packs_view()
        if method == "POST" and tail == ["packs"]:
            return self.create_pack(body)
        if method == "GET" and tail == ["models"]:
            return 200, self.models_view()
        if method == "GET" and tail == ["job"]:
            return 200, self.job_view()
        if method == "POST" and tail == ["install"]:
            return self.start_install(body)
        if method == "POST" and tail == ["embed", "reembed"]:
            return self.start_reembed()
        if method == "POST" and tail == ["run-once"]:
            result = self.run_pass()
            return (409 if result.get("skipped") == "busy" else 200), result
        if method == "POST" and tail == ["stop"]:
            # Graceful: the pair in flight finishes, the cursor stays put.  The schedule is
            # untouched, so the next tick starts a pass again — use /api/pause for that.
            running = self._pass_lock.locked()
            self._abort.set()
            return 200, {"ok": True, "stopping": running}
        if method == "POST" and tail == ["pause"]:
            # The operator switch: pause stops the running pass *and* every future one until
            # resume, whatever the schedule says.  Omitted body = pause.
            want = body.get("paused") if isinstance(body, dict) else None
            paused = self.set_paused(True if want is None else bool(want))
            return 200, {"ok": True, "paused": paused, "schedule": self._schedule_view()}
        if method == "POST" and tail == ["switch"]:
            # Queue a follow-up pass. The current pass keeps its backend snapshot and
            # finishes normally; the next pass probes the new chain immediately.
            # The cooldown reset records the operator's explicit backend change.
            running = self._pass_lock.locked()
            self._down.clear()
            self._forced_run.set()
            self._event_wake.set()
            self._wake.set()
            if self._paused:
                self.set_paused(False)   # applying a switch resumes scheduled work
            return 200, {"ok": True, "queued": True, "running": running}
        if len(tail) == 3 and tail[0] == "packs" and method == "POST":
            name, action = tail[1], tail[2]
            if action == "config":
                return self.save_pack(name, body)
            if action == "delete":
                return self.delete_pack(name, body)
        if len(tail) == 3 and tail[0] == "backends" and method == "POST":
            name, action = tail[1], tail[2]
            if action == "probe":
                return self.probe(name)
            if action == "start":
                return self.start_backend(name)
            if action == "stop":
                return self.stop_backend(name)
        return 404, {"error": "not found"}


def _probe_of(pack: Pack):
    """A zero-argument liveness check for ``runtime.start``; ``None`` before it listens."""
    def check() -> bool:
        provider = from_pack(pack)
        return bool(provider and provider.probe())
    return check


# --------------------------------------------------------------------------- http

class _DrainServer(ThreadingHTTPServer):
    # server_close joins all request threads, so no database writes are abandoned at restart.
    daemon_threads = False
    block_on_close = True


class _PayloadTooLarge(Exception):
    """Raised when an HTTP request body exceeds ``_MAX_BODY_BYTES``."""


class _InvalidContentLength(Exception):
    """Raised when ``Content-Length`` is missing digits or negative."""


class _Handler(BaseHTTPRequestHandler):
    server_version = "eventmem-daemon/1"
    # Do not let an abandoned connection block server_close while draining HTTP.
    timeout = 30.0
    daemon: Daemon  # set by make_server

    def log_message(self, fmt: str, *args: Any) -> None:  # noqa: A003
        _log.debug("http: " + fmt, *args)

    def do_GET(self) -> None:  # noqa: N802
        self._dispatch("GET")

    def do_POST(self) -> None:  # noqa: N802
        self._dispatch("POST")

    def _send(self, status: int, raw: bytes, ctype: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(raw)

    def _send_json(self, status: int, body: Any) -> None:
        raw = json.dumps(body, ensure_ascii=False, default=str).encode("utf-8")
        self._send(status, raw, "application/json; charset=utf-8")

    _MAX_BODY_BYTES = 16 * 1024 * 1024
    _MAX_DRAIN_BYTES = 65536

    def _read_body(self) -> Any:
        raw_len = self.headers.get("Content-Length")
        if raw_len is None or str(raw_len).strip() == "":
            length = 0
        else:
            try:
                length = int(str(raw_len).strip())
            except ValueError as exc:
                self.close_connection = True
                raise _InvalidContentLength("invalid Content-Length") from exc
            if length < 0:
                self.close_connection = True
                raise _InvalidContentLength("invalid Content-Length")
        if length == 0:
            return None
        if length > self._MAX_BODY_BYTES:
            self.close_connection = True
            raise _PayloadTooLarge("request body too large")
        raw = self.rfile.read(length)
        if not raw.strip():
            return None
        return json.loads(raw.decode("utf-8"))

    def _drain_body(self) -> None:
        """Read and drop the request body before answering a request early.

        Windows resets a socket closed with unread data in its receive buffer, so a 401 or
        403 sent before the body was read reaches the client as a connection abort instead
        of a status line. Reading it first keeps the answer readable on both platforms.
        """
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return
        if length > self._MAX_DRAIN_BYTES:
            self.close_connection = True
            return
        if length > 0:
            try:
                self.rfile.read(length)
            except OSError:
                pass

    def _authorized(self) -> bool:
        """Constant-time bearer check; an unset token keeps loopback-only behaviour."""
        token = self.daemon.api_token
        if not token:
            return True
        header = str(self.headers.get("Authorization") or "")
        return hmac.compare_digest(header.encode("utf-8", "surrogatepass"),
                                   ("Bearer " + token).encode("utf-8", "surrogatepass"))

    @staticmethod
    def _host_is_loopback(hostname: str) -> bool:
        host = str(hostname or "").strip().lower().rstrip(".")
        if not host:
            return False
        if host == "localhost":
            return True
        try:
            addr = ipaddress.ip_address(host)
        except ValueError:
            return False
        if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
            addr = addr.ipv4_mapped
        return addr.is_loopback

    def _is_loopback_bind(self) -> bool:
        addr = self.server.server_address[0] if self.server and self.server.server_address else ""
        return self._host_is_loopback(str(addr))

    @classmethod
    def _is_loopback_host(cls, host_header: str) -> bool:
        raw = str(host_header or "").strip()
        if not raw:
            return False
        try:
            parsed = urlsplit(f"http://{raw}")
        except ValueError:
            return False
        if (parsed.username is not None or parsed.password is not None
                or parsed.path != "" or parsed.query != "" or parsed.fragment != ""):
            return False
        return cls._host_is_loopback(parsed.hostname or "")

    def _same_origin(self) -> bool:
        """Reject a browser POST from another site (CSRF), while allowing non-browser clients.

        The console and the Hermes/DSH proxies talk server-to-server and send no Origin; a
        local browser page sends its own origin; a malicious site sends a different one.
        """
        origin = self.headers.get("Origin")
        if not origin:
            return True
        try:
            parsed = urlsplit(origin)
        except ValueError:
            return False
        host = str(self.headers.get("Host") or "").strip().lower()
        if self._is_loopback_bind() and not self._is_loopback_host(host) and not self._authorized():
            return False
        return parsed.scheme in ("http", "https") and parsed.netloc.lower() == host

    def _dispatch(self, method: str) -> None:
        if self._is_loopback_bind() and not self.daemon.api_token:
            host = str(self.headers.get("Host") or "").strip()
            if host and not self._is_loopback_host(host):
                try:
                    length = int(self.headers.get("Content-Length") or 0)
                except ValueError:
                    length = 0
                if 0 < length <= 65536:
                    try:
                        self.rfile.read(length)
                    except OSError:
                        pass
                return self._send_json(403, {"error": "forbidden Host header"})
        split_url = urlsplit(self.path)
        path = split_url.path
        parts = [unquote(part) for part in path.split("/") if part]
        is_api = parts[:1] == ["api"]
        if method == "GET" and not is_api:
            return self._serve_static(path)
        if not is_api:
            self._drain_body()
            return self._send_json(404, {"error": "not found"})

        is_restart = method == "POST" and parts == ["api", "restart"]
        is_shutdown = method == "POST" and parts == ["api", "shutdown"]
        # A browser on another site must not be able to drive a loopback service through a
        # simple cross-origin form POST. Applies to every API write, not only restart.
        if method == "POST" and not self._same_origin():
            self._drain_body()
            return self._send_json(403, {"error": "cross-origin request forbidden"})
        authorized = self._authorized()
        # Health is the only unauthenticated route, and an unauthenticated caller gets the
        # identity fields only (no db path, pid, or pack names).
        is_health = method == "GET" and parts == ["api", "health"]
        if is_api and not is_health and not authorized:
            self._drain_body()
            return self._send_json(401, {"error": "missing or invalid API token"})
        try:
            if method in ("POST", "PUT"):
                body = self._read_body()
            else:
                query = parse_qs(split_url.query)
                body = {key: values[-1] for key, values in query.items() if values} if query else None
        except _InvalidContentLength as exc:
            return self._send_json(400, {"error": str(exc)})
        except _PayloadTooLarge as exc:
            return self._send_json(413, {"error": str(exc)})
        except (ValueError, UnicodeDecodeError):
            return self._send_json(400, {"error": "请求体不是合法 JSON"})

        reason = self.daemon._begin_request(lifecycle_request=is_restart or is_shutdown)
        if reason:
            return self._send_json(503, {"error": reason})
        status = 500
        try:
            try:
                status, payload = self.daemon.route(method, parts, body, authorized=authorized)
            except Exception as exc:  # noqa: BLE001 - never leak a traceback to the client
                payload = {"error": f"{type(exc).__name__}: {exc}"}
            self._send_json(status, payload)
        finally:
            self.daemon._end_request(200 <= status < 500 and status != 404)
            # The response is sent before waking the process loop; server_close then joins
            # the handler threads, so no reply or in-flight work is abandoned on exit.
            if (is_restart and status == 202) or (is_shutdown and status == 200):
                self.daemon._signal_exit()

    def _serve_static(self, path: str) -> None:
        """``/`` and ``/ui/…`` out of :data:`UI_DIR`; nothing else is reachable."""
        decoded = unquote(path)
        if "\x00" in decoded or "\\" in decoded:
            return self._send_json(404, {"error": "not found"})
        rel = "index.html" if decoded in ("", "/") else decoded.lstrip("/")
        if rel.startswith("ui/"):
            rel = rel[3:]
        if not rel or ".." in Path(rel).parts:
            return self._send_json(404, {"error": "not found"})
        root = UI_DIR.resolve()
        target = (root / rel).resolve()
        if root not in target.parents or not target.is_file():
            return self._send_json(404, {"error": "no such file",
                                         "hint": f"GUI 文件应在 {root}"})
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        self._send(200, target.read_bytes(), ctype)


def make_server(daemon: Daemon, host: str = "127.0.0.1", port: int = API_PORT):
    handler = type("BoundHandler", (_Handler,), {"daemon": daemon})
    server = _DrainServer((host, int(port)), handler)
    return server


# --------------------------------------------------------------------------- process

class _NoGuard:
    """No supported file lock is available; distinct from ``None`` (lock held)."""

    def __repr__(self) -> str:  # pragma: no cover - debugging aid
        return "NO_GUARD"


NO_GUARD = _NoGuard()


def acquire_lock(path: str):
    """Return an open locked fd, ``None`` if held, or ``NO_GUARD`` if unsupported.

    Both flock and the Windows byte-range lock are released when the fd closes or
    the process exits; the PID in the file is informational, never the lock itself.
    """
    try:
        import fcntl
    except ImportError:  # Windows
        fcntl = None
    try:
        import msvcrt
    except ImportError:  # POSIX
        msvcrt = None
    if fcntl is None and msvcrt is None:
        _log.warning("eventmem daemon: no supported file locking; single-instance guard disabled")
        return NO_GUARD

    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    fd = os.open(path, os.O_CREAT | os.O_RDWR, 0o644)
    try:
        if fcntl is not None:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        else:
            # Lock byte zero, which must exist before attempting the Windows lock.
            if os.fstat(fd).st_size == 0:
                os.write(fd, b"\0")
            os.lseek(fd, 0, os.SEEK_SET)
            msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
    except OSError:
        os.close(fd)
        return None
    try:
        pid = str(os.getpid()).encode()
        os.lseek(fd, 0, os.SEEK_SET)
        if fcntl is not None:
            os.ftruncate(fd, 0)
        os.write(fd, pid)
        if fcntl is None:
            # Keep the locked first byte present throughout the Windows rewrite.
            os.ftruncate(fd, len(pid))
    except BaseException:
        os.close(fd)
        raise
    return fd


class _RingHandler(logging.Handler):
    """Keeps the last N log records for ``GET /api/logs`` (the GUI's log pane)."""

    def __init__(self, sink: collections.deque):
        super().__init__()
        self.sink = sink

    def emit(self, record: logging.LogRecord) -> None:
        try:
            self.sink.append({"ts": record.created, "level": record.levelname,
                              "name": record.name, "message": record.getMessage()})
        except Exception:  # noqa: BLE001 - logging must never raise
            pass


def serve(daemon: Daemon, *, host: str = "127.0.0.1", port: int = API_PORT,
          poll: Optional[float] = None) -> None:
    server = make_server(daemon, host, port)
    daemon._wakeup_listener = WakeupListener(daemon.settings.db_path, daemon._on_event_wakeup)
    if not daemon._wakeup_listener.start():
        _log.warning("eventmem daemon: event wakeup socket unavailable; timer fallback remains active")
    thread = threading.Thread(target=server.serve_forever, name="eventmem-api", daemon=True)
    thread.start()
    idle_thread = None
    if daemon.idle_timeout > 0:
        idle_thread = threading.Thread(target=daemon._watch_idle, name="eventmem-idle", daemon=True)
        idle_thread.start()
    _log.info("eventmem daemon: api on http://%s:%s  (GUI at /, auth=%s)",
              host, server.server_address[1], "token" if daemon.api_token else "none")
    try:
        daemon.loop(poll=poll)
    finally:
        daemon._signal_exit()
        if idle_thread is not None:
            idle_thread.join()
        server.shutdown()
        server.server_close()  # drain all HTTP requests before closing their shared resources
        for background in (daemon._job_thread, daemon._backfill_thread, daemon._dream_thread):
            if background is not None:
                background.join(timeout=10.0)
                if background.is_alive():
                    logging.getLogger("eventmem.daemon").warning(
                        "background thread %s did not finish within 10s during shutdown",
                        background.name,
                    )
        if daemon._wakeup_listener is not None:
            daemon._wakeup_listener.close()
        try:
            runtime.stop_children()
        finally:
            daemon.close_mem()


def _idle_seconds(value: str) -> int:
    try:
        seconds = int(value)
    except ValueError:
        seconds = -1
    if seconds < 0:
        raise argparse.ArgumentTypeError("idle timeout must be a non-negative integer in seconds")
    return seconds


def _stop_own_user_unit() -> None:
    """Honor intentional shutdown under Restart=always without changing startup config."""
    if sys.platform != "linux" or not os.environ.get("INVOCATION_ID"):
        return
    try:
        groups = Path("/proc/self/cgroup").read_text(encoding="utf-8").splitlines()
        for group in groups:
            parts = group.split(":", 2)[-1].split("/")
            unit = parts[-1]
            if (unit in {"eventmem-daemon.service", "eventmem-worker.service"}
                    and f"user@{os.getuid()}.service" in parts):
                subprocess.run(["systemctl", "--user", "--no-block", "stop", unit],
                               check=True, timeout=5)
                return
    except (OSError, subprocess.SubprocessError) as exc:
        _log.warning("eventmem daemon: could not notify its user service manager (%s)", exc)


def _env_port(raw: Optional[str], default: int) -> int:
    text = (raw or "").strip()
    if not text:
        return default
    try:
        port = int(text)
    except ValueError as exc:
        raise ValueError(f"EVENTMEM_DAEMON_PORT must be an integer, got {raw!r}") from exc
    if not (1 <= port <= 65535):
        raise ValueError(f"EVENTMEM_DAEMON_PORT must be in 1..65535, got {port}")
    return port


def main(argv: Optional[list[str]] = None, *, settings: Optional[CoreSettings] = None,
         settings_store: Optional[Any] = None) -> int:
    parser = argparse.ArgumentParser(description="eventmem daemon (passes + backend supervision)")
    parser.add_argument("--root", default=default_root(), help="directory for settings, models and backends")
    parser.add_argument("--db", default=settings.db_path if settings and settings.db_path
                        else os.environ.get("EVENTMEM_DB", ""))
    parser.add_argument("--host", default=os.environ.get("EVENTMEM_DAEMON_HOST", "127.0.0.1"))
    env_port_default: int = API_PORT
    env_port_error: Optional[str] = None
    try:
        env_port_default = _env_port(os.environ.get("EVENTMEM_DAEMON_PORT"), API_PORT)
    except ValueError as exc:
        env_port_error = str(exc)
    parser.add_argument("--port", type=int, default=env_port_default)
    parser.add_argument("--poll", type=float, default=None)
    parser.add_argument("--idle-timeout", type=_idle_seconds,
                        default=os.environ.get("EVENTMEM_IDLE_TIMEOUT") or "0",
                        help="seconds of inactivity before exit (0: stay running; default)")
    parser.add_argument("--token", default=os.environ.get("EVENTMEM_DAEMON_TOKEN", ""),
                        help="require Bearer auth on every API route except /api/health")
    parser.add_argument("--token-file", default=os.environ.get("EVENTMEM_DAEMON_TOKEN_FILE", ""),
                        help="read the API token from this file (preferred over --token)")
    parser.add_argument("--once", action="store_true", help="跑一轮就退出（调试用）")
    parser.add_argument("--print-settings", action="store_true")
    args = parser.parse_args(argv)
    if env_port_error and "--port" not in (argv if argv is not None else sys.argv[1:]):
        parser.error(env_port_error)

    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    if settings is None:
        settings_store = SettingsFile(args.root, db=args.db)
        st = settings_store.load()
    else:
        st = settings

    token = str(args.token or "").strip()
    if args.token_file:
        try:
            token = read_token_file(args.token_file)
        except OSError as exc:
            parser.error(f"cannot read --token-file {args.token_file}: {exc}")
    # Binding off loopback without a token would expose event edits and backend control to
    # the network. Refuse instead of printing a warning nobody reads.
    if not is_loopback_host(args.host) and not token:
        parser.error("binding a non-loopback address requires --token or --token-file")

    if args.db:
        st = replace(st, db_path=os.path.expanduser(args.db))
    if args.print_settings:
        print(json.dumps({"db": st.db_path, "decision": st.decision.__dict__},
                         ensure_ascii=False, sort_keys=True, default=str))
        return 0
    if not st.db_path:
        parser.error("--db is required (db_path is empty and $EVENTMEM_DB is unset)")

    daemon = Daemon(st, settings_store=settings_store, api_token=token, idle_timeout=args.idle_timeout)
    if args.once:
        print(json.dumps(daemon.run_pass(), ensure_ascii=False, default=str))
        return 0

    lock = acquire_lock(st.db_path + ".daemon.lock")
    if lock is None:
        _log.error("eventmem daemon: another daemon already owns %s", st.db_path)
        return 1
    _log.info("eventmem daemon: db=%s packs=%s", st.db_path, daemon.packs_root)
    # orig_argv preserves -I, -m and interpreter options that sys.argv drops. Embedded
    # interpreters cannot reliably reconstruct an entry point and must not offer restart.
    original = getattr(sys, "orig_argv", None)
    daemon._restart_enabled = bool(original and len(original) > 1 and sys.executable)
    try:
        serve(daemon, host=args.host, port=args.port,
              poll=st.edges.poll_seconds if args.poll is None else args.poll)
    finally:
        if lock is not NO_GUARD:
            os.close(lock)
    if daemon._restart_requested.is_set():
        try:
            argv = [sys.executable, *original[1:]]
            # Windows CRT spawnv does not quote argv elements itself.
            if os.name == "nt":
                argv = [subprocess.list2cmdline([arg]) for arg in argv]
            os.execv(sys.executable, argv)
        except OSError:
            _log.exception("eventmem daemon: restart failed after shutdown")
            return 1
    if daemon._shutdown_requested.is_set():
        _stop_own_user_unit()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
