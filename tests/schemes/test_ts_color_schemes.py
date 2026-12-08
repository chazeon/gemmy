"""The page's element color schemes (web/src/build/schemes/color-schemes.ts, structure-kind.ts, tab/color-scheme.ts),
run in
the node bridge (tests/ts_bundle.py). The page's choice is Auto by default: a crystal takes the VESTA colors and a
molecule the Jmol colors (structure-kind.ts). VESTA or Jmol, when chosen, applies to every structure. Switching the
choice recolors the elements still in their scheme color and the automatic polyhedra; a color the user set stays.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from typing import Any

import pytest

from cluster_structures import MOLECULE_NAME, benzene, molecule_extxyz
from ts_bundle import available, ts_entry

bundle = ts_entry("colors")
config = ts_entry("config")  # the default config a structure gets

ROOT = Path(__file__).resolve().parents[2]
STISHOVITE = ROOT / "examples" / "stishovite" / "POSCAR"
SCHEMES = ROOT / "src" / "gemmy" / "schemes"
# The dropdown after Auto: each registered scheme's id and name (web/src/build/schemes/registry.ts).
DROPDOWN_OPTIONS = [
    {"value": "vesta", "text": "VESTA"},
    {"value": "jmol", "text": "Jmol"},
    {"value": "modern", "text": "Modern"},
    {"value": "tailwind", "text": "Tailwind"},
    {"value": "print", "text": "Print"},
    {"value": "dark", "text": "Night"},
    {"value": "pastel", "text": "Pastel"},
    {"value": "watercolor", "text": "Watercolor"},
    {"value": "midcentury", "text": "Mid-century"},
    {"value": "opencolor", "text": "Open Color"},
    {"value": "cvd", "text": "Color-blind safe"},
    {"value": "nippon", "text": "Nippon"},
    {"value": "zhongguo", "text": "Zhongguo"},
    {"value": "hokusai", "text": "Hokusai"},
    {"value": "klimt", "text": "Klimt"},
    {"value": "vangogh", "text": "Van Gogh"},
    {"value": "renoir", "text": "Renoir"},
]
MIXED = ROOT / "tests" / "fixtures" / "mixed-labels"
FIXTURE_REGISTRY = ROOT / "tests" / "fixtures" / "color-scheme-fixture" / "registry.ts"

DEPS_AVAILABLE = all(importlib.util.find_spec(m) is not None for m in ("ase", "numpy", "scipy", "pydantic"))
pytestmark = [
    pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)"),
    pytest.mark.skipif(not DEPS_AVAILABLE, reason="ASE, NumPy, SciPy and pydantic are required for the parity tests"),
]


def _color(scheme: str, symbol: str) -> list[float]:
    """The color a scheme gives an element, from its file (src/gemmy/schemes/), as 0-1 channels."""
    hex_color = json.loads((SCHEMES / f"{scheme}.json").read_text(encoding="utf-8"))["colors"][symbol]
    return [int(hex_color[i : i + 2], 16) / 255 for i in (1, 3, 5)] + [1.0]


def _steps(name: str, text: str, choice: str, steps: list[dict[str, Any]], registry: Path | None = None) -> list[dict]:
    """The structure opened alone with the page's choice, then the steps (colorFixture); the look after each."""
    (result,) = bundle.run([{"fn": "colorFixture", "args": [name, text, choice, steps]}], registry)
    assert "ok" in result, result.get("error")
    return result["ok"]


def _stishovite(choice: str, steps: list[dict[str, Any]], registry: Path | None = None) -> list[dict]:
    return _steps("POSCAR", STISHOVITE.read_text(encoding="utf-8"), choice, steps, registry)


def _scheme_colors(scheme: str, symbols: list[str]) -> dict[str, list[float]]:
    (result,) = bundle.run([{"fn": "schemeColorsFixture", "args": [scheme, symbols]}])
    assert "ok" in result, result.get("error")
    return result["ok"]


def test_auto_is_the_default_and_the_list_offers_auto_then_the_registered_schemes() -> None:
    (result,) = bundle.run([{"fn": "colorSchemesFixture", "args": []}])
    assert result["ok"] == {"options": [{"value": "auto", "text": "Auto"}, *DROPDOWN_OPTIONS], "default": "auto"}


def test_a_theme_file_and_a_registry_line_show_in_the_dropdown_after_the_shipped_schemes() -> None:
    (result,) = bundle.run([{"fn": "colorSchemesFixture", "args": []}], FIXTURE_REGISTRY)
    assert result["ok"]["options"][-1] == {"value": "fixture", "text": "Fixture theme"}
    assert [option["value"] for option in result["ok"]["options"]] == ["auto", "vesta", "jmol", "modern", "fixture"]


def test_a_theme_recolors_its_elements_and_polyhedra_through_the_switch() -> None:
    start, switched = _stishovite("auto", [{"scheme": "fixture"}], FIXTURE_REGISTRY)
    # Auto gives the crystal VESTA first; the switch to the fixture theme gives its colors to the atoms and polyhedra.
    # Stishovite draws its Si as the centers of polyhedra, so only the O atoms and the SiO6 shape are drawn.
    assert start["atoms"]["O"] == pytest.approx(_color("vesta", "O"), abs=1e-9)
    assert start["shapes"]["SiO6"] == pytest.approx(_color("vesta", "Si"), abs=1e-9)
    assert switched["atoms"]["O"] == pytest.approx([0.0, 1.0, 0.0, 1.0], abs=1e-9)
    assert switched["shapes"]["SiO6"] == pytest.approx([1.0, 0.0, 0.0, 1.0], abs=1e-9)


def test_a_stored_choice_is_kept_when_it_names_a_scheme_and_is_auto_otherwise() -> None:
    cases = {None: "auto", "auto": "auto", "vesta": "vesta", "jmol": "jmol", "": "auto", "gone": "auto", "Jmol": "auto"}
    for raw, expected in cases.items():
        (result,) = bundle.run([{"fn": "storedChoiceFixture", "args": [raw]}])
        assert result["ok"] == expected, raw


def test_a_stored_id_of_a_theme_is_kept_only_while_the_theme_is_registered() -> None:
    (with_theme,) = bundle.run([{"fn": "storedChoiceFixture", "args": ["fixture"]}], FIXTURE_REGISTRY)
    (shipped,) = bundle.run([{"fn": "storedChoiceFixture", "args": ["fixture"]}])
    assert with_theme["ok"] == "fixture"
    assert shipped["ok"] == "auto"


def test_the_default_silicon_and_oxygen_are_the_vesta_values() -> None:
    colors = _scheme_colors("vesta", ["Si", "O"])
    assert colors["Si"] == pytest.approx([27 / 255, 59 / 255, 250 / 255, 1.0], abs=1e-3)
    assert colors["O"] == pytest.approx([254 / 255, 3 / 255, 0.0, 1.0], abs=1e-3)


def test_stishovite_opened_alone_takes_vesta_silicon_by_default() -> None:
    (start,) = _stishovite("auto", [])
    assert start["shapes"]["SiO6"] == pytest.approx(_color("vesta", "Si"), abs=1e-9)
    assert start["atoms"]["O"] == pytest.approx(_color("vesta", "O"), abs=1e-9)


def test_opening_writes_no_color_and_a_scheme_change_writes_only_the_scheme_table() -> None:
    start, switched = _stishovite("vesta", [{"scheme": "jmol"}])
    data = start["data"]
    assert data["scheme"] == {"atoms": "vesta"}
    assert "element_styles" not in data
    assert all("color" not in rule for rule in data["polyhedra"])
    assert all("color" not in rule for rule in data["bonds"])
    # The two configs differ in the scheme table alone.
    assert {**switched["data"], "scheme": None} == {**data, "scheme": None}
    assert switched["data"]["scheme"] == {"atoms": "jmol"}


def test_switching_to_jmol_gives_jmol_silicon_and_oxygen_and_back_restores_vesta() -> None:
    vesta, jmol, back = _stishovite("vesta", [{"scheme": "jmol"}, {"scheme": "vesta"}])
    assert jmol["shapes"]["SiO6"] == pytest.approx(_color("jmol", "Si"), abs=1e-9)
    assert jmol["atoms"]["O"] == pytest.approx(_color("jmol", "O"), abs=1e-9)
    assert back["atoms"] == vesta["atoms"] and back["shapes"] == vesta["shapes"]


def test_the_polyhedron_follows_its_center_through_every_change() -> None:
    red, green = [1.0, 0.0, 0.0, 1.0], [0.0, 1.0, 0.0, 1.0]
    start, jmol, element, label = _stishovite(
        "vesta", [{"scheme": "jmol"}, {"element": ["Si", red]}, {"label": ["Si", green]}]
    )
    assert start["shapes"]["SiO6"] == pytest.approx(_color("vesta", "Si"), abs=1e-9)
    assert jmol["shapes"]["SiO6"] == pytest.approx(_color("jmol", "Si"), abs=1e-9)
    assert element["shapes"]["SiO6"] == pytest.approx(red, abs=1e-9)
    assert label["shapes"]["SiO6"] == pytest.approx(green, abs=1e-9)


def test_a_color_the_user_set_survives_a_switch() -> None:
    red = [1.0, 0.0, 0.0, 1.0]
    _, set_o, jmol = _stishovite("vesta", [{"element": ["O", red]}, {"scheme": "jmol"}])
    assert set_o["atoms"]["O"] == pytest.approx(red, abs=1e-9)
    assert jmol["atoms"]["O"] == pytest.approx(red, abs=1e-9)
    # The other element still follows the scheme.
    assert jmol["shapes"]["SiO6"] == pytest.approx(_color("jmol", "Si"), abs=1e-9)


def test_a_shape_color_the_user_set_stays_and_reset_colors_returns_everything_to_the_scheme() -> None:
    magenta = [1.0, 0.0, 1.0, 1.0]
    _, shaped, jmol, reset = _stishovite("vesta", [{"shape": magenta}, {"scheme": "jmol"}, {"reset": True}])
    assert shaped["shapes"]["SiO6"] == pytest.approx(magenta, abs=1e-9)
    assert jmol["shapes"]["SiO6"] == pytest.approx(magenta, abs=1e-9)
    assert reset["shapes"]["SiO6"] == pytest.approx(_color("jmol", "Si"), abs=1e-9)
    assert "color" not in reset["data"]["polyhedra"][0]
    assert all("color" not in rule for rule in reset["data"]["bonds"])


def test_bonds_are_two_halves_in_the_atoms_colors_or_gray() -> None:
    steps = [{"bondScheme": "gray"}, {"bondScheme": "atoms"}, {"scheme": "vesta"}]
    by_atoms, gray, again, vesta = _steps(MOLECULE_NAME, molecule_extxyz(benzene()), "jmol", steps)
    assert by_atoms["bonds"], "benzene has bonds in its default config"
    for bond in by_atoms["bonds"]:
        assert bond["a"] == pytest.approx(_color("jmol", bond["pair"][0]), abs=1e-9)
        assert bond["b"] is None or bond["b"] == pytest.approx(_color("jmol", bond["pair"][1]), abs=1e-9)
    assert any(bond["b"] is not None for bond in by_atoms["bonds"]), "C-H bonds have two colors"
    assert all(bond["a"] == [0.85, 0.85, 0.85, 1.0] and bond["b"] is None for bond in gray["bonds"])
    assert again["bonds"] == by_atoms["bonds"]
    assert vesta["bonds"][0]["a"] == pytest.approx(_color("vesta", vesta["bonds"][0]["pair"][0]), abs=1e-9)


def test_a_structure_opened_alone_gets_the_one_default_bond_gray() -> None:
    # The page's default config is the defaults (src/gemmy/defaults.json) with the structure filled in: its bond
    # material is the gray of the "gray" bond scheme, and that gray is the one default (defaults.json, 0.85).
    _, gray = _steps(MOLECULE_NAME, molecule_extxyz(benzene()), "jmol", [{"bondScheme": "gray"}])
    assert gray["bonds"] and all(bond["a"] == [0.85, 0.85, 0.85, 1.0] and bond["b"] is None for bond in gray["bonds"])
    (result,) = config.run([{"fn": "defaultConfigFixture", "args": [MOLECULE_NAME, molecule_extxyz(benzene())]}])
    assert "ok" in result, result.get("error")
    assert result["ok"]["data"]["materials"]["bond"]["base_color"] == [0.85, 0.85, 0.85, 1.0]


def test_white_bonds_are_one_piece_in_white_unless_a_rule_has_its_own_color() -> None:
    by_atoms, white = _steps(MOLECULE_NAME, molecule_extxyz(benzene()), "jmol", [{"bondScheme": "white"}])
    assert white["scheme"]["bonds"] == "white"
    assert white["bonds"] and all(bond["a"] == [1, 1, 1, 1] and bond["b"] is None for bond in white["bonds"])
    assert by_atoms["bonds"] != white["bonds"]


def test_a_label_takes_the_scheme_color_of_its_element() -> None:
    # C and C_dna are both carbon: the scheme gives the element one color, which both labels take.
    text = (MIXED / "rings" / "POSCAR").read_text(encoding="utf-8")
    start, jmol = _steps("POSCAR", text, "vesta", [{"scheme": "jmol"}])
    assert set(start["atoms"]) >= {"C", "C_dna"}
    assert start["atoms"]["C"] == start["atoms"]["C_dna"] == pytest.approx(_color("vesta", "C"), abs=1e-9)
    assert jmol["atoms"]["C_dna"] == pytest.approx(_color("jmol", "C"), abs=1e-9)


def test_a_non_periodic_benzene_with_auto_takes_jmol_and_its_ring_follows_its_first_atom() -> None:
    red = [1.0, 0.0, 0.0, 1.0]
    start, vesta, set_c = _steps(
        MOLECULE_NAME, molecule_extxyz(benzene()), "auto", [{"scheme": "vesta"}, {"element": ["C", red]}]
    )
    assert start["atoms"]["C"] == pytest.approx(_color("jmol", "C"), abs=1e-9)
    (ring,) = start["shapes"]
    assert start["shapes"][ring] == pytest.approx(_color("jmol", "C"), abs=1e-9)
    assert vesta["shapes"][ring] == pytest.approx(_color("vesta", "C"), abs=1e-9)
    assert set_c["shapes"][ring] == pytest.approx(red, abs=1e-9)
    assert set_c["atoms"]["H"] == pytest.approx(_color("vesta", "H"), abs=1e-9)


def test_an_explicit_jmol_on_stishovite_and_vesta_on_a_molecule_are_kept() -> None:
    (crystal,) = _stishovite("jmol", [])
    assert crystal["shapes"]["SiO6"] == pytest.approx(_color("jmol", "Si"), abs=1e-9)
    (molecule,) = _steps(MOLECULE_NAME, molecule_extxyz(benzene()), "vesta", [])
    assert molecule["atoms"]["C"] == pytest.approx(_color("vesta", "C"), abs=1e-9)


def test_a_second_silicon_label_follows_the_silicon_color_and_one_polyhedron_rule_serves_both() -> None:
    text = (MIXED / "silica" / "POSCAR").read_text(encoding="utf-8")
    (start,) = _steps("POSCAR", text, "vesta", [])
    # Si and Si_b are one element rule, so one polyhedron color: the element's.
    assert list(start["shapes"].values()) == [pytest.approx(_color("vesta", "Si"), abs=1e-9)]
