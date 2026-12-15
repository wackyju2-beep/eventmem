"""On-demand launcher for the local eventmem daemon.

The MCP adapter is a thin client and never imports the daemon core.  When a
tool call finds an explicit local HTTP loopback daemon unreachable, it may
start the user's existing launcher (``daemon.cmd`` on Windows, ``daemon.sh``
or the venv entry point on POSIX) with the shared v0.6.2 lifecycle contract.
The spawned daemon is detached and keeps its own ``--idle-timeout 600``; the
adapter deliberately has no keepalive timer.

This module mirrors the launcher rules in ``adapters/dsh/lib/daemon.js`` and
``adapters/hermes/eventmem/provider.py``.  It uses explicit validated argv and
``shell=False`` everywhere; there is no PATH fallback.
"""

from __future__ import annotations

import ipaddress
import logging
import ntpath
import os
import posixpath
import re
import subprocess
from dataclasses import dataclass
from typing import Any, Callable, Mapping
from urllib.parse import urlsplit

logger = logging.getLogger("eventmem_mcp.launcher")

IDLE_TIMEOUT_SECONDS = 600
STARTUP_TIMEOUT_SECONDS = 6.0
STARTUP_POLL_INTERVAL_SECONDS = 0.15
NO_LOCAL_LAUNCH_ENV = "EVENTMEM_NO_LOCAL_LAUNCH"
MCP_NO_LOCAL_LAUNCH_ENV = "EVENTMEM_MCP_NO_LOCAL_LAUNCH"

_UNSAFE_WIN_CHARS = re.compile(r'[&|<>^%!"\r\n\x00]')
_UNSAFE_POSIX_CHARS = re.compile(r"[\r\n\x00]")
_TRUE_VALUES = frozenset({"1", "true", "yes", "on"})
_MCP_ENV_PREFIX = "EVENTMEM_MCP_"


def _path_module(os_name: str) -> Any:
    return ntpath if os_name == "nt" else posixpath


def _absolute(pathmod: Any, value: str) -> str:
    if pathmod.isabs(value):
        return pathmod.normpath(value)
    return pathmod.abspath(value)


def resolve_eventmem_root(
    env: Mapping[str, str] | None = None,
    *,
    os_name: str | None = None,
    home: str | None = None,
) -> str | None:
    """Resolve EVENTMEM_ROOT, HERMES_HOME/eventmem, or the platform default."""

    source = os.environ if env is None else env
    target_os = os_name or os.name
    pathmod = _path_module(target_os)
    unsafe = _UNSAFE_WIN_CHARS if target_os == "nt" else _UNSAFE_POSIX_CHARS

    explicit = str(source.get("EVENTMEM_ROOT") or "").strip()
    if explicit:
        if unsafe.search(explicit):
            return None
        return _absolute(pathmod, explicit)

    hermes_home = str(source.get("HERMES_HOME") or "").strip()
    if hermes_home:
        candidate = pathmod.join(hermes_home, "eventmem")
        if unsafe.search(candidate):
            return None
        return _absolute(pathmod, candidate)

    if home is None:
        if target_os == "nt":
            home = str(source.get("USERPROFILE") or "").strip() or str(
                source.get("HOME") or ""
            ).strip()
        else:
            home = str(source.get("HOME") or "").strip()
        if not home:
            fallback = os.path.expanduser("~")
            if fallback and fallback != "~":
                home = fallback
    if not home or unsafe.search(str(home)):
        return None
    return pathmod.join(_absolute(pathmod, str(home)), ".hermes", "eventmem")


def _resolve_comspec(
    env: Mapping[str, str],
    *,
    is_file: Callable[[str], bool] | None = None,
) -> str | None:
    candidates: list[str] = []
    raw_comspec = str(env.get("ComSpec") or env.get("COMSPEC") or "").strip()
    if raw_comspec:
        candidates.append(raw_comspec)
    sys_root = str(
        env.get("SystemRoot") or env.get("WINDIR") or r"C:\Windows"
    ).strip()
    if sys_root:
        candidates.append(sys_root.rstrip("\\/") + r"\System32\cmd.exe")

    check_file = is_file or os.path.isfile
    for candidate in candidates:
        if _UNSAFE_WIN_CHARS.search(candidate):
            continue
        if not re.match(r"^(?:[A-Za-z]:[\\/]|\\\\)", candidate):
            continue
        if not re.search(r"[\\/]cmd\.exe$", candidate, re.IGNORECASE):
            continue
        if not check_file(candidate):
            continue
        return candidate
    return None


@dataclass(frozen=True, slots=True)
class LauncherTarget:
    """One validated, shell-free launcher command."""

    root: str
    executable: str
    prefix_args: tuple[str, ...] = ()


def resolve_launcher_target(
    root: str,
    *,
    env: Mapping[str, str] | None = None,
    os_name: str | None = None,
    is_file: Callable[[str], bool] | None = None,
    is_comspec_file: Callable[[str], bool] | None = None,
) -> LauncherTarget | None:
    """Resolve a fixed launcher inside ``root``; never search PATH."""

    source = os.environ if env is None else env
    target_os = os_name or os.name
    pathmod = _path_module(target_os)
    check_file = is_file or os.path.isfile
    if not root or not pathmod.isabs(root):
        return None

    if target_os == "nt":
        cmd_path = pathmod.join(root, "daemon.cmd")
        if _UNSAFE_WIN_CHARS.search(cmd_path) or not check_file(cmd_path):
            return None
        comspec = _resolve_comspec(
            source, is_file=is_comspec_file or check_file
        )
        if not comspec:
            return None
        return LauncherTarget(
            root=root,
            executable=comspec,
            prefix_args=("/d", "/c", cmd_path),
        )

    sh_path = pathmod.join(root, "daemon.sh")
    if not _UNSAFE_POSIX_CHARS.search(sh_path) and check_file(sh_path):
        return LauncherTarget(root=root, executable=sh_path)

    bin_path = pathmod.join(root, "venv", "bin", "eventmem-daemon")
    if not _UNSAFE_POSIX_CHARS.search(bin_path) and check_file(bin_path):
        return LauncherTarget(root=root, executable=bin_path)
    return None


def bind_host_for(host: str) -> str:
    """Bind address for a loopback daemon URL ('' means cannot bind)."""

    value = str(host or "").strip().strip("[]").lower()
    if value == "localhost":
        return "127.0.0.1"
    if value == "::1":
        return ""
    return value


def local_http_endpoint(base_url: str) -> tuple[str, int] | None:
    """Return ``(host, port)`` for a local explicit HTTP loopback URL.

    Only plain ``http://`` on ``localhost`` or IPv4 ``127.0.0.0/8`` is eligible.
    ``https://``, remote hosts, and IPv6 ``::1`` are never launched.
    """

    try:
        parsed = urlsplit(str(base_url or ""))
        if parsed.scheme != "http" or not parsed.hostname:
            return None
        if parsed.username is not None or parsed.password is not None:
            return None
        if parsed.query or parsed.fragment:
            return None
        if parsed.path not in ("", "/"):
            return None
        host = parsed.hostname.strip("[]").lower()
        if host != "localhost":
            try:
                address = ipaddress.ip_address(host)
            except ValueError:
                return None
            if address.version != 4 or not address.is_loopback:
                return None
        port = parsed.port
        if port is None:
            port = 80
    except ValueError:
        return None
    if not 1 <= port <= 65535:
        return None
    return host, port


def local_launch_disabled(
    env: Mapping[str, str] | None = None,
    *,
    no_local_launch: bool = False,
) -> bool:
    """Whether the shared or MCP-specific no-local-launch switch is on."""

    if no_local_launch:
        return True
    source = os.environ if env is None else env
    for name in (NO_LOCAL_LAUNCH_ENV, MCP_NO_LOCAL_LAUNCH_ENV):
        raw = str(source.get(name) or "").strip().lower()
        if raw in _TRUE_VALUES:
            return True
    return False


def _has_env_value(env: Mapping[str, str], name: str) -> bool:
    wanted = name.upper()
    return any(
        str(key).upper() == wanted and str(value).strip()
        for key, value in env.items()
    )


def build_daemon_env(
    root: str,
    env: Mapping[str, str] | None = None,
) -> dict[str, str]:
    """Build the child environment without leaking MCP-side secrets."""

    source = os.environ if env is None else env
    out = {
        str(key): str(value)
        for key, value in source.items()
        if not str(key).upper().startswith(_MCP_ENV_PREFIX)
    }
    if not _has_env_value(out, "EVENTMEM_ROOT"):
        out["EVENTMEM_ROOT"] = root
    if not _has_env_value(out, "PYTHONIOENCODING"):
        out["PYTHONIOENCODING"] = "utf-8"
    return out


def spawn_detached(
    command: list[str],
    *,
    cwd: str,
    env: dict[str, str],
    os_name: str | None = None,
    popen: Callable[..., Any] | None = None,
) -> Any:
    """Start a detached, shell-free child with no inherited console/stdio."""

    target_os = os_name or os.name
    kwargs: dict[str, Any] = {
        "cwd": cwd,
        "env": env,
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
        "close_fds": True,
        "shell": False,
    }
    if target_os == "nt":
        kwargs["creationflags"] = getattr(
            subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200
        ) | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
        startupinfo_cls = getattr(subprocess, "STARTUPINFO", None)
        if startupinfo_cls is not None:
            startupinfo = startupinfo_cls()
            startupinfo.dwFlags |= getattr(
                subprocess, "STARTF_USESHOWWINDOW", 0x00000001
            )
            startupinfo.wShowWindow = getattr(subprocess, "SW_HIDE", 0)
            kwargs["startupinfo"] = startupinfo
    else:
        kwargs["start_new_session"] = True

    creator = popen or subprocess.Popen
    return creator(command, **kwargs)


class LocalDaemonLauncher:
    """Spawn the local daemon once for one loopback endpoint."""

    startup_timeout = STARTUP_TIMEOUT_SECONDS
    poll_interval = STARTUP_POLL_INTERVAL_SECONDS

    def __init__(
        self,
        base_url: str,
        *,
        env: Mapping[str, str] | None = None,
        os_name: str | None = None,
        no_local_launch: bool = False,
        is_file: Callable[[str], bool] | None = None,
        is_comspec_file: Callable[[str], bool] | None = None,
        spawn_process: Callable[..., Any] | None = None,
    ) -> None:
        self._base_url = base_url
        self._env = env
        self._os_name = os_name
        self._no_local_launch = bool(no_local_launch)
        self._is_file = is_file or os.path.isfile
        self._is_comspec_file = is_comspec_file or self._is_file
        self._spawn_process = spawn_process or self._spawn_child
        self.endpoint = local_http_endpoint(base_url)

    def _env_source(self) -> Mapping[str, str]:
        return os.environ if self._env is None else self._env

    def _spawn_child(
        self,
        command: list[str],
        *,
        cwd: str,
        env: dict[str, str],
    ) -> Any:
        return spawn_detached(
            command, cwd=cwd, env=env, os_name=self._os_name
        )

    def build_launch_command(self) -> tuple[LauncherTarget, list[str], dict[str, str]] | None:
        """Resolve root/target/argv/env without spawning anything."""

        endpoint = self.endpoint
        if endpoint is None:
            return None
        source = self._env_source()
        if local_launch_disabled(source, no_local_launch=self._no_local_launch):
            return None
        root = resolve_eventmem_root(
            source, os_name=self._os_name
        )
        if not root:
            return None
        target = resolve_launcher_target(
            root,
            env=source,
            os_name=self._os_name,
            is_file=self._is_file,
            is_comspec_file=self._is_comspec_file,
        )
        if target is None:
            return None
        host, port = endpoint
        bind_host = bind_host_for(host)
        if not bind_host:
            return None
        args = [
            "--host",
            bind_host,
            "--port",
            str(port),
            "--idle-timeout",
            str(IDLE_TIMEOUT_SECONDS),
        ]
        command = [target.executable, *target.prefix_args, *args]
        env = build_daemon_env(root, source)
        return target, command, env

    def spawn(self) -> bool:
        """Start the daemon detached; return False when there is nothing safe to run."""

        launch = self.build_launch_command()
        if launch is None:
            return False
        target, command, env = launch
        try:
            self._spawn_process(command, cwd=target.root, env=env)
        except Exception as exc:  # start failure is quietly reported by the caller
            logger.debug("local daemon launch failed: %s", type(exc).__name__)
            return False
        return True
