"""The scene file (gemmy.model.scene_file): load_scene decodes the good fixtures, save_scene writes them
back to the same JSON, and each refuses what it must: another schema version on load, an invalid document on save.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from gemmy.model.scene import Scene
from gemmy.model.scene_file import load_scene, save_scene
from gemmy.model.wire import from_dict

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures-scene"
TABLE = json.loads((FIXTURES / "expected-errors.json").read_text(encoding="utf-8"))


def _load_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


@pytest.mark.parametrize("name", TABLE["good"])
def test_loads_the_good_fixture(name: str) -> None:
    scene = load_scene(FIXTURES / name)
    assert isinstance(scene, Scene)
    assert scene.schema_version == 6


@pytest.mark.parametrize("name", TABLE["good"])
def test_saves_the_good_fixture_back_to_the_same_json(name: str, tmp_path: Path) -> None:
    out = tmp_path / name
    save_scene(load_scene(FIXTURES / name), out)
    assert _load_json(out) == _load_json(FIXTURES / name)


def test_loads_a_bond_with_two_materials_as_a_pair() -> None:
    scene = load_scene(FIXTURES / "structure-bonds.json")
    assert scene.bonds[0].materials == ("m_fe", "m_o")
    assert scene.bonds[0].material is None
    assert scene.bonds[1].material == "m_fe"
    assert scene.bonds[1].materials is None


def test_refuses_another_schema_version_before_decoding(tmp_path: Path) -> None:
    doc = _load_json(FIXTURES / "structure-bonds.json")
    path = tmp_path / "v5.json"
    path.write_text(json.dumps({**doc, "schema_version": 5}), encoding="utf-8")
    with pytest.raises(ValueError, match="schema_version 5; this gemmy reads version 6"):
        load_scene(path)


def test_refuses_to_save_an_invalid_document(tmp_path: Path) -> None:
    scene = from_dict(Scene, _load_json(FIXTURES / "invalid" / "unresolved-reference.json"))
    with pytest.raises(ValueError, match='atoms\\[1\\]\\.material: unresolved material "m_gone"'):
        save_scene(scene, tmp_path / "bad.json")
    assert not (tmp_path / "bad.json").exists()
