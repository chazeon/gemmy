"""Config model strictness: unknown keys raise with a path; shipped configs still load."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from pydantic import ValidationError

from gemmy.config import BOND_COLOR, DEFAULT_MATERIALS, MaterialStyle, load_scene_config, scene_config_from_dict

ROOT = Path(__file__).resolve().parents[1]


class TestConfigSchema(unittest.TestCase):
    def test_shipped_configs_load(self) -> None:
        paths = [ROOT / "configs" / "default.json", *sorted((ROOT / "tests" / "fixtures").glob("*/config.json"))]
        for path in paths:
            with self.subTest(path=path.name):
                load_scene_config(path)

    def test_unknown_top_level_key_raises(self) -> None:
        with self.assertRaisesRegex(ValidationError, "bondz"):
            scene_config_from_dict({"bondz": []})

    def test_nested_typo_reports_path(self) -> None:
        with self.assertRaises(ValidationError) as ctx:
            scene_config_from_dict({"bonds": [{"a": "Si", "b": "O", "min": 1, "max": 2, "radiu": 0.1}]})
        self.assertEqual(ctx.exception.errors()[0]["loc"], ("bonds", 0, "radiu"))

    def test_aliases_and_defaults(self) -> None:
        cfg = scene_config_from_dict(
            {"cells": {"limits": {"x": [0, 1]}}, "bonds": [{"a": "A", "b": "B", "min": 1, "max": 2}]}
        )
        self.assertEqual(cfg.cell.cartesian_limits, {"x": (0.0, 1.0)})
        self.assertEqual(cfg.bonds[0].min_distance, 1.0)
        self.assertIsNone(cfg.bonds[0].color)  # left out: the bond follows the scheme

    def test_default_json_leaves_the_bond_color_to_the_default(self) -> None:
        # The bond and matte materials take their color from the built-in defaults (BOND_COLOR, the matte's gray), so
        # the file does not pin them: a copy would be a second definition of the same color.
        raw = json.loads((ROOT / "configs" / "default.json").read_text(encoding="utf-8"))
        self.assertNotIn("base_color", raw["materials"]["bond"])
        self.assertNotIn("base_color", raw["materials"]["matte"])
        cfg = load_scene_config(ROOT / "configs" / "default.json")
        self.assertEqual(cfg.materials["bond"].base_color, BOND_COLOR)
        self.assertEqual(cfg.materials["matte"].base_color, DEFAULT_MATERIALS["matte"].base_color)

    def test_a_user_material_without_a_color_takes_its_built_in_one(self) -> None:
        cfg = scene_config_from_dict({"materials": {"bond": {"roughness": 0.2}, "other": {"roughness": 0.3}}})
        self.assertEqual(cfg.materials["bond"].base_color, BOND_COLOR)
        self.assertEqual(cfg.materials["other"].base_color, MaterialStyle().base_color)

    def test_frozen(self) -> None:
        cfg = scene_config_from_dict({})
        with self.assertRaises(ValidationError):
            cfg.cell = cfg.cell  # type: ignore[misc]


if __name__ == "__main__":
    unittest.main()
