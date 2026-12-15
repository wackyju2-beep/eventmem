"""HTTP transport assembly and reverse-proxy-friendly header validation."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from starlette.applications import Starlette
from starlette.datastructures import Headers
from starlette.responses import PlainTextResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from .auth import AuthMiddleware, StaticBearerAuthenticator
from .config import Settings
from .daemon import DaemonClient
from .oauth import (
    OAuthBearerAuthenticator,
    OAuthProvider,
    provider_from_settings,
)

logger = logging.getLogger("eventmem_mcp.http")


def _split_host(value: str) -> tuple[str, str] | None:
    """Split ``host[:port]`` into a lower-case host and port string.

    Returns ``None`` for malformed values, including unbracketed IPv6 and
    user-info.  An empty port means "not specified".
    """

    value = (value or "").strip().lower()
    if not value or any(ch in value for ch in " /\\@?#"):
        return None
    if value.startswith("["):
        end = value.find("]")
        if end == -1:
            return None
        hostname = value[1:end]
        rest = value[end + 1 :]
        if rest and not rest.startswith(":"):
            return None
        port = rest[1:] if rest else ""
    else:
        if value.count(":") > 1:
            return None
        hostname, separator, port = value.partition(":")
        if not separator:
            port = ""
    if not hostname:
        return None
    if port and port != "*":
        if not port.isdigit():
            return None
        port_number = int(port)
        if not 0 <= port_number <= 65535:
            return None
    return hostname, port


def _host_matches(pattern: str, host_header: str) -> bool:
    parsed_host = _split_host(host_header)
    parsed_pattern = _split_host(pattern)
    if parsed_host is None or parsed_pattern is None:
        return False
    hostname, port = parsed_host
    pattern_host, pattern_port = parsed_pattern
    if pattern_port == "*":
        if not port:
            return False
    elif pattern_port and pattern_port != port:
        return False

    if pattern_host.startswith("*."):
        suffix = pattern_host[1:]  # ".ts.net"
        return hostname.endswith(suffix) and len(hostname) > len(suffix)
    return hostname == pattern_host


def _origin_matches(pattern: str, origin: str) -> bool:
    try:
        parsed_origin = urlsplit(origin)
        parsed_pattern = urlsplit(pattern)
    except ValueError:
        return False
    if parsed_origin.scheme not in {"http", "https"} or not parsed_origin.netloc:
        return False
    if parsed_origin.path not in {"", "/"} or parsed_origin.query or parsed_origin.fragment:
        return False
    scheme = parsed_origin.scheme.lower()
    if scheme != parsed_pattern.scheme.lower():
        return False

    parsed_host = _split_host(parsed_origin.netloc)
    parsed_pattern_host = _split_host(parsed_pattern.netloc)
    if parsed_host is None or parsed_pattern_host is None:
        return False
    hostname, port = parsed_host
    pattern_host, pattern_port = parsed_pattern_host
    if pattern_port != "*":
        # Browsers omit the default port from Origin (https://host, not
        # https://host:443).  Compare the effective port so an allow entry with
        # an explicit default port is not spuriously rejected.
        default_port = "443" if scheme == "https" else "80"
        if (port or default_port) != (pattern_port or default_port):
            return False

    if pattern_host.startswith("*."):
        suffix = pattern_host[1:]
        return hostname.endswith(suffix) and len(hostname) > len(suffix)
    return hostname == pattern_host


def needs_custom_guard(settings: Settings) -> bool:
    """True when an allowed pattern needs semantics the MCP SDK lacks.

    MCP SDK 1.30 understands exact hosts and ``host:*`` but not ``*.suffix``.
    In that case DNS-rebinding protection is disabled in the SDK and the exact
    same checks are enforced by :class:`HostOriginGuard` below.
    """

    return any(host.startswith("*.") for host in settings.allowed_hosts) or any(
        "://*." in origin for origin in settings.allowed_origins
    )


def sdk_hosts(patterns: tuple[str, ...]) -> list[str]:
    """Expand bare hosts so the SDK also accepts an explicit port."""

    out: list[str] = []
    for pattern in patterns:
        if pattern not in out:
            out.append(pattern)
        if pattern.endswith(":*") or pattern.startswith("*."):
            continue
        if pattern.startswith("[") and pattern.endswith("]"):
            expanded = f"{pattern}:*"
        elif ":" not in pattern:
            expanded = f"{pattern}:*"
        else:
            continue
        if expanded not in out:
            out.append(expanded)
    return out


class HostOriginGuard:
    """Validate Host / Origin for wildcard patterns (DNS-rebinding protection).

    The SDK's own middleware only supports exact entries and ``host:*``
    prefixes.  This middleware supports those too, plus ``*.suffix`` for
    Tailscale Funnel-style domains.  It is installed for wildcard patterns and
    for all OAuth-mode routes, because the latter live outside the SDK's MCP
    endpoint; otherwise the SDK's middleware remains in charge.
    """

    def __init__(
        self,
        app: ASGIApp,
        *,
        allowed_hosts: tuple[str, ...],
        allowed_origins: tuple[str, ...],
    ) -> None:
        self.app = app
        self.allowed_hosts = allowed_hosts
        self.allowed_origins = allowed_origins

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        host = headers.get("host")
        if not host or not any(_host_matches(pattern, host) for pattern in self.allowed_hosts):
            logger.debug("rejected request with an invalid Host header")
            await PlainTextResponse("Invalid Host header", status_code=421)(
                scope, receive, send
            )
            return

        origin = headers.get("origin")
        if origin and not any(
            _origin_matches(pattern, origin) for pattern in self.allowed_origins
        ):
            logger.debug("rejected request with an invalid Origin header")
            await PlainTextResponse("Invalid Origin header", status_code=403)(
                scope, receive, send
            )
            return

        await self.app(scope, receive, send)


def _register_oauth_routes(mcp: FastMCP, provider: OAuthProvider) -> None:
    """Expose discovery and the two OAuth endpoints as public FastMCP routes."""

    # FastMCP copies custom routes into the ASGI app when streamable_http_app()
    # is first called, so these must be registered before that call.
    mcp.custom_route(
        provider.protected_resource_path,
        methods=["GET"],
        name="oauth-protected-resource",
    )(provider.protected_resource)
    mcp.custom_route(
        provider.protected_resource_path_for_mcp,
        methods=["GET"],
        name="oauth-protected-resource-mcp",
    )(provider.protected_resource)
    mcp.custom_route(
        "/.well-known/oauth-authorization-server",
        methods=["GET"],
        name="oauth-authorization-server",
    )(provider.authorize_metadata)
    mcp.custom_route(
        "/oauth/authorize",
        methods=["GET", "POST"],
        name="oauth-authorize",
    )(provider.authorize)
    mcp.custom_route(
        "/oauth/token",
        methods=["POST"],
        name="oauth-token",
    )(provider.token)


def build_http_app(
    mcp: FastMCP,
    settings: Settings,
    *,
    oauth_provider: OAuthProvider | None = None,
    daemon_client: DaemonClient | None = None,
) -> Starlette:
    """Build the Streamable HTTP ASGI app with auth and header validation.

    ``oauth_provider`` is an injection point for tests and embedders.  When it
    is omitted in OAuth mode the config is loaded from ``settings.oauth_config``.
    """

    # OAuth routes live outside the SDK's MCP endpoint, so the guard must also
    # cover them even when every configured host is an exact name.  Otherwise a
    # DNS-rebinding request could reach the public discovery/authorization
    # handlers with an attacker-controlled Host header.
    custom_guard = needs_custom_guard(settings) or settings.auth_mode == "oauth"
    mcp.settings.transport_security = TransportSecuritySettings(
        enable_dns_rebinding_protection=not custom_guard,
        allowed_hosts=[] if custom_guard else sdk_hosts(settings.allowed_hosts),
        allowed_origins=[] if custom_guard else list(settings.allowed_origins),
    )

    public_paths: frozenset[str] = frozenset()
    www_authenticate = 'Bearer realm="eventmem-mcp"'
    if settings.auth_mode == "oauth":
        provider = oauth_provider or provider_from_settings(settings)
        public_paths = provider.public_paths
        www_authenticate = provider.challenge
        authenticator: object = OAuthBearerAuthenticator(provider)
        _register_oauth_routes(mcp, provider)
    else:
        if not settings.auth_token:
            # Settings validation already prevents this; keep the invariant local.
            raise ValueError("HTTP transport requires a non-empty auth token")
        authenticator = StaticBearerAuthenticator(settings.auth_token)

    app = mcp.streamable_http_app()
    if daemon_client is not None:
        # FastMCP's lifespan runs once per stateless HTTP request, so it must
        # not own the shared daemon client.  Close the pool when the ASGI app
        # itself shuts down, after the MCP session manager has stopped.
        inner_lifespan = app.router.lifespan_context

        @asynccontextmanager
        async def lifespan(starlette_app):
            try:
                async with inner_lifespan(starlette_app):
                    yield
            finally:
                await daemon_client.aclose()

        app.router.lifespan_context = lifespan
    if custom_guard:
        app.add_middleware(
            HostOriginGuard,
            allowed_hosts=settings.allowed_hosts,
            allowed_origins=settings.allowed_origins,
        )
    app.add_middleware(
        AuthMiddleware,
        authenticator=authenticator,
        www_authenticate=www_authenticate,
        public_paths=public_paths,
    )
    return app
