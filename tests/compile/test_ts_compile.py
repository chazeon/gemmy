"""Full-scene parity of the TypeScript compile (engine/assemble-frame.ts) with Python's, for every fixture and every
committed example: the check itself is tests/compile_parity.py (its comparison rules are documented there). The
behavior tests below read the document: a bond rule, a polyhedron, a shell, a box range. The stage-by-stage tests
are test_ts_stages.py, test_ts_bonds.py and test_ts_config.py.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from typing import Any

import pytest

from compile_parity import (
    FIXTURES,
    LARGE_CASES,
    SMALL_CASES,
    Case,
    adapted,
    check_parity,
    difference,
    python_document,
    skip_without_node,
    ts_compile,
    ts_document,
    ts_job,
)

DEPS_AVAILABLE = all(importlib.util.find_spec(m) is not None for m in ("ase", "numpy", "scipy", "pydantic"))
pytestmark = [
    skip_without_node(),
    pytest.mark.skipif(not DEPS_AVAILABLE, reason="ASE, NumPy, SciPy and pydantic are required for the parity tests"),
]


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("case", SMALL_CASES, ids=lambda c: c.id)
def test_ts_scene_matches_python(case: Case) -> None:
    check_parity(case)


@pytest.mark.slow
@pytest.mark.parametrize("case", LARGE_CASES, ids=lambda c: c.id)
def test_ts_scene_matches_python_on_large_examples(case: Case) -> None:
    check_parity(case)


# An Al center with six X ligands, all atoms (a dummy element a polyhedron may use), in a 4 angstrom cell.
X_LIGAND_POSCAR = """Dummy X ligands (test)
1.0
4.0 0.0 0.0
0.0 4.0 0.0
0.0 0.0 4.0
Al X
1 6
Direct
0.5 0.5 0.5
0.25 0.5 0.5
0.75 0.5 0.5
0.5 0.25 0.5
0.5 0.75 0.5
0.5 0.5 0.25
0.5 0.5 0.75
"""


def test_a_dummy_x_ligand_is_an_atom_not_a_computed_center(tmp_path: Path) -> None:
    """An X atom that a polyhedron uses as a ligand is an atom, so the scene has no computed center and the ring checks
    (a fan's last point is its centroid) do not apply to its polyhedron."""
    structure = tmp_path / "POSCAR"
    structure.write_text(X_LIGAND_POSCAR, encoding="utf-8")
    config = tmp_path / "config.json"
    config.write_text(
        json.dumps(
            {
                "polyhedra": [
                    {
                        "name": "AlX6",
                        "center": "Al",
                        "ligands": ["X"],
                        "min": 0.5,
                        "max": 1.5,
                        "min_coordination": 6,
                        "max_coordination": 6,
                    }
                ]
            }
        ),
        encoding="utf-8",
    )
    case = Case("dummy-x-ligand", config, structure)
    check_parity(case)
    shaped = adapted(ts_document(case)["scene"])
    computed = {point["id"] for point in shaped["points"] if point["ref"] is None}
    assert computed == set()
    (topo,) = shaped["topologies"]
    assert topo["point_ids"][-1] not in computed  # no fan: the ring's last point is no centroid


WATER_POSCAR = """Water with PDB-style names (test)
1.0
10.0 0.0 0.0
0.0 10.0 0.0
0.0 0.0 10.0
OW HW1 HW2
1 1 1
Cartesian
5.0 5.0 5.0
5.96 5.0 5.0
5.0 5.96 5.0
"""


def _cascade_scene(tmp_path: Path, poscar: str, config: dict[str, Any]) -> dict[str, Any]:
    """The document of a structure and a config, once both compilers agree (a parity check), as Python made it."""
    folder = tmp_path / f"case{len(list(tmp_path.iterdir()))}"  # a case of its own: the compiles are cached by case
    folder.mkdir()
    structure = folder / "POSCAR"
    structure.write_text(poscar, encoding="utf-8")
    config_file = folder / "config.json"
    config_file.write_text(json.dumps(config), encoding="utf-8")
    case = Case(f"cascade-{folder.name}", config_file, structure)
    check_parity(case)
    return python_document(case.config, case.structure)[0]


def _labels(doc: dict[str, Any]) -> dict[str, str]:
    return {point["key"]: point["label"] for point in doc["points"]}


def _bond_labels(doc: dict[str, Any]) -> list[tuple[str, str]]:
    labels = _labels(doc)
    return sorted((labels[b["points"][0]], labels[b["points"][1]]) for b in doc["bonds"])


def _atom_elements(doc: dict[str, Any]) -> list[str]:
    elements = {point["key"]: point["element"] for point in doc["points"]}
    return [elements[atom["point"]] for atom in doc["atoms"]]


def test_two_overlapping_bond_rules_both_draw_across_both_compilers(tmp_path: Path) -> None:
    """Two rules that match one pair and whose windows overlap draw two bonds, each in its own rule's look."""
    rules = [
        {"a": "OW", "b": "HW1", "min": 0.4, "max": 1.2, "radius": 0.1},
        {"a": "OW", "b": "HW1", "min": 0.9, "max": 1.0, "radius": 0.2},
    ]
    scene = _cascade_scene(tmp_path, WATER_POSCAR, {"bonds": rules})
    assert sorted(b["radius"] for b in scene["bonds"]) == [0.1, 0.2]
    assert _bond_labels(scene) == [("OW", "HW1"), ("OW", "HW1")]


def test_hidden_bond_rule_sets_the_static_far_cutoff(tmp_path: Path) -> None:
    structure = """Hidden rule reach on an open axis
1.0
10.0 0.0 0.0
0.0 10.0 0.0
0.0 0.0 10.0
OW HW1 HW2 He
1 1 1 1
Cartesian
5.0 5.0 5.0
5.96 5.0 5.0
5.0 5.96 5.0
1500000.0 5.0 5.0
"""
    # The free-axis far window spans a million cutoffs. The 2 Å hidden rule keeps He inside it.
    config = {
        "cells": {"periodic": [False, False, False], "limits": {"x": [0.0, 2000000.0]}},
        "bonds": [
            {"a": "OW", "b": "HW1", "min": 0.4, "max": 1.0},
            {"a": "OW", "b": "HW2", "min": 0.4, "max": 2.0, "visible": False},
        ],
    }
    scene = _cascade_scene(tmp_path, structure, config)
    assert sorted(_atom_elements(scene)) == ["H", "H", "He", "O"]
    assert _bond_labels(scene) == [("OW", "HW1")]


def test_an_element_rule_and_a_label_rule_for_one_pair_both_draw_across_both_compilers(tmp_path: Path) -> None:
    """An element rule (O-H) draws both bonds, and a label rule for OW-HW1 draws its own on top, whatever the order of
    the rules: no rule claims a pair from another."""
    element = {"a": "O", "b": "H", "match": "elements", "min": 0.4, "max": 1.2}
    label = {"a": "OW", "b": "HW1", "min": 0.9, "max": 1.0}
    for rules in ([element, label], [label, element]):
        scene = _cascade_scene(tmp_path, WATER_POSCAR, {"bonds": rules})
        assert _bond_labels(scene) == [("OW", "HW1"), ("OW", "HW1"), ("OW", "HW2")]


def test_except_names_a_label_or_an_element_whatever_the_rules_match_across_both_compilers(tmp_path: Path) -> None:
    """An element rule O-H except HW1 (a label) leaves HW1's bond out; except H (an element) leaves both out."""
    rule = {"a": "O", "b": "H", "match": "elements", "min": 0.4, "max": 1.2}
    for left_out, bonds in ((["HW1"], [("OW", "HW2")]), (["H"], []), (["He"], [("OW", "HW1"), ("OW", "HW2")])):
        scene = _cascade_scene(tmp_path, WATER_POSCAR, {"bonds": [{**rule, "except": left_out}]})
        assert _bond_labels(scene) == bonds


def test_a_style_rule_recolors_a_pairs_bonds_without_changing_which_exist(tmp_path: Path) -> None:
    """A bond rule without a window draws nothing: it gives the bonds that match it its color."""
    geometry = {"a": "O", "b": "H", "match": "elements", "min": 0.4, "max": 1.2}
    plain = _cascade_scene(tmp_path, WATER_POSCAR, {"bonds": [geometry]})
    painted = _cascade_scene(
        tmp_path, WATER_POSCAR, {"bonds": [geometry, {"a": "OW", "b": "HW1", "color": [1.0, 0.0, 0.0]}]}
    )
    assert _bond_labels(painted) == _bond_labels(plain) == [("OW", "HW1"), ("OW", "HW2")]

    def colors(scene: dict[str, Any]) -> dict[str, list[float]]:
        """The color of each bond's half at its second atom's label; the half at the first atom is the bond's own
        material when it is one piece."""
        labels = _labels(scene)
        out = {}
        for bond in scene["bonds"]:
            first = bond["materials"][0] if bond.get("materials") else bond["material"]
            out[labels[bond["points"][1]]] = scene["materials"][first]["base_color"]
        return out

    assert list(colors(painted)["HW1"]) == [1.0, 0.0, 0.0, 1.0]
    assert colors(painted)["HW2"] == colors(plain)["HW2"]


# An octahedron of six O around an Al, and eight F farther out, in a 10 A box (nothing reaches an image).
SHELLS_POSCAR = """Al, six O at 1.0 A, eight F at 1.7 A (test)
1.0
10.0 0.0 0.0
0.0 10.0 0.0
0.0 0.0 10.0
Al O F
1 6 8
Cartesian
5.0 5.0 5.0
6.0 5.0 5.0
4.0 5.0 5.0
5.0 6.0 5.0
5.0 4.0 5.0
5.0 5.0 6.0
5.0 5.0 4.0
6.2 6.2 5.0
6.2 3.8 5.0
3.8 6.2 5.0
3.8 3.8 5.0
6.2 5.0 6.2
6.2 5.0 3.8
3.8 5.0 6.2
3.8 5.0 3.8
"""
SHELL_BONDS = [
    {"a": "Al", "b": "O", "min": 0.5, "max": 1.5},
    {"a": "Al", "b": "F", "min": 1.5, "max": 2.0},
]


def test_two_rules_on_one_center_build_two_shells_and_hide_what_their_own_hull_covers(tmp_path: Path) -> None:
    """The inner rule's shell is the six O and hides its bonds and the center; the outer rule's shell is all fourteen
    ligands and hides nothing, so the F bonds stay. Each ligand is one corner of its shell, whichever names it."""
    inner = {"center": "Al", "ligands": ["O"], "min": 0.5, "max": 1.5, "name": "inner", "hide_covered_bonds": True}
    outer = {
        "center": "Al",
        "ligands": ["O", "F"],
        "min": 0.5,
        "max": 2.0,
        "name": "outer",
        "hide_covered_bonds": False,
    }
    scene = _cascade_scene(tmp_path, SHELLS_POSCAR, {"bonds": SHELL_BONDS, "polyhedra": [inner, outer]})
    shells = scene["polyhedra"]
    assert [(p["name"], len(p["ligands"])) for p in shells] == [("inner", 6), ("outer", 14)]
    assert all(len(set(p["ligands"])) == len(p["ligands"]) for p in shells)
    assert _atom_elements(scene).count("Al") == 0
    assert _bond_labels(scene) == [("Al", "F")] * 8


def test_covered_bonds_are_hidden_only_while_the_hull_draws(tmp_path: Path) -> None:
    """With a coordination the six O do not meet there is no hull, so the center and its bonds stay."""
    drawn = {"center": "Al", "ligands": ["O"], "min": 0.5, "max": 1.5, "hide_covered_bonds": True}
    absent = {**drawn, "min_coordination": 7}
    for polyhedron, hull, atoms, bonds in (
        (drawn, 1, 0, 0),
        (absent, 0, 1, 6),
        ({**drawn, "hide_covered_bonds": False}, 1, 1, 6),
    ):
        scene = _cascade_scene(tmp_path, SHELLS_POSCAR, {"bonds": SHELL_BONDS[:1], "polyhedra": [polyhedron]})
        assert len(scene["polyhedra"]) == hull
        assert _atom_elements(scene).count("Al") == atoms
        assert len(scene["bonds"]) == bonds


def test_a_huge_box_range_is_refused_by_both_compilers(tmp_path: Path) -> None:
    """A finite box range wider than MAX_IMAGES_PER_AXIS is an error on both sides, at once. Without the cap the image
    loop would run for ever (the range is finite, so config accepts it)."""
    from gemmy.compile.pipeline import compile_scene_from_files

    rocksalt = FIXTURES / "rocksalt"
    config = tmp_path / "config.json"
    config.write_text(
        json.dumps({"cells": {"periodic": [True, False, False], "box": {"a": [0, 1e9]}}}), encoding="utf-8"
    )
    structure = tmp_path / "POSCAR"
    structure.write_text((rocksalt / "POSCAR").read_text(encoding="utf-8"), encoding="utf-8")
    with pytest.raises(ValueError, match="MAX_IMAGES_PER_AXIS"):
        compile_scene_from_files(config, structure)
    case = Case("huge-box", config, structure)
    (result,) = ts_compile([ts_job(case)])
    assert result["type"] == "Error", result
    assert "MAX_IMAGES_PER_AXIS" in result["error"]


def test_first_difference_names_the_path() -> None:
    a = {"points": [{"key": "p0", "element": "C"}]}
    b = {"points": [{"key": "p0", "element": "O"}]}
    assert difference(a, b, "scene") == "scene.points[0].element: ts='C' python='O'"
    assert difference(a, a, "scene") is None


TWO_AL_POSCAR = """Two aluminum labels, each in an octahedron (test)
1.0
20.0 0.0 0.0
0.0 10.0 0.0
0.0 0.0 10.0
Al1 Al2 O
1 1 12
Cartesian
5.0 5.0 5.0
15.0 5.0 5.0
7.0 5.0 5.0
3.0 5.0 5.0
5.0 7.0 5.0
5.0 3.0 5.0
5.0 5.0 7.0
5.0 5.0 3.0
17.0 5.0 5.0
13.0 5.0 5.0
15.0 7.0 5.0
15.0 3.0 5.0
15.0 5.0 7.0
15.0 5.0 3.0
"""


def test_an_element_matched_polyhedron_takes_the_color_of_its_center_label_on_both_sides(tmp_path: Path) -> None:
    """One uncolored polyhedron rule with center "Al" and match "elements" covers Al1 (red) and Al2 (green): each
    polyhedron follows its own center's label color, in both compilers."""
    structure = tmp_path / "POSCAR"
    structure.write_text(TWO_AL_POSCAR, encoding="utf-8")
    config = tmp_path / "config.json"
    config.write_text(
        json.dumps(
            {
                "elements": {"Al1": {"color": [1.0, 0.0, 0.0]}, "Al2": {"color": [0, 1, 0]}},
                "polyhedra": [
                    {
                        "center": "Al",
                        "match": "elements",
                        "ligands": ["O"],
                        "min": 1.5,
                        "max": 2.5,
                        "min_coordination": 6,
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    case = Case("two-al-labels", config, structure)
    check_parity(case)
    for scene in (ts_document(case)["scene"], python_document(case.config, case.structure)[0]):
        points = {p["key"]: p for p in scene["points"]}
        found = {}
        for poly in scene["polyhedra"]:
            second_al = points[poly["center"]]["position"][0] > 10.0
            found[second_al] = tuple(scene["materials"][poly["material"]]["base_color"][:3])
        assert found == {False: (1.0, 0.0, 0.0), True: (0.0, 1.0, 0.0)}
