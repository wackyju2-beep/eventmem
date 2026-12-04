#!/usr/bin/env python3
"""Additive graph row metadata from synthetic front-memory fixtures only."""

import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "core"))
sys.path.insert(0, str(ROOT / "adapters" / "hermes"))
from eventmem import settings as hermes_settings
from eventmem_core.daemon import Daemon
from eventmem_core.graph_metadata import enrich_graph_projects
from eventmem_core.settings import CoreSettings
from eventmem_core.store import Store


def row(name, num=1):
    return {"id": num, "name": name, "status": "active", "created_ts": 123.5}


class GraphMetadataTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name)
        self.db = self.home / "eventmem" / "events.db"
        self.front = self.db.parent / "front"
        self.projects = self.front / "projects"

    def write(self, name, filename, data):
        path = self.projects / name / filename
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def test_normalized_front_contract_and_independent_optional_fields(self):
        self.write("项目甲", "summary.md", "\r\n  第一句。  \r\n第二句。\r\n".encode("utf-8"))
        self.write("项目甲", "context.md", b"\r# Intro\r\n\r\n- Line 1\r- Line 2\n  ")
        self.write("broken", "summary.md", b"\xff")
        self.write("broken", "context.md", b"Still available")
        self.write("short", "summary.md", b"Only a description")
        self.write("short", "context.md", b"\r\t\n")
        self.write("unregistered", "summary.md", b"Never invent a graph row")
        (self.front / "user-preferences.md").write_text("Not a project field", encoding="utf-8")
        rows = [row("项目甲"), row("broken", 2), row("short", 3), row("absent", 4)]
        self.assertEqual(enrich_graph_projects(rows, self.front), [
            {**rows[0], "description": "第一句。", "intro": "# Intro\n\n- Line 1\n- Line 2"},
            {**rows[1], "intro": "Still available"},
            {**rows[2], "description": "Only a description"},
            rows[3],
        ])
        self.assertNotIn("intro", rows[0])
        self.assertFalse((self.projects / "absent").exists())

    def test_missing_root_is_not_created(self):
        self.assertEqual(enrich_graph_projects([row("missing")], self.front), [row("missing")])
        self.assertEqual(enrich_graph_projects([row("missing")], ""), [row("missing")])
        self.assertFalse(self.front.exists())

    def test_exact_safe_children_only(self):
        self.write("legit", "summary.md", b"Not metadata for a different row")
        self.write("legit/nested", "summary.md", b"Not metadata for a nested name")
        rows = [row(name, i) for i, name in enumerate([
            "Legit", "legit/nested", "legit\\nested", "../projects/legit", ".", "..",
            str(self.projects / "legit"),
        ])]
        self.assertEqual(enrich_graph_projects(rows, self.front), rows)

    def test_symlinked_projects_and_files_are_not_read(self):
        other_file = self.write("legit", "summary.md", b"Wrong project")
        leaf = self.write("leaf", "context.md", b"Legitimate context")
        try:
            (self.projects / "linked").symlink_to(other_file.parent, target_is_directory=True)
            (leaf.parent / "summary.md").symlink_to(other_file)
        except OSError as exc:
            self.skipTest(f"symlink creation unavailable: {exc}")
        self.assertEqual(enrich_graph_projects([row("linked"), row("leaf", 2)], self.front), [
            row("linked"), {**row("leaf", 2), "intro": "Legitimate context"},
        ])

    def setup_graph(self):
        self.write("registered", "summary.md", b"A description")
        self.write("registered", "context.md", b"# An intro")
        with Store(str(self.db)) as store:
            store.add_project("registered")
            return store.get_project("registered")

    def test_daemon_uses_built_hermes_root_and_bare_core_opts_out(self):
        base = self.setup_graph()
        for settings, expected in [
            (hermes_settings.build(self.home), {**base, "description": "A description", "intro": "# An intro"}),
            (hermes_settings.build(self.home, section={"front_memory_root": ""}), base),
            (CoreSettings(db_path=str(self.db)), base),
        ]:
            daemon = Daemon(settings)
            try:
                self.assertEqual(daemon.mem_graph()[1]["projects"], [expected])
            finally:
                daemon.close_mem()

    def test_hermes_config_overrides_graph_root_in_existing_order(self):
        file_root = self.home / "file-override"
        plugin_root = self.home / "plugin-override"
        with patch.object(hermes_settings, "read_overrides", return_value={"front_memory_root": str(file_root)}):
            with patch.object(hermes_settings, "read_section", return_value={}):
                self.assertEqual(hermes_settings.build(self.home).front_memory_root, str(file_root))
            with patch.object(hermes_settings, "read_section", return_value={"front_memory_root": str(plugin_root)}):
                self.assertEqual(hermes_settings.build(self.home).front_memory_root, str(plugin_root))

    def test_hermes_dashboard_uses_local_profile_with_same_contract(self):
        try:
            import fastapi  # noqa: F401
        except ImportError:
            self.skipTest("FastAPI not installed")
        base = self.setup_graph()
        path = ROOT / "adapters/hermes/eventmem-graph/dashboard/plugin_api.py"
        spec = importlib.util.spec_from_file_location("metadata_dashboard_graph", path)
        dashboard = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(dashboard)
        with patch.object(dashboard, "_db_path", return_value=self.db):
            self.assertEqual(dashboard._read_graph()["projects"], [
                {**base, "description": "A description", "intro": "# An intro"},
            ])
            with patch.dict(sys.modules, {"eventmem_core.graph_metadata": None}):
                self.assertEqual(dashboard._read_graph()["projects"], [base])


if __name__ == "__main__":
    unittest.main()
