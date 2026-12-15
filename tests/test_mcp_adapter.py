#!/usr/bin/env python3
"""Contract tests for the eventmem MCP adapter (tools, config, daemon client).

Runs with plain ``unittest`` to match the rest of the repository's test suite.
The adapter's runtime dependencies are optional for the core install; when
``mcp`` is absent the tests skip with an explicit install hint.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
from contextlib import asynccontextmanager
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
ADAPTER_SRC = ROOT / "adapters" / "mcp" / "src"
if str(ADAPTER_SRC) not in sys.path:
    sys.path.insert(0, str(ADAPTER_SRC))

try:
    import mcp  # noqa: F401
    import httpx
except ImportError:
    HAVE_MCP = False
else:
    HAVE_MCP = True
    from eventmem_mcp.config import ConfigError, Settings, settings_from_args
    from eventmem_mcp.daemon import DaemonClient, DaemonError
    from eventmem_mcp.log import Redactor
    from eventmem_mcp.tools import build_server

SKIP_REASON = "install adapter extras: uv pip install -e adapters/mcp"
HEALTH = {
    "status": "ok",
    "service": "eventmem-daemon",
    "api": 1,
    "schema": 27,
    "db_id": "test-db",
}


class MockDaemon:
    """A tiny in-process daemon for httpx.MockTransport."""

    def __init__(self, routes=None):
        self.routes = routes or {}
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        handler = self.routes.get(path)
        if handler is not None:
            return handler(request)
        if path == "/api/health":
            return httpx.Response(200, json=dict(HEALTH))
        return httpx.Response(404, json={"error": f"no route {path}"})

    def body(self, path: str) -> dict:
        for request in self.requests:
            if request.url.path == path:
                return json.loads(request.content.decode("utf-8"))
        raise AssertionError(f"no request for {path}")


def make_client(daemon: MockDaemon, **kwargs) -> DaemonClient:
    kwargs.setdefault("token", "daemon-token")
    kwargs.setdefault("expect_db_id", "test-db")
    kwargs.setdefault("timeout", 0.5)
    return DaemonClient(
        "http://daemon.test",
        transport=httpx.MockTransport(daemon),
        **kwargs,
    )


@asynccontextmanager
async def connect(settings: Settings, client: DaemonClient):
    server = build_server(settings, client)
    from mcp.shared.memory import create_connected_server_and_client_session

    async with create_connected_server_and_client_session(server) as session:
        yield session


async def call_tool(session, name: str, arguments: dict | None = None):
    result = await session.call_tool(name, arguments or {})
    text = "".join(
        getattr(block, "text", "") for block in result.content if getattr(block, "type", "") == "text"
    )
    return result.isError, text


@unittest.skipUnless(HAVE_MCP, SKIP_REASON)
class ToolSurfaceTests(unittest.IsolatedAsyncioTestCase):
    async def test_default_surface_and_annotations(self):
        daemon = MockDaemon()
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            tools = {tool.name: tool for tool in (await session.list_tools()).tools}

        self.assertEqual(set(tools), {"mem_recall", "mem_warmup", "mem_trace", "evt_add"})
        for name in ("mem_recall", "mem_warmup", "mem_trace"):
            self.assertTrue(tools[name].annotations.readOnlyHint, name)
        self.assertFalse(tools["evt_add"].annotations.readOnlyHint)
        self.assertNotIn("agent", tools["evt_add"].inputSchema["properties"])
        self.assertNotIn("source", tools["evt_add"].inputSchema["properties"])

    async def test_read_only_physically_removes_write_tool(self):
        daemon = MockDaemon()
        client = make_client(daemon)
        async with connect(Settings(transport="stdio", read_only=True), client) as session:
            tools = {tool.name for tool in (await session.list_tools()).tools}
        self.assertEqual(tools, {"mem_recall", "mem_warmup", "mem_trace"})

    async def test_recall_formats_limits_and_namespaces_session(self):
        def recall(request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "processed": 3,
                    "total": 3,
                    "match_ids": [1, 2, 3],
                    "block": (
                        "[eventmem] 共 3 条\n"
                        "#1 2026-01-01 [Alpha] 决定 一\n"
                        "#2 2026-01-02 [Alpha] 结果 二\n"
                        "#3 2026-01-03 [Beta] 教训 三\n"
                    ),
                },
            )

        daemon = MockDaemon({"/api/mem/recall": recall})
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(
                session,
                "mem_recall",
                {
                    "query": "数字",
                    "limit": 2,
                    "budget_tokens": 500,
                    "session": "s1",
                    "after": 1700000000,
                    "include_stale": True,
                },
            )

        self.assertFalse(is_error)
        self.assertIn("#1", text)
        self.assertIn("#2", text)
        self.assertNotIn("#3", text)
        self.assertIn("显示 2/3 条", text)
        body = daemon.body("/api/mem/recall")
        self.assertEqual(body["query"], "数字")
        self.assertEqual(body["budget_tokens"], 500)
        self.assertEqual(body["session"], "mcp:s1")
        self.assertEqual(body["after"], 1700000000)
        self.assertTrue(body["include_stale"])
        self.assertNotIn("limit", body)
        health = next(req for req in daemon.requests if req.url.path == "/api/health")
        recall_req = next(req for req in daemon.requests if req.url.path == "/api/mem/recall")
        self.assertIsNone(health.headers.get("authorization"))
        self.assertEqual(recall_req.headers.get("authorization"), "Bearer daemon-token")

    async def test_recall_hint_is_mapped_and_read_only_drops_write_guidance(self):
        answer = {
            "block": (
                "[Alpha] 需要原文用 expand(#id)\n"
                "#1 2026-01-01 [Alpha] 决定 一\n"
            ),
            "hint": (
                "[eventmem] 可用项目（按本回合相关度）：Alpha；"
                "属于以上项目请填对应名，一次性日常/杂项填 \"unfiled\"，"
                "仅长期持续推进的新主题才先 proj_add；需要详情用 expand(#id)；"
                "新事件请用 evt_add 写入"
            ),
        }
        for read_only in (False, True):
            with self.subTest(read_only=read_only):
                daemon = MockDaemon(
                    {
                        "/api/mem/recall": lambda request, answer=answer: httpx.Response(
                            200, json=answer
                        )
                    }
                )
                client = make_client(daemon)
                async with connect(
                    Settings(transport="stdio", read_only=read_only), client
                ) as session:
                    is_error, text = await call_tool(
                        session, "mem_recall", {"query": "Alpha", "limit": 1}
                    )
                self.assertFalse(is_error)
                self.assertNotIn("expand", text)
                self.assertNotIn("proj_add", text)
                self.assertIn("mem_trace(event_id=#id)", text)
                self.assertIn("mem_warmup(project=...)", text)
                if read_only:
                    self.assertNotIn("evt_add", text)
                    self.assertNotIn("写入", text)
                    self.assertNotIn("属于以上项目请填对应名", text)
                else:
                    self.assertIn("evt_add", text)

    async def test_recall_without_session_is_stateless_across_calls(self):
        full_block = (
            "[eventmem] 共 1 条\n"
            "#1 2026-01-01 [Alpha] 决定 一\n"
        )
        seen_sessions: set[str] = set()

        def recall(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content)
            session_id = body.get("session")
            if session_id:
                if session_id in seen_sessions:
                    return httpx.Response(
                        200, json={"block": "#1 同上文", "hint": ""}
                    )
                seen_sessions.add(session_id)
            return httpx.Response(
                200, json={"block": full_block, "hint": ""}
            )

        daemon = MockDaemon({"/api/mem/recall": recall})
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error_one, first = await call_tool(
                session, "mem_recall", {"query": "数字"}
            )
            is_error_two, second = await call_tool(
                session, "mem_recall", {"query": "数字"}
            )
        self.assertFalse(is_error_one)
        self.assertFalse(is_error_two)
        self.assertEqual(first, second)
        self.assertNotIn("同上文", second)
        bodies = [
            json.loads(request.content)
            for request in daemon.requests
            if request.url.path == "/api/mem/recall"
        ]
        self.assertEqual(len(bodies), 2)
        for body in bodies:
            self.assertNotIn("session", body)
            self.assertNotIn("reset", body)

    async def test_recall_empty_result(self):
        daemon = MockDaemon(
            {
                "/api/mem/recall": lambda request: httpx.Response(
                    200, json={"processed": 0, "total": 0, "match_ids": [], "block": ""}
                )
            }
        )
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(session, "mem_recall", {"query": "没有"})
        self.assertFalse(is_error)
        self.assertIn("没有匹配的事件", text)

    async def test_recall_daemon_errors_are_readable(self):
        cases = {
            "connection": lambda request: (_ for _ in ()).throw(
                httpx.ConnectError("refused", request=request)
            ),
            "timeout": lambda request: (_ for _ in ()).throw(
                httpx.ReadTimeout("slow", request=request)
            ),
            "http": lambda request: httpx.Response(
                503, json={"error": "encoder unavailable"}
            ),
        }
        for label, handler in cases.items():
            with self.subTest(label):
                daemon = MockDaemon({"/api/mem/recall": handler})
                client = make_client(daemon)
                async with connect(Settings(transport="stdio"), client) as session:
                    is_error, text = await call_tool(session, "mem_recall", {"query": "x"})
                self.assertTrue(is_error)
                self.assertNotIn("Traceback", text)
                if label == "connection":
                    self.assertIn("cannot reach eventmem daemon", text)
                elif label == "timeout":
                    self.assertIn("did not respond within", text)
                else:
                    self.assertIn("HTTP 503", text)
                    self.assertIn("encoder unavailable", text)

    async def test_every_tool_surfaces_unreachable_and_timeout(self):
        def unreachable(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("refused", request=request)

        def slow(request: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("slow", request=request)

        calls = {
            "mem_recall": {"query": "x"},
            "mem_warmup": {},
            "mem_trace": {"event_id": 1},
            "evt_add": {"kind": "结果", "text": "x"},
        }
        for label, handler in (("unreachable", unreachable), ("timeout", slow)):
            for name, arguments in calls.items():
                with self.subTest(label=label, tool=name):
                    daemon = MockDaemon({"/api/health": handler})
                    client = make_client(daemon)
                    async with connect(Settings(transport="stdio"), client) as session:
                        is_error, text = await call_tool(session, name, arguments)
                    self.assertTrue(is_error)
                    self.assertNotIn("Traceback", text)
                    expected = (
                        "cannot reach eventmem daemon"
                        if label == "unreachable"
                        else "did not respond within"
                    )
                    self.assertIn(expected, text)

    async def test_recall_db_identity_mismatch_is_refused(self):
        def health(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={**HEALTH, "db_id": "other-db"})

        daemon = MockDaemon({"/api/health": health})
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(session, "mem_recall", {"query": "x"})
        self.assertTrue(is_error)
        self.assertIn("db_id mismatch", text)

    async def test_warmup_global_and_project(self):
        archive = {
            "preferences": {"text": "- 简洁"},
            "projects": [
                {
                    "name": "Alpha",
                    "id": "alpha",
                    "status": "active",
                    "events": 3,
                    "last": 1700000000,
                    "summary": "Alpha summary",
                    "context": "Alpha context",
                },
                {
                    "name": "Beta",
                    "id": "beta",
                    "status": "active",
                    "events": 1,
                    "last": 1800000000,
                    "summary": "Beta summary",
                    "context": "Beta context",
                },
            ],
            "sessions": [{"id": "s1", "count": 2, "last": 1800000000}],
        }
        daemon = MockDaemon(
            {
                "/api/mem/archive": lambda request: httpx.Response(200, json=archive),
                "/api/mem/front/user": lambda request: httpx.Response(
                    200, json={"system_prompt": "用户常驻偏好：简洁"}
                ),
            }
        )
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(session, "mem_warmup", {})
            self.assertFalse(is_error)
            self.assertIn("用户常驻偏好", text)
            self.assertIn("活跃项目", text)
            self.assertIn("最近会话", text)
            self.assertLess(text.index("Beta"), text.index("Alpha"))

            is_error, project_text = await call_tool(
                session, "mem_warmup", {"project": "Alpha"}
            )
            self.assertFalse(is_error)
            self.assertIn("Alpha summary", project_text)
            self.assertIn("Alpha context", project_text)
            self.assertNotIn("Beta summary", project_text)

    async def test_warmup_unknown_project_lists_available(self):
        daemon = MockDaemon(
            {
                "/api/mem/archive": lambda request: httpx.Response(
                    200,
                    json={
                        "projects": [{"name": "Alpha", "status": "active"}],
                        "sessions": [],
                    },
                ),
                "/api/mem/front/user": lambda request: httpx.Response(
                    200, json={"system_prompt": ""}
                ),
            }
        )
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(session, "mem_warmup", {"project": "Nope"})
        self.assertTrue(is_error)
        self.assertIn("没有找到项目", text)
        self.assertIn("Alpha", text)

    async def test_warmup_empty_archive_is_readable(self):
        daemon = MockDaemon(
            {
                "/api/mem/archive": lambda request: httpx.Response(200, json={}),
                "/api/mem/front/user": lambda request: httpx.Response(
                    200, json={"system_prompt": ""}
                ),
            }
        )
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(session, "mem_warmup", {})
        self.assertFalse(is_error)
        self.assertIn("暂无活跃项目", text)

    async def test_warmup_falls_back_to_archive_preferences(self):
        daemon = MockDaemon(
            {
                "/api/mem/archive": lambda request: httpx.Response(
                    200,
                    json={
                        "preferences": {
                            "configured": True,
                            "text": "落盘偏好：先查日志。",
                        },
                        "projects": [],
                        "sessions": [],
                    },
                ),
                "/api/mem/front/user": lambda request: httpx.Response(
                    503, json={"error": "front memory is not configured"}
                ),
            }
        )
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(session, "mem_warmup", {})
        self.assertFalse(is_error)
        self.assertIn("落盘偏好：先查日志。", text)
        self.assertIn("暂无活跃项目", text)

    async def test_trace_found_and_empty(self):
        def neighbors(request: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "event_id": 7,
                    "found": True,
                    "context": "#7 2026-01-01 [Alpha] 决定 新\n  ← 改变 #5 旧",
                },
            )

        daemon = MockDaemon({"/api/mem/neighbors": neighbors})
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(
                session, "mem_trace", {"event_id": 7, "rels": ["改变"], "depth": 2}
            )
            self.assertFalse(is_error)
            self.assertIn("← 改变 #5", text)
            body = daemon.body("/api/mem/neighbors")
            self.assertEqual(body, {"event_id": 7, "depth": 2, "rels": ["改变"]})

            daemon.routes["/api/mem/neighbors"] = lambda request: httpx.Response(
                200, json={"event_id": 8, "found": False, "context": ""}
            )
            is_error, text = await call_tool(session, "mem_trace", {"event_id": 8})
            self.assertFalse(is_error)
            self.assertIn("没有找到关联事件", text)

    async def test_write_tool_payload_and_links(self):
        def event(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"ok": True, "id": 42})

        daemon = MockDaemon(
            {
                "/api/mem/events": event,
                "/api/mem/links": lambda request: httpx.Response(200, json={"ok": True}),
            }
        )
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(
                session,
                "evt_add",
                {
                    "kind": "决定",
                    "text": "采用 MCP",
                    "project": "eventmem",
                    "extra_projects": ["infra"],
                    "artifact": "pip install -e adapters/mcp",
                    "artifact_kind": "命令",
                    "path": "/repo/adapters/mcp/pyproject.toml",
                    "session": "s1",
                    "links": [{"event_id": 5, "rel": "改变"}],
                },
            )

        self.assertFalse(is_error)
        self.assertIn("已记录 #42", text)
        self.assertIn("关联：改变→#5", text)
        body = daemon.body("/api/mem/events")
        self.assertEqual(body["agent"], "mcp")
        self.assertEqual(body["kind"], "决定")
        self.assertEqual(body["session"], "mcp:s1")
        self.assertEqual(body["extra_projects"], ["infra"])
        self.assertNotIn("source", body)
        link = daemon.body("/api/mem/links")
        self.assertEqual(link, {"src": 42, "dst": 5, "rel": "改变", "conf": 1.0})

    async def test_write_link_failure_keeps_event(self):
        daemon = MockDaemon(
            {
                "/api/mem/events": lambda request: httpx.Response(
                    200, json={"ok": True, "id": 42}
                ),
                "/api/mem/links": lambda request: httpx.Response(
                    400, json={"error": "no event #5"}
                ),
            }
        )
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(
                session,
                "evt_add",
                {"kind": "结果", "text": "写入", "links": [{"event_id": 5, "rel": "因为"}]},
            )
        self.assertFalse(is_error)
        self.assertIn("已记录 #42", text)
        self.assertIn("关联失败", text)
        self.assertIn("no event #5", text)

    async def test_write_rejection_and_missing_id(self):
        daemon = MockDaemon(
            {
                "/api/mem/events": lambda request: httpx.Response(
                    400, json={"error": "kind and text are required"}
                )
            }
        )
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(
                session, "evt_add", {"kind": "决定", "text": "x"}
            )
        self.assertTrue(is_error)
        self.assertIn("HTTP 400", text)
        self.assertIn("kind and text are required", text)
        self.assertNotIn("Traceback", text)

        daemon.routes["/api/mem/events"] = lambda request: httpx.Response(
            200, json={"ok": True}
        )
        client = make_client(daemon)
        async with connect(Settings(transport="stdio"), client) as session:
            is_error, text = await call_tool(
                session, "evt_add", {"kind": "决定", "text": "x"}
            )
        self.assertTrue(is_error)
        self.assertIn("没有返回新事件", text)


@unittest.skipUnless(HAVE_MCP, SKIP_REASON)
class SettingsTests(unittest.TestCase):
    def _env(self, **values):
        env = {key: value for key, value in os.environ.items() if not key.startswith("EVENTMEM_MCP_")}
        env.update(values)
        return patch.dict(os.environ, env, clear=True)

    def test_defaults_are_loopback_and_conflict_free(self):
        settings = Settings()
        self.assertEqual(settings.transport, "stdio")
        self.assertEqual(settings.http_host, "127.0.0.1")
        self.assertEqual(settings.http_port, 9137)
        self.assertEqual(settings.http_path, "/mcp")
        self.assertIn("127.0.0.1:*", settings.allowed_hosts)

    def test_http_requires_auth_token(self):
        with self.assertRaises(ConfigError):
            Settings(transport="streamable-http")

    def test_env_and_cli_precedence(self):
        with self._env(
            EVENTMEM_MCP_READ_ONLY="1",
            EVENTMEM_MCP_PATH="/secret-abc",
            EVENTMEM_MCP_ALLOWED_HOSTS="*.ts.net",
        ):
            settings = settings_from_args(
                ["--transport", "streamable-http", "--auth-token", "tok", "--no-read-only"]
            )
        self.assertFalse(settings.read_only)
        self.assertEqual(settings.http_path, "/secret-abc")
        self.assertIn("*.ts.net", settings.allowed_hosts)
        self.assertEqual(settings.http_host, "127.0.0.1")

    def test_token_file_and_url_validation(self):
        with tempfile.TemporaryDirectory() as temp:
            token_file = Path(temp) / "token"
            token_file.write_text("file-token\n", encoding="utf-8")
            with self._env():
                settings = settings_from_args(
                    [
                        "--transport",
                        "streamable-http",
                        "--auth-token-file",
                        str(token_file),
                    ]
                )
        self.assertEqual(settings.auth_token, "file-token")
        with self.assertRaises(ConfigError):
            Settings(daemon_url="http://user:pass@127.0.0.1:9123")
        with self.assertRaises(ConfigError):
            Settings(http_path="/a/../b")

    def test_token_file_wins_over_inline_token(self):
        with tempfile.TemporaryDirectory() as temp:
            token_file = Path(temp) / "token"
            token_file.write_text("file-token\n", encoding="utf-8")
            with self._env(EVENTMEM_MCP_AUTH_TOKEN="env-token"):
                settings = settings_from_args(
                    [
                        "--transport",
                        "streamable-http",
                        "--auth-token",
                        "inline-token",
                        "--auth-token-file",
                        str(token_file),
                    ]
                )
        self.assertEqual(settings.auth_token, "file-token")

    def test_env_auth_and_transport_are_case_insensitive(self):
        with self._env(
            EVENTMEM_MCP_TRANSPORT="STREAMABLE-HTTP",
            EVENTMEM_MCP_AUTH_MODE="BEARER",
            EVENTMEM_MCP_AUTH_TOKEN="tok",
        ):
            settings = settings_from_args([])
        self.assertEqual(settings.transport, "streamable-http")
        self.assertEqual(settings.auth_mode, "bearer")

    def test_redactor_hides_token_header_query_and_custom_path(self):
        redactor = Redactor(
            secrets=["super-secret-token"], paths=["/secret-abc/mcp"]
        )
        text = redactor.redact(
            "Authorization: Bearer super-secret-token "
            "Proxy-Authorization: Bearer super-secret-token "
            "authorization: Basic Y2xpZW50OnNlY3JldA== "
            "POST /secret-abc/mcp?token=super-secret-token&password=hunter2"
            "&refresh_token=refresh-secret&client_secret=client-secret"
        )
        self.assertNotIn("super-secret-token", text)
        self.assertNotIn("hunter2", text)
        self.assertNotIn("refresh-secret", text)
        self.assertNotIn("client-secret", text)
        self.assertNotIn("Y2xpZW50OnNlY3JldA==", text)
        self.assertNotIn("/secret-abc/mcp", text)
        self.assertIn("[redacted]", text)
        self.assertIn("[redacted-path]", text)


@unittest.skipUnless(HAVE_MCP, SKIP_REASON)
class HealthCacheTests(unittest.IsolatedAsyncioTestCase):
    async def test_health_is_cached_and_invalidated(self):
        now = [100.0]
        daemon = MockDaemon(
            {
                "/api/mem/front/user": lambda request: httpx.Response(
                    200, json={"system_prompt": "warm"}
                )
            }
        )
        client = make_client(daemon, health_ttl=30, clock=lambda: now[0])
        try:
            self.assertEqual(await client.front_user(), "warm")
            self.assertEqual(await client.front_user(), "warm")
            health_calls = [
                request for request in daemon.requests if request.url.path == "/api/health"
            ]
            self.assertEqual(len(health_calls), 1)

            now[0] += 31
            self.assertEqual(await client.front_user(), "warm")
            health_calls = [
                request for request in daemon.requests if request.url.path == "/api/health"
            ]
            self.assertEqual(len(health_calls), 2)

            daemon.routes["/api/mem/front/user"] = lambda request: httpx.Response(
                500, json={"error": "daemon restarting"}
            )
            with self.assertRaises(DaemonError):
                await client.front_user()
            daemon.routes["/api/mem/front/user"] = lambda request: httpx.Response(
                200, json={"system_prompt": "warm again"}
            )
            self.assertEqual(await client.front_user(), "warm again")
            health_calls = [
                request for request in daemon.requests if request.url.path == "/api/health"
            ]
            self.assertEqual(len(health_calls), 3)
        finally:
            await client.aclose()


if __name__ == "__main__":
    unittest.main(verbosity=2)
