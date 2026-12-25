"""eventmem-gui — the Python half is only a dashboard API (a proxy).

The daemon serves its own GUI on ``127.0.0.1:9123``.  That address is useless to a client
that is not on the same machine: the desktop app talks to a remote backend over SSH, and a
browser on the laptop cannot open the remote box's loopback.  This plugin re-exports the
daemon's whole HTTP surface under the dashboard's own origin, so the page works wherever the
dashboard is reachable — with the dashboard's auth in front of it.

Nothing here touches memory: like ``eventmem-graph``, this plugin registers no hooks, no
tools and no provider.

Routes (mounted by the host at ``/api/plugins/eventmem-gui/``)::

    GET  /                  the daemon's index.html (and every asset under it)
    ANY  /api/…             the daemon's JSON routes, unchanged

Point it somewhere else with ``EVENTMEM_DAEMON_URL`` (e.g. when the dashboard and the
daemon are on different hosts).
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from typing import Optional

__all__ = ["register", "forward", "daemon_url", "DEFAULT_DAEMON", "PREFIX"]

#: Where the daemon listens unless the environment says otherwise.
DEFAULT_DAEMON = "http://127.0.0.1:9123"

#: The path the host mounts this plugin's API under; the desktop page hardcodes the same.
PREFIX = "/api/plugins/eventmem-gui"

#: The daemon may require a bearer token (``--token-file``). The proxy forwards the token
#: the browser supplied, or reads the daemon's own token file/env when the page did not.
TIMEOUT = 15.0

#: Deep Dreaming runs several model calls and tool loops, and model listing / probes
#: may hit slow remote endpoints, so these routes get a much longer deadline; the
#: desktop host awaits the proxy in a thread pool.
LONG_TIMEOUT = 180.0
_DREAM_LONG_ROUTE = re.compile(
    r"^(?:dream/runs(?:/\d+/(?:resume|followup))?|dream/(?:models|probe|incremental)"
    r"|dream/claims/[A-Za-z0-9._-]+/revise"
    r"|run-once|(?:recalibrate|backfill)/(?:preview|apply|start)"
    r"|embed/reembed|mem/graph/(?:events|semantic))$")


def _timeout_for(path: str) -> float:
    """Per-route timeout: Dreaming and heavy maintenance routes can take minutes."""
    route = path.lstrip("/")
    if route.startswith("api/"):
        route = route[4:]
    return LONG_TIMEOUT if _DREAM_LONG_ROUTE.match(route) else TIMEOUT


def daemon_token() -> str:
    """The daemon's token from ``EVENTMEM_DAEMON_TOKEN_FILE`` or ``EVENTMEM_DAEMON_TOKEN``."""
    path = os.environ.get("EVENTMEM_DAEMON_TOKEN_FILE", "").strip()
    if path:
        try:
            with open(path, "r", encoding="utf-8-sig") as handle:
                return handle.read().strip()
        except OSError:
            return ""
    return os.environ.get("EVENTMEM_DAEMON_TOKEN", "").strip()


def daemon_url() -> str:
    """The daemon's root, from ``EVENTMEM_DAEMON_URL`` or the loopback default."""
    return (os.environ.get("EVENTMEM_DAEMON_URL") or DEFAULT_DAEMON).rstrip("/")


def forward(method: str, path: str, *, query: str = "", body: Optional[bytes] = None,
            content_type: str = "", timeout: float = TIMEOUT,
            base: str = "", authorization: str = "") -> tuple[int, str, bytes]:
    """One request to the daemon: ``(status, content_type, body)``.

    Deliberately free of FastAPI so the proxy can be tested against a plain HTTP server,
    and so a bare interpreter can import this module without the dashboard's dependencies.
    """
    quoted = urllib.parse.quote(path.lstrip("/"), safe="/")
    url = f"{base or daemon_url()}/{quoted}"
    if query:
        url += "?" + query.lstrip("?")
    headers = {"User-Agent": "eventmem-dashboard-proxy/1"}
    token = authorization.strip()
    if not token:
        env_token = daemon_token()
        token = f"Bearer {env_token}" if env_token else ""
    if token:
        headers["Authorization"] = token
    if body is not None and content_type:
        headers["Content-Type"] = content_type
    class _NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, hdrs, newurl):
            return None

    request = urllib.request.Request(url, data=body or None, method=method, headers=headers)
    opener = urllib.request.build_opener(_NoRedirect())
    try:
        with opener.open(request, timeout=timeout) as response:
            return response.status, response.headers.get("Content-Type", ""), response.read()
    except urllib.error.HTTPError as exc:      # 4xx/5xx are answers, not failures
        return exc.code, exc.headers.get("Content-Type", "application/json"), exc.read()
    except Exception as exc:  # noqa: BLE001 - unreachable daemon is a 502 with a sentence
        payload = json.dumps({"error": f"eventmem daemon 不可达：{type(exc).__name__}: {exc}",
                              "daemon": base or daemon_url(),
                              "hint": "daemon 没起？`systemctl --user status eventmem-worker`；"
                                      "在别的机器上就用 EVENTMEM_DAEMON_URL 指过去"},
                             ensure_ascii=False).encode("utf-8")
        return 502, "application/json; charset=utf-8", payload


def register(ctx) -> None:  # noqa: ARG001 - the host passes its context
    return None


# --------------------------------------------------------------------------- routes

try:  # the dashboard process has fastapi; tests and a bare CLI import do not need it
    from fastapi import APIRouter, Request
    from fastapi.responses import Response
    from starlette.concurrency import run_in_threadpool

    router = APIRouter()

    _MAX_PROXY_BODY_BYTES = 16 * 1024 * 1024

    async def _handle(request: Request, path: str) -> Response:
        body: bytes | None = None
        if request.method in ("POST", "PUT", "PATCH"):
            raw_len = request.headers.get("content-length")
            if raw_len is not None and raw_len.strip() != "":
                try:
                    declared = int(raw_len.strip())
                except ValueError:
                    return Response(
                        content=json.dumps({"error": "invalid Content-Length"}).encode("utf-8"),
                        status_code=400,
                        media_type="application/json; charset=utf-8",
                    )
                if declared < 0:
                    return Response(
                        content=json.dumps({"error": "invalid Content-Length"}).encode("utf-8"),
                        status_code=400,
                        media_type="application/json; charset=utf-8",
                    )
                if declared > _MAX_PROXY_BODY_BYTES:
                    return Response(
                        content=json.dumps({"error": "request body too large"}).encode("utf-8"),
                        status_code=413,
                        media_type="application/json; charset=utf-8",
                    )
            chunks: list[bytes] = []
            total = 0
            async for chunk in request.stream():
                total += len(chunk)
                if total > _MAX_PROXY_BODY_BYTES:
                    return Response(
                        content=json.dumps({"error": "request body too large"}).encode("utf-8"),
                        status_code=413,
                        media_type="application/json; charset=utf-8",
                    )
                chunks.append(chunk)
            body = b"".join(chunks)
        status, ctype, data = await run_in_threadpool(
            forward,
            request.method,
            path,
            query=request.url.query,
            body=body,
            content_type=request.headers.get("content-type", ""),
            authorization=request.headers.get("authorization", ""),
            timeout=_timeout_for(path),
        )
        return Response(content=data, status_code=status, media_type=ctype or None)

    @router.api_route("/", methods=["GET"])
    async def gui_index(request: Request) -> Response:  # noqa: D401 - one line is enough
        return await _handle(request, "")

    @router.api_route("/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    async def gui_any(path: str, request: Request) -> Response:
        return await _handle(request, path)

except Exception:  # noqa: BLE001 - no fastapi here; the proxy core above still works
    router = None
