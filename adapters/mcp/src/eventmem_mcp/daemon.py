"""Async HTTP client for the eventmem daemon.

The MCP adapter must never open the SQLite database, import ``store.py``, or
load an embedding model.  Everything goes through the daemon's versioned HTTP
API, so this module is the only place that knows daemon routes.

Identity check: ``/api/health`` is the one unauthenticated endpoint.  We call it
without the bearer token first, verify that the service is actually an
``eventmem-daemon`` with API version 1, and only then attach the token to the
real memory request.  A wrong ``EVENTMEM_MCP_DAEMON_URL`` therefore cannot
receive the daemon token.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any

import httpx

from . import __version__
from .launcher import (
    LocalDaemonLauncher,
    local_http_endpoint,
    local_launch_disabled,
)

logger = logging.getLogger("eventmem_mcp.daemon")


class DaemonError(RuntimeError):
    """A daemon failure that is safe to show to an MCP client.

    ``kind`` is one of ``unavailable``, ``timeout``, ``http``, ``auth``,
    ``identity``.  ``status`` is the HTTP status when one was received.
    """

    def __init__(self, message: str, *, kind: str = "http", status: int | None = None):
        super().__init__(message)
        self.kind = kind
        self.status = status


def _truncate(value: str, limit: int = 300) -> str:
    value = " ".join(value.split())
    return value if len(value) <= limit else value[: limit - 1] + "…"


def _parse_json(response: httpx.Response) -> Any:
    try:
        return response.json()
    except ValueError:
        return None


def _error_detail(response: httpx.Response, data: Any) -> str:
    if isinstance(data, dict):
        error = data.get("error")
        if error not in (None, ""):
            if not isinstance(error, str):
                error = json.dumps(error, ensure_ascii=False)
            return _truncate(error)
    return _truncate(response.text) if response.text else ""


class DaemonClient:
    """Small typed wrapper around the eventmem daemon HTTP API."""

    def __init__(
        self,
        base_url: str,
        *,
        token: str | None = None,
        timeout: float = 8.0,
        expect_db_id: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        health_ttl: float = 30.0,
        clock: Any = None,
        local_launcher: Any = None,
        no_local_launch: bool = False,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._token = token or None
        self._timeout = float(timeout)
        self._expect_db_id = expect_db_id or None
        self._transport = transport
        self._health_ttl = float(health_ttl)
        self._clock = clock or time.monotonic
        self._health_checked_at: float | None = None
        self._health_data: dict[str, Any] | None = None
        self._client: httpx.AsyncClient | None = None
        self._client_loop: asyncio.AbstractEventLoop | None = None
        self._no_local_launch = bool(no_local_launch)
        self._local_launcher = (
            local_launcher
            if local_launcher is not None
            else LocalDaemonLauncher(
                self._base_url,
                no_local_launch=self._no_local_launch,
            )
        )
        self._launch_task: asyncio.Task[dict[str, Any] | None] | None = None
        self._launch_task_loop: asyncio.AbstractEventLoop | None = None

    def _new_client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            base_url=self._base_url,
            timeout=httpx.Timeout(self._timeout),
            transport=self._transport,
            trust_env=False,  # never send the daemon token through an HTTP proxy
            follow_redirects=False,
            headers={
                "Accept": "application/json",
                "User-Agent": f"eventmem-mcp/{__version__}",
            },
        )

    async def _get_client(self) -> httpx.AsyncClient:
        """Return a client bound to the current event loop.

        An ``httpx.AsyncClient`` owns a connection pool tied to the loop that
        created it.  The CLI builds this object before uvicorn's loop exists,
        and a startup probe may use a short-lived loop.  Creating the client
        lazily here (instead of in ``__init__``) keeps tool calls on the loop
        that is actually serving them.
        """

        loop = asyncio.get_running_loop()
        current = self._client
        if current is not None and (
            current.is_closed or self._client_loop is not loop
        ):
            if not current.is_closed:
                logger.debug("dropping daemon client bound to an older event loop")
            self._client = None
            self._client_loop = None

        if self._client is None:
            self._client = self._new_client()
            self._client_loop = loop
        return self._client

    async def aclose(self) -> None:
        current, self._client = self._client, None
        self._client_loop = None
        if current is not None:
            try:
                await current.aclose()
            except RuntimeError:  # pragma: no cover - shutdown from another loop
                pass

    # -- health / identity -------------------------------------------------
    async def probe(self) -> dict[str, Any]:
        """Force a fresh check that ``base_url`` is a compatible daemon.

        Tool calls use the cached :meth:`_ensure_health` path; ``probe`` is kept
        explicit for startup/diagnostic use and never serves a stale result.
        """

        # Use a throwaway client: startup probes may run in ``asyncio.run()``
        # before the server loop exists.  Never hand that loop's pool to the
        # long-running server.
        async with self._new_client() as probe_client:
            return await self._refresh_health(client=probe_client)

    def _invalidate_health(self) -> None:
        self._health_checked_at = None
        self._health_data = None

    def _cached_health(self) -> dict[str, Any] | None:
        if (
            self._health_data is not None
            and self._health_checked_at is not None
            and self._clock() - self._health_checked_at < self._health_ttl
        ):
            return self._health_data
        return None

    def _can_launch_local(self) -> bool:
        if self._no_local_launch:
            return False
        if local_launch_disabled():
            return False
        return local_http_endpoint(self._base_url) is not None

    async def _refresh_health_once(
        self, *, client: httpx.AsyncClient | None = None
    ) -> dict[str, Any]:
        data = await self._request(
            "GET", "/api/health", auth=False, client=client
        )
        self._validate_health(data)
        self._health_checked_at = self._clock()
        self._health_data = data
        return data

    def _forget_launch_task(
        self, task: asyncio.Task[dict[str, Any] | None]
    ) -> None:
        if self._launch_task is task:
            self._launch_task = None
            self._launch_task_loop = None
        if not task.cancelled():
            # Retrieve the exception so a cancelled waiter cannot leave an
            # unhandled-task warning when startup reports identity/HTTP errors.
            task.exception()

    async def _launch_local_daemon_once(self) -> dict[str, Any] | None:
        """Spawn and poll once; result is shared by concurrent cold-start callers."""

        if not self._can_launch_local():
            return None
        cached = self._cached_health()
        if cached is not None:
            return cached
        try:
            spawned = self._local_launcher.spawn()
        except Exception:
            logger.debug(
                "local daemon launcher raised; continuing without launch",
                exc_info=True,
            )
            return None
        if not spawned:
            return None

        startup_timeout = float(
            getattr(self._local_launcher, "startup_timeout", 6.0)
        )
        poll_interval = float(
            getattr(self._local_launcher, "poll_interval", 0.15)
        )
        if startup_timeout <= 0:
            return None
        if poll_interval <= 0:
            poll_interval = 0.15
        deadline = time.monotonic() + startup_timeout
        async with self._new_client() as poll_client:
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                await asyncio.sleep(min(poll_interval, remaining))
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return None
                try:
                    return await asyncio.wait_for(
                        self._refresh_health_once(client=poll_client),
                        timeout=remaining,
                    )
                except DaemonError as exc:
                    if exc.kind in ("unavailable", "timeout"):
                        continue
                    # Wrong identity/service, HTTP error, or auth failure during
                    # startup: abort immediately and surface that specific error.
                    raise
                except asyncio.TimeoutError:
                    return None

    async def _launch_local_daemon(self) -> dict[str, Any] | None:
        """Spawn a loopback daemon at most once per cold-start burst.

        Called only after an explicit health probe returned ``unavailable``.
        A missing launcher, spawn failure, identity/http error during polling,
        or timeout returns ``None``; the caller then re-raises the original
        readable ``DaemonError``.  Concurrent cold-start callers await one
        shared startup task and observe the same result.
        """

        if self._local_launcher is None or not self._can_launch_local():
            return None
        cached = self._cached_health()
        if cached is not None:
            return cached
        loop = asyncio.get_running_loop()
        task = self._launch_task
        if task is not None and self._launch_task_loop is loop:
            return await asyncio.shield(task)
        task = asyncio.create_task(self._launch_local_daemon_once())
        self._launch_task = task
        self._launch_task_loop = loop
        task.add_done_callback(self._forget_launch_task)
        return await asyncio.shield(task)

    async def _refresh_health(
        self, *, client: httpx.AsyncClient | None = None
    ) -> dict[str, Any]:
        try:
            return await self._refresh_health_once(client=client)
        except DaemonError as exc:
            self._invalidate_health()
            if exc.kind == "unavailable":
                launched = await self._launch_local_daemon()
                if launched is not None:
                    return launched
            raise

    async def _ensure_health(self) -> dict[str, Any]:
        """Return the cached identity check, refreshing at most every TTL.

        A cached success is safe because the daemon's ``db_id``/API/schema
        cannot change without a restart, and a restart is caught by the next
        TTL expiry.  Any connection error or 5xx from a real request clears the
        cache immediately so the next call re-checks instead of trusting a
        stale identity.
        """

        cached = self._cached_health()
        if cached is not None:
            return cached
        return await self._refresh_health()

    def _validate_health(self, data: dict[str, Any]) -> None:
        service = data.get("service")
        if data.get("status") != "ok" or service != "eventmem-daemon":
            raise DaemonError(
                "the configured URL is not an eventmem daemon "
                f"(GET /api/health returned status={data.get('status')!r}, service={service!r}); "
                "check EVENTMEM_MCP_DAEMON_URL",
                kind="identity",
            )
        api = data.get("api")
        if api != 1:
            raise DaemonError(
                f"unsupported eventmem daemon API version: {api!r} (this adapter expects 1); "
                "upgrade or downgrade the adapter to match the daemon",
                kind="identity",
            )
        schema = data.get("schema")
        if not isinstance(schema, int) or schema < 1:
            raise DaemonError(
                "eventmem daemon health response has no usable schema version; "
                "the daemon may be too old",
                kind="identity",
            )
        if self._expect_db_id and data.get("db_id") != self._expect_db_id:
            raise DaemonError(
                "eventmem daemon db_id mismatch: "
                f"expected {self._expect_db_id!r}, got {data.get('db_id')!r}",
                kind="identity",
            )

    # -- request plumbing --------------------------------------------------
    async def _request(
        self,
        method: str,
        path: str,
        *,
        json_body: Any = None,
        auth: bool = True,
        client: httpx.AsyncClient | None = None,
    ) -> dict[str, Any]:
        reused_health_cache = auth and self._cached_health() is not None
        if auth:
            # Match the DSH adapter: verify the service before sending a token
            # to a potentially unrelated local port.
            await self._ensure_health()

        headers: dict[str, str] = {}
        if auth and self._token:
            headers["Authorization"] = f"Bearer {self._token}"

        http_client = client if client is not None else await self._get_client()
        attempts = 0
        while True:
            attempts += 1
            try:
                response = await http_client.request(
                    method, path, json=json_body, headers=headers
                )
                break
            except httpx.TimeoutException:
                self._invalidate_health()
                raise DaemonError(
                    f"eventmem daemon did not respond within {self._timeout:g}s; "
                    "check that the daemon is running and responsive",
                    kind="timeout",
                ) from None
            except httpx.ConnectError:
                self._invalidate_health()
                if attempts == 1 and reused_health_cache and self._can_launch_local():
                    await self._refresh_health(client=http_client)
                    continue
                raise DaemonError(
                    f"cannot reach eventmem daemon at {self._base_url}; "
                    "start it with `eventmem-daemon` or check EVENTMEM_MCP_DAEMON_URL",
                    kind="unavailable",
                ) from None
            except httpx.HTTPError:
                self._invalidate_health()
                raise DaemonError(
                    f"cannot reach eventmem daemon at {self._base_url}; "
                    "start it with `eventmem-daemon` or check EVENTMEM_MCP_DAEMON_URL",
                    kind="unavailable",
                ) from None

        data = _parse_json(response)

        if response.status_code >= 500:
            self._invalidate_health()

        if response.status_code == 401:
            raise DaemonError(
                "eventmem daemon rejected the token (401); set EVENTMEM_MCP_DAEMON_TOKEN "
                "(or --daemon-token-file) to the token configured for the daemon",
                kind="auth",
                status=401,
            )
        if response.status_code == 403:
            detail = _error_detail(response, data)
            raise DaemonError(
                "eventmem daemon refused the request (403)"
                + (f": {detail}" if detail else ""),
                kind="auth",
                status=403,
            )
        if response.status_code == 404:
            raise DaemonError(
                f"eventmem daemon has no route {method} {path} (404); "
                "this adapter may be newer than the daemon",
                kind="http",
                status=404,
            )
        if not 200 <= response.status_code < 300:
            detail = _error_detail(response, data)
            raise DaemonError(
                f"eventmem daemon returned HTTP {response.status_code}"
                + (f": {detail}" if detail else ""),
                kind="http",
                status=response.status_code,
            )
        if not isinstance(data, dict):
            raise DaemonError(
                f"eventmem daemon returned a non-JSON response for {method} {path}",
                kind="http",
                status=response.status_code,
            )
        return data

    # -- API ---------------------------------------------------------------
    async def recall(
        self,
        *,
        query: str,
        budget_tokens: int | None = None,
        session: str | None = None,
        reset: bool = False,
        after: str | int | None = None,
        before: str | int | None = None,
        include_stale: bool = False,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"query": query}
        if budget_tokens is not None:
            payload["budget_tokens"] = budget_tokens
        if session:
            payload["session"] = session
        if reset:
            payload["reset"] = True
        if after is not None:
            payload["after"] = after
        if before is not None:
            payload["before"] = before
        if include_stale:
            payload["include_stale"] = True
        return await self._request("POST", "/api/mem/recall", json_body=payload)

    async def front_user(self) -> str:
        data = await self._request("GET", "/api/mem/front/user")
        prompt = data.get("system_prompt")
        if not isinstance(prompt, str):
            raise DaemonError(
                "eventmem daemon returned an unexpected /api/mem/front/user payload",
                kind="http",
            )
        return prompt

    async def archive(self) -> dict[str, Any]:
        return await self._request("GET", "/api/mem/archive")

    async def neighbors(
        self,
        event_id: int,
        *,
        rels: list[str] | None = None,
        depth: int = 1,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"event_id": event_id, "depth": depth}
        if rels:
            payload["rels"] = list(rels)
        return await self._request("POST", "/api/mem/neighbors", json_body=payload)

    async def add_event(self, payload: dict[str, Any]) -> dict[str, Any]:
        data = await self._request("POST", "/api/mem/events", json_body=payload)
        if data.get("ok") is False:
            raise DaemonError(
                str(data.get("error") or "eventmem daemon rejected the event"),
                kind="http",
            )
        return data

    async def add_link(
        self,
        src: int,
        dst: int,
        rel: str,
        conf: float = 1.0,
    ) -> dict[str, Any]:
        data = await self._request(
            "POST",
            "/api/mem/links",
            json_body={"src": src, "dst": dst, "rel": rel, "conf": conf},
        )
        if data.get("ok") is False:
            raise DaemonError(
                str(data.get("error") or "eventmem daemon rejected the link"),
                kind="http",
            )
        return data
