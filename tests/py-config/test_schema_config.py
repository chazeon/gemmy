"""Config model strictness: unknown keys raise with a path; shipped configs still load."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from pydantic import ValidationError

from gemmy.config import BOND_COLOR, DEFAULT_MATERIALS, load_scene_config, scene_config_from_dict
from gemmy.model.wire import MaterialStyle

ROOT = Path(__file__).resolve().parents[2]


class TestConfigSchema(unittest.TestCase):
    def test_shipped_configs_load(self) -> None:
        paths = sorted((ROOT / "tests" / "fixtures").glob("*/config.json"))
        for path in paths:
            with self.subTest(path=path.name):
                load_scene_config(path)

    def test_window_less_rules_are_style_rules(self) -> None:
        cfg = scene_config_from_dict(
            {
                "bonds": [
                    {"a": "Fe", "b": "O", "min": 1.6, "max": 2.3, "except": ["Fe1"]},
                    {"a": "Fe1", "b": "O", "color": [1, 0, 0]},
                ]
            }
        )
        self.assertEqual([rule.a for rule in cfg.bonds], ["Fe"])
        self.assertEqual(cfg.bonds[0].excluded, ["Fe1"])
        self.assertEqual([rule.a for rule in cfg.bond_styles], ["Fe1"])
        self.assertIsNone(cfg.bond_styles[0].min_distance)

    def test_one_bound_alone_is_refused_at_the_rule(self) -> None:
        with self.assertRaises(ValidationError) as ctx:
            scene_config_from_dict({"polyhedra": [{"center": "Al", "ligands": ["O"], "max": 2}]})
        self.assertEqual(ctx.exception.errors()[0]["loc"], ("polyhedra", 0))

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

    def test_the_built_in_materials_come_from_the_defaults_file(self) -> None:
        # The bond and matte materials are the entries of src/gemmy/defaults.json, the file the page bundles too.
        defaults = json.loads((ROOT / "src" / "gemmy" / "defaults.json").read_text(encoding="utf-8"))
        self.assertEqual(list(DEFAULT_MATERIALS), list(defaults["materials"]))
        cfg = scene_config_from_dict({})
        self.assertEqual(list(cfg.materials), list(defaults["materials"]))
        self.assertEqual(cfg.materials["bond"].base_color, BOND_COLOR)
        self.assertEqual(list(BOND_COLOR), defaults["materials"]["bond"]["base_color"])
        self.assertEqual(cfg.materials["matte"].roughness, defaults["materials"]["matte"]["roughness"])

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
