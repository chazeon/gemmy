"""The whole-run scene and the bake's rules (web/src/compile/motion-topology.ts, motion-rules.ts, motion-bonds.ts,
motion-polyhedra.ts; docs/plans/motion.md §10.7h).

Each case is a synthetic trajectory of four frames compiled from frame 0 (tests/ts_bundle.py runs the TypeScript). The
baked pairs are hand-built: each pair names its two trajectory atoms, its shift, and the frames it is alive on. The
distances in the bake are not checked here (the bake is the worker's job); the whole-run scene trusts what it is given.
"""

from __future__ import annotations

import json
from typing import Any

import pytest

from trajectory_text import extxyz_fractional
from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

CELL = 10.0
LATTICE = [[CELL, 0.0, 0.0], [0.0, CELL, 0.0], [0.0, 0.0, CELL]]
PBC = [True, True, True]
FRAMES = 4
ALL_ALIVE = [[0, FRAMES]]
FE_O_BOND = {"a": "Fe", "b": "O", "min": 0.0, "max": 2.0, "radius": 0.1, "material": "bond", "complete": "ends"}
FE_O_OCTAHEDRON = {"center": "Fe", "ligands": ["O"], "min": 0.0, "max": 2.2, "min_coordination": 4}


def _text(frames: list[list[tuple[str, list[float]]]]) -> str:
    """The frames as one extended XYZ text: the same atoms in each frame, at the fractions the frame gives."""
    return "".join(extxyz_fractional(LATTICE, PBC, atoms) for atoms in frames)


def _config(
    bonds: list[dict] | None = None,
    polyhedra: list[dict] | None = None,
    box: dict | None = None,
    motion: dict | None = None,
    eps: float | None = None,
) -> str:
    cell: dict[str, Any] = {"periodic": PBC}
    if box is not None:
        cell["box"] = box
    if eps is not None:
        cell["eps"] = eps
    config: dict[str, Any] = {"cell": cell}
    if bonds is not None:
        config["bonds"] = bonds
    if polyhedra is not None:
        config["polyhedra"] = polyhedra
    if motion is not None:
        config["motion"] = motion
    return json.dumps(config)


def _baked(pairs: list[tuple[int, int, list[int], list[list[int]]]]) -> dict[str, list[int]]:
    """Baked pairs from (i, j, shift, runs): runs are [start, end) frame pairs, in frame order."""
    out: dict[str, list[int]] = {"i": [], "j": [], "shift": [], "first": [0], "start": [], "end": []}
    for i, j, shift, runs in pairs:
        out["i"].append(i)
        out["j"].append(j)
        out["shift"].extend(shift)
        for start, end in runs:
            out["start"].append(start)
            out["end"].append(end)
        out["first"].append(len(out["start"]))
    return out


NO_PAIRS = _baked([])


def _whole(text: str, config: str, bonds: dict, links: dict = NO_PAIRS) -> dict:
    job = {
        "fn": "wholeRunSceneForTest",
        "args": ["trajectory.extxyz", text, "config.json", config, bonds, links],
    }
    (result,) = run([job])
    assert "ok" in result, f"TypeScript whole-run scene failed: {result.get('type')}: {result.get('error')}"
    return result["ok"]


def _bake(text: str, config: str, hysteresis: float = 0.05, debounce: int = 3, skin: float = 1.5) -> Any:
    job = {
        "fn": "bakeRulesForTest",
        "args": ["trajectory.extxyz", text, "config.json", config, hysteresis, debounce, skin],
    }
    (result,) = run([job])
    assert "ok" in result, f"TypeScript bake rules failed: {result.get('type')}: {result.get('error')}"
    return result["ok"]


def _point(scene: dict, point_id: str) -> dict:
    return next(point for point in scene["points"] if point["id"] == point_id)


def _atom_index(scene: dict, element: str, fraction_x: float) -> int:
    """The index of the atom primitive of an element at a fraction along x (its frame-0 position, unwrapped)."""
    for n, atom in enumerate(scene["primitives"]["atoms"]):
        point = _point(scene, atom["point_id"])
        if atom["element"] == element and abs(point["position"][0] - fraction_x * CELL) < 1e-6:
            return n
    raise AssertionError(f"no {element} atom at x = {fraction_x}")


def _fe_and_o(x_oxygen: float) -> list[tuple[str, list[float]]]:
    return [("Fe", [0.1, 0.5, 0.5]), ("O", [x_oxygen, 0.5, 0.5])]


# A frame-0 bond that breaks: its pair's runs are the bond's runs (frames 0 and 1 only).
def test_frame_zero_bond_keeps_its_index_and_gets_its_pair_runs() -> None:
    text = _text([_fe_and_o(0.26)] * FRAMES)
    out = _whole(text, _config(bonds=[FE_O_BOND]), _baked([(0, 1, [0, 0, 0], [[0, 2]])]))
    assert len(out["scene"]["primitives"]["bonds"]) == 1
    assert out["alive"]["bonds"] == [[{"start": 0, "end": 2}]]
    assert out["unchanged"] is True


def test_frame_zero_bond_with_no_baked_pair_is_always_alive() -> None:
    text = _text([_fe_and_o(0.26)] * FRAMES)
    out = _whole(text, _config(bonds=[FE_O_BOND]), NO_PAIRS)
    assert out["alive"]["bonds"] == [None]


# A bond that forms later between two shown points is appended, with the material of the frame-0 bond of its rule.
def test_bond_that_forms_later_between_shown_points_is_appended_with_the_rule_material() -> None:
    text = _text([[("Fe", [0.1, 0.5, 0.5]), ("O", [0.26, 0.5, 0.5]), ("O", [0.35, 0.5, 0.5])]] * FRAMES)
    out = _whole(
        text,
        _config(bonds=[FE_O_BOND]),
        _baked([(0, 1, [0, 0, 0], [[0, FRAMES]]), (0, 2, [0, 0, 0], [[2, FRAMES]])]),
    )
    bonds = out["scene"]["primitives"]["bonds"]
    assert len(bonds) == 2
    new = bonds[1]
    assert new["id"].startswith("bond_1_Fe_O")
    assert new["material_id"] == bonds[0]["material_id"]
    assert new["material_id"] in out["scene"]["materials"]
    assert new["a_element"] == "Fe" and new["b_element"] == "O"
    assert out["alive"]["bonds"] == [[{"start": 0, "end": FRAMES}], [{"start": 2, "end": FRAMES}]]


def test_bond_to_a_point_that_is_not_shown_is_not_added() -> None:
    # The far O sits outside the display box (x in [0, 0.3]), so the scene shows no point for it.
    text = _text([_fe_and_o(0.35)] * FRAMES)
    out = _whole(
        text,
        _config(bonds=[FE_O_BOND], box={"a": [0.0, 0.3]}),
        _baked([(0, 1, [0, 0, 0], [[2, FRAMES]])]),
    )
    assert out["scene"]["primitives"]["bonds"] == []
    assert out["alive"]["bonds"] == []


# A polyhedron whose ligand set grows from 4 to 5 ligands: the 4-ligand one ends, a 5-ligand one starts with a hull.
OCTAHEDRON_FOUR = [
    ("Fe", [0.5, 0.5, 0.5]),
    ("O", [0.7, 0.5, 0.5]),
    ("O", [0.3, 0.5, 0.5]),
    ("O", [0.5, 0.7, 0.5]),
    ("O", [0.5, 0.3, 0.5]),
]
# The fifth ligand is 2.5 Å away: beyond the rule's 2.2 Å on frame 0, so the scene does not show it as a ligand.
FIFTH_LIGAND = ("O", [0.5, 0.5, 0.75])
FOUR_LINKS = [(0, n, [0, 0, 0], [[0, FRAMES]]) for n in (1, 2, 3, 4)]


def test_polyhedron_whose_ligand_set_grows_ends_and_a_new_one_starts_with_a_hull() -> None:
    text = _text([[*OCTAHEDRON_FOUR, FIFTH_LIGAND]] * FRAMES)
    links = _baked([*FOUR_LINKS, (0, 5, [0, 0, 0], [[2, FRAMES]])])
    out = _whole(text, _config(polyhedra=[FE_O_OCTAHEDRON]), NO_PAIRS, links)
    polyhedra = out["scene"]["primitives"]["polyhedra"]
    assert len(polyhedra) == 2
    assert out["alive"]["polyhedra"] == [[{"start": 0, "end": 2}], [{"start": 2, "end": FRAMES}]]
    frame_zero, grown = polyhedra
    assert len(frame_zero["ligand_point_ids"]) == 4
    assert len(grown["ligand_point_ids"]) == 5
    topology = next(t for t in out["scene"]["topologies"] if t["id"] == grown["topology_id"])
    assert topology["point_ids"] == grown["ligand_point_ids"]
    assert len(topology["faces"]) >= 4
    for face in topology["faces"]:
        assert all(0 <= index < 5 for index in face)
    assert grown["material_id"] == frame_zero["material_id"]
    assert grown["per_frame_topology"] == {"0": grown["topology_id"]}


def test_epoch_that_needs_a_ligand_point_that_is_not_shown_draws_nothing() -> None:
    # The fifth link goes to the atom's image one cell down, a point the display (the box) does not show.
    text = _text([[*OCTAHEDRON_FOUR, FIFTH_LIGAND]] * FRAMES)
    links = _baked([*FOUR_LINKS, (0, 5, [0, 0, -1], [[2, FRAMES]])])
    out = _whole(text, _config(polyhedra=[FE_O_OCTAHEDRON]), NO_PAIRS, links)
    assert len(out["scene"]["primitives"]["polyhedra"]) == 1
    assert out["alive"]["polyhedra"] == [[{"start": 0, "end": 2}]]


def test_polyhedron_with_no_ligand_epoch_keeps_its_frame_zero_runs() -> None:
    text = _text([OCTAHEDRON_FOUR] * FRAMES)
    out = _whole(text, _config(polyhedra=[FE_O_OCTAHEDRON]), NO_PAIRS, _baked(FOUR_LINKS))
    assert len(out["scene"]["primitives"]["polyhedra"]) == 1
    assert out["alive"]["polyhedra"] == [[{"start": 0, "end": FRAMES}]]


# A completion point is an image of a shown atom that sits outside the display box, here the O image across the cell's
# x = 0 face (Fe at x = 0.02 bonds to the O at x = 0.95 through the boundary). It is alive only while its bond is.
def test_completion_point_is_alive_only_while_its_bond_is() -> None:
    text = _text([[("Fe", [0.02, 0.5, 0.5]), ("O", [0.95, 0.5, 0.5])]] * FRAMES)
    out = _whole(text, _config(bonds=[FE_O_BOND]), _baked([(0, 1, [-1, 0, 0], [[1, 3]])]))
    # The compile draws the same bond from both ends: Fe(0.02)-O(-0.05) and O(0.95)-Fe(1.02). Both are one baked pair.
    assert out["alive"]["bonds"] == [[{"start": 1, "end": 3}], [{"start": 1, "end": 3}]]
    assert len(out["scene"]["primitives"]["atoms"]) == 4
    assert out["alive"]["atoms"][_atom_index(out["scene"], "O", -0.05)] == [{"start": 1, "end": 3}]
    assert out["alive"]["atoms"][_atom_index(out["scene"], "Fe", 1.02)] == [{"start": 1, "end": 3}]
    assert out["alive"]["atoms"][_atom_index(out["scene"], "O", 0.95)] == [{"start": 0, "end": FRAMES}]
    assert out["alive"]["atoms"][_atom_index(out["scene"], "Fe", 0.02)] == [{"start": 0, "end": FRAMES}]


def test_points_inside_the_display_box_are_always_alive() -> None:
    text = _text([_fe_and_o(0.26)] * FRAMES)
    out = _whole(text, _config(bonds=[FE_O_BOND]), _baked([(0, 1, [0, 0, 0], [[0, 2]])]))
    assert out["alive"]["atoms"] == [[{"start": 0, "end": FRAMES}]] * 2


# The bake's rules: kinds, the bond and link tables, and null for a scene with nothing to bake.
def test_kinds_are_per_label_and_element_and_atoms_no_point_follows_are_minus_one() -> None:
    # The Ti atom sits at x = 0.8, outside the box (x in [0, 0.5]): no scene point follows it.
    atoms = [("Fe", [0.1, 0.5, 0.5]), ("O", [0.26, 0.5, 0.5]), ("Ti", [0.8, 0.5, 0.5])]
    rules = _bake(_text([atoms] * FRAMES), _config(bonds=[FE_O_BOND], box={"a": [0.0, 0.5]}))
    assert rules["kindCount"] == 2
    assert rules["kindOf"][2] == -1
    assert rules["kindOf"][0] >= 0 and rules["kindOf"][1] >= 0
    assert rules["kindOf"][0] != rules["kindOf"][1]


def test_bond_table_is_symmetric_and_holds_the_largest_max_distance() -> None:
    atoms = [("Fe", [0.1, 0.5, 0.5]), ("O", [0.26, 0.5, 0.5])]
    wide = {**FE_O_BOND, "max": 2.5}
    rules = _bake(_text([atoms] * FRAMES), _config(bonds=[FE_O_BOND, wide]))
    k = rules["kindCount"]
    table = rules["bondDistance"]
    for a in range(k):
        for b in range(k):
            assert table[a * k + b] == table[b * k + a]
    fe, o = rules["kindOf"][0], rules["kindOf"][1]
    assert table[fe * k + o] == pytest.approx(2.5)
    assert table[fe * k + fe] == 0.0


def test_link_table_is_directional_with_the_center_as_its_row() -> None:
    atoms = [("Fe", [0.5, 0.5, 0.5]), ("O", [0.7, 0.5, 0.5])]
    rules = _bake(_text([atoms] * FRAMES), _config(polyhedra=[FE_O_OCTAHEDRON]))
    k = rules["kindCount"]
    fe, o = rules["kindOf"][0], rules["kindOf"][1]
    assert rules["linkDistance"][fe * k + o] == pytest.approx(2.2)
    assert rules["linkDistance"][o * k + fe] == 0.0


def test_a_label_rule_beats_an_element_rule_for_its_bond_and_its_ligand_in_the_bake() -> None:
    # O and O_b are two labels of oxygen. The element rules (Fe-O, Fe with O ligands) reach 2.5 and 2.2; the label
    # rules for O_b reach 1.5 and 1.8 and win for that label alone.
    atoms = [("Fe", [0.5, 0.5, 0.5]), ("O", [0.7, 0.5, 0.5]), ("O_b", [0.3, 0.5, 0.5])]
    bonds = [
        {**FE_O_BOND, "match": "elements", "max": 2.5},
        {**FE_O_BOND, "b": "O_b", "max": 1.5},
    ]
    polyhedra = [
        {**FE_O_OCTAHEDRON, "match": "elements", "max": 2.2},
        {**FE_O_OCTAHEDRON, "ligands": ["O_b"], "max": 1.8},
    ]
    rules = _bake(_text([atoms] * FRAMES), _config(bonds=bonds, polyhedra=polyhedra))
    k = rules["kindCount"]
    fe, o, o_b = rules["kindOf"]
    assert rules["bondDistance"][fe * k + o] == pytest.approx(2.5)
    assert rules["bondDistance"][fe * k + o_b] == pytest.approx(1.5)
    assert rules["linkDistance"][fe * k + o] == pytest.approx(2.2)
    assert rules["linkDistance"][fe * k + o_b] == pytest.approx(1.8)


def test_bake_passes_connectivity_and_skin_through() -> None:
    atoms = [("Fe", [0.1, 0.5, 0.5]), ("O", [0.26, 0.5, 0.5])]
    rules = _bake(_text([atoms] * FRAMES), _config(bonds=[FE_O_BOND]), hysteresis=0.1, debounce=5, skin=2.0)
    assert (rules["hysteresis"], rules["debounce"], rules["skin"]) == (0.1, 5, 2.0)


# The atom runs of the window are not part of the bake (the page computes them from the frames), so the rules of a scene
# with no visible bond or polyhedron rule hold no pair distance. The page asks for no bake of such a scene (rulesFor).
def test_atoms_only_scene_has_no_pair_distance() -> None:
    text = _text([[("Fe", [x, 0.5, 0.5])] for x in WALK])
    rules = _bake(text, _config())
    assert rules["kindCount"] == 1
    assert rules["bondDistance"] == [0.0]
    assert rules["linkDistance"] == [0.0]


def test_the_frame_zero_scene_is_not_mutated() -> None:
    text = _text([[*OCTAHEDRON_FOUR, FIFTH_LIGAND]] * FRAMES)
    out = _whole(
        text, _config(polyhedra=[FE_O_OCTAHEDRON]), NO_PAIRS, _baked([*FOUR_LINKS, (0, 5, [0, 0, 0], [[2, FRAMES]])])
    )
    assert out["unchanged"] is True
    assert len(out["base"]["primitives"]["polyhedra"]) == 1


# A shown atom that walks across the box's +a face (docs/plans/motion.md §10.7j). The frames are wrapped, as a file
# writes them: Fe moves 0.9 -> 0.95 -> 0.05 -> ..., which unwraps to 0.9 -> 0.95 -> 1.05 -> ..., so from frame 2 its
# image one cell down (index -1) is inside the box. Frame 0's own point stays and goes out of the box.
WALK = [0.9, 0.95, 0.05, 0.1, 0.15, 0.2]


def _alive_of_point(out: dict, point_id: str) -> list | None:
    atoms = out["scene"]["primitives"]["atoms"]
    n = next(n for n, atom in enumerate(atoms) if atom["point_id"] == point_id)
    return out["alive"]["atoms"][n]


def test_atom_that_walks_across_the_box_edge_gets_an_image_point_alive_while_inside() -> None:
    text = _text([[("Fe", [x, 0.5, 0.5])] for x in WALK])
    out = _whole(text, _config(), NO_PAIRS)
    assert out["unchanged"] is True
    atoms = out["scene"]["primitives"]["atoms"]
    assert len(atoms) == 2
    frame_zero, image = out["scene"]["points"][0], out["scene"]["points"][1]
    assert frame_zero["ref"] == "0"
    assert image["ref"] == "0+-1_0_0"
    assert image["position"][0] == pytest.approx(-1.0)
    assert _alive_of_point(out, frame_zero["id"]) == [{"start": 0, "end": 2}]
    assert _alive_of_point(out, image["id"]) == [{"start": 2, "end": len(WALK)}]


def test_one_frame_out_of_the_box_does_not_end_an_image_run() -> None:
    # Unwrapped: 0.9, 1.05, 0.95, 1.05, 1.1, 1.15. The image is inside on frames 1 and 3-5; the one-frame gap at frame 2
    # is shorter than the debounce (3 frames), so it is filled.
    text = _text([[("Fe", [x, 0.5, 0.5])] for x in [0.9, 0.05, 0.95, 0.05, 0.1, 0.15]])
    out = _whole(text, _config(), NO_PAIRS)
    image = out["scene"]["points"][1]
    assert _alive_of_point(out, image["id"]) == [{"start": 1, "end": 6}]


# The static compile and the motion share one inside-the-box test with an absolute eps, so a sub-box face is the same
# for both. An atom 0.75 eps past the face of the box [0, 0.5] is inside by the static compile (its point is shown), so
# the motion holds it on every frame. A box-relative tolerance would drop it.
def test_atom_within_eps_of_a_sub_box_face_is_shown_and_held_as_the_static_compile_has_it() -> None:
    eps = 0.01
    text = _text([[("Fe", [0.5 + 0.75 * eps, 0.5, 0.5])]] * FRAMES)
    out = _whole(text, _config(box={"a": [0, 0.5]}, eps=eps), NO_PAIRS)
    assert len(out["scene"]["points"]) == 1
    assert _alive_of_point(out, out["scene"]["points"][0]["id"]) == [{"start": 0, "end": FRAMES}]


# A window of two cells: the atom is 0.75 eps past the window's face at 2 (the fraction is 2 + 0.75 eps). PointImages
# inBox and the wander's box runs both keep it inside (the absolute eps, in cell fractions) on every frame.
def test_an_atom_within_eps_of_a_face_of_a_wide_window_stays_inside_on_every_frame() -> None:
    eps = 0.01
    text = _text([[("Fe", [2 + 0.75 * eps, 0.5, 0.5])]] * FRAMES)
    out = _whole(text, _config(eps=eps, box={"a": [0, 2]}), NO_PAIRS)
    alive = out["alive"]["atoms"]
    assert alive, "the scene shows no atom"
    assert alive == [[{"start": 0, "end": FRAMES}]] * len(alive), alive


def test_atom_that_never_leaves_gets_no_image_point() -> None:
    text = _text([[("Fe", [0.5, 0.5, 0.5])]] * FRAMES)
    out = _whole(text, _config(), NO_PAIRS)
    assert len(out["scene"]["primitives"]["atoms"]) == 1
    assert len(out["scene"]["points"]) == 1


# A box atom is alive only on its inside frames: WALK leaves the box on frame 2 and stays out.
def test_a_box_atom_is_alive_only_on_its_inside_frames() -> None:
    text = _text([[("Fe", [x, 0.5, 0.5])] for x in WALK])
    out = _whole(text, _config(), NO_PAIRS)
    assert out["alive"]["atoms"] == [
        [{"start": 0, "end": 2}],
        [{"start": 2, "end": len(WALK)}],
    ]  # the box atom, then its image


# Unwrapped: 0.9, 1.05, 0.95, 0.96, 0.97, 1.1, 1.15. The one outside frame (1) sits in a gap shorter than the debounce
# (3 frames), so the inside frames 0 and 2-4 are one run, and the frames after the walk are dropped.
def test_a_short_gap_of_inside_frames() -> None:
    text = _text([[("Fe", [x, 0.5, 0.5])] for x in [0.9, 0.05, 0.95, 0.96, 0.97, 0.1, 0.15]])
    out = _whole(text, _config(), NO_PAIRS)
    assert out["alive"]["atoms"] == [[{"start": 0, "end": 5}], [{"start": 5, "end": 7}]]  # the box atom, then its image


# Unwrapped Fe: 0.9, 0.95, 1.05, 1.1, 1.15, 1.2, and O at 0.5 (inside). The bond holds Fe on frames 3-4, outside the
# box.
def test_bond_holds_a_box_atom_that_leaves_on_the_bond_frames() -> None:
    text = _text([[("Fe", [x, 0.5, 0.5]), ("O", [0.5, 0.5, 0.5])] for x in WALK])
    out = _whole(
        text,
        _config(bonds=[FE_O_BOND]),
        _baked([(0, 1, [0, 0, 0], [[3, 5]])]),
    )
    frame_zero = out["scene"]["points"][0]
    assert _alive_of_point(out, frame_zero["id"]) == [{"start": 0, "end": 2}, {"start": 3, "end": 5}]


# The completion O at -0.05 is outside the box on every frame and alive only on its bond's frames.
def test_atom_outside_the_box_held_by_an_alive_bond_is_alive_on_its_frames() -> None:
    text = _text([[("Fe", [0.02, 0.5, 0.5]), ("O", [0.95, 0.5, 0.5])]] * FRAMES)
    out = _whole(
        text,
        _config(bonds=[FE_O_BOND]),
        _baked([(0, 1, [-1, 0, 0], [[1, 3]])]),
    )
    assert out["alive"]["atoms"][_atom_index(out["scene"], "O", -0.05)] == [{"start": 1, "end": 3}]
    assert out["alive"]["atoms"][_atom_index(out["scene"], "Fe", 0.02)] == [{"start": 0, "end": FRAMES}]


def test_non_periodic_axis_gives_no_image() -> None:
    text = _text([[("Fe", [x, 0.5, 0.5])] for x in WALK])
    config = json.dumps({"cell": {"periodic": [False, True, True]}})
    out = _whole(text, config, NO_PAIRS)
    assert len(out["scene"]["primitives"]["atoms"]) == 1


# An image that the scene already shows is reused: the bonded O at 0.05 makes the compile show Fe at image -1 (its
# completion point, outside the box on frame 0). The wandering Fe adds its runs to that point, so the point is alive on
# the bond's frames and on the wander's, with no new point.
def test_existing_image_point_is_reused_and_its_runs_are_extended() -> None:
    text = _text([[("Fe", [x, 0.5, 0.5]), ("O", [0.05, 0.5, 0.5])] for x in WALK])
    out = _whole(text, _config(bonds=[FE_O_BOND]), _baked([(0, 1, [1, 0, 0], [[0, 1]])]))
    assert len(out["scene"]["points"]) == 4
    completion = next(p for p in out["scene"]["points"] if p["ref"] == "0+-1_0_0")
    assert _alive_of_point(out, completion["id"]) == [{"start": 0, "end": 1}, {"start": 2, "end": len(WALK)}]


def test_a_page_frame_one_atom_below_the_origin_gives_the_reference_bond_and_images() -> None:
    # Frame 1 holds Fe at x = -0.002 (its unwrapped fraction is negative, so the page keeps it less the cell -1) and O
    # at 0.01: a bond across the x face. The whole-run scene read from the page's frames must match the reference read.
    text = _text([[("Fe", [-0.002, 0.5, 0.5]), ("O", [0.01, 0.5, 0.5])]] * FRAMES)
    job = {
        "fn": "pageWholeRunForTest",
        "args": [
            "trajectory.extxyz",
            text,
            "config.json",
            _config(bonds=[FE_O_BOND]),
            _baked([(0, 1, [0, 0, 0], [(0, FRAMES)])]),
            NO_PAIRS,
        ],
    }
    (result,) = run([job])
    assert "ok" in result, f"TypeScript page whole-run scene failed: {result.get('type')}: {result.get('error')}"
    reference, page = result["ok"]["reference"], result["ok"]["page"]
    assert json.loads(reference["bonds"]), "the reference read has the bond"
    assert page == reference


# Audit 2 item 7: the canvas and the SVG export hide the same pieces. Fe stays at 0.1 and O goes from 0.26 (1.6 Å,
# inside the bond's break length of 2.1 Å) to 0.5 (4 Å) on frame 1. Before the bake the canvas hides the stretched
# bond, so the export must too; once the bake is shown, the bond's runs decide, as they do on the canvas.
NEAR = [("Fe", [0.1, 0.5, 0.5]), ("O", [0.26, 0.5, 0.5])]
FAR = [("Fe", [0.1, 0.5, 0.5]), ("O", [0.5, 0.5, 0.5])]


def _drawn(frame: int, alive_bonds: list | None) -> dict:
    text = _text([NEAR, FAR, FAR, FAR])
    job = {
        "fn": "drawnCountsForTest",
        "args": ["trajectory.extxyz", text, "config.json", _config(bonds=[FE_O_BOND]), frame, alive_bonds],
    }
    (result,) = run([job])
    assert "ok" in result, f"TypeScript drawn counts failed: {result.get('type')}: {result.get('error')}"
    return result["ok"]


def test_stretched_bond_before_the_bake_is_absent_from_the_drawn_scene() -> None:
    assert _drawn(0, None) == {"atoms": 2, "bonds": 1}
    assert _drawn(1, None) == {"atoms": 2, "bonds": 0}


def test_stretched_bond_after_the_bake_follows_its_runs() -> None:
    assert _drawn(1, [[{"start": 0, "end": FRAMES}]]) == {"atoms": 2, "bonds": 1}
    assert _drawn(1, [[{"start": 0, "end": 1}]]) == {"atoms": 2, "bonds": 0}


# Audit 6 item 6: a style edit keeps the wandering images' scan (its key), so the whole-run scene reuses it, and a move
# changes the key and scans again.
def test_a_style_edit_keeps_the_wander_scan_key_and_a_move_changes_it() -> None:
    text = _text([NEAR, FAR, FAR, FAR])
    job = {
        "fn": "wanderKeyEdits",
        "args": ["trajectory.extxyz", text, "config.json", _config(bonds=[FE_O_BOND])],
    }
    (result,) = run([job])
    assert "ok" in result, f"TypeScript wander key failed: {result.get('type')}: {result.get('error')}"
    assert result["ok"] == {"style": True, "moved": False}
