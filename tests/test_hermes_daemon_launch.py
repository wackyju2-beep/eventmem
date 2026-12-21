#!/usr/bin/env python3
"""Offline deterministic tests for Hermes EventMemProvider local daemon launch & keepalive.

Run: python3 tests/test_hermes_daemon_launch.py
"""

from __future__ import annotations

import http.server
import json
import logging
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
CORE = REPO / "core"
ADAPTER = REPO / "adapters" / "hermes"
for p in (str(CORE), str(ADAPTER), str(HERE)):
    if p not in sys.path:
        sys.path.insert(0, p)

import _host_stub  # noqa: E402

_host_stub.install()

from eventmem import EventMemProvider, register  # noqa: E402
from eventmem import provider as P  # noqa: E402
from eventmem_core.settings import CoreSettings  # noqa: E402


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def health_json(**overrides) -> dict:
    body = {
        "status": "ok",
        "service": "eventmem-daemon",
        "api": 1,
        "schema": 12,
        "instance_id": "e" * 32,
        "db_id": "0123456789abcdef",
        "auth": "none",
        "capabilities": {"embedding": False, "decision": False},
        "lifecycle": {"mode": "on-demand", "idle_timeout": 600},
    }
    body.update(overrides)
    return body


class StubDaemonServer:
    def __init__(self, handler_fn, port: int = 0) -> None:
        outer = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                return

            def do_GET(self):
                outer.calls.append(("GET", self.path, dict(self.headers)))
                status, payload = handler_fn(self.path, dict(self.headers))
                raw = json.dumps(payload).encode("utf-8") if not isinstance(payload, bytes) else payload
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        self.calls: list[tuple[str, str, dict]] = []
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *args):
        self.server.shutdown()
        self.server.server_close()


def make_provider(tmp_home: Path) -> EventMemProvider:
    settings = CoreSettings(db_path=str(tmp_home / "eventmem" / "events.db"))
    provider = EventMemProvider(settings_loader=lambda _h: settings)
    provider._warm_encoder = lambda: None  # keep tests offline and fast
    return provider


class HermesDaemonLaunchTests(unittest.TestCase):
    def test_root_and_launcher_resolution_and_safety(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with patch.dict(os.environ, {"EVENTMEM_ROOT": str(root / "custom"), "HOME": str(root / "h")}, clear=False):
                self.assertEqual(P._resolve_eventmem_root(), (root / "custom").resolve())

            with patch.dict(os.environ, {"HOME": str(root / "posixhome"), "HERMES_HOME": ""}, clear=False):
                os.environ.pop("EVENTMEM_ROOT", None)
                os.environ.pop("HERMES_HOME", None)
                self.assertEqual(P._resolve_eventmem_root(os_name="posix"), (root / "posixhome" / ".hermes" / "eventmem").resolve())

            with patch.dict(os.environ, {"USERPROFILE": str(root / "winhome"), "HOME": str(root / "other")}, clear=False), \
                    patch.dict(sys.modules, {"hermes_constants": None}):
                os.environ.pop("EVENTMEM_ROOT", None)
                os.environ.pop("HERMES_HOME", None)
                self.assertEqual(P._resolve_eventmem_root(os_name="nt"), (root / "winhome" / ".hermes" / "eventmem").resolve())

            # POSIX prefers daemon.sh then falls back to venv/bin/eventmem-daemon.
            em_root = root / "em"
            (em_root / "venv" / "bin").mkdir(parents=True)
            bin_path = em_root / "venv" / "bin" / "eventmem-daemon"
            bin_path.write_text("#!/bin/sh\n", encoding="utf-8")
            self.assertEqual(
                P._resolve_launcher_command(em_root, "127.0.0.1", 9123, os_name="posix"),
                [str(bin_path), "--host", "127.0.0.1", "--port", "9123", "--idle-timeout", "600"],
            )
            sh_path = em_root / "daemon.sh"
            sh_path.write_text("#!/bin/sh\n", encoding="utf-8")
            self.assertEqual(
                P._resolve_launcher_command(em_root, "127.0.0.1", 9123, os_name="posix"),
                [str(sh_path), "--host", "127.0.0.1", "--port", "9123", "--idle-timeout", "600"],
            )

            # The daemon binds a plain IPv4 socket: `localhost` is passed as the numeric
            # address instead of leaving the family to resolver order, and ::1 cannot be
            # bound at all (no doomed launch attempt).
            self.assertEqual(P._bind_host("localhost"), "127.0.0.1")
            self.assertEqual(P._bind_host("LOCALHOST"), "127.0.0.1")
            self.assertEqual(P._bind_host("127.0.0.1"), "127.0.0.1")
            self.assertEqual(P._bind_host("::1"), "")
            self.assertEqual(
                P._resolve_launcher_command(em_root, "localhost", 9123, os_name="posix"),
                [str(sh_path), "--host", "127.0.0.1", "--port", "9123", "--idle-timeout", "600"],
            )
            self.assertIsNone(P._resolve_launcher_command(em_root, "::1", 9123, os_name="posix"))

            # Windows uses daemon.cmd via explicit ComSpec (never bare PATH cmd.exe, no POSIX bin fallback).
            cmd_path = em_root / "daemon.cmd"
            cmd_path.write_text("@echo off\r\n", encoding="utf-8")
            with patch.dict(os.environ, {"ComSpec": r"C:\Windows\System32\cmd.exe"}, clear=False):
                self.assertEqual(
                    P._resolve_launcher_command(em_root, "127.0.0.1", 9123, os_name="nt"),
                    [r"C:\Windows\System32\cmd.exe", "/d", "/c", str(cmd_path),
                     "--host", "127.0.0.1", "--port", "9123", "--idle-timeout", "600"],
                )
            with patch.dict(os.environ, {"ComSpec": "cmd.exe", "SystemRoot": r"D:\Win"}, clear=False):
                cmd = P._resolve_launcher_command(em_root, "127.0.0.1", 9123, os_name="nt")
                self.assertEqual(cmd[0], r"D:\Win\System32\cmd.exe")

            # Reject unsafe Windows metacharacters and non-loopback endpoints.
            bad_root = root / "bad&calc"
            bad_root.mkdir()
            (bad_root / "daemon.cmd").write_text("@echo off\r\n", encoding="utf-8")
            self.assertIsNone(P._resolve_launcher_command(bad_root, "127.0.0.1", 9123, os_name="nt"))
            with patch.dict(os.environ, {"EVENTMEM_DAEMON_URL": "http://192.168.1.50:9123"}, clear=False):
                self.assertIsNone(P._daemon_endpoint())
            with patch.dict(os.environ, {"EVENTMEM_DAEMON_URL": "", "EVENTMEM_DAEMON_HOST": "0.0.0.0"}, clear=False):
                self.assertIsNone(P._daemon_endpoint())

    def test_register_discovery_is_inert_and_shutdown_is_clean(self) -> None:
        class Ctx:
            def register_memory_provider(self, prov):
                self.provider = prov

        ctx = Ctx()
        before_threads = {t.ident for t in threading.enumerate()}
        register(ctx)
        self.assertIsInstance(ctx.provider, EventMemProvider)
        self.assertIsNone(ctx.provider._daemon_thread)
        self.assertEqual({t.ident for t in threading.enumerate()}, before_threads)
        ctx.provider.shutdown()  # shutdown before initialize is a no-op
        ctx.provider.shutdown()  # idempotent

    def test_reuses_existing_daemon_and_runs_keepalive_until_shutdown(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "home"
            home.mkdir()
            spawns = []
            with StubDaemonServer(lambda _p, _h: (200, health_json())) as srv:
                env = {"EVENTMEM_DAEMON_URL": f"http://127.0.0.1:{srv.port}", "EVENTMEM_ROOT": str(Path(tmp) / "em")}
                with patch.dict(os.environ, env, clear=False), \
                     patch.object(P, "_spawn_detached", side_effect=lambda *a, **kw: spawns.append((a, kw))):
                    p = make_provider(home)
                    p._keepalive_interval = 0.04
                    p.initialize("s1", hermes_home=home)
                    self.assertTrue(p._daemon_ready.wait(timeout=2.0))
                    # Session switch must not tear down keepalive.
                    p.on_session_switch("s2", reset=True)
                    time.sleep(0.14)
                    self.assertEqual(spawns, [])
                    self.assertGreaterEqual(len(srv.calls), 3)
                    t = p._daemon_thread
                    self.assertTrue(t.daemon)
                    self.assertNotEqual(t.name, "eventmem-link")
                    p.shutdown()
                    self.assertFalse(t.is_alive())
                    count_at_shutdown = len(srv.calls)
                    time.sleep(0.08)
                    self.assertEqual(len(srv.calls), count_at_shutdown)

    def test_no_launch_on_wrong_identity_schema_auth_http_or_missing_launcher(self) -> None:
        cases = [
            (200, health_json(service="not-eventmem")),
            (200, health_json(api=2)),
            (200, health_json(schema="broken")),
            (401, {"error": "unauthorized"}),
            (503, {"error": "unavailable"}),
        ]
        for status, payload in cases:
            with tempfile.TemporaryDirectory() as tmp:
                home = Path(tmp) / "home"
                em_root = Path(tmp) / "em"
                em_root.mkdir(parents=True)
                (em_root / "daemon.sh").write_text("#!/bin/sh\n", encoding="utf-8")
                spawns = []
                with StubDaemonServer(lambda _p, _h, s=status, b=payload: (s, b)) as srv:
                    env = {"EVENTMEM_DAEMON_URL": f"http://127.0.0.1:{srv.port}", "EVENTMEM_ROOT": str(em_root)}
                    with patch.dict(os.environ, env, clear=False), \
                         patch.object(P, "_spawn_detached", side_effect=lambda *a, **kw: spawns.append(a)):
                        p = make_provider(home)
                        p._keepalive_interval = 0.04
                        p.initialize("s1", hermes_home=home)
                        self.assertTrue(p._daemon_ready.wait(timeout=2.0))
                        time.sleep(0.06)
                        self.assertEqual(spawns, [], f"unexpected launch for {(status, payload)}")
                        p.shutdown()

        # Missing launcher must be completely silent (no WARNING/ERROR log).
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "home"
            em_root = Path(tmp) / "missing-em"
            em_root.mkdir(parents=True)
            port = free_port()
            env = {"EVENTMEM_DAEMON_URL": f"http://127.0.0.1:{port}", "EVENTMEM_ROOT": str(em_root)}
            with patch.dict(os.environ, env, clear=False), patch.object(P.logger, "warning") as warn_mock:
                p = make_provider(home)
                p.initialize("s1", hermes_home=home)
                self.assertTrue(p._daemon_ready.wait(timeout=2.0))
                p.shutdown()
                warn_mock.assert_not_called()

    def test_launches_once_across_concurrent_agents_and_never_relaunches_from_keepalive(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "home"
            em_root = Path(tmp) / "em"
            em_root.mkdir(parents=True)
            launcher = em_root / ("daemon.cmd" if os.name == "nt" else "daemon.sh")
            launcher.write_text("#!/bin/sh\n", encoding="utf-8")

            port = free_port()
            spawns = []
            servers: list[StubDaemonServer] = []

            def fake_spawn(command, cwd, env, **kwargs):
                spawns.append((command, cwd, env))
                srv = StubDaemonServer(lambda _p, _h: (200, health_json()), port=port)
                srv.__enter__()
                servers.append(srv)
                return None

            env = {"EVENTMEM_DAEMON_URL": f"http://127.0.0.1:{port}", "EVENTMEM_ROOT": str(em_root)}
            with patch.dict(os.environ, env, clear=False), \
                 patch.object(P, "_spawn_detached", side_effect=fake_spawn):
                p1 = make_provider(home)
                p2 = make_provider(home)
                for p in (p1, p2):
                    p._keepalive_interval = 0.04
                    p._startup_poll_interval = 0.02
                    p._startup_timeout = 2.0

                p1.initialize("s-primary", hermes_home=home, agent_context="primary")
                p2.initialize("s-sub", hermes_home=home, agent_context="subagent")
                self.assertTrue(p1._daemon_ready.wait(timeout=2.0))
                self.assertTrue(p2._daemon_ready.wait(timeout=2.0))
                self.assertEqual(len(spawns), 1, f"expected single serialized spawn, got {spawns}")
                self.assertEqual(spawns[0][0][-6:], ["--host", "127.0.0.1", "--port", str(port), "--idle-timeout", "600"])

                # Subagent shutdown stops only subagent keepalive; primary keeps running.
                p2.shutdown()
                before = len(servers[0].calls)
                time.sleep(0.1)
                self.assertGreater(len(servers[0].calls), before)

                # Stop server -> keepalive fails -> MUST NOT relaunch.
                servers[0].__exit__(None, None, None)
                time.sleep(0.12)
                self.assertEqual(len(spawns), 1, "keepalive must never relaunch a stopped daemon")
                p1.shutdown()

    def test_keepalive_survives_one_transient_failure_until_shutdown(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "home"
            home.mkdir()
            with StubDaemonServer(lambda _p, _h: (200, health_json())) as srv:
                env = {"EVENTMEM_DAEMON_URL": f"http://127.0.0.1:{srv.port}",
                       "EVENTMEM_ROOT": str(Path(tmp) / "em")}
                with patch.dict(os.environ, env, clear=False):
                    p = make_provider(home)
                    p._keepalive_interval = 0.03
                    try:
                        p.initialize("s1", hermes_home=home)
                        self.assertTrue(p._daemon_ready.wait(timeout=2.0))
                        thread = p._daemon_thread
                        self.assertIsNotNone(thread)
                        real_probe = P._probe_health
                        calls: list[int] = []

                        def flaky(url, **kwargs):
                            calls.append(1)
                            if len(calls) == 1:
                                return "unavailable", None
                            return real_probe(url, **kwargs)

                        with patch.object(P, "_probe_health", side_effect=flaky):
                            time.sleep(0.16)
                            self.assertGreaterEqual(len(calls), 3, "keepalive stopped after one failure")
                            self.assertTrue(thread.is_alive(), "keepalive thread must survive a transient failure")
                        self.assertGreater(len(srv.calls), 2, "keepalive must recover after a transient failure")
                    finally:
                        p.shutdown()
                    self.assertFalse(thread.is_alive())

    def test_no_local_launch_opt_out_skips_spawn_for_tunneled_remote(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "home"
            em_root = Path(tmp) / "em"
            em_root.mkdir(parents=True)
            (em_root / "daemon.sh").write_text("#!/bin/sh\n", encoding="utf-8")
            port = free_port()
            spawns = []
            env = {
                "EVENTMEM_DAEMON_URL": f"http://127.0.0.1:{port}",
                "EVENTMEM_ROOT": str(em_root),
                "EVENTMEM_NO_LOCAL_LAUNCH": "1",
            }
            with patch.dict(os.environ, env, clear=False), \
                 patch.object(P, "_spawn_detached", side_effect=lambda *a, **kw: spawns.append(a)):
                p = make_provider(home)
                try:
                    p.initialize("s1", hermes_home=home)
                    self.assertTrue(p._daemon_ready.wait(timeout=2.0))
                    time.sleep(0.05)
                    self.assertEqual(spawns, [], "EVENTMEM_NO_LOCAL_LAUNCH must never spawn a daemon")
                finally:
                    p.shutdown()

    def test_windows_spawn_kwargs_use_detached_no_window_and_posix_uses_devnull_new_session(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            captured = []

            class FakeProc:
                pid = 1234

            def fake_popen(cmd, **kw):
                captured.append((cmd, kw))
                return FakeProc()

            with patch.object(subprocess, "Popen", side_effect=fake_popen):
                P._spawn_detached([r"C:\Windows\System32\cmd.exe", "/d", "/c", r"C:\em\daemon.cmd"], root, {}, os_name="nt")
                win_kw = captured[-1][1]
                self.assertEqual(win_kw["stdin"], subprocess.DEVNULL)
                self.assertEqual(win_kw["stdout"], subprocess.DEVNULL)
                self.assertEqual(win_kw["stderr"], subprocess.DEVNULL)
                self.assertEqual(win_kw["shell"], False)
                self.assertEqual(win_kw["close_fds"], True)
                self.assertTrue(win_kw["creationflags"] & 0x08000000)  # CREATE_NO_WINDOW
                self.assertTrue(win_kw["creationflags"] & 0x00000200)  # CREATE_NEW_PROCESS_GROUP

                P._spawn_detached(["/em/daemon.sh"], root, {}, os_name="posix")
                posix_kw = captured[-1][1]
                self.assertEqual(posix_kw["stdin"], subprocess.DEVNULL)
                self.assertEqual(posix_kw["stdout"], subprocess.DEVNULL)
                self.assertEqual(posix_kw["stderr"], subprocess.DEVNULL)
                self.assertEqual(posix_kw["start_new_session"], True)
                self.assertEqual(posix_kw["shell"], False)
                self.assertEqual(posix_kw["close_fds"], True)


if __name__ == "__main__":
    unittest.main()
