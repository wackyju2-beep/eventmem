#!/usr/bin/env python3
"""eventmem resident/front memory tests."""
from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
CORE = ROOT / "core"
if str(CORE) not in sys.path:
    sys.path.insert(0, str(CORE))

from eventmem_core.front_memory import FrontMemory  # noqa: E402


class FrontMemoryTests(unittest.TestCase):
    def setUp(self):
        language = patch.dict(os.environ, {"EVENTMEM_LANG": "zh"})
        language.start()
        self.addCleanup(language.stop)

    def test_user_and_project_layers_are_read_and_written(self):
        with tempfile.TemporaryDirectory() as temp:
            front = FrontMemory(temp)
            self.assertEqual(front.system_prompt_block(), "")

            front.write_user("- 作业默认不查文献。\n- 回答要简洁。")
            self.assertIn("用户常驻偏好", front.system_prompt_block())
            self.assertIn("作业默认不查文献", front.system_prompt_block())

            front.ensure_project("京西稻游戏")
            front.write_summary("京西稻游戏", "数值与玩法迭代项目。")
            front.write_context("京西稻游戏", "- 数值权威文件是 model/v10_sim.py。")
            context = front.project_context("京西稻游戏")
            self.assertIn("京西稻游戏", context)
            self.assertIn("数值与玩法迭代项目", context)
            self.assertIn("model/v10_sim.py", context)

    def test_summary_is_one_nonempty_line_and_paths_stay_inside_root(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / "front"
            front = FrontMemory(root)
            front.ensure_project("项目 A")
            with self.assertRaises(ValueError):
                front.write_summary("项目 A", "第一句\n第二句")
            with self.assertRaises(ValueError):
                front.ensure_project("../outside")
            self.assertFalse((Path(temp) / "outside").exists())


if __name__ == "__main__":
    unittest.main()
