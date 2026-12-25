"""HTTP authentication for the eventmem MCP adapter.

Authentication is deliberately behind the small :class:`Authenticator`
protocol.  Static bearer tokens and the single-user OAuth 2.0 access-token
verifier share the same middleware; the transport and tool code do not know
which mode is active:

    authenticator = StaticBearerAuthenticator(settings.auth_token)
    app.add_middleware(AuthMiddleware, authenticator=authenticator)

OAuth's discovery, authorize, and token endpoints are public by design; the
caller passes their exact paths as ``public_paths`` so those handlers can
authenticate the client (or the end user) themselves.
"""

from __future__ import annotations

from contextvars import ContextVar
import hmac
import logging
from typing import Protocol

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

logger = logging.getLogger("eventmem_mcp.auth")

_WWW_AUTHENTICATE = 'Bearer realm="eventmem-mcp"'
CURRENT_AUTH_SCOPES: ContextVar[frozenset[str] | None] = ContextVar(
    "eventmem_mcp_auth_scopes", default=None
)


class Authenticator(Protocol):
    """Interface for an HTTP request authenticator."""

    async def authenticate(self, scope: Scope) -> bool: ...


class StaticBearerAuthenticator:
    """Compare a static Bearer token in constant time."""

    def __init__(self, token: str) -> None:
        if not token:
            raise ValueError("a non-empty token is required")
        self._token = token.encode("utf-8")

    async def authenticate(self, scope: Scope) -> bool:
        raw = Headers(scope=scope).get("authorization", "")
        scheme, separator, credentials = raw.partition(" ")
        if not separator or scheme.lower() != "bearer":
            return False
        return hmac.compare_digest(credentials.strip().encode("utf-8"), self._token)


class AuthMiddleware:
    """Reject HTTP requests without a valid Bearer token.

    This is the only place that inspects ``Authorization`` on the MCP route.  It
    never logs the header, the token, or the request path.
    """

    def __init__(
        self,
        app: ASGIApp,
        authenticator: Authenticator,
        *,
        www_authenticate: str = _WWW_AUTHENTICATE,
        public_paths: frozenset[str] = frozenset(),
    ) -> None:
        self.app = app
        self.authenticator = authenticator
        self.www_authenticate = www_authenticate
        self.public_paths = public_paths

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path = scope.get("path", "/")
        if path.rstrip("/") in self.public_paths:
            await self.app(scope, receive, send)
            return
        if await self.authenticator.authenticate(scope):
            state = scope.get("state")
            scopes = state.get("auth_scopes") if isinstance(state, dict) else None
            token = CURRENT_AUTH_SCOPES.set(scopes)
            try:
                await self.app(scope, receive, send)
            finally:
                CURRENT_AUTH_SCOPES.reset(token)
            return

        logger.debug("rejected an HTTP request without a valid bearer token")
        response = JSONResponse(
            {"error": "unauthorized"},
            status_code=401,
            headers={
                "WWW-Authenticate": self.www_authenticate,
                "Cache-Control": "no-store",
                "Pragma": "no-cache",
            },
        )
        await response(scope, receive, send)
