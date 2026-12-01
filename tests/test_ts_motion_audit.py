"""The audit's fixes to the trajectory bake and the whole-run scene (batch M, docs/plans/motion.md §10.7h).

Each case is a few synthetic frames. The real bake runs on them (the rules, the batched search, pass 2) and the
whole-run scene it makes is compared with the static compile of each frame on its own: on every frame the whole-run
scene draws the bonds and polyhedra the static compile draws. Hysteresis and debounce are 0 unless a case says
otherwise, so the bake has no memory.
"""

from __future__ import annotations

import json

import pytest

from test_ts_motion_topology import (
    FE_O_BOND,
    FE_O_OCTAHEDRON,
    LATTICE,
    PBC,
    _bake,
    _config,
    _text,
)
from trajectory_text import extxyz_fractional
from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

Atoms = list[tuple[str, list[float]]]


def _versus_static(
    frames: list[Atoms], config: str, hysteresis: float = 0.0, debounce: int = 0
) -> list[dict[str, dict[str, list[str]]]]:
    """Per frame, the bonds and polyhedra the whole-run scene draws and the static compile of that frame draws."""
    job = {
        "fn": "motionVersusStaticForTest",
        "args": [
            "trajectory.extxyz",
            _text(frames),
            "config.json",
            config,
            [extxyz_fractional(LATTICE, PBC, atoms) for atoms in frames],
            hysteresis,
            debounce,
        ],
    }
    (result,) = run([job])
    assert "ok" in result, f"TypeScript motion versus static failed: {result.get('type')}: {result.get('error')}"
    return result["ok"]


def _assert_frames_match_static(frames: list[Atoms], config: str, **tuning: float) -> list[dict]:
    drawn = _versus_static(frames, config, **tuning)
    for k, frame in enumerate(drawn):
        assert frame["motion"] == frame["static"], f"frame {k} differs from the static compile"
    return drawn


def _names(frame: dict) -> list[str]:
    """The polyhedra a frame draws, each as its name and center (without its material)."""
    return [key.split("|")[0] for key in frame["motion"]["polyhedra"]]


def _fe_o(distance: float) -> Atoms:
    """An Fe at x = 0.25 and an O `distance` Å from it along x (a distance of 1.25 or 2.5 Å is exact in fractions)."""
    return [("Fe", [0.25, 0.5, 0.5]), ("O", [0.25 + distance / 10.0, 0.5, 0.5])]


# A4.9: the label rule that hides a pair also stops the element rule from drawing it, in the bake as in the static
# compile.
def test_hidden_label_override_keeps_the_bond_hidden_in_the_bake() -> None:
    element_rule = {**FE_O_BOND, "match": "elements"}
    hidden = {**FE_O_BOND, "match": "labels", "visible": False}
    config = _config(bonds=[element_rule, hidden])
    frames = [_fe_o(1.6)] * 3
    assert _assert_frames_match_static(frames, config)[0]["motion"]["bonds"] == []
    rules = _bake(_text(frames), config)
    assert all(distance == 0.0 for distance in rules["bondDistance"])


def test_hidden_label_override_keeps_the_polyhedron_ligand_out_of_the_bake() -> None:
    element_rule = {**FE_O_OCTAHEDRON, "match": "elements"}
    hidden = {**FE_O_OCTAHEDRON, "match": "labels", "visible": False}
    rules = _bake(_text([_fe_o(1.6)] * 3), _config(polyhedra=[element_rule, hidden]))
    assert all(distance == 0.0 for distance in rules["linkDistance"])


# A4.10: a bond rule's window is [min, max], both ends included, as the static compile reads it.
WINDOW_BOND = {**FE_O_BOND, "min": 1.25, "max": 2.5}


def test_bond_forms_only_inside_the_rules_min_and_max() -> None:
    frames = [_fe_o(4.0), _fe_o(1.8), _fe_o(1.0), _fe_o(1.8)]
    drawn = _assert_frames_match_static(frames, _config(bonds=[WINDOW_BOND]))
    assert [bool(frame["motion"]["bonds"]) for frame in drawn] == [False, True, False, True]


def test_bond_exactly_at_the_max_edge_is_alive_as_in_the_static_compile() -> None:
    frames = [_fe_o(2.5), _fe_o(4.0), _fe_o(2.5)]
    drawn = _assert_frames_match_static(frames, _config(bonds=[WINDOW_BOND]))
    assert [bool(frame["motion"]["bonds"]) for frame in drawn] == [True, False, True]


def test_bond_exactly_at_the_min_edge_is_alive() -> None:
    frames = [_fe_o(1.25), _fe_o(1.0), _fe_o(1.25)]
    drawn = _assert_frames_match_static(frames, _config(bonds=[WINDOW_BOND]))
    assert [bool(frame["motion"]["bonds"]) for frame in drawn] == [True, False, True]


# The hysteresis band reaches below the min as it reaches past the max: a bond alive at 1.8 Å stays through 1.2 Å (the
# band is 1.25 / 1.05 = 1.19 Å) and breaks at 1.1 Å.
def test_hysteresis_band_also_reaches_below_the_min() -> None:
    frames = [_fe_o(1.8), _fe_o(1.2), _fe_o(1.1)]
    drawn = _versus_static(frames, _config(bonds=[WINDOW_BOND]), hysteresis=0.05)
    assert [bool(frame["motion"]["bonds"]) for frame in drawn] == [True, True, False]


# A2.9: a polyhedron rule's min distance holds in the bake: a ligand that comes closer than it leaves the shell.
def _fe_with_four_o(x_of_fourth: float) -> Atoms:
    return [
        ("Fe", [0.5, 0.5, 0.5]),
        ("O", [0.68, 0.5, 0.5]),
        ("O", [0.32, 0.5, 0.5]),
        ("O", [0.5, 0.68, 0.5]),
        ("O", [0.5, x_of_fourth, 0.5]),
    ]


def test_ligand_closer_than_the_rules_min_leaves_the_shell() -> None:
    rule = {**FE_O_OCTAHEDRON, "min": 1.6, "max": 2.1, "min_coordination": 4}
    frames = [_fe_with_four_o(0.32), _fe_with_four_o(0.345), _fe_with_four_o(0.32)]
    drawn = _assert_frames_match_static(frames, _config(polyhedra=[rule]))
    assert [bool(frame["motion"]["polyhedra"]) for frame in drawn] == [True, False, True]


# A4.11: two polyhedron rules for one center and its ligands keep their own windows. The bake joins a pair with the
# wider window, and each rule then keeps the links inside its own.
def test_two_rules_with_different_cutoffs_keep_their_own_links() -> None:
    short = {**FE_O_OCTAHEDRON, "name": "short", "max": 2.0, "min_coordination": 4}
    long = {**FE_O_OCTAHEDRON, "name": "long", "max": 3.0, "min_coordination": 4}
    frames = [_fe_with_four_o(0.25), _fe_with_four_o(0.31), _fe_with_four_o(0.25)]
    drawn = _assert_frames_match_static(frames, _config(polyhedra=[short, long]))
    assert [_names(frame) for frame in drawn] == [["long@0"], ["long@0", "short@0"], ["long@0"]]


# A1.2: a bond that forms later takes the rule whose window holds its length, not the first rule that names the pair.
def test_bond_that_forms_later_takes_the_rule_whose_window_it_is_in() -> None:
    covalent = {**FE_O_BOND, "min": 0.4, "max": 1.12, "color": [1.0, 0.0, 0.0], "style": "solid"}
    hydrogen = {**FE_O_BOND, "min": 1.5, "max": 2.2, "color": [0.0, 0.0, 1.0], "style": "dashed"}
    frames = [_fe_o(2.6), _fe_o(1.8), _fe_o(2.6)]
    drawn = _assert_frames_match_static(frames, _config(bonds=[covalent, hydrogen]))
    assert [len(frame["motion"]["bonds"]) for frame in drawn] == [0, 1, 0]
    assert drawn[1]["motion"]["bonds"][0].split("|")[2] == "dashed"


# A1.3: a polyhedron that forms later is a ghost when some other center is highlighted, as the static compile has it.
def _two_iron_centers(x_of_late_ligand: float) -> Atoms:
    """Fe at (0.25, 0.25) with four O, and Fe at (0.75, 0.75) with three O and a fourth at fraction x_of_late_ligand."""
    return [
        ("Fe", [0.25, 0.25, 0.5]),
        ("O", [0.43, 0.25, 0.5]),
        ("O", [0.07, 0.25, 0.5]),
        ("O", [0.25, 0.43, 0.5]),
        ("O", [0.25, 0.07, 0.5]),
        ("Fe", [0.75, 0.75, 0.5]),
        ("O", [0.93, 0.75, 0.5]),
        ("O", [0.57, 0.75, 0.5]),
        ("O", [0.75, 0.93, 0.5]),
        ("O", [x_of_late_ligand, 0.57, 0.5]),
    ]


def test_polyhedron_that_forms_later_is_a_ghost_when_another_center_is_highlighted() -> None:
    rule = {**FE_O_OCTAHEDRON, "min_coordination": 4}
    config = json.dumps({**json.loads(_config(polyhedra=[rule])), "highlight": {"shell_of": 0}})
    frames = [_two_iron_centers(0.5), _two_iron_centers(0.75), _two_iron_centers(0.75)]
    drawn = _assert_frames_match_static(frames, config)
    assert [len(frame["motion"]["polyhedra"]) for frame in drawn] == [1, 2, 2]
    # The two polyhedra of frame 1 differ in material: the unhighlighted center's is the ghost.
    assert len({key.split("|")[1] for key in drawn[1]["motion"]["polyhedra"]}) == 2


# A2.6: playback unwraps the axes the config makes periodic, not the file's pbc. The file says T T F, the config opens
# a, and an atom that goes from 0.95 to 0.05 along a is a jump on an open axis, not a step across the face.
def test_playback_unwraps_only_the_axes_the_config_makes_periodic() -> None:
    frames = [[("Ne", [fraction, 0.5, 0.5])] for fraction in (0.95, 0.05)]
    text = "".join(extxyz_fractional(LATTICE, [True, True, False], atoms) for atoms in frames)

    def x_at_last_frame(config: str) -> float:
        job = {"fn": "motionMapForTest", "args": ["trajectory.extxyz", text, "config.json", config, 1.0]}
        (result,) = run([job])
        assert "ok" in result, f"{result.get('type')}: {result.get('error')}"
        return result["ok"]["points"][0]["positionAt"][0]

    assert x_at_last_frame('{"cell": {"periodic": [false, true, false]}}') == pytest.approx(0.5)
    assert x_at_last_frame("{}") == pytest.approx(10.5)


# A2.8: a molecule that has wholly left the window is hidden, its bond with it, as the static compile of that frame
# shows.
def test_molecule_that_left_the_window_is_hidden_with_its_bond() -> None:
    def h2(x: float) -> Atoms:
        return [("H", [x, 0.5, 0.5]), ("H", [x + 0.074, 0.5, 0.5])]

    bond = {**FE_O_BOND, "a": "H", "b": "H", "max": 1.0, "complete": "none"}
    config = _config(bonds=[bond], box={"a": [0.0, 0.5]}, motion={"debounce": 0})
    drawn = _assert_frames_match_static([h2(0.30), h2(0.62), h2(0.30)], config)
    assert [(len(frame["motion"]["atoms"]), len(frame["motion"]["bonds"])) for frame in drawn] == [
        (2, 1),
        (0, 0),
        (2, 1),
    ]
