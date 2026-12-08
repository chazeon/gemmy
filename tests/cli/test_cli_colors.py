"""`gemmy compile` of a bare config draws atoms in the scheme's colors (docs/ui.md "Colors: the config holds only
choices"): VESTA for a crystal, Jmol for a molecule, as the page does, with no color written in the config."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from cluster_structures import MOLECULE_NAME, benzene, molecule_extxyz
from gemmy.cli import main
from gemmy.color_schemes import element_table

FIXTURES = Path(__file__).parents[1] / "fixtures"
BENZENE_POSCAR = """benzene, non-periodic
1.0
20 0 0
0 20 0
0 0 20
C H
1 1
Cartesian
10.0 10.0 10.0
11.09 10.0 10.0
"""


def _compile(tmp_path: Path, config: dict, poscar: str) -> dict:
    (tmp_path / "POSCAR").write_text(poscar, encoding="utf-8")
    (tmp_path / "config.json").write_text(json.dumps({"structure": "POSCAR", **config}), encoding="utf-8")
    assert main(["compile", str(tmp_path / "config.json"), "--out", str(tmp_path / "scene.json")]) == 0
    return json.loads((tmp_path / "scene.json").read_text(encoding="utf-8"))


def _colors(scene: dict) -> dict[str, list[float]]:
    element = {point["key"]: point["element"] for point in scene["points"]}
    return {element[atom["point"]]: scene["materials"][atom["material"]]["base_color"] for atom in scene["atoms"]}


def test_a_bare_config_gives_a_crystal_the_vesta_colors(tmp_path: Path) -> None:
    scene = _compile(tmp_path, {}, (FIXTURES / "rocksalt" / "POSCAR").read_text(encoding="utf-8"))
    vesta = element_table("vesta")
    colors = _colors(scene)
    assert colors["Mg"] == pytest.approx(list(vesta["Mg"].color)) and colors["O"] == pytest.approx(
        list(vesta["O"].color)
    )
    assert scene["atoms"][0]["radius"] == pytest.approx(vesta["Mg"].radius)


def test_a_bare_config_gives_a_molecule_the_jmol_colors_and_its_bonds_two_halves(tmp_path: Path) -> None:
    # A file with no periodic axis (an extxyz with pbc "F F F") is a molecule: Auto takes Jmol.
    (tmp_path / MOLECULE_NAME).write_text(molecule_extxyz(benzene()), encoding="utf-8")
    (tmp_path / "config.json").write_text(
        json.dumps({"structure": MOLECULE_NAME, "bonds": [{"a": "C", "b": "H", "min": 0.5, "max": 1.2}]}),
        encoding="utf-8",
    )
    assert main(["compile", str(tmp_path / "config.json"), "--out", str(tmp_path / "scene.json")]) == 0
    scene = json.loads((tmp_path / "scene.json").read_text(encoding="utf-8"))
    jmol = element_table("jmol")
    colors = _colors(scene)
    assert colors["C"] == pytest.approx(list(jmol["C"].color)) and colors["H"] == pytest.approx(list(jmol["H"].color))
    bond = scene["bonds"][0]
    first, second = bond["materials"]  # one per end, in the order of the bond's points
    ends = [next(p["element"] for p in scene["points"] if p["key"] == key) for key in bond["points"]]
    by_element = {ends[0]: first, ends[1]: second}
    assert scene["materials"][by_element["C"]]["base_color"] == pytest.approx(list(jmol["C"].color))
    assert scene["materials"][by_element["H"]]["base_color"] == pytest.approx(list(jmol["H"].color))


def test_gray_bonds_are_one_piece_in_the_materials_gray(tmp_path: Path) -> None:
    config = {"bonds": [{"a": "C", "b": "H", "min": 0.5, "max": 1.5}], "scheme": {"bonds": "gray"}}
    scene = _compile(tmp_path, config, BENZENE_POSCAR)
    (bond,) = scene["bonds"]
    assert "materials" not in bond and bond["material"].startswith("bond|")  # the bond material as it is


def test_a_bare_config_gets_the_one_default_bond_gray(tmp_path: Path) -> None:
    # No materials written: the bond material is the default (gemmy.config BOND_COLOR), the gray a "gray" bond takes.
    config = {"bonds": [{"a": "C", "b": "H", "min": 0.5, "max": 1.5}], "scheme": {"bonds": "gray"}}
    scene = _compile(tmp_path, config, BENZENE_POSCAR)
    (bond,) = scene["bonds"]
    assert scene["materials"][bond["material"]]["base_color"] == pytest.approx([0.85, 0.85, 0.85, 1.0])


def test_white_bonds_are_one_piece_in_white(tmp_path: Path) -> None:
    config = {"bonds": [{"a": "C", "b": "H", "min": 0.5, "max": 1.5}], "scheme": {"bonds": "white"}}
    scene = _compile(tmp_path, config, BENZENE_POSCAR)
    (bond,) = scene["bonds"]
    assert "materials" not in bond
    assert scene["materials"][bond["material"]]["base_color"] == [1, 1, 1, 1]


def test_a_rule_color_is_one_piece_whatever_the_scheme(tmp_path: Path) -> None:
    config = {"bonds": [{"a": "C", "b": "H", "min": 0.5, "max": 1.5, "color": [1, 0, 1]}]}
    scene = _compile(tmp_path, config, BENZENE_POSCAR)
    (bond,) = scene["bonds"]
    assert "materials" not in bond
    assert scene["materials"][bond["material"]]["base_color"] == [1, 0, 1, 1]
