"""cells.whole_molecules (docs/ui.md, "Style panel: the window model"): each molecule is placed by its center, so a
water that the file splits across a periodic face shows whole on the side its center is on, and split when the option
is off.
Python's compile (compile/molecules.py) and the page's (web/src/compile/molecules.ts) agree on every case, and the
trajectory scans (web/src/compile/motion-wander.ts) test a molecule by its center.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from test_ts_compile import Case, _check_parity, _python_compile
from ts_bundle import available

# A 10 A cube with a water on its x faces. Its oxygen is at x = 0.2 and one hydrogen, written at 9.5, is 0.7 A from it
# across the face; the other is at 0.8.
WATER_AT_THE_LOW_FACE = """3
Lattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="T T T"
O 0.2 5.0 5.0
H 9.5 5.0 5.0
H 0.8 5.5 5.0
"""

# The same water at the high face: its oxygen is at 9.8, one hydrogen at 0.5 (10.5 unwrapped), the other at 9.0.
WATER_AT_THE_HIGH_FACE = """3
Lattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="T T T"
O 9.8 5.0 5.0
H 0.5 5.0 5.0
H 9.0 5.5 5.0
"""

# The bond that holds a water together. `complete: none` keeps the bonds from pulling atoms in from outside the window,
# so the scene shows only what the window and the placement decide.
O_H_BOND = {"a": "O", "b": "H", "min": 0.0, "max": 1.2, "complete": "none"}

needs_node = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")


def _case(tmp_path: Path, name: str, text: str, whole: bool, box: dict | None = None) -> Case:
    folder = tmp_path / name
    folder.mkdir()
    structure = folder / "structure.extxyz"
    structure.write_text(text, encoding="utf-8")
    cells: dict = {"whole_molecules": whole}
    if box is not None:
        cells["box"] = box
    config = folder / "config.json"
    config.write_text(json.dumps({"structure": structure.name, "cells": cells, "bonds": [O_H_BOND]}), encoding="utf-8")
    return Case(name, config, structure)


def _xs(case: Case) -> list[float]:
    """The x of every atom the scene draws, in point order."""
    scene, _ = _python_compile(case)
    atom_points = {atom["point_id"] for atom in scene["primitives"]["atoms"]}
    return [round(p["position"][0], 6) for p in scene["points"] if p["id"] in atom_points]


def test_a_water_across_the_low_face_is_split_when_off_and_whole_when_on(tmp_path: Path) -> None:
    assert _xs(_case(tmp_path, "off", WATER_AT_THE_LOW_FACE, False)) == [0.2, 9.5, 0.8]
    assert _xs(_case(tmp_path, "on", WATER_AT_THE_LOW_FACE, True)) == [0.2, -0.5, 0.8]


def test_a_water_across_the_high_face_is_whole_on_the_side_its_center_is_on(tmp_path: Path) -> None:
    assert _xs(_case(tmp_path, "off", WATER_AT_THE_HIGH_FACE, False)) == [9.8, 0.5, 9.0]
    assert _xs(_case(tmp_path, "on", WATER_AT_THE_HIGH_FACE, True)) == [9.8, 10.5, 9.0]


def test_a_window_that_holds_the_center_shows_the_molecule_once_per_period(tmp_path: Path) -> None:
    xs = _xs(_case(tmp_path, "two", WATER_AT_THE_LOW_FACE, True, {"a": [0, 2]}))
    assert sorted(xs) == [-0.5, 0.2, 0.8, 9.5, 10.2, 10.8]  # the molecule and its copy one period on


def test_a_molecule_whose_center_is_outside_the_window_is_not_shown(tmp_path: Path) -> None:
    assert _xs(_case(tmp_path, "cut", WATER_AT_THE_LOW_FACE, True, {"a": [0.1, 0.5]})) == []


@needs_node
@pytest.mark.parametrize("text", [WATER_AT_THE_LOW_FACE, WATER_AT_THE_HIGH_FACE], ids=["low-face", "high-face"])
@pytest.mark.parametrize("whole", [False, True], ids=["off", "on"])
def test_python_and_the_page_place_molecules_alike(tmp_path: Path, text: str, whole: bool) -> None:
    _check_parity(_case(tmp_path, "parity", text, whole))


@needs_node
def test_python_and_the_page_place_a_window_of_molecules_alike(tmp_path: Path) -> None:
    _check_parity(_case(tmp_path, "window", WATER_AT_THE_LOW_FACE, True, {"a": [-0.5, 1.5], "b": [0, 2]}))


# A lone helium atom at x = 3 in a 10 A cube: no bond, so it is a molecule of one and follows an atom's window rules.
HELIUM = """1
Lattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="T T T"
He 3.0 5.0 5.0
"""


@pytest.mark.parametrize("whole", [False, True], ids=["off", "on"])
def test_an_atom_with_no_bond_is_shown_once_per_period_inside_the_window(tmp_path: Path, whole: bool) -> None:
    assert sorted(_xs(_case(tmp_path, "two", HELIUM, whole, {"a": [0, 2]}))) == [3.0, 13.0]


@pytest.mark.parametrize("whole", [False, True], ids=["off", "on"])
def test_an_atom_with_no_bond_is_cut_by_the_window(tmp_path: Path, whole: bool) -> None:
    assert _xs(_case(tmp_path, "cut", HELIUM, whole, {"a": [0.5, 1]})) == []


@needs_node
def test_python_and_the_page_window_an_atom_with_no_bond_alike(tmp_path: Path) -> None:
    _check_parity(_case(tmp_path, "lone", HELIUM, True, {"a": [0, 2]}))
    _check_parity(_case(tmp_path, "lone-cut", HELIUM, True, {"a": [0.5, 1]}))


def _selected_case(tmp_path: Path, select: dict) -> Case:
    """The water at the high face, kept whole, with `select` and the O-H bond."""
    folder = tmp_path / "select"
    folder.mkdir()
    structure = folder / "structure.extxyz"
    structure.write_text(WATER_AT_THE_HIGH_FACE, encoding="utf-8")
    config = folder / "config.json"
    config.write_text(
        json.dumps(
            {
                "structure": structure.name,
                "cells": {"whole_molecules": True},
                "bonds": [O_H_BOND],
                "select": select,
            }
        ),
        encoding="utf-8",
    )
    return Case("select", config, structure)


def test_the_ref_of_a_displayed_atom_names_that_atom(tmp_path: Path) -> None:
    """The hydrogen written at 0.5 is shown at 10.5 with the ref 1+1_0_0; that ref is the one displayed atom."""
    scene, _ = _python_compile(_selected_case(tmp_path, {"shell_of": "1+1_0_0"}))
    refs = {p["ref"]: p["position"][0] for p in scene["points"]}
    assert refs == {"1+1_0_0": pytest.approx(10.5)}


@needs_node
def test_python_and_the_page_resolve_the_ref_of_a_displayed_atom_alike(tmp_path: Path) -> None:
    _check_parity(_selected_case(tmp_path, {"shell_of": "1+1_0_0"}))


# ---- a trajectory: the window scans place a molecule by its center ----

from test_ts_motion_topology import CELL, NO_PAIRS, _alive_of_point, _baked, _text  # noqa: E402  (shared helpers)

STEP = 0.02
# The two O-H bonds of the water at frame 0 (the second reaches the hydrogen one cell on), baked as alive on no frame,
# so the atoms are alive only on the frames the window scans give them.
DEAD_BONDS = _baked([(0, 1, [0, 0, 0], []), (0, 2, [1, 0, 0], [])])
FRAMES = 6


def _water_walk(frame: int) -> list[tuple[str, list[float]]]:
    """A water that moves +0.02 of the cell along x on every frame. Its atoms, unwrapped: O at 0.93, H at 0.99 and H at
    1.035 (written at 0.035), so the molecule's center is at 0.985 and crosses the high face on the first step."""
    shift = STEP * frame
    return [
        ("O", [(0.93 + shift) % 1.0, 0.5, 0.5]),
        ("H", [(0.99 + shift) % 1.0, 0.5, 0.5]),
        ("H", [(1.035 + shift) % 1.0, 0.5, 0.5]),
    ]


def _walk_scene(whole: bool) -> dict:
    from ts_bundle import run

    config = json.dumps(
        {
            "cell": {"periodic": [True, True, True], "whole_molecules": whole},
            "bonds": [{**O_H_BOND, "max": 1.2, "complete": "ends"}],
        }
    )
    job = {
        "fn": "wholeRunSceneForTest",
        "args": ["trajectory.extxyz", _text_of_walk(), "config.json", config, DEAD_BONDS, NO_PAIRS],
    }
    (result,) = run([job])
    assert "ok" in result, f"TypeScript whole-run scene failed: {result.get('type')}: {result.get('error')}"
    return result["ok"]


def _text_of_walk() -> str:
    return _text([_water_walk(k) for k in range(FRAMES)])


def _runs_by_atom(out: dict) -> dict[str, list]:
    """Each atom point's alive runs, keyed by its reference ('0' is an atom, '0+-1_0_0' its image one cell down)."""
    scene = out["scene"]
    return {p["ref"]: _alive_of_point(out, p["id"]) for p in scene["points"] if p["ref"] is not None}


@needs_node
def test_a_whole_water_leaves_and_re_enters_as_one_molecule() -> None:
    assert CELL == 10.0
    runs = _runs_by_atom(_walk_scene(True))
    own = [{"start": 0, "end": 1}]  # the center is inside on frame 0 only
    image = [{"start": 1, "end": FRAMES}]  # the image one period down is inside from frame 1
    assert runs["0"] == own and runs["1"] == own and runs["2+1_0_0"] == own
    assert runs["0+-1_0_0"] == image and runs["1+-1_0_0"] == image and runs["2+0_0_0"] == image


@needs_node
def test_atoms_that_are_not_kept_whole_leave_one_by_one() -> None:
    runs = _runs_by_atom(_walk_scene(False))
    assert runs["0"] != runs["1"]  # the oxygen and a hydrogen cross the face on different frames
