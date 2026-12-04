#!/usr/bin/env python3
"""Exercise the read-only archive and Mint's prompt route contract over HTTP."""

from __future__ import annotations

import json
import logging
import os
import sys
import tempfile
import threading
import unittest
from contextlib import ExitStack, contextmanager
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "core"))
from eventmem_core.daemon import Daemon, make_server
from eventmem_core.settings import CoreSettings
from eventmem_core.store import Store

ARCHIVE = "/api/mem/archive"
PROMPT = "/api/mem/front/user"
TOKEN = "archive-test-token"


class DaemonArchiveTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db = self.root / "archive #1 %.db"
        self.front = self.root / "front"
        self.preferences = self.front / "user-preferences.md"

    def write_front(self, path, data):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    @contextmanager
    def running_api(self, front_root=None):
        settings = CoreSettings(db_path=str(self.db), front_memory_root=(
            str(self.front) if front_root is None else front_root))
        logger = logging.getLogger("eventmem_core")
        handlers = list(logger.handlers)
        daemon = Daemon(settings, api_token=TOKEN)
        with make_server(daemon, "127.0.0.1", 0) as server:
            thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05})
            thread.start()

            def request(path, method="GET", token=TOKEN):
                headers = {"Authorization": f"Bearer {token}"} if token is not None else {}
                req = Request(f"http://127.0.0.1:{server.server_port}{path}",
                              method=method, headers=headers)
                with ExitStack() as guards:
                    if path == ARCHIVE:
                        guards.enter_context(patch.object(daemon, "mem", side_effect=AssertionError(
                            "archive opened EventMem")))
                        guards.enter_context(patch("eventmem_core.daemon.Store", side_effect=AssertionError(
                            "archive opened Store")))
                    try:
                        with urlopen(req, timeout=5) as response:
                            return response.status, json.load(response)
                    except HTTPError as exc:
                        with exc:
                            return exc.code, json.load(exc)

            try:
                yield request
            finally:
                server.shutdown()
                thread.join()
                daemon.close_mem()
                for handler in logger.handlers[:]:
                    if handler not in handlers:
                        logger.removeHandler(handler)

    def test_complete_aggregate_uses_real_membership_and_session_activity(self):
        with Store(str(self.db)) as store:
            alpha = store.add_project("Alpha")
            beta = store.add_project("Beta")
            empty = store.add_project("Empty")
            store._db.executemany("UPDATE projects SET status=?, created_ts=? WHERE id=?", [
                ("active", 10.0, alpha), ("archived", 11.0, beta), ("active", 12.0, empty),
            ])
            store.add_event("结果", "do not return event bodies", ts=20.0, project="Alpha",
                            extra_projects=["Beta", "Beta", "Alpha"], session="A")
            store.add_event("结果", "unfiled primary", ts=29.0, extra_projects=["Alpha"], session="Z")
            store.add_event("结果", "a second event from A", ts=30.0, session="A")
            store.add_event("结果", "blank session", ts=40.0, session="")
            store.add_event("结果", "null session", ts=50.0)
            # A sticky session alone is not recorded event activity, and neither is a stale link.
            store.set_session_project("sticky-only", "Alpha")
            store._db.execute("INSERT INTO event_projects VALUES(9999, ?, 0)", (empty,))
            store._db.commit()

        self.write_front(self.preferences, b"\r\n# Preferences\r\n\r\n- Plain source  \r\n")
        os.utime(self.preferences, (1234567890.0, 1672531200.25))
        self.write_front(self.front / "projects" / "Alpha" / "summary.md", b"First line\nSecond line")
        self.write_front(self.front / "projects" / "Alpha" / "context.md", b"# Actual context\n\n- detail\n")
        self.write_front(self.front / "projects" / "Beta" / "summary.md", b"Archived summary")
        self.write_front(self.front / "projects" / "Not registered" / "summary.md", b"Do not invent a row")

        with self.running_api() as request:
            db_before = self.db.read_bytes()
            status, payload = request(ARCHIVE)
            self.assertEqual(status, 200)
            self.assertEqual(payload, {
                "preferences": {
                    "configured": True,
                    "text": "\r\n# Preferences\r\n\r\n- Plain source  \r\n",
                    "updated_ts": self.preferences.stat().st_mtime,
                },
                "projects": [
                    {"id": alpha, "name": "Alpha", "status": "active", "created_ts": 10.0,
                     "description": "First line", "intro": "# Actual context\n\n- detail",
                     "summary": "First line\nSecond line",
                     "context": "# Actual context\n\n- detail\n",
                     "summary_ts": (self.front / "projects" / "Alpha" / "summary.md").stat().st_mtime,
                     "context_ts": (self.front / "projects" / "Alpha" / "context.md").stat().st_mtime,
                     "events": 2, "last": 29.0},
                    {"id": beta, "name": "Beta", "status": "archived", "created_ts": 11.0,
                     "description": "Archived summary", "summary": "Archived summary",
                     "context": "",
                     "summary_ts": (self.front / "projects" / "Beta" / "summary.md").stat().st_mtime,
                     "context_ts": None,
                     "events": 1, "last": 20.0},
                    {"id": empty, "name": "Empty", "status": "active", "created_ts": 12.0,
                     "summary": "", "context": "", "summary_ts": None, "context_ts": None,
                     "events": 0, "last": None},
                ],
                "sessions": [
                    {"id": "A", "count": 2, "first": 20.0, "last": 30.0},
                    {"id": "Z", "count": 1, "first": 29.0, "last": 29.0},
                ],
            })
            self.assertEqual(self.db.read_bytes(), db_before)
            self.assertFalse((self.front / "projects" / "Empty").exists())

    def test_auth_and_method_boundaries(self):
        with self.running_api() as request:
            for route in (ARCHIVE, PROMPT):
                self.assertEqual(request(route, token=None)[0], 401)
                self.assertEqual(request(route, token="wrong")[0], 401)
                self.assertEqual(request(route, method="POST")[0], 404)
                self.assertEqual(request(route + "/unlisted")[0], 404)

    def test_database_failure_is_not_an_empty_archive(self):
        with self.running_api() as request:
            # Exercise the read-only archive, not the daemon's startup pause-state reader.
            self.db.write_bytes(b"not a SQLite database")
            self.assertEqual(request(ARCHIVE), (503, {"error": "archive database unavailable"}))
            self.assertEqual(self.db.read_bytes(), b"not a SQLite database")
            self.db.unlink()  # The request must release the file handle even on Windows.

    def test_missing_unconfigured_and_intentionally_empty_preferences(self):
        with self.running_api(front_root="") as request:
            self.assertEqual(request(ARCHIVE), (200, {
                "preferences": {"configured": False, "text": "", "updated_ts": None},
                "projects": [], "sessions": [],
            }))
        with self.running_api() as request:
            self.assertEqual(request(ARCHIVE), (200, {
                "preferences": {"configured": True, "text": "", "updated_ts": None},
                "projects": [], "sessions": [],
            }))
            self.assertFalse(self.front.exists())
            self.assertFalse(self.db.exists())
            self.assertEqual(request(PROMPT), (200, {"system_prompt": ""}))
            self.write_front(self.preferences, b"\t\n")
            self.assertEqual(request(ARCHIVE)[1]["preferences"], {
                "configured": True, "text": "\t\n",
                "updated_ts": self.preferences.stat().st_mtime,
            })
            self.assertEqual(request(PROMPT), (200, {"system_prompt": ""}))
            self.preferences.write_bytes(b"\xff")
            self.assertEqual(request(ARCHIVE)[1]["preferences"], {
                "configured": True, "text": "", "updated_ts": None,
            })

    def test_fixed_front_paths_never_alias_another_project(self):
        self.write_front(self.front / "projects" / "Exact" / "summary.md", b"Exact only")
        self.write_front(self.front / "outside" / "summary.md", b"Outside project root")
        self.write_front(self.front / "USER-PREFERENCES.md", b"Do not read a differently named file")
        with Store(str(self.db)) as store:
            store._db.executemany("INSERT INTO projects(name, created_ts) VALUES(?, 0)", [
                (name,) for name in ("Exact", "exact", " Exact ", "Exact.", "../outside", "Exact/nested")
            ])
            store._db.commit()
        with self.running_api() as request:
            status, out = request(ARCHIVE)
            self.assertEqual(status, 200)
            self.assertEqual(len(out["projects"]), 6)
            self.assertEqual([(p["name"], p["description"]) for p in out["projects"]
                              if "description" in p], [("Exact", "Exact only")])
            self.assertEqual(out["preferences"], {"configured": True, "text": "", "updated_ts": None})

    def test_preferences_symlink_is_not_followed(self):
        outside = self.root / "private.md"
        self.write_front(outside, b"Not a front preference")
        self.front.mkdir()
        try:
            self.preferences.symlink_to(outside)
        except OSError as exc:
            self.skipTest(f"symlink creation unavailable: {exc}")
        with self.running_api() as request:
            self.assertEqual(request(ARCHIVE)[1]["preferences"], {
                "configured": True, "text": "", "updated_ts": None,
            })

    def test_prompt_uses_mint_format_while_archive_keeps_the_full_text(self):
        text = "甲" * 4001
        self.write_front(self.preferences, ("\r\n " + text + " \r\n").encode("utf-8"))
        with self.running_api() as request:
            for lang, prefix, suffix in (("zh", "[eventmem] 用户常驻偏好\n", "\n…（eventmem 已截断）"),
                                         ("en", "[eventmem] resident user preferences\n", "\n… (eventmem truncated)")):
                with patch.dict(os.environ, {"EVENTMEM_LANG": lang}):
                    self.assertEqual(request(PROMPT), (200, {"system_prompt": (
                        prefix + "甲" * (3000 - len(suffix)) + suffix)}))
            self.assertEqual(request(ARCHIVE)[1]["preferences"]["text"],
                             "\r\n " + text + " \r\n")


if __name__ == "__main__":
    unittest.main()
