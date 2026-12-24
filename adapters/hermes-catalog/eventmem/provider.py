"""eventmem / Hermes — the ``MemoryProvider`` surface.

This is the host contract: lifecycle hooks, the recall injection, the turn-end
extraction and the tool surface.  Every one of them is a thin shell around
:class:`eventmem_core.EventMem`; the memory logic lives there and is shared with any
other adapter.

The provider is created per agent (one profile per instance, per the multiplex
contract), so it binds its home, settings and core in ``initialize()`` and never keeps
profile state at module level.
"""

from __future__ import annotations

import http.client
import ipaddress
import json
import logging
import os
import re
import socket
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.request
from dataclasses import replace
from pathlib import Path
from typing import Any, Callable, Optional
from urllib.parse import urljoin, urlsplit, urlunsplit

from agent.memory_provider import MemoryProvider, RecallStatus

from .eventmem_core import EventMem, UNFILED
from .eventmem_core.front_memory import FrontMemory
from .eventmem_core.i18n import tr
from .eventmem_core.settings import CoreSettings, RecallPolicy

from . import settings as S
from . import tools
from .extract import ExtractError, extract_events, squash
from .host import spawn_context_thread

logger = logging.getLogger(__name__)

__all__ = ["EventMemProvider"]

PROVIDER_NAME = "eventmem"
_IDLE_TIMEOUT_SECONDS = 600
_KEEPALIVE_INTERVAL_SECONDS = 210.0
_STARTUP_TIMEOUT_SECONDS = 6.0
_STARTUP_POLL_INTERVAL_SECONDS = 0.15
_UNSAFE_WIN_CHARS = re.compile(r'[&|<>^%!"\r\n\0]')
_UNSAFE_POSIX_CHARS = re.compile(r'[\r\n\0]')

#: 写进 ``events.agent`` 的宿主标签，也用作会话 id 的前缀。共用一个库时，这是「这条是谁记的」
#: 的第一手答案：dsh 那边用 ``dsh``，两边会话 id 也不会撞在一起（宿主自己的 session id 是
#: ``20261111_235957_fb7a8c`` 这种形式，不会和前缀冲突）。
AGENT = "hermes"


def _host_hermes_home() -> str:
    """The active Hermes profile, then the env fallback for non-Hermes workers."""
    try:
        from hermes_constants import get_hermes_home
    except ImportError:
        return os.environ.get("HERMES_HOME", "").strip()
    try:
        value = str(get_hermes_home() or "").strip()
    except Exception:  # noqa: BLE001 - a host getter failure must not break the worker
        value = ""
    return value or os.environ.get("HERMES_HOME", "").strip()


def _origin(url: str) -> tuple[str, str, int] | None:
    """Return ``(scheme, host, effective_port)``; ``None`` for an unparsable URL."""
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return None
    scheme = parts.scheme.lower()
    host = (parts.hostname or "").lower()
    if port is None:
        port = {"http": 80, "https": 443}.get(scheme, -1)
    return scheme, host, port


class _SameOriginRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Refuse to carry an authenticated request across scheme, host, or port."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urljoin(req.full_url, newurl)
        source_origin = _origin(req.full_url)
        target_origin = _origin(target)
        if source_origin is None or target_origin is None or source_origin != target_origin:
            return None
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open_health_request(req: urllib.request.Request, timeout: float):
    opener = urllib.request.build_opener(_SameOriginRedirectHandler())
    return opener.open(req, timeout=timeout)


class _StartupFlight:
    """In-process single-flight gate for serialized local daemon startup."""

    def __init__(self) -> None:
        self.done = threading.Event()
        self.connected = False


_STARTUP_LOCK = threading.Lock()
_INFLIGHT_STARTUPS: dict[tuple[str, str, int], _StartupFlight] = {}


def _is_loopback_host(host: str) -> bool:
    value = str(host or "").strip().strip("[]")
    if not value:
        return False
    if value.lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(value).is_loopback
    except ValueError:
        return False


_TRUE_VALUES = frozenset({"1", "true", "yes", "on"})


def _local_launch_disabled() -> bool:
    """Whether this host must never start a daemon itself.

    ``EVENTMEM_DAEMON_URL`` may point at an SSH-forwarded loopback port (the usual remote
    setup). Such a URL is indistinguishable from a local daemon, so a host that owns the
    tunnel sets ``EVENTMEM_NO_LOCAL_LAUNCH=1``; otherwise a launch would race the tunnel
    for the same port and could serve a different database there.
    """
    return os.environ.get("EVENTMEM_NO_LOCAL_LAUNCH", "").strip().lower() in _TRUE_VALUES


def _bind_host(host: str) -> str:
    """Bind address to hand the daemon for a loopback URL host ('' = cannot be bound).

    The daemon listens on a plain IPv4 socket, so ``localhost`` becomes the numeric
    ``127.0.0.1`` instead of leaving the family to resolver order. ``::1`` has no IPv4
    equivalent: on-demand launch is skipped there, while an already-running daemon is
    still used as-is.
    """
    value = str(host or "").strip().strip("[]").lower()
    if value == "localhost":
        return "127.0.0.1"
    if value == "::1":
        return ""
    return value


def _daemon_token() -> str:
    from agent.secret_scope import get_secret
    raw = get_secret("EVENTMEM_DAEMON_TOKEN")
    return raw.strip() if isinstance(raw, str) else ""


def _daemon_endpoint() -> Optional[tuple[str, str, int, dict[str, str]]]:
    """Return ``(health_url, host, port, headers)`` for a local loopback daemon, else None."""
    raw_url = os.environ.get("EVENTMEM_DAEMON_URL", "").strip()
    if raw_url:
        try:
            parsed = urlsplit(raw_url)
        except ValueError:
            return None
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return None
        if parsed.username is not None or parsed.password is not None or parsed.query or parsed.fragment:
            return None
        host = parsed.hostname.strip("[]")
        if not _is_loopback_host(host):
            return None
        try:
            port = parsed.port or (443 if parsed.scheme == "https" else 80)
        except ValueError:
            return None
        if not (1 <= port <= 65535):
            return None
        base = urlunsplit((parsed.scheme, parsed.netloc, parsed.path.rstrip("/"), "", "")).rstrip("/")
        health_url = f"{base}/api/health"
    else:
        raw_host = os.environ.get("EVENTMEM_DAEMON_HOST", "").strip() or "127.0.0.1"
        host = raw_host.strip("[]")
        if not _is_loopback_host(host):
            return None
        raw_port = os.environ.get("EVENTMEM_DAEMON_PORT", "").strip()
        if raw_port:
            if not raw_port.isascii() or not raw_port.isdecimal():
                return None
            port = int(raw_port)
        else:
            port = 9123
        if not (1 <= port <= 65535):
            return None
        netloc_host = f"[{host}]" if ":" in host else host
        health_url = f"http://{netloc_host}:{port}/api/health"

    headers = {"Accept": "application/json", "User-Agent": "eventmem-hermes/1"}
    try:
        token = _daemon_token()
    except Exception as exc:  # noqa: BLE001 - fail closed on secret-scope errors
        logger.debug("eventmem: daemon secret scope unavailable (%s)", type(exc).__name__)
        return None
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return health_url, host, port, headers


def _resolve_eventmem_root(explicit_home: Optional[Path] = None,
                           *, os_name: Optional[str] = None) -> Optional[Path]:
    """Resolve ``EVENTMEM_ROOT``, ``<hermes_home>/eventmem``, or platform ``~/.hermes/eventmem``."""
    explicit_root = os.environ.get("EVENTMEM_ROOT", "").strip()
    if explicit_root:
        if _UNSAFE_POSIX_CHARS.search(explicit_root):
            return None
        return Path(explicit_root).expanduser().resolve()

    if explicit_home is not None:
        return Path(explicit_home).expanduser().resolve() / "eventmem"

    env_hermes = _host_hermes_home()
    if env_hermes:
        if _UNSAFE_POSIX_CHARS.search(env_hermes):
            return None
        return Path(env_hermes).expanduser().resolve() / "eventmem"

    target_os = os_name or os.name
    if target_os == "nt":
        home = (os.environ.get("USERPROFILE", "").strip()
                or os.environ.get("HOME", "").strip()
                or str(Path.home()))
    else:
        home = os.environ.get("HOME", "").strip() or str(Path.home())
    if not home or _UNSAFE_POSIX_CHARS.search(home):
        return None
    return Path(home).expanduser().resolve() / ".hermes" / "eventmem"


def _resolve_comspec(target_os: str) -> str:
    candidates: list[str] = []
    raw_comspec = (os.environ.get("ComSpec") or os.environ.get("COMSPEC") or "").strip()
    if raw_comspec:
        candidates.append(raw_comspec)
    sys_root = (os.environ.get("SystemRoot") or os.environ.get("WINDIR") or r"C:\Windows").strip()
    if sys_root:
        candidates.append(sys_root.rstrip("\\/") + r"\System32\cmd.exe")

    for candidate in candidates:
        if _UNSAFE_WIN_CHARS.search(candidate):
            continue
        if not re.match(r"^(?:[A-Za-z]:[\\/]|\\\\)", candidate):
            continue
        if not re.search(r"[\\/]cmd\.exe$", candidate, re.IGNORECASE):
            continue
        if target_os == os.name and not os.path.isfile(candidate):
            continue
        return candidate
    return ""


def _resolve_launcher_command(root: Path, host: str, port: int,
                              *, os_name: Optional[str] = None) -> Optional[list[str]]:
    """Resolve an explicit safe launcher command without PATH fallback or shell syntax."""
    if not root.is_absolute():
        return None
    target_os = os_name or os.name
    bind_host = _bind_host(host)
    if not bind_host:
        return None
    daemon_args = ["--host", bind_host, "--port", str(port), "--idle-timeout", str(_IDLE_TIMEOUT_SECONDS)]

    if target_os == "nt":
        cmd_path = root / "daemon.cmd"
        cmd_str = str(cmd_path)
        if _UNSAFE_WIN_CHARS.search(cmd_str) or not cmd_path.is_file():
            return None
        comspec = _resolve_comspec(target_os)
        if not comspec:
            return None
        return [comspec, "/d", "/c", cmd_str, *daemon_args]

    sh_path = root / "daemon.sh"
    if not _UNSAFE_POSIX_CHARS.search(str(sh_path)) and sh_path.is_file():
        return [str(sh_path), *daemon_args]

    bin_path = root / "venv" / "bin" / "eventmem-daemon"
    if not _UNSAFE_POSIX_CHARS.search(str(bin_path)) and bin_path.is_file():
        return [str(bin_path), *daemon_args]

    return None


def _probe_health(health_url: str, *, headers: Optional[dict[str, str]] = None,
                  timeout: float = 2.5) -> tuple[str, Optional[dict[str, Any]]]:
    """Probe ``/api/health`` and classify the result: ok, unavailable, http, or identity."""
    req = urllib.request.Request(health_url, headers=headers or {}, method="GET")
    try:
        with _open_health_request(req, timeout) as resp:
            raw = resp.read().decode("utf-8")
    except urllib.error.HTTPError:
        return "http", None
    except urllib.error.URLError as exc:
        reason = exc.reason
        if isinstance(reason, OSError) and not isinstance(reason, ssl.SSLError):
            return "unavailable", None
        return "identity", None
    except (TimeoutError, socket.timeout):
        return "unavailable", None
    except OSError as exc:
        if isinstance(exc, ssl.SSLError):
            return "identity", None
        return "unavailable", None
    except (http.client.HTTPException, UnicodeDecodeError):
        return "identity", None

    try:
        data = json.loads(raw)
    except ValueError:
        return "identity", None
    if not isinstance(data, dict):
        return "identity", None
    if data.get("status") != "ok":
        return "identity", None
    if data.get("service") != "eventmem-daemon":
        return "identity", None
    if data.get("api") != 1:
        return "identity", None
    schema = data.get("schema")
    if type(schema) is not int or schema < 1:
        return "identity", None
    return "ok", data


def _spawn_detached(command: list[str], cwd: Path, env: dict[str, str],
                    *, os_name: Optional[str] = None) -> subprocess.Popen:
    target_os = os_name or os.name
    kwargs: dict[str, Any] = {
        "cwd": str(cwd),
        "env": env,
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "close_fds": True,
        "shell": False,
    }
    if target_os == "nt":
        kwargs["creationflags"] = (
            getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
            | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        )
        startupinfo_cls = getattr(subprocess, "STARTUPINFO", None)
        if startupinfo_cls is not None:
            si = startupinfo_cls()
            si.dwFlags |= getattr(subprocess, "STARTF_USESHOWWINDOW", 0x00000001)
            si.wShowWindow = getattr(subprocess, "SW_HIDE", 0)
            kwargs["startupinfo"] = si
    else:
        kwargs["start_new_session"] = True
    return subprocess.Popen(command, **kwargs)  # noqa: S603 - explicit validated target


_DAEMON_ENV_ALLOWLIST = frozenset({
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "TZ",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "LC_MESSAGES",
    "LANGUAGE",
    "TMPDIR",
    "TEMP",
    "TMP",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_CACHE_HOME",
    "XDG_RUNTIME_DIR",
    "PYTHONIOENCODING",
    "PYTHONUTF8",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "REQUESTS_CA_BUNDLE",
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMW6432",
    "COMMONPROGRAMFILES",
    "COMMONPROGRAMFILES(X86)",
    "COMMONPROGRAMW6432",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
    "OS",
    "SYSTEMDRIVE",
})


def _build_daemon_env(root: Path, explicit_home: Optional[Path]) -> dict[str, str]:
    env = {k: os.environ[k] for k in os.environ if k.upper() in _DAEMON_ENV_ALLOWLIST}
    env["EVENTMEM_ROOT"] = str(root)
    raw_home = (
        str(explicit_home).strip()
        if explicit_home is not None
        else os.environ.get("HERMES_HOME", "").strip()
    )
    if raw_home and not _UNSAFE_POSIX_CHARS.search(raw_home):
        env["HERMES_HOME"] = str(Path(raw_home).expanduser().resolve())
    if not any(k.upper() == "PYTHONIOENCODING" and v.strip() for k, v in env.items()):
        env["PYTHONIOENCODING"] = "utf-8"
    return env


class EventMemProvider(MemoryProvider):
    """Event memory provider: append-only events, project skeleton, hybrid recall."""

    def __init__(self, *, settings_loader: Optional[Callable[..., CoreSettings]] = None) -> None:
        self._home = S.hermes_home()
        self._session_id = ""
        self._primary = True
        self._core: Optional[EventMem] = None
        self._settings: CoreSettings = CoreSettings()
        self._settings_loader = settings_loader or S.build
        self._initialized = False
        self._lock = threading.RLock()
        self._session_project = ""
        self._last_recall: Optional[RecallStatus] = None
        # 跨轮召回状态（已给过正文的 id / 已给过骨架的项目）。会话边界、压缩、撤销时丢弃重建。
        self._recall_state: Optional[Any] = None
        self._init_error = ""
        self._warm_thread: Optional[threading.Thread] = None
        self._explicit_home: Optional[Path] = None
        self._daemon_lock = threading.Lock()
        self._daemon_stop: Optional[threading.Event] = None
        self._daemon_ready: Optional[threading.Event] = None
        self._daemon_thread: Optional[threading.Thread] = None
        self._keepalive_interval: float = _KEEPALIVE_INTERVAL_SECONDS
        self._startup_timeout: float = _STARTUP_TIMEOUT_SECONDS
        self._startup_poll_interval: float = _STARTUP_POLL_INTERVAL_SECONDS
        # 本回合是否已经写过事件（on_turn_start 置 False，evt_add 成功置 True）。
        # sync_turn 在回合结束后读它，决定要不要做回合末抽取（设计 §4.5）。
        self._turn_wrote = False

    # -- identity / lifecycle ------------------------------------------------

    def _sid(self, raw: str = "") -> Optional[str]:
        """会话 id 带上宿主前缀（``hermes:<宿主会话 id>``）。

        共用一个库时这是「谁是哪个 agent 的会话」的答案，也让 ``session_project`` 的粘性不会
        被另一个宿主里同名的会话抢走。前缀只加在这里——落库的会话字符串全程一致。
        """
        value = (raw or self._session_id or "").strip()
        if not value:
            return None
        return value if value.startswith(AGENT + ":") else "%s:%s" % (AGENT, value)

    @property
    def name(self) -> str:
        return PROVIDER_NAME

    def is_available(self) -> bool:
        """A database path is the only hard requirement; embeddings degrade to FTS."""
        try:
            from .eventmem_core import store  # noqa: F401
        except Exception:  # noqa: BLE001
            return False
        return True

    def unavailable_reason(self) -> str:
        if not self.is_available():
            return tr("eventmem: 无法导入 eventmem_core（core 未安装或损坏）",
                      "eventmem: cannot import eventmem_core (core missing or broken)")
        return ""

    def initialize(self, session_id: str, **kwargs) -> None:
        self._stop_local_daemon()
        explicit_home = kwargs.get("hermes_home")
        self._explicit_home = Path(explicit_home) if explicit_home else None
        self._home = Path(explicit_home or self._home)
        self._session_id = session_id or ""
        context = str(kwargs.get("agent_context") or "primary")
        self._primary = context in ("primary", "")
        self._session_project = ""
        self._recall_state = None
        S.install_language_provider(self._home)
        self._settings = self._settings_loader(self._home)
        self._initialized = True
        self._ensure_core()
        self._warm_encoder()
        self._start_local_daemon()

    def shutdown(self) -> None:
        self._stop_local_daemon()
        with self._lock:
            core, self._core = self._core, None
        if core is not None:
            core.close()

    def _start_local_daemon(self) -> None:
        endpoint = _daemon_endpoint()
        if endpoint is None:
            return
        stop_event = threading.Event()
        ready_event = threading.Event()

        def worker() -> None:
            try:
                connected = self._ensure_local_daemon(endpoint, stop_event)
            except Exception as exc:  # noqa: BLE001 - daemon lifecycle must never crash host
                logger.debug("eventmem: local daemon lifecycle failed (%s)", exc)
                connected = False
            finally:
                ready_event.set()
            if not connected or stop_event.is_set():
                return
            health_url, _, _, headers = endpoint
            while not stop_event.wait(self._keepalive_interval):
                # Keep an on-demand daemon from idling out. One transient failure must not
                # end keepalive for the rest of the host's life, and this loop never
                # relaunches — startup happens once, in _ensure_local_daemon.
                _probe_health(health_url, headers=headers, timeout=3.0)

        try:
            thread = spawn_context_thread(worker, name="eventmem-daemon-keepalive")
        except Exception:  # noqa: BLE001
            thread = threading.Thread(target=worker, name="eventmem-daemon-keepalive", daemon=True)
        with self._daemon_lock:
            self._daemon_stop = stop_event
            self._daemon_ready = ready_event
            self._daemon_thread = thread
        thread.start()

    def _stop_local_daemon(self) -> None:
        with self._daemon_lock:
            stop_event, self._daemon_stop = self._daemon_stop, None
            thread, self._daemon_thread = self._daemon_thread, None
            self._daemon_ready = None
        if stop_event is not None:
            stop_event.set()
        if thread is not None and thread is not threading.current_thread() and thread.is_alive():
            thread.join(timeout=2.0)

    def _ensure_local_daemon(self, endpoint: tuple[str, str, int, dict[str, str]],
                             stop_event: threading.Event) -> bool:
        if stop_event.is_set():
            return False
        health_url, host, port, headers = endpoint
        kind, _ = _probe_health(health_url, headers=headers, timeout=2.5)
        if stop_event.is_set():
            return False
        if kind == "ok":
            return True
        if kind != "unavailable":
            return False
        if _local_launch_disabled():
            return False

        root = _resolve_eventmem_root(self._explicit_home)
        if root is None:
            return False

        bind_host = _bind_host(host)
        if not bind_host:
            return False

        flight_key = (str(root), bind_host, port)
        with _STARTUP_LOCK:
            existing = _INFLIGHT_STARTUPS.get(flight_key)
            if existing is None:
                flight = _StartupFlight()
                _INFLIGHT_STARTUPS[flight_key] = flight
                owner = True
            else:
                flight = existing
                owner = False

        if not owner:
            deadline = time.monotonic() + self._startup_timeout
            while not flight.done.is_set() and not stop_event.is_set():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                stop_event.wait(min(0.05, remaining))
            if stop_event.is_set():
                return False
            recheck, _ = _probe_health(health_url, headers=headers, timeout=1.5)
            return recheck == "ok"

        try:
            command = _resolve_launcher_command(root, bind_host, port)
            if command is None:
                return False
            try:
                _spawn_detached(command, root, _build_daemon_env(root, self._explicit_home))
            except Exception as exc:  # noqa: BLE001 - missing/unexecutable launcher stays silent
                logger.debug("eventmem: local daemon launch skipped (%s)", exc)
                return False

            deadline = time.monotonic() + self._startup_timeout
            while not stop_event.is_set() and time.monotonic() < deadline:
                if stop_event.wait(self._startup_poll_interval):
                    return False
                poll_kind, _ = _probe_health(health_url, headers=headers, timeout=1.2)
                if poll_kind == "ok":
                    flight.connected = True
                    return True
                if poll_kind in ("identity", "http"):
                    return False
            return False
        finally:
            flight.done.set()
            with _STARTUP_LOCK:
                if _INFLIGHT_STARTUPS.get(flight_key) is flight:
                    _INFLIGHT_STARTUPS.pop(flight_key, None)

    def on_session_switch(self, new_session_id: str, *, parent_session_id: str = "",
                          reset: bool = False, rewound: bool = False, **kwargs: Any) -> None:
        switched = bool(new_session_id) and new_session_id != self._session_id
        self._session_id = new_session_id or self._session_id
        if reset or switched:
            self._session_project = ""
        # 新会话 / 压缩（就地压缩时 session_id 不变，靠 reason 识别）/ 撤销 之后，
        # 「上一轮给过什么」都不再成立：计数归零，下一轮按新会话给骨架。
        if reset or rewound or switched or str(kwargs.get("reason") or "") == "compression":
            self._recall_state = None

    def on_turn_start(self, turn_number: int, message: str, **kwargs: Any) -> None:
        """New turn: the write flag starts clean (design §4.5)."""
        self._turn_wrote = False

    def system_prompt_block(self) -> str:
        try:
            return FrontMemory(self._settings.front_memory_root, self._recall_policy()).system_prompt_block()
        except Exception:  # noqa: BLE001 - optional resident memory must not break a turn
            return ""

    def _recall_policy(self) -> RecallPolicy:
        # GUI settings are shared with the daemon. Read the policy for the next
        # recall/write, but never rebuild the current session's cached system prompt.
        return (self._settings_loader(self._home).recall if self._initialized
                else self._settings.recall)

    def recall_status(self) -> Optional[RecallStatus]:
        return self._last_recall

    # -- core ----------------------------------------------------------------

    def _ensure_core(self) -> Optional[EventMem]:
        if self._core is not None:
            return self._core
        with self._lock:
            if self._core is not None:
                return self._core
            try:
                if not self._settings.db_path:
                    self._settings = replace(self._settings, db_path=S.db_path(self._home))
                Path(self._settings.db_path).parent.mkdir(parents=True, exist_ok=True)
                self._core = EventMem(self._settings, agent=AGENT)
                self._init_error = ""
            except Exception as exc:  # noqa: BLE001 - never crash a turn over storage
                self._init_error = f"{type(exc).__name__}: {exc}"
                logger.warning("eventmem: store init failed (%s)", self._init_error)
                self._core = None
            return self._core

    def _warm_encoder(self) -> None:
        """Load the ONNX session off the turn's critical path (~1.3 s cold)."""
        if self._warm_thread is not None and self._warm_thread.is_alive():
            return
        core = self._core
        if core is None:
            return
        try:
            thread = spawn_context_thread(core.load_encoder, name="eventmem-warm")
            thread.start()
            self._warm_thread = thread
        except Exception as exc:  # noqa: BLE001 - warm-up is optional
            logger.debug("eventmem: encoder warm-up skipped (%s)", exc)

    def _context(self) -> Optional[tools.ToolContext]:
        core = self._ensure_core()
        if core is None:
            return None
        if not self._session_project and self._session_id:
            self._session_project = core.session_project(self._sid() or "")
        if self._recall_state is None:
            self._recall_state = core.new_recall_state()
        return tools.ToolContext(core=core, settings=self._settings,
                                 session_id=self._sid() or "", primary=self._primary,
                                 session_project=self._session_project,
                                 recall_state=self._recall_state)

    # -- recall --------------------------------------------------------------

    def prefetch(self, query: str, *, session_id: str = "") -> Any:
        """Recall for the upcoming turn; ``None`` when nothing matches."""
        self._last_recall = None
        text = (query or "").strip()
        if not text:
            return None
        ctx = self._context()
        if ctx is None:
            return None
        core = ctx.core
        policy = self._recall_policy()

        state = ctx.recall_state
        # 一次编码，两处共用：recall 的向量臂与项目候选都要 query 向量，各编一次就是 60 ms。
        try:
            qvec = core.query_vector(text)
        except Exception:  # noqa: BLE001 - a broken encoder means "no vector arm"
            qvec = None
        try:
            block = core.recall(text, state=state, qvec=qvec, policy=policy)
        except Exception as exc:  # noqa: BLE001 - recall must never fail a turn
            logger.warning("eventmem: recall failed (%s)", exc)
            block = ""
        if not isinstance(block, str):
            block = ""
        count = sum(1 for line in block.splitlines() if re.search(r"#\d+", line))
        # 项目候选（方案：向量匹配 → 只给标题，模型只能选不能造）。recall 空时也单独给这一行：
        # 「这一回合没有任何命中」正是模型最不知道该往哪个项目里写的时候。
        selected: list[str] = []
        try:
            hint = core.project_hint(text, qvec=qvec, selected=selected, policy=policy, state=state)
        except Exception as exc:  # noqa: BLE001 - candidates are a nicety, not a guarantee
            logger.debug("eventmem: project hint failed (%s)", exc)
            hint = ""
        project = self._session_project or (selected[0] if selected else "")
        front = core.front_project_context(project, suggested=not self._session_project, policy=policy, state=state)
        if front:
            block = (front + "\n\n" + block) if block.strip() else front
        if hint:
            block = (block.rstrip() + "\n\n" + hint) if block.strip() else hint
        if not block.strip():
            return None
        self._last_recall = RecallStatus(
            provider_label=PROVIDER_NAME,
            count=count,
        )
        return block

    # -- turn end ------------------------------------------------------------

    def sync_turn(self, user_content: str, assistant_content: str, *,
                  session_id: str = "", messages: Optional[list[dict[str, Any]]] = None,
                  turn_author: Optional[dict[str, Any]] = None) -> None:
        """Turn end: distill a turn that wrote no events into 0–3 events via the aux model.

        The host has no channel to call the main model after it stops, so this runs on the
        manager's background worker: one auxiliary completion over the user message and the
        reply, then normal event writes (project / session / vector included).
        """
        from .host import is_trivial

        if not self._primary or self._turn_wrote:
            return
        if not (user_content or "").strip() or not (assistant_content or "").strip() or is_trivial(user_content):
            return
        # Scrub before squash: truncation or whitespace folding can split secret patterns.
        try:
            from agent.redact import redact_sensitive_text
            question = redact_sensitive_text(user_content or "", force=True, redact_url_credentials=True)
            answer = redact_sensitive_text(assistant_content or "", force=True, redact_url_credentials=True)
            if not isinstance(question, str) or not isinstance(answer, str):
                raise TypeError("redactor returned non-text")
        except Exception:
            logger.warning("eventmem: automatic extraction skipped: redactor unavailable")
            core = self._ensure_core()
            if core is not None:
                core.note_extract_failure("call_failed", "redactor unavailable", session=session_id or self._session_id or None)
            return
        question = squash(question, 2000)
        answer = squash(answer, 3000)
        if not question or not answer:
            return
        core = self._ensure_core()
        if core is None:
            return

        sid = self._sid(session_id)
        bound = (self._session_project or core.session_project(sid or "") or "").strip()
        known = set(core.project_names() or ())
        if bound in (UNFILED, "未归类") or bound not in known:
            bound = ""

        limit = int(self._settings.max_events_per_call)
        kinds = ("决定", "尝试", "结果", "变更", "教训")
        try:
            if bound:
                events = extract_events(question, answer, kinds=kinds, limit=limit)
            else:
                candidates: Optional[list[dict[str, Any]]] = None
                ranker = getattr(core, "rank_projects", None)
                if callable(ranker):
                    try:
                        ranked = ranker(question, limit=5, policy=self._recall_policy())
                        if isinstance(ranked, list):
                            candidates = ranked
                    except Exception as exc:  # noqa: BLE001 - candidate ranking is best-effort
                        logger.debug("eventmem: rank_projects failed (%s)", type(exc).__name__)
                events = extract_events(question, answer, kinds=kinds, limit=limit,
                                        candidates=candidates)
        except ExtractError as exc:
            # 抽取失败就**不写记忆**：这一轮没有值得长期保存的结论，机械复述一遍问题只是
            # 往库里灌噪声。失败本身留一行警告给控制台（概览页），由人去修模型配置。
            core.note_extract_failure(exc.reason, "",
                                      session=session_id or self._session_id or None)
            return
        if not events:
            logger.info("eventmem: extractor found nothing worth recording")
            return

        # Scrub the entire batch before any write, so a redactor failure cannot leave a partial batch.
        try:
            for item in events:
                cleaned = redact_sensitive_text(str(item.get("text") or ""), force=True, redact_url_credentials=True)
                if not isinstance(cleaned, str):
                    raise TypeError("redactor returned non-text")
                item["text"] = cleaned
                if item.get("user_cue"):
                    cleaned_cue = redact_sensitive_text(str(item["user_cue"]), force=True, redact_url_credentials=True)
                    if not isinstance(cleaned_cue, str):
                        raise TypeError("redactor returned non-text")
                    item["user_cue"] = " ".join(cleaned_cue.split()) or None
        except Exception:
            logger.warning("eventmem: automatic extraction skipped: redactor unavailable")
            core.note_extract_failure("call_failed", "redactor unavailable", session=session_id or self._session_id or None)
            return

        written_projects: list[Optional[str]] = []
        for item in events[:limit]:
            text = str(item.get("text") or "").strip()
            kind = str(item.get("kind") or "").strip()
            if not text or kind not in kinds:
                continue
            if bound:
                project: Optional[str] = bound
            else:
                raw_proj = item.get("project")
                cand = raw_proj.strip() if isinstance(raw_proj, str) else ""
                project = cand if (cand and cand in known and cand.lower() != UNFILED and cand != "未归类") else None
            try:
                user_cue = str(item.get("user_cue") or "").strip() or None
                core.add_event(kind, text, project=project, session=sid,
                               **({"user_cue": user_cue} if user_cue else {}))
                written_projects.append(project)
            except Exception as exc:  # noqa: BLE001 - never fail a turn over housekeeping
                logger.warning("eventmem: auto-record failed")

        if not bound and written_projects:
            unique = set(written_projects)
            if len(unique) == 1:
                chosen = next(iter(unique))
                if chosen and chosen in known:
                    self._session_project = chosen
                    core.set_session_project(sid or "", chosen)

    # -- tools ---------------------------------------------------------------

    def get_tool_schemas(self) -> list[dict[str, Any]]:
        return tools.schemas(self._settings)

    def handle_tool_call(self, tool_name: str, args: dict[str, Any], **kwargs: Any) -> str:
        ctx = self._context()
        if ctx is None:
            return json.dumps({"error": tr("eventmem 存储不可用", "eventmem storage unavailable"),
                               "detail": self._init_error}, ensure_ascii=False)
        if tool_name in {"mem_recall", "front_update"}:
            ctx.settings = replace(ctx.settings, recall=self._recall_policy())
        out = tools.handle(tool_name, args or {}, ctx)
        if tool_name == "evt_add":
            self._turn_wrote = self._turn_wrote or _wrote_something(out)
        if ctx.session_project != self._session_project:
            self._session_project = ctx.session_project
            ctx.core.set_session_project(self._sid() or "", self._session_project)
        return out


def _wrote_something(payload: str) -> bool:
    try:
        data = json.loads(payload)
    except Exception:  # noqa: BLE001
        return False
    return bool(isinstance(data, dict) and data.get("ok") and int(data.get("count") or 0) > 0)
