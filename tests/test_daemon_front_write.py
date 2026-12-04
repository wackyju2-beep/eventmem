#!/usr/bin/env python3
"""Exercise the resident-file write routes: full-text expectations and conflicts."""

from __future__ import annotations

import json
import os
import stat
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "core"))
from eventmem_core import recall
from eventmem_core.core import EventMem
from eventmem_core.daemon import Daemon, make_server
from eventmem_core.front_memory import FrontMemory
from eventmem_core.settings import CoreSettings
from eventmem_core.store import Store

ARCHIVE = "/api/mem/archive"
PROMPT = "/api/mem/front/user"
PREFERENCES = "/api/mem/front/preferences"
PROJECT = "/api/mem/front/project"
TOKEN = "front-write-token"


class FakeEncoder:
    """A deterministic stand-in for the ONNX encoder (dim=4)."""

    def __init__(self, *, fail=False, empty=False):
        self.dim = 4
        self.fail = fail
        self.empty = empty
        self.calls = []

    def encode(self, text, is_query=False):
        self.calls.append(text)
        if self.fail:
            raise RuntimeError("encoder exploded")
        if self.empty:
            return []
        return [1.0, 0.0, 0.0, 0.0]


class FrontWriteTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.db = self.root / "front.db"
        self.front = self.root / "front"
        self.preferences = self.front / "user-preferences.md"
        recall._SUMMARY_VECS.clear()
        self.addCleanup(recall._SUMMARY_VECS.clear)

    def write_front(self, path, data):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    @contextmanager
    def running_api(self, front_root=None, encoder=None):
        settings = CoreSettings(db_path=str(self.db), front_memory_root=(
            str(self.front) if front_root is None else front_root))
        daemon = Daemon(settings, api_token=TOKEN)
        # Never load the real ONNX model in these tests; a test that cares about
        # warm-up passes its own fake encoder explicitly.
        with patch.object(EventMem, "encoder", lambda self: encoder):
            with make_server(daemon, "127.0.0.1", 0) as server:
                thread = threading.Thread(target=server.serve_forever,
                                          kwargs={"poll_interval": 0.05})
                thread.start()

                def request(path, method="GET", body=None, token=TOKEN, origin=None):
                    headers = {"Content-Type": "application/json"}
                    if token is not None:
                        headers["Authorization"] = f"Bearer {token}"
                    if origin:
                        headers["Origin"] = origin
                    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
                    req = Request(f"http://127.0.0.1:{server.server_port}{path}",
                                  method=method, headers=headers, data=data)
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

    def test_preferences_round_trip_conflict_and_prompt(self):
        self.write_front(self.preferences, b"\r\n# Old\r\n\r\n- one\r\n")
        with self.running_api() as request:
            status, archive = request(ARCHIVE)
            self.assertEqual(status, 200)
            old = archive["preferences"]["text"]
            self.assertEqual(old, "\r\n# Old\r\n\r\n- one\r\n")

            status, out = request(PREFERENCES, "POST", {
                "text": "# New\n\n- two", "expected": old,
            })
            self.assertEqual(status, 200)
            self.assertTrue(out["ok"])
            self.assertEqual(out["text"], "# New\n\n- two")
            self.assertEqual(out["updated_ts"], self.preferences.stat().st_mtime)
            self.assertEqual(self.preferences.read_text(encoding="utf-8"), "# New\n\n- two")

            status, out = request(PROMPT)
            self.assertEqual(status, 200)
            self.assertEqual(out["system_prompt"], "[eventmem] 用户常驻偏好\n# New\n\n- two")

            before = self.preferences.read_bytes()
            status, out = request(PREFERENCES, "POST", {
                "text": "# Lost", "expected": old,
            })
            self.assertEqual(status, 409)
            self.assertEqual(out["error"], "conflict")
            self.assertEqual(out["current"]["text"], "# New\n\n- two")
            self.assertEqual(self.preferences.read_bytes(), before)

            self.assertEqual(request(PREFERENCES, "POST", {"text": 5, "expected": ""})[0], 400)
            self.assertEqual(self.preferences.read_bytes(), before)

    def test_project_write_full_files_round_trip_and_conflict(self):
        with Store(str(self.db)) as store:
            store.add_project("Alpha")
            store.add_project("Beta")
            store.add_event("结果", "alpha event", ts=10.0, project="Alpha")
        with self.running_api() as request:
            status, archive = request(ARCHIVE)
            alpha = next(row for row in archive["projects"] if row["name"] == "Alpha")
            self.assertEqual(alpha["summary"], "")
            self.assertIsNone(alpha["summary_ts"])

            status, out = request(PROJECT, "POST", {
                "project": "Alpha", "summary": "Alpha summary", "expected_summary": "",
                "context": "# Alpha\n\n- body", "expected_context": "",
            })
            self.assertEqual(status, 200)
            self.assertTrue(out["ok"])
            self.assertEqual(out["summary"], "Alpha summary")
            self.assertEqual(out["context"], "# Alpha\n\n- body")
            self.assertIsInstance(out["summary_ts"], float)
            summary_file = self.front / "projects" / "Alpha" / "summary.md"
            context_file = self.front / "projects" / "Alpha" / "context.md"
            self.assertEqual(summary_file.read_text(encoding="utf-8"), "Alpha summary")
            self.assertEqual(context_file.read_text(encoding="utf-8"), "# Alpha\n\n- body")
            self.assertFalse((self.front / "projects" / "Beta").exists())

            status, archive = request(ARCHIVE)
            alpha = next(row for row in archive["projects"] if row["name"] == "Alpha")
            self.assertEqual(alpha["summary"], "Alpha summary")
            self.assertEqual(alpha["context"], "# Alpha\n\n- body")
            self.assertEqual(alpha["summary_ts"], summary_file.stat().st_mtime)
            self.assertEqual(alpha["context_ts"], context_file.stat().st_mtime)
            self.assertEqual(alpha["description"], "Alpha summary")
            self.assertEqual(alpha["intro"], "# Alpha\n\n- body")

            summary_before = summary_file.read_bytes()
            context_before = context_file.read_bytes()
            status, out = request(PROJECT, "POST", {
                "project": "Alpha", "summary": "Changed", "expected_summary": "",
                "context": "changed too", "expected_context": "# Alpha\n\n- body",
            })
            self.assertEqual(status, 409)
            self.assertEqual(out["error"], "conflict")
            self.assertEqual(out["current"]["summary"], "Alpha summary")
            self.assertEqual(out["current"]["context"], "# Alpha\n\n- body")
            self.assertEqual(summary_file.read_bytes(), summary_before)
            self.assertEqual(context_file.read_bytes(), context_before)

            # The archive's full summary is the exact expectation for the next edit.
            status, out = request(PROJECT, "POST", {
                "project": "Alpha", "summary": "New summary",
                "expected_summary": archive["projects"][0]["summary"],
            })
            self.assertEqual(status, 200)
            self.assertEqual(out["summary"], "New summary")
            self.assertEqual(out["context"], "# Alpha\n\n- body")

            status, out = request(PROJECT, "POST", {
                "project": "Alpha", "summary": "two\nlines", "expected_summary": "New summary",
            })
            self.assertEqual(status, 400)
            self.assertEqual(summary_file.read_text(encoding="utf-8"), "New summary")

            self.assertEqual(request(PROJECT, "POST", {
                "project": "Missing", "summary": "x", "expected_summary": "",
            })[0], 404)
            self.assertEqual(request(PROJECT, "POST", {
                "project": "Alpha", "context": "x", "expected_context": "wrong",
            })[0], 409)

        with Store(str(self.db)) as store:
            self.assertEqual(store._db.execute("SELECT count(*) FROM events").fetchone()[0], 1)

    def test_invalid_project_name_in_database_is_rejected(self):
        with Store(str(self.db)) as store:
            store.add_project("Bad.")
        with self.running_api() as request:
            before = self.front
            status, out = request(PROJECT, "POST", {
                "project": "Bad.", "summary": "x", "expected_summary": "",
            })
            self.assertEqual(status, 400)
            self.assertIn("ValueError", out["error"])
            self.assertFalse((before / "projects" / "Bad.").exists())

    def test_case_folded_directory_is_not_aliased_on_windows(self):
        if os.name != "nt":
            self.skipTest("case folding is a Windows behaviour")
        with Store(str(self.db)) as store:
            store.add_project("alpha")
        self.write_front(self.front / "projects" / "Alpha" / "summary.md", b"Other project")
        with self.running_api() as request:
            status, out = request(PROJECT, "POST", {
                "project": "alpha", "summary": "x", "expected_summary": "",
            })
            self.assertEqual(status, 400)
            self.assertEqual((self.front / "projects" / "Alpha" / "summary.md").read_text(
                encoding="utf-8"), "Other project")

    def test_symlinked_project_directory_is_rejected(self):
        outside = self.root / "outside"
        outside.mkdir()
        (outside / "summary.md").write_text("Outside summary\n", encoding="utf-8")
        with Store(str(self.db)) as store:
            store.add_project("Linked")
        (self.front / "projects").mkdir(parents=True, exist_ok=True)
        try:
            (self.front / "projects" / "Linked").symlink_to(outside, target_is_directory=True)
        except OSError as exc:
            self.skipTest(f"symlink creation unavailable: {exc}")
        with self.running_api() as request:
            status, out = request(PROJECT, "POST", {
                "project": "Linked", "summary": "Write through?", "expected_summary": "",
            })
            self.assertEqual(status, 400)
            self.assertEqual((outside / "summary.md").read_text(encoding="utf-8"),
                             "Outside summary\n")

    def test_unconfigured_root_and_auth(self):
        with self.running_api(front_root="") as request:
            self.assertEqual(request(PREFERENCES, "POST", {"text": "x", "expected": ""})[0], 503)
            self.assertEqual(request(PROJECT, "POST", {
                "project": "X", "summary": "x", "expected_summary": "",
            })[0], 503)
            self.assertEqual(request(PROMPT), (200, {"system_prompt": ""}))

        with self.running_api() as request:
            self.assertEqual(request(PREFERENCES, "POST", {
                "text": "x", "expected": "",
            }, token=None)[0], 401)
            self.assertEqual(request(PREFERENCES, "POST", {
                "text": "x", "expected": "",
            }, origin="http://evil.example")[0], 403)

    def test_concurrent_writes_leave_one_winner_and_no_partial_file(self):
        self.write_front(self.preferences, b"base\n")
        bodies = [
            {"text": "first", "expected": "base\n"},
            {"text": "second", "expected": "base\n"},
        ]
        with self.running_api() as request:
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(
                    lambda body: request(PREFERENCES, "POST", body)[0], bodies))
        self.assertEqual(sorted(results), [200, 409])
        text = self.preferences.read_text(encoding="utf-8")
        self.assertIn(text, ("first", "second"))

    def test_raw_preferences_round_trip_preserves_crlf_and_edges(self):
        raw = "\r\n\r\n# Keep  \r\n\r\n- one\r\n\r\n"
        self.write_front(self.preferences, raw.encode("utf-8"))
        edited = raw.replace("- one", "- two")
        with self.running_api() as request:
            status, archive = request(ARCHIVE)
            self.assertEqual(status, 200)
            self.assertEqual(archive["preferences"]["text"], raw)
            status, out = request(PREFERENCES, "POST", {
                "text": edited, "expected": raw,
            })
            self.assertEqual(status, 200)
            self.assertEqual(out["text"], edited)
            self.assertEqual(self.preferences.read_bytes(), edited.encode("utf-8"))
            self.assertEqual(request(ARCHIVE)[1]["preferences"]["text"], edited)
            prompt = request(PROMPT)[1]["system_prompt"]
            self.assertEqual(prompt, "[eventmem] 用户常驻偏好\n# Keep  \n\n- two")

    def test_project_raw_round_trip_and_noop_preserves_mtime(self):
        raw_summary = "\r\nAlpha summary  \r\n"
        raw_context = "\r\n# Alpha\r\n\r\n- body\r\n\r\n"
        with Store(str(self.db)) as store:
            store.add_project("Alpha")
        self.write_front(self.front / "projects" / "Alpha" / "summary.md",
                         raw_summary.encode("utf-8"))
        self.write_front(self.front / "projects" / "Alpha" / "context.md",
                         raw_context.encode("utf-8"))
        summary_file = self.front / "projects" / "Alpha" / "summary.md"
        context_file = self.front / "projects" / "Alpha" / "context.md"
        with self.running_api() as request:
            status, archive = request(ARCHIVE)
            self.assertEqual(status, 200)
            alpha = next(row for row in archive["projects"] if row["name"] == "Alpha")
            self.assertEqual(alpha["summary"], raw_summary)
            self.assertEqual(alpha["context"], raw_context)
            self.assertEqual(alpha["description"], "Alpha summary")
            self.assertEqual(alpha["intro"], "# Alpha\n\n- body")
            summary_before = summary_file.read_bytes()
            context_before = context_file.read_bytes()
            mtimes = (summary_file.stat().st_mtime_ns, context_file.stat().st_mtime_ns)

            status, out = request(PROJECT, "POST", {
                "project": "Alpha", "summary": raw_summary, "expected_summary": raw_summary,
                "context": raw_context, "expected_context": raw_context,
            })
            self.assertEqual(status, 200)
            self.assertEqual(summary_file.read_bytes(), summary_before)
            self.assertEqual(context_file.read_bytes(), context_before)
            self.assertEqual(
                (summary_file.stat().st_mtime_ns, context_file.stat().st_mtime_ns), mtimes)

            edited_context = raw_context.replace("- body", "- body 2")
            status, out = request(PROJECT, "POST", {
                "project": "Alpha", "context": edited_context,
                "expected_context": raw_context,
            })
            self.assertEqual(status, 200)
            self.assertEqual(out["summary"], raw_summary)
            self.assertEqual(out["context"], edited_context)
            self.assertEqual(summary_file.read_bytes(), summary_before)
            self.assertEqual(summary_file.stat().st_mtime_ns, mtimes[0])
            self.assertEqual(context_file.read_bytes(), edited_context.encode("utf-8"))

    def test_second_write_failure_rolls_back_first_file(self):
        with Store(str(self.db)) as store:
            store.add_project("Alpha")
        self.write_front(self.front / "projects" / "Alpha" / "summary.md", b"old summary")
        self.write_front(self.front / "projects" / "Alpha" / "context.md", b"old context\n")
        summary_file = self.front / "projects" / "Alpha" / "summary.md"
        context_file = self.front / "projects" / "Alpha" / "context.md"
        original_write = FrontMemory._write

        def failing_write(memory, path, text, *, mode=None):
            if path.name == "context.md":
                raise OSError("injected context write failure")
            return original_write(memory, path, text, mode=mode)

        with patch.object(FrontMemory, "_write", failing_write):
            with self.running_api() as request:
                status, out = request(PROJECT, "POST", {
                    "project": "Alpha", "summary": "new summary", "expected_summary": "old summary",
                    "context": "new context", "expected_context": "old context\n",
                })
        self.assertEqual(status, 503)
        self.assertNotIn("partial", out)
        self.assertEqual(summary_file.read_bytes(), b"old summary")
        self.assertEqual(context_file.read_bytes(), b"old context\n")

    def test_partial_write_is_reported_with_saved_and_current(self):
        with Store(str(self.db)) as store:
            store.add_project("Alpha")
        self.write_front(self.front / "projects" / "Alpha" / "summary.md", b"old summary")
        self.write_front(self.front / "projects" / "Alpha" / "context.md", b"old context\n")
        summary_file = self.front / "projects" / "Alpha" / "summary.md"
        original_write = FrontMemory._write
        state = {"context_failed": False}

        def failing_write(memory, path, text, *, mode=None):
            if path.name == "context.md" and not state["context_failed"]:
                state["context_failed"] = True
                raise OSError("injected context write failure")
            if path.name == "summary.md" and state["context_failed"]:
                raise OSError("injected summary rollback failure")
            return original_write(memory, path, text, mode=mode)

        with patch.object(FrontMemory, "_write", failing_write):
            with self.running_api() as request:
                status, out = request(PROJECT, "POST", {
                    "project": "Alpha", "summary": "new summary", "expected_summary": "old summary",
                    "context": "new context", "expected_context": "old context\n",
                })
        self.assertEqual(status, 500)
        self.assertTrue(out["partial"])
        self.assertEqual(out["saved"], ["summary.md"])
        self.assertEqual(out["failed"], "context.md")
        self.assertEqual(out["current"]["summary"], "new summary")
        self.assertEqual(out["current"]["context"], "old context\n")
        self.assertIn("some changes may already be saved", out["error"])
        self.assertIn("saved=summary.md", out["error"])
        self.assertEqual(summary_file.read_bytes(), b"new summary")
        self.assertEqual(self.front.joinpath("projects/Alpha/context.md").read_bytes(),
                         b"old context\n")

    def test_unreadable_preferences_are_never_overwritten(self):
        self.write_front(self.preferences, b"\xff\xfe")
        before = self.preferences.read_bytes()
        with self.running_api() as request:
            status, out = request(PREFERENCES, "POST", {"text": "new", "expected": ""})
        self.assertEqual(status, 503)
        self.assertIn("not readable", out["error"])
        self.assertEqual(self.preferences.read_bytes(), before)

        self.preferences.unlink()
        self.preferences.mkdir()
        with self.running_api() as request:
            status, out = request(PREFERENCES, "POST", {"text": "new", "expected": ""})
        self.assertEqual(status, 503)
        self.assertTrue(self.preferences.is_dir())

    def test_permission_error_does_not_become_an_empty_file(self):
        self.write_front(self.preferences, b"existing raw text")
        before = self.preferences.read_bytes()
        original_open = Path.open

        def denied_open(path, *args, **kwargs):
            if path.name == "user-preferences.md":
                raise PermissionError("injected permission failure")
            return original_open(path, *args, **kwargs)

        with patch.object(Path, "open", denied_open):
            with self.running_api() as request:
                status, out = request(PREFERENCES, "POST", {"text": "new", "expected": ""})
        self.assertEqual(status, 503)
        self.assertIn("not readable", out["error"])
        self.assertEqual(self.preferences.read_bytes(), before)

    @unittest.skipUnless(os.name == "posix", "POSIX permission bits are meaningful here")
    def test_write_preserves_existing_file_mode(self):
        self.write_front(self.preferences, b"plain")
        os.chmod(self.preferences, 0o640)
        with self.running_api() as request:
            status, _out = request(PREFERENCES, "POST", {"text": "changed", "expected": "plain"})
        self.assertEqual(status, 200)
        self.assertEqual(stat.S_IMODE(self.preferences.stat().st_mode), 0o640)

    def test_summary_save_warms_the_summary_vector(self):
        with Store(str(self.db)) as store:
            store.add_project("Alpha")
        encoder = FakeEncoder()
        with self.running_api(encoder=encoder) as request:
            status, out = request(PROJECT, "POST", {
                "project": "Alpha", "summary": "Alpha summary", "expected_summary": "",
            })
        self.assertEqual(status, 200)
        self.assertEqual(out["vector"], {"state": "warm", "project": "Alpha", "dim": 4})
        self.assertEqual(encoder.calls, ["Alpha summary"])
        self.assertEqual(recall._SUMMARY_VECS[("Alpha", "Alpha summary", 4)],
                         [1.0, 0.0, 0.0, 0.0])
        self.assertEqual(
            self.front.joinpath("projects/Alpha/summary.md").read_text(encoding="utf-8"),
            "Alpha summary")

    def test_summary_save_without_encoder_is_still_saved(self):
        with Store(str(self.db)) as store:
            store.add_project("Alpha")
        with self.running_api() as request:
            status, out = request(PROJECT, "POST", {
                "project": "Alpha", "summary": "Alpha summary", "expected_summary": "",
            })
        self.assertEqual(status, 200)
        self.assertEqual(out["vector"]["state"], "skipped")
        self.assertIn("unavailable", out["vector"]["reason"])
        self.assertEqual(
            self.front.joinpath("projects/Alpha/summary.md").read_text(encoding="utf-8"),
            "Alpha summary")

    def test_failed_warm_does_not_fail_the_save_and_does_not_cache_empty(self):
        with Store(str(self.db)) as store:
            store.add_project("Alpha")
        encoder = FakeEncoder(fail=True)
        with self.running_api(encoder=encoder) as request:
            status, out = request(PROJECT, "POST", {
                "project": "Alpha", "summary": "Alpha summary", "expected_summary": "",
            })
        self.assertEqual(status, 200)
        self.assertTrue(out["ok"])
        self.assertEqual(out["vector"]["state"], "failed")
        self.assertIn("encoder returned no vector", out["vector"]["reason"])
        self.assertNotIn(("Alpha", "Alpha summary", 4), recall._SUMMARY_VECS)
        self.assertEqual(
            self.front.joinpath("projects/Alpha/summary.md").read_text(encoding="utf-8"),
            "Alpha summary")

        # A later project_hint with a working encoder must retry the same text.
        working = FakeEncoder()
        with Store(str(self.db)) as store:
            hint = recall.project_hint(store, working, "Alpha summary",
                                       front_root=str(self.front))
        self.assertIn("Alpha", hint)
        self.assertIn("Alpha summary", working.calls)
        self.assertEqual(recall._SUMMARY_VECS[("Alpha", "Alpha summary", 4)],
                         [1.0, 0.0, 0.0, 0.0])

    def test_context_only_save_never_invokes_the_encoder(self):
        with Store(str(self.db)) as store:
            store.add_project("Alpha")
        encoder = FakeEncoder()
        with self.running_api(encoder=encoder) as request:
            status, out = request(PROJECT, "POST", {
                "project": "Alpha", "context": "# Alpha\n\n- body", "expected_context": "",
            })
        self.assertEqual(status, 200)
        self.assertEqual(out["vector"]["state"], "skipped")
        self.assertEqual(encoder.calls, [])
        self.assertEqual(
            self.front.joinpath("projects/Alpha/context.md").read_text(encoding="utf-8"),
            "# Alpha\n\n- body")

    def test_unchanged_summary_is_not_reencoded(self):
        with Store(str(self.db)) as store:
            store.add_project("Alpha")
        self.write_front(self.front / "projects/Alpha/summary.md", b"Same summary")
        encoder = FakeEncoder()
        with self.running_api(encoder=encoder) as request:
            status, out = request(PROJECT, "POST", {
                "project": "Alpha", "summary": "Same summary",
                "expected_summary": "Same summary",
            })
        self.assertEqual(status, 200)
        self.assertEqual(out["vector"], {"state": "skipped", "project": "Alpha",
                                        "reason": "summary unchanged"})
        self.assertEqual(encoder.calls, [])
        self.assertEqual(recall._SUMMARY_VECS, {})

    def test_projects_root_is_a_readonly_compatible_property(self):
        front = FrontMemory(self.front)
        self.assertEqual(front.projects_root, self.front / "projects")
        self.assertIsNone(FrontMemory(None).projects_root)
        with self.assertRaises(AttributeError):
            front.projects_root = self.front / "elsewhere"


class LegacyWriteFormatTests(unittest.TestCase):
    """Mint's legacy write_* API keeps its normalized one-newline format."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.front = FrontMemory(self.root / "front")

    def test_legacy_user_and_context_normalize_and_end_with_one_newline(self):
        self.front.write_user("  # Pref\r\n\r\n- one  \r\n\r\n")
        self.assertEqual(
            (self.front.root / "user-preferences.md").read_bytes(),
            "# Pref\n\n- one\n".encode("utf-8"))
        self.front.write_context("Alpha", "  # Ctx\r\n- body  \r\n")
        self.assertEqual(
            (self.front.root / "projects/Alpha/context.md").read_bytes(),
            "# Ctx\n- body\n".encode("utf-8"))

    def test_legacy_summary_writes_the_single_line_plus_newline(self):
        self.front.write_summary("Alpha", "  One summary  \r\n")
        self.assertEqual(
            (self.front.root / "projects/Alpha/summary.md").read_bytes(),
            b"One summary\n")
        with self.assertRaises(ValueError):
            self.front.write_summary("Alpha", "line one\nline two")
        with self.assertRaises(ValueError):
            self.front.write_summary("Alpha", "x" * (FrontMemory.MAX_SUMMARY_CHARS + 1))

    def test_raw_replace_still_preserves_exact_text(self):
        self.front.replace_user("# Raw\r\n\r\n- text  ", "")
        self.assertEqual(
            (self.front.root / "user-preferences.md").read_bytes(),
            b"# Raw\r\n\r\n- text  ")
        self.front.replace_project(
            "Alpha", context="# Context\r\n- raw  ",
            expected_context="")
        self.assertEqual(
            (self.front.root / "projects/Alpha/context.md").read_bytes(),
            b"# Context\r\n- raw  ")


if __name__ == "__main__":
    unittest.main()
