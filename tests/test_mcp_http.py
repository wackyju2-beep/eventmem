#!/usr/bin/env python3
"""Protocol-level tests for the MCP adapter's Streamable HTTP transport."""

from __future__ import annotations

import asyncio
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ADAPTER_SRC = ROOT / "adapters" / "mcp" / "src"
if str(ADAPTER_SRC) not in sys.path:
    sys.path.insert(0, str(ADAPTER_SRC))

try:
    import mcp  # noqa: F401
    import httpx
    from mcp.client.session import ClientSession
    from mcp.client.streamable_http import streamable_http_client
    from starlette.testclient import TestClient
except ImportError:
    HAVE_MCP = False
else:
    HAVE_MCP = True
    from eventmem_mcp.config import Settings
    from eventmem_mcp.daemon import DaemonClient
    from eventmem_mcp.http import build_http_app
    from eventmem_mcp.tools import build_server

SKIP_REASON = "install adapter extras: uv pip install -e adapters/mcp"
TOKEN = "test-token-123"
PATH = "/secret-abc/mcp"
INITIALIZE = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
        "protocolVersion": "2025-06-18",
        "capabilities": {},
        "clientInfo": {"name": "eventmem-test", "version": "1"},
    },
}


@unittest.skipUnless(HAVE_MCP, SKIP_REASON)
class StreamableHttpTests(unittest.TestCase):
    def setUp(self):
        self.settings = Settings(
            transport="streamable-http",
            auth_token=TOKEN,
            http_path=PATH,
            allowed_hosts=("*.ts.net",),
            allowed_origins=("https://*.ts.net",),
        )
        daemon = DaemonClient("http://daemon.test", timeout=0.5, transport=httpx.MockTransport(self._daemon))
        self.server = build_server(self.settings, daemon)
        self.app = build_http_app(self.server, self.settings)
        self.client = TestClient(self.app, base_url="http://127.0.0.1:9137")
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)

    @staticmethod
    def _daemon(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "status": "ok",
                "service": "eventmem-daemon",
                "api": 1,
                "schema": 27,
                "db_id": "test-db",
            },
        )

    def _headers(self, **overrides) -> dict:
        headers = {
            "Accept": "application/json, text/event-stream",
            "Content-Type": "application/json",
            "Authorization": f"Bearer {TOKEN}",
        }
        headers.update(overrides)
        return headers

    def _post(self, path: str = PATH, headers: dict | None = None):
        return self.client.post(path, json=INITIALIZE, headers=headers or self._headers())

    def test_missing_and_wrong_token_are_rejected(self):
        response = self.client.post(
            PATH,
            json=INITIALIZE,
            headers={"Accept": "application/json, text/event-stream"},
        )
        self.assertEqual(response.status_code, 401)
        self.assertIn("Bearer", response.headers["www-authenticate"])
        self.assertEqual(response.json(), {"error": "unauthorized"})

        response = self._post(headers=self._headers(Authorization="Bearer wrong"))
        self.assertEqual(response.status_code, 401)

    def test_correct_token_initializes(self):
        response = self._post()
        self.assertEqual(response.status_code, 200)
        self.assertIn("text/event-stream", response.headers["content-type"])
        self.assertIn('"serverInfo"', response.text)

    def test_custom_path_is_mounted_and_default_path_is_absent(self):
        self.assertEqual(self._post(PATH).status_code, 200)
        self.assertEqual(self._post("/mcp").status_code, 404)

    def test_allowed_host_wildcard_and_port(self):
        self.assertEqual(self._post(headers=self._headers(Host="demo.tailnet.ts.net")).status_code, 200)
        self.assertEqual(
            self._post(headers=self._headers(Host="demo.tailnet.ts.net:443")).status_code,
            200,
        )
        self.assertEqual(
            self._post(headers=self._headers(Host="evil.example.com")).status_code, 421
        )

    def test_allowed_origin_wildcard(self):
        allowed = self._headers(
            Host="demo.tailnet.ts.net", Origin="https://demo.tailnet.ts.net"
        )
        self.assertEqual(self._post(headers=allowed).status_code, 200)
        rejected = self._headers(Host="demo.tailnet.ts.net", Origin="https://evil.example.com")
        response = self._post(headers=rejected)
        self.assertEqual(response.status_code, 403)
        self.assertIn("Invalid Origin", response.text)

    def test_origin_default_port_matches_omitted_port(self):
        settings = Settings(
            transport="streamable-http",
            auth_token=TOKEN,
            http_path=PATH,
            allowed_hosts=("*.ts.net",),
            allowed_origins=("https://demo.tailnet.ts.net:443",),
        )
        daemon = DaemonClient(
            "http://daemon.test",
            timeout=0.5,
            transport=httpx.MockTransport(self._daemon),
        )
        app = build_http_app(build_server(settings, daemon), settings)
        with TestClient(app, base_url="http://127.0.0.1:9137") as client:
            response = client.post(
                PATH,
                json=INITIALIZE,
                headers=self._headers(
                    Host="demo.tailnet.ts.net",
                    Origin="https://demo.tailnet.ts.net",
                ),
            )
        self.assertEqual(response.status_code, 200, response.text)

    def test_missing_origin_is_allowed(self):
        # Non-browser MCP clients commonly omit Origin; only a present Origin
        # should be checked.  This is also the behavior of the MCP SDK.
        response = self._post(
            headers=self._headers(Host="demo.tailnet.ts.net")
        )
        self.assertEqual(response.status_code, 200, response.text)

    def test_stateless_http_is_the_default(self):
        self.assertTrue(self.settings.stateless_http)
        first = self._post()
        self.assertEqual(first.status_code, 200)
        self.assertIsNone(first.headers.get("mcp-session-id"))
        # A fresh initialize without Mcp-Session-Id is valid in stateless mode.
        second = self._post()
        self.assertEqual(second.status_code, 200)
        self.assertIsNone(second.headers.get("mcp-session-id"))

    def test_auth_runs_before_host_validation(self):
        # No token + bad Host must be a 401, not a 421: an unauthenticated caller
        # should not learn whether a proxy hostname is allowed.
        response = self.client.post(
            PATH,
            json=INITIALIZE,
            headers={
                "Accept": "application/json, text/event-stream",
                "Host": "evil.example.com",
            },
        )
        self.assertEqual(response.status_code, 401)

    def test_build_http_app_requires_token(self):
        settings = Settings(transport="streamable-http", auth_token=TOKEN)
        settings.auth_token = None
        with self.assertRaises(ValueError):
            build_http_app(self.server, settings)

    def test_default_http_bind_and_path(self):
        settings = Settings(transport="streamable-http", auth_token=TOKEN)
        self.assertEqual(settings.http_host, "127.0.0.1")
        self.assertEqual(settings.http_port, 9137)
        self.assertEqual(settings.http_path, "/mcp")


@unittest.skipUnless(HAVE_MCP, SKIP_REASON)
class StatelessToolCallLifecycleTests(unittest.TestCase):
    """Regression: FastMCP runs its lifespan per stateless request.

    The shared daemon client must survive that per-request lifespan, and a
    startup probe in a throwaway loop must not poison the client used by the
    server loop.
    """

    @staticmethod
    def _daemon(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/api/health":
            return httpx.Response(
                200,
                json={
                    "status": "ok",
                    "service": "eventmem-daemon",
                    "api": 1,
                    "schema": 27,
                    "db_id": "test-db",
                },
            )
        if path == "/api/mem/archive":
            return httpx.Response(
                200,
                json={
                    "projects": [],
                    "sessions": [],
                    "preferences": {"text": "pref"},
                },
            )
        if path == "/api/mem/front/user":
            return httpx.Response(200, json={"system_prompt": "pref"})
        if path == "/api/mem/recall":
            return httpx.Response(
                200, json={"block": "[eventmem] hi\n#1 event", "hint": ""}
            )
        return httpx.Response(404, json={"error": f"no route {path}"})

    async def _serve(self, daemon_client: DaemonClient) -> None:
        settings = Settings(
            transport="streamable-http",
            auth_token=TOKEN,
            http_path=PATH,
            stateless_http=True,
        )
        mcp = build_server(settings, daemon_client)
        app = build_http_app(mcp, settings, daemon_client=daemon_client)
        transport = httpx.ASGITransport(app=app)

        async with app.router.lifespan_context(app):
            async with httpx.AsyncClient(
                transport=transport,
                base_url="http://127.0.0.1:9137",
                headers={"Authorization": f"Bearer {TOKEN}"},
            ) as http_client:
                async with streamable_http_client(
                    f"http://127.0.0.1:9137{PATH}",
                    http_client=http_client,
                ) as (read_stream, write_stream, _):
                    async with ClientSession(read_stream, write_stream) as session:
                        await session.initialize()
                        tools = await session.list_tools()
                        self.assertIn(
                            "mem_warmup", {tool.name for tool in tools.tools}
                        )

                        warm = await session.call_tool("mem_warmup", {})
                        warm_text = "".join(
                            getattr(block, "text", "")
                            for block in warm.content
                            if getattr(block, "type", "") == "text"
                        )
                        self.assertFalse(warm.isError, warm_text)
                        self.assertIn("pref", warm_text)

                        recall = await session.call_tool(
                            "mem_recall", {"query": "lifecycle"}
                        )
                        recall_text = "".join(
                            getattr(block, "text", "")
                            for block in recall.content
                            if getattr(block, "type", "") == "text"
                        )
                        self.assertFalse(recall.isError, recall_text)
                        self.assertIn("#1", recall_text)

    def test_startup_probe_then_two_tool_calls_use_live_client(self):
        daemon_client = DaemonClient(
            "http://daemon.test",
            token="daemon-token",
            timeout=0.5,
            expect_db_id="test-db",
            transport=httpx.MockTransport(self._daemon),
        )

        # A real CLI may probe in a short-lived loop before uvicorn starts.
        asyncio.run(daemon_client.probe())
        # The server runs in a new loop; both tool calls must reuse a live
        # client rather than one closed by a per-request FastMCP lifespan.
        asyncio.run(self._serve(daemon_client))


if __name__ == "__main__":
    unittest.main(verbosity=2)
