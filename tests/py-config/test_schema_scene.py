"""The golden scene documents load and round-trip through the model."""

from __future__ import annotations

import copy
import json
import unittest
from pathlib import Path

from gemmy.model.scene import validate_scene
from gemmy.model.scene_file import load_scene, scene_to_dict


class TestGoldenScenes(unittest.TestCase):
    def test_golden_scenes_load_the_same_on_both_sides(self) -> None:
        for path in sorted((Path(__file__).parents[1] / "fixtures").glob("*/scene.golden.json")):
            with self.subTest(path=path.parent.name):
                data = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(validate_scene(copy.deepcopy(data)), [])
                self.assertEqual(scene_to_dict(load_scene(path)), data)


if __name__ == "__main__":
    unittest.main()
