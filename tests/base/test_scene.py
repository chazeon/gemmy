"""The validator (gemmy.model.scene) against the same fixtures and error table as the TS validator
(web/src/core/model/scene.ts; web/test/base/scene.test.ts). tests/fixtures-scene/expected-errors.json
is the one table both read.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from gemmy.model.scene import SCENE_SCHEMA_VERSION, Scene, validate_scene
from gemmy.model.wire import from_dict

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures-scene"
TABLE = json.loads((FIXTURES / "expected-errors.json").read_text(encoding="utf-8"))


def _load(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def test_reads_the_version_from_the_version_file() -> None:
    assert SCENE_SCHEMA_VERSION == 6


@pytest.mark.parametrize("name", TABLE["good"])
def test_passes_the_good_fixture(name: str) -> None:
    assert validate_scene(_load(FIXTURES / name)) == []


@pytest.mark.parametrize("name", TABLE["good"])
def test_the_dataclasses_build_the_good_fixture(name: str) -> None:
    scene = from_dict(Scene, _load(FIXTURES / name))
    assert scene.schema_version == SCENE_SCHEMA_VERSION


def test_accepts_a_null_made_up_box() -> None:
    doc = _load(FIXTURES / TABLE["good"][0])
    assert doc["made_up_box"] is None
    assert validate_scene({**doc, "made_up_box": None}) == []


def test_reports_a_wrong_version_alone() -> None:
    doc = _load(FIXTURES / TABLE["good"][0])
    assert validate_scene({**doc, "schema_version": 5}) == ["schema_version: 5 is not 6"]


def test_has_one_expected_error_for_every_invalid_fixture() -> None:
    files = sorted(path.name for path in (FIXTURES / "invalid").iterdir())
    assert sorted(TABLE["invalid"]) == files


@pytest.mark.parametrize("name", sorted(TABLE["invalid"]))
def test_reports_exactly_its_expected_error(name: str) -> None:
    assert validate_scene(_load(FIXTURES / "invalid" / name)) == [TABLE["invalid"][name]]
