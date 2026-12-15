"""Configuration for the eventmem MCP adapter.

Every setting is available both as a CLI flag and, for deployment convenience, as
an ``EVENTMEM_MCP_*`` environment variable.  The daemon connection is configured
separately from the MCP transport: the adapter is a client of the daemon, so it
must be able to point at a daemon other than the one started by the same shell.
"""

from __future__ import annotations

import argparse
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

from . import __version__

DEFAULT_DAEMON_URL = "http://127.0.0.1:9123"
DEFAULT_HTTP_HOST = "127.0.0.1"
DEFAULT_HTTP_PORT = 9137
DEFAULT_HTTP_PATH = "/mcp"
DEFAULT_TIMEOUT = 8.0
DEFAULT_AGENT = "mcp"
DEFAULT_LOG_LEVEL = "INFO"
DEFAULT_OAUTH_CONFIG = "~/.config/eventmem/mcp-oauth.json"
DEFAULT_OAUTH_STATE = "~/.local/state/eventmem/mcp-oauth-state.json"

# Loopback is always allowed so MCP Inspector and local clients work even when a
# reverse-proxy host is configured.  ``:*`` means "any port".
DEFAULT_ALLOWED_HOSTS = (
    "127.0.0.1",
    "127.0.0.1:*",
    "localhost",
    "localhost:*",
    "[::1]",
    "[::1]:*",
)
DEFAULT_ALLOWED_ORIGINS = (
    "http://127.0.0.1:*",
    "http://localhost:*",
    "http://[::1]:*",
)

TRANSPORTS = ("stdio", "streamable-http")
AUTH_MODES = ("bearer", "oauth")
LOG_LEVELS = ("DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL")
_HOST_RE = re.compile(r"^[A-Za-z0-9*._:\[\]-]+$")
_PATH_RE = re.compile(r"^/[A-Za-z0-9._~/-]+$")


class ConfigError(ValueError):
    """A user-facing configuration error (never a traceback)."""


def _env_str(name: str) -> str | None:
    raw = os.environ.get(name)
    return raw.strip() if raw is not None else None


def _env_bool(name: str) -> bool | None:
    raw = os.environ.get(name)
    if raw is None:
        return None
    value = raw.strip().lower()
    if value in {"1", "true", "yes", "on"}:
        return True
    if value in {"0", "false", "no", "off"}:
        return False
    raise ConfigError(f"{name} must be one of: 1/0, true/false, yes/no, on/off")


def _env_int(name: str) -> int | None:
    raw = _env_str(name)
    if raw is None or raw == "":
        return None
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} must be an integer") from exc


def _env_float(name: str) -> float | None:
    raw = _env_str(name)
    if raw is None or raw == "":
        return None
    try:
        return float(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} must be a number") from exc


def _env_list(name: str) -> list[str] | None:
    raw = os.environ.get(name)
    if raw is None:
        return None
    return [part.strip() for part in raw.split(",") if part.strip()]


def _read_secret_file(path: str, label: str) -> str:
    try:
        text = Path(path).expanduser().read_text(encoding="utf-8")
    except OSError as exc:
        raise ConfigError(f"cannot read {label} file {path!r}: {exc}") from exc
    text = text.strip()
    if not text:
        raise ConfigError(f"{label} file {path!r} is empty")
    return text


def _normalize_daemon_url(value: str) -> str:
    value = (value or "").strip().rstrip("/")
    parsed = urlsplit(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ConfigError(
            "daemon URL must look like http://127.0.0.1:9123 "
            "(scheme and host are required)"
        )
    if parsed.username is not None or parsed.password is not None:
        raise ConfigError("daemon URL must not contain credentials")
    if parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
        raise ConfigError("daemon URL must not contain a path, query, or fragment")
    return value


def _normalize_path(value: str) -> str:
    raw = (value or "").strip()
    if not raw:
        raise ConfigError("HTTP path must not be empty")
    if not raw.startswith("/"):
        raw = "/" + raw
    while "//" in raw:
        raw = raw.replace("//", "/")
    if len(raw) > 1:
        raw = raw.rstrip("/")
    if raw == "/":
        raise ConfigError("HTTP path must not be '/' (use a dedicated mount such as /mcp)")
    if ".." in raw.split("/"):
        raise ConfigError("HTTP path must not contain '..'")
    if not _PATH_RE.fullmatch(raw):
        raise ConfigError(
            "HTTP path may only contain letters, digits, '.', '_', '~', '-', and '/'"
        )
    return raw


def _normalize_public_url(value: str | None) -> str | None:
    """Validate the externally visible OAuth origin.

    Tailscale Funnel terminates TLS and forwards plain HTTP to loopback, so the
    OAuth metadata must use the public HTTPS origin, never the bind address.
    Plain HTTP is accepted only for loopback, which keeps local tests and
    Inspector usable without weakening the public deployment default.
    """

    raw = (value or "").strip().rstrip("/")
    if not raw:
        return None
    parsed = urlsplit(raw)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ConfigError("public URL must look like https://mint.tailnet.ts.net")
    if parsed.username is not None or parsed.password is not None:
        raise ConfigError("public URL must not contain credentials")
    if parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
        raise ConfigError("public URL must not contain a path, query, or fragment")
    if parsed.scheme == "http":
        hostname = (parsed.hostname or "").lower()
        if hostname not in {"127.0.0.1", "localhost", "::1"}:
            raise ConfigError(
                "public URL must use https:// (plain http:// is only allowed for loopback tests)"
            )
    return raw


def _check_host_pattern(value: str) -> str:
    value = value.strip().lower()
    if not value:
        raise ConfigError("allowed host must not be empty")
    if value == "*" or value.startswith("*:"):
        raise ConfigError("a bare '*' host pattern is not allowed; use '*.example.com'")
    if "://" in value or any(ch in value for ch in "/?#@ \t\r\n"):
        raise ConfigError(f"invalid allowed host pattern: {value!r}")
    if value.startswith("*.") and len(value) <= 2:
        raise ConfigError(f"invalid allowed host pattern: {value!r}")
    if "*" in value and not value.startswith("*.") and not value.endswith(":*"):
        raise ConfigError(f"invalid allowed host pattern: {value!r}")
    if not _HOST_RE.fullmatch(value):
        raise ConfigError(f"invalid allowed host pattern: {value!r}")
    return value


def _check_origin_pattern(value: str) -> str:
    value = value.strip().lower().rstrip("/")
    if not value:
        raise ConfigError("allowed origin must not be empty")
    if "://" not in value:
        raise ConfigError(f"allowed origin must start with http:// or https://: {value!r}")
    parsed = urlsplit(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ConfigError(f"invalid allowed origin: {value!r}")
    if parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
        raise ConfigError(f"allowed origin must not contain a path: {value!r}")
    netloc_without_port_wildcard = (
        parsed.netloc[:-2] if parsed.netloc.endswith(":*") else parsed.netloc
    )
    if "*" in netloc_without_port_wildcard and not netloc_without_port_wildcard.startswith(
        "*."
    ):
        raise ConfigError(f"invalid allowed origin wildcard: {value!r}")
    if any(ch in value for ch in " \t\r\n"):
        raise ConfigError(f"invalid allowed origin: {value!r}")
    return value


def _merge(defaults: tuple[str, ...], extra: list[str]) -> tuple[str, ...]:
    seen: set[str] = set()
    out: list[str] = []
    for item in (*defaults, *extra):
        if item not in seen:
            seen.add(item)
            out.append(item)
    return tuple(out)


@dataclass(slots=True)
class Settings:
    """Fully validated runtime settings."""

    transport: str = "stdio"
    read_only: bool = False
    daemon_url: str = DEFAULT_DAEMON_URL
    daemon_token: str | None = None
    expect_db_id: str | None = None
    timeout: float = DEFAULT_TIMEOUT
    no_local_launch: bool = False
    agent: str = DEFAULT_AGENT
    http_host: str = DEFAULT_HTTP_HOST
    http_port: int = DEFAULT_HTTP_PORT
    http_path: str = DEFAULT_HTTP_PATH
    auth_mode: str = "bearer"
    auth_token: str | None = None
    public_url: str | None = None
    oauth_config: str = DEFAULT_OAUTH_CONFIG
    oauth_state: str = DEFAULT_OAUTH_STATE
    stateless_http: bool = True
    json_response: bool = False
    allowed_hosts: tuple[str, ...] = field(default=DEFAULT_ALLOWED_HOSTS)
    allowed_origins: tuple[str, ...] = field(default=DEFAULT_ALLOWED_ORIGINS)
    log_level: str = DEFAULT_LOG_LEVEL

    def __post_init__(self) -> None:
        self.transport = (self.transport or "").strip().lower()
        if self.transport not in TRANSPORTS:
            raise ConfigError(f"transport must be one of: {', '.join(TRANSPORTS)}")

        self.daemon_url = _normalize_daemon_url(self.daemon_url)
        self.http_path = _normalize_path(self.http_path)
        self.http_host = (self.http_host or "").strip() or DEFAULT_HTTP_HOST
        self.auth_mode = (self.auth_mode or "").strip().lower()
        if self.auth_mode not in AUTH_MODES:
            raise ConfigError(f"auth mode must be one of: {', '.join(AUTH_MODES)}")
        self.public_url = _normalize_public_url(self.public_url)
        self.oauth_config = str(Path(self.oauth_config).expanduser())
        self.oauth_state = str(Path(self.oauth_state).expanduser())

        try:
            self.http_port = int(self.http_port)
        except (TypeError, ValueError) as exc:
            raise ConfigError("HTTP port must be an integer") from exc
        if not 1 <= self.http_port <= 65535:
            raise ConfigError("HTTP port must be between 1 and 65535")

        try:
            self.timeout = float(self.timeout)
        except (TypeError, ValueError) as exc:
            raise ConfigError("timeout must be a number") from exc
        if self.timeout <= 0:
            raise ConfigError("timeout must be greater than 0")

        self.agent = (self.agent or "").strip()
        if not self.agent or len(self.agent) > 64 or any(ord(ch) < 32 for ch in self.agent):
            raise ConfigError("agent must be 1-64 printable characters")

        self.daemon_token = (self.daemon_token or "").strip() or None
        self.auth_token = (self.auth_token or "").strip() or None
        self.expect_db_id = (self.expect_db_id or "").strip() or None

        self.allowed_hosts = tuple(
            _check_host_pattern(host) for host in _merge(DEFAULT_ALLOWED_HOSTS, list(self.allowed_hosts))
        )
        self.allowed_origins = tuple(
            _check_origin_pattern(origin)
            for origin in _merge(DEFAULT_ALLOWED_ORIGINS, list(self.allowed_origins))
        )
        # The OAuth consent form is served from public_url and posts back to the
        # same origin.  Browsers therefore send Origin: <public_url>; do not
        # require operators to list that origin a second time in addition to
        # --public-url.
        if self.auth_mode == "oauth" and self.public_url:
            self.allowed_origins = tuple(
                _merge(self.allowed_origins, [self.public_url])
            )

        self.log_level = (self.log_level or DEFAULT_LOG_LEVEL).strip().upper()
        if self.log_level not in LOG_LEVELS:
            raise ConfigError(f"log level must be one of: {', '.join(LOG_LEVELS)}")

        if self.transport == "streamable-http":
            if self.auth_mode == "bearer" and not self.auth_token:
                raise ConfigError(
                    "streamable-http with bearer auth requires a token; set "
                    "EVENTMEM_MCP_AUTH_TOKEN or --auth-token-file (the server refuses "
                    "to expose an unauthenticated HTTP endpoint)"
                )
            if self.auth_mode == "oauth" and not self.public_url:
                raise ConfigError(
                    "streamable-http with OAuth requires --public-url "
                    "(EVENTMEM_MCP_PUBLIC_URL), e.g. https://mint.tailnet.ts.net"
                )


def _build_parser() -> argparse.ArgumentParser:
    env_timeout = _env_float("EVENTMEM_MCP_TIMEOUT")
    env_port = _env_int("EVENTMEM_MCP_PORT")
    mcp_no_local_launch = _env_bool("EVENTMEM_MCP_NO_LOCAL_LAUNCH")
    shared_no_local_launch = _env_bool("EVENTMEM_NO_LOCAL_LAUNCH")
    env_no_local_launch = bool(mcp_no_local_launch) or bool(shared_no_local_launch)
    parser = argparse.ArgumentParser(
        prog="eventmem-mcp",
        description="MCP adapter for eventmem (thin client of the local eventmem daemon)",
    )
    parser.add_argument(
        "--transport",
        choices=TRANSPORTS,
        default=(_env_str("EVENTMEM_MCP_TRANSPORT") or "stdio").strip().lower(),
        help="stdio for local clients (default), streamable-http for remote clients",
    )
    parser.add_argument(
        "--read-only",
        action=argparse.BooleanOptionalAction,
        default=_env_bool("EVENTMEM_MCP_READ_ONLY"),
        help="do not register write tools at all (env: EVENTMEM_MCP_READ_ONLY=1)",
    )
    parser.add_argument(
        "--daemon-url",
        default=_env_str("EVENTMEM_MCP_DAEMON_URL") or DEFAULT_DAEMON_URL,
        help=f"eventmem daemon base URL (default: {DEFAULT_DAEMON_URL})",
    )
    parser.add_argument(
        "--daemon-token",
        default=_env_str("EVENTMEM_MCP_DAEMON_TOKEN"),
        help="bearer token for the daemon (prefer a token file or env over argv)",
    )
    parser.add_argument(
        "--daemon-token-file",
        default=_env_str("EVENTMEM_MCP_DAEMON_TOKEN_FILE"),
        help="read the daemon token from a file",
    )
    parser.add_argument(
        "--expect-db-id",
        default=_env_str("EVENTMEM_MCP_EXPECT_DB_ID"),
        help="refuse to talk to a daemon whose /api/health db_id differs",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=env_timeout if env_timeout is not None else DEFAULT_TIMEOUT,
        help=f"per-request daemon timeout in seconds (default: {DEFAULT_TIMEOUT:g})",
    )
    parser.add_argument(
        "--no-local-launch",
        action="store_true",
        default=bool(env_no_local_launch),
        help=(
            "never start a local daemon on demand "
            "(env: EVENTMEM_MCP_NO_LOCAL_LAUNCH or EVENTMEM_NO_LOCAL_LAUNCH=1)"
        ),
    )
    parser.add_argument(
        "--agent",
        default=_env_str("EVENTMEM_MCP_AGENT") or DEFAULT_AGENT,
        help=f"source label written with events (default: {DEFAULT_AGENT})",
    )
    parser.add_argument(
        "--host",
        default=_env_str("EVENTMEM_MCP_HOST") or DEFAULT_HTTP_HOST,
        help=f"HTTP bind host (default: {DEFAULT_HTTP_HOST})",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=env_port if env_port is not None else DEFAULT_HTTP_PORT,
        help=f"HTTP bind port (default: {DEFAULT_HTTP_PORT})",
    )
    parser.add_argument(
        "--path",
        default=_env_str("EVENTMEM_MCP_PATH") or DEFAULT_HTTP_PATH,
        help=f"HTTP mount path (default: {DEFAULT_HTTP_PATH})",
    )
    parser.add_argument(
        "--auth-token",
        default=_env_str("EVENTMEM_MCP_AUTH_TOKEN"),
        help="static Bearer token required by the HTTP transport (env: EVENTMEM_MCP_AUTH_TOKEN)",
    )
    parser.add_argument(
        "--auth-token-file",
        default=_env_str("EVENTMEM_MCP_AUTH_TOKEN_FILE"),
        help="read the HTTP Bearer token from a file",
    )
    parser.add_argument(
        "--auth-mode",
        choices=AUTH_MODES,
        default=(_env_str("EVENTMEM_MCP_AUTH_MODE") or "bearer").strip().lower(),
        help="HTTP authentication mode: static bearer (default) or single-user OAuth 2.0",
    )
    parser.add_argument(
        "--public-url",
        default=_env_str("EVENTMEM_MCP_PUBLIC_URL"),
        help="public HTTPS origin used in OAuth metadata (required for --auth-mode oauth)",
    )
    parser.add_argument(
        "--oauth-config",
        default=_env_str("EVENTMEM_MCP_OAUTH_CONFIG") or DEFAULT_OAUTH_CONFIG,
        help=f"OAuth client/signing/password config file (default: {DEFAULT_OAUTH_CONFIG})",
    )
    parser.add_argument(
        "--oauth-state",
        default=_env_str("EVENTMEM_MCP_OAUTH_STATE") or DEFAULT_OAUTH_STATE,
        help=f"refresh-token state file (default: {DEFAULT_OAUTH_STATE})",
    )
    parser.add_argument(
        "--stateless-http",
        action=argparse.BooleanOptionalAction,
        default=(
            _env_bool("EVENTMEM_MCP_STATELESS_HTTP")
            if _env_bool("EVENTMEM_MCP_STATELESS_HTTP") is not None
            else True
        ),
        help="do not require Mcp-Session-Id for streamable-http (default: enabled)",
    )
    parser.add_argument(
        "--json-response",
        action=argparse.BooleanOptionalAction,
        default=(
            _env_bool("EVENTMEM_MCP_JSON_RESPONSE")
            if _env_bool("EVENTMEM_MCP_JSON_RESPONSE") is not None
            else False
        ),
        help="reply to streamable-http POSTs with JSON instead of SSE (default: off)",
    )
    parser.add_argument(
        "--allowed-hosts",
        action="append",
        default=None,
        help="additional allowed Host header patterns (repeatable; supports *.example.com)",
    )
    parser.add_argument(
        "--allowed-origins",
        action="append",
        default=None,
        help="additional allowed Origin values (repeatable; supports https://*.example.com)",
    )
    parser.add_argument(
        "--log-level",
        default=_env_str("EVENTMEM_MCP_LOG_LEVEL") or DEFAULT_LOG_LEVEL,
        help=f"stderr log level (default: {DEFAULT_LOG_LEVEL})",
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    return parser


def settings_from_args(argv: list[str] | None = None) -> Settings:
    """Parse argv and environment into validated settings."""

    args = _build_parser().parse_args(argv)

    # An explicit token file wins over an inline token (including one supplied
    # through the environment): deployment files are easier to protect than
    # shell history or a process table.
    daemon_token = args.daemon_token
    if args.daemon_token_file:
        daemon_token = _read_secret_file(args.daemon_token_file, "daemon token")

    auth_token = args.auth_token
    if args.auth_token_file:
        auth_token = _read_secret_file(args.auth_token_file, "MCP auth token")

    hosts = args.allowed_hosts
    if hosts is None:
        hosts = _env_list("EVENTMEM_MCP_ALLOWED_HOSTS") or []
    origins = args.allowed_origins
    if origins is None:
        origins = _env_list("EVENTMEM_MCP_ALLOWED_ORIGINS") or []

    public_url = args.public_url
    auth_mode = (args.auth_mode or "").strip().lower()
    if auth_mode == "oauth":
        # Resolve public_url and validate the client/signing material before
        # constructing Settings, so a bad oauth-init deployment fails at startup
        # with a user-facing ConfigError instead of an ASGI traceback.
        from .oauth import load_oauth_config

        oauth_config = load_oauth_config(args.oauth_config)
        public_url = args.public_url or oauth_config.public_url

    return Settings(
        transport=args.transport,
        read_only=bool(args.read_only),
        daemon_url=args.daemon_url,
        daemon_token=daemon_token,
        expect_db_id=args.expect_db_id,
        timeout=args.timeout,
        no_local_launch=bool(args.no_local_launch),
        agent=args.agent,
        http_host=args.host,
        http_port=args.port,
        http_path=args.path,
        auth_mode=auth_mode,
        auth_token=auth_token,
        public_url=public_url,
        oauth_config=args.oauth_config,
        oauth_state=args.oauth_state,
        stateless_http=bool(args.stateless_http),
        json_response=bool(args.json_response),
        allowed_hosts=tuple(hosts),
        allowed_origins=tuple(origins),
        log_level=args.log_level,
    )
