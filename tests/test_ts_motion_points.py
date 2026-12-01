"""The motion map (web/src/compile/motion-points.ts): each scene point that is an atom follows its trajectory atom.

A scene is compiled from frame 0 of a synthetic extended XYZ trajectory (tests/ts_bundle.py runs the TypeScript).
At t = 0 every mapped point must sit exactly on its scene point (float64, 1e-9 Å); pointPositions at t = 0 agrees to
float32 precision. A second frame moves one atom by a known vector: every scene point of that atom (its supercell
copies and its images) moves by exactly that vector at t = 1, and no other point moves.
"""

from __future__ import annotations

import json

import pytest

from trajectory_text import cartesian_of, extxyz_fractional
from ts_bundle import available, run

# The map is exact in float64; pointPositions writes float32 (about 1e-6 Å at these sizes).
EXACT_TOLERANCE = 1e-9
FLOAT32_TOLERANCE = 1e-5
AXES = 3
FIRST_FRAME = 0
SECOND_FRAME = 1
# Fractional shift of the moved atom in the second frame, in the trajectory's cell.
MOVE = [-0.1, 0.05, 0.02]
pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

CUBIC = [[4.0, 0.0, 0.0], [0.0, 4.0, 0.0], [0.0, 0.0, 4.0]]
TRICLINIC = [[4.0, 0.0, 0.0], [1.5, 3.5, 0.0], [0.8, 1.0, 3.8]]
ALL_PERIODIC = [True] * AXES

# Atoms as (element, fractional coordinates in the cell). Distinct elements, so a wrong atom mapping shows.
SMALL_ATOMS = [("Fe", [0.3, 0.4, 0.5]), ("O", [0.7, 0.2, 0.9]), ("Ti", [0.5, 0.6, 0.1])]
# An octahedron around Fe at (0.05, 0.5, 0.5), 4 Å cubic. Two O lie on the x axis: one at x = 0.45 (1.6 Å from Fe, in
# the box) and one at x = 0.6 (2.2 Å from Fe, beyond the 2.0 Å rule), whose image at x = -0.4 is 1.8 Å away on the other
# side, outside the box. Its four y and z partners are 1.9 Å away and inside the box.
OCTAHEDRON_ATOMS = [
    ("Fe", [0.05, 0.5, 0.5]),
    ("O", [0.45, 0.5, 0.5]),
    ("O", [0.6, 0.5, 0.5]),
    ("O", [0.05, 0.975, 0.5]),
    ("O", [0.05, 0.025, 0.5]),
    ("O", [0.05, 0.5, 0.975]),
    ("O", [0.05, 0.5, 0.025]),
]
OCTAHEDRON_RULE = {
    "center": "Fe",
    "ligands": ["O"],
    "min": 1.5,
    "max": 2.0,
    "min_coordination": 6,
    "max_coordination": 6,
}


def _cases() -> dict[str, dict]:
    """Each case is a single-frame trajectory: its lattice, pbc flags, atoms (element, fraction), config, and `moved`,
    the index of the atom that the moved-atom test shifts in a second frame."""
    return {
        "cubic": {
            "lattice": CUBIC,
            "pbc": ALL_PERIODIC,
            "atoms": SMALL_ATOMS,
            "config": {"cell": {"periodic": ALL_PERIODIC}},
            "moved": 0,
        },
        "window-2-1-3": {
            "lattice": CUBIC,
            "pbc": ALL_PERIODIC,
            "atoms": SMALL_ATOMS,
            "config": {"cell": {"periodic": ALL_PERIODIC, "box": {"a": [0, 2], "c": [0, 3]}}},
            "moved": 0,
        },
        "snapped-at-face": {
            # Each atom sits 1e-7 inside a face: snapped onto it (eps 1e-4), then wrapped into the cell.
            "lattice": CUBIC,
            "pbc": ALL_PERIODIC,
            "atoms": [("Fe", [1 - 1e-7, 0.4, 0.5]), ("O", [0.5, 1e-7, 0.5]), ("Ti", [0.25, 0.75, 1e-7])],
            "config": {"cell": {"periodic": ALL_PERIODIC}},
            "moved": 0,
        },
        "polyhedron-ligand-outside-box": {
            "lattice": CUBIC,
            "pbc": ALL_PERIODIC,
            "atoms": OCTAHEDRON_ATOMS,
            "config": {"cell": {"periodic": ALL_PERIODIC}, "polyhedra": [OCTAHEDRON_RULE]},
            "moved": 2,
        },
        "bond-end-complete-ends": {
            "lattice": CUBIC,
            "pbc": ALL_PERIODIC,
            "atoms": OCTAHEDRON_ATOMS,
            "config": {
                "cell": {"periodic": ALL_PERIODIC},
                "bonds": [
                    {
                        "a": "Fe",
                        "b": "O",
                        "min": 1.5,
                        "max": 2.0,
                        "radius": 0.1,
                        "material": "bond",
                        "complete": "ends",
                    }
                ],
            },
            "moved": 2,
        },
        "non-periodic-axis": {
            "lattice": CUBIC,
            "pbc": [True, True, False],
            "atoms": SMALL_ATOMS,
            "config": {"cell": {"periodic": [True, True, False]}},
            "moved": 2,
        },
        "triclinic-window": {
            "lattice": TRICLINIC,
            "pbc": ALL_PERIODIC,
            "atoms": SMALL_ATOMS,
            "config": {"cell": {"periodic": ALL_PERIODIC, "box": {"a": [0, 2], "b": [0, 2]}}},
            "moved": 2,
        },
    }


def _frame_text(case: dict, atoms: list[tuple[str, list[float]]] | None = None) -> str:
    return extxyz_fractional(case["lattice"], case["pbc"], atoms if atoms is not None else case["atoms"])


def _job(case: dict, t: float, text: str | None = None) -> dict:
    return {
        "fn": "motionMapForTest",
        "args": [
            "trajectory.extxyz",
            text if text is not None else _frame_text(case),
            "config.json",
            json.dumps(case["config"]),
            t,
        ],
    }


def _run_all(jobs: list[dict]) -> list[dict]:
    results = run(jobs)
    for result in results:
        assert "ok" in result, f"TypeScript motion map failed: {result.get('type')}: {result.get('error')}"
    return [result["ok"] for result in results]


@pytest.fixture(scope="module")
def zero_time() -> dict[str, dict]:
    cases = _cases()
    results = _run_all([_job(case, FIRST_FRAME) for case in cases.values()])
    return dict(zip(cases, results, strict=True))


@pytest.mark.parametrize("name", list(_cases()))
def test_mapped_points_sit_on_their_scene_points_at_frame_zero(zero_time: dict[str, dict], name: str) -> None:
    out = zero_time[name]
    # Every scene point in these cases is an atom (no cluster centroids), so every one is mapped.
    assert out["points"], "no atom points were mapped"
    assert len(out["points"]) == out["sceneCount"]
    for point in out["points"]:
        expected = cartesian_of(point["fractional"], out["lattice"])
        for axis in range(AXES):
            assert abs(expected[axis] - point["scenePosition"][axis]) <= EXACT_TOLERANCE, (
                f"scene point {point['scenePoint']}: Cartesian {expected} != scene {point['scenePosition']}"
            )


@pytest.mark.parametrize("name", list(_cases()))
def test_pointpositions_at_frame_zero_agree_with_scene(zero_time: dict[str, dict], name: str) -> None:
    for point in zero_time[name]["points"]:
        for axis in range(AXES):
            actual = point["positionAt"][axis]
            assert abs(actual - point["scenePosition"][axis]) <= FLOAT32_TOLERANCE, (
                f"scene point {point['scenePoint']}: {actual} != {point['scenePosition'][axis]}"
            )


@pytest.mark.parametrize("name", list(_cases()))
def test_each_mapped_point_follows_an_atom_of_its_element(zero_time: dict[str, dict], name: str) -> None:
    # A ref's index is the unit-cell atom: an image of the atom carries its element.
    for point in zero_time[name]["points"]:
        assert point["sceneElement"] == point["atomElement"], point


def test_a_window_maps_each_atom_once_per_period(zero_time: dict[str, dict]) -> None:
    # A window of 2 * 1 * 3 = 6 cells holds 6 copies of each atom.
    atoms = [point["atom"] for point in zero_time["window-2-1-3"]["points"]]
    for atom in range(len(SMALL_ATOMS)):
        assert atoms.count(atom) == 6


def test_outside_box_point_is_a_ligand_of_its_polyhedron(zero_time: dict[str, dict]) -> None:
    out = zero_time["polyhedron-ligand-outside-box"]
    (ligands,) = out["polyhedra"]
    assert len(ligands) == 6, f"the polyhedron has {len(ligands)} ligands, expected 6"
    outside = [
        point for point in out["points"] if any(fraction < 0 or fraction >= 1 for fraction in point["fractional"])
    ]
    assert outside, "no mapped point lies outside the box"
    for point in outside:
        assert point["scenePoint"] in ligands, f"scene point {point['scenePoint']} is outside the box but no ligand"


ERROR_CASES = [
    # The cubic cell has 3 atoms: index 3 is past the last atom.
    ("index-at-count", "3", [0.5, 0.5, 0.5], "refers to atom 3, outside its 3 atoms"),
    ("index-past-count", "7", [0.5, 0.5, 0.5], "refers to atom 7, outside its 3 atoms"),
    ("ref-without-fractional", "0", None, "no fractional coordinates"),
]


@pytest.mark.parametrize(("name", "ref", "fractional", "message"), ERROR_CASES, ids=[c[0] for c in ERROR_CASES])
def test_bad_atom_point_is_an_error(name: str, ref: str, fractional: list[float] | None, message: str) -> None:
    case = _cases()["cubic"]
    (result,) = run(
        [
            {
                "fn": "motionMapEditForTest",
                "args": [
                    "trajectory.extxyz",
                    _frame_text(case),
                    "config.json",
                    json.dumps(case["config"]),
                    0,
                    ref,
                    fractional,
                ],
            }
        ]
    )
    assert "error" in result, f"{name}: the map built with ref {ref!r}, but it should throw"
    assert message in result["error"], result["error"]


@pytest.mark.parametrize("name", list(_cases()))
def test_moved_atom_moves_every_copy_by_its_vector(name: str) -> None:
    case = _cases()[name]
    moved_atom = case["moved"]
    element, fraction = case["atoms"][moved_atom]
    atoms = list(case["atoms"])
    atoms[moved_atom] = (element, [f + d for f, d in zip(fraction, MOVE, strict=True)])
    zero, one = _run_all(
        [
            _job(case, FIRST_FRAME),
            _job(case, SECOND_FRAME, _frame_text(case) + _frame_text(case, atoms)),
        ]
    )

    assert any(point["atom"] == moved_atom for point in zero["points"]), "the moved atom is not mapped"
    displacement = cartesian_of(MOVE, case["lattice"])
    for before, after in zip(zero["points"], one["points"], strict=True):
        assert before["atom"] == after["atom"]
        for axis in range(AXES):
            moved = after["positionAt"][axis] - before["positionAt"][axis]
            expected = displacement[axis] if before["atom"] == moved_atom else 0.0
            assert abs(moved - expected) <= FLOAT32_TOLERANCE, (
                f"scene point {before['scenePoint']} of atom {before['atom']} moved {moved}, expected {expected}"
            )


# A triangular ring around a computed centroid (point 3), as the pipeline builds one: its topology lists the three
# atoms and the centroid, its faces fan from the centroid, and its polyhedron's center is the centroid. Cell: 10 Å cube.
RING_FRACTIONS = [[0.2, 0.2, 0.2], [0.3, 0.2, 0.2], [0.2, 0.3, 0.25]]
RING_CELL = [[10.0, 0.0, 0.0], [0.0, 10.0, 0.0], [0.0, 0.0, 10.0]]


def _ring_scene() -> dict:
    positions = [[10.0 * x for x in fraction] for fraction in RING_FRACTIONS]
    centroid = [sum(p[axis] for p in positions) / 3 for axis in range(AXES)]
    centroid_fraction = [sum(f[axis] for f in RING_FRACTIONS) / 3 for axis in range(AXES)]
    points = [
        {"id": f"p{i}", "element": "Fe", "label": "Fe", "position": p, "fractional": f, "ref": str(i)}
        for i, (p, f) in enumerate(zip(positions, RING_FRACTIONS, strict=True))
    ]
    points.append(
        {"id": "p3", "element": "X", "label": "X", "position": centroid, "fractional": centroid_fraction, "ref": None}
    )
    polyhedron = {
        "id": "poly0",
        "name": "ring",
        "center_point_id": "p3",
        "ligand_point_ids": ["p0", "p1", "p2", "p3"],
        "topology_id": "t0",
        "topology_mode": "locked",
        "material_id": "m",
        "per_frame_topology": None,
    }
    return {
        "source_comment": "ring",
        "materials": {},
        "points": points,
        "topologies": [{"id": "t0", "point_ids": ["p0", "p1", "p2", "p3"], "faces": [[0, 1, 3], [1, 2, 3], [2, 0, 3]]}],
        "primitives": {"atoms": [], "bonds": [], "polyhedra": [polyhedron], "displacements": []},
        "cell": None,
        "schema_version": 1,
    }


def test_a_ring_centroid_moves_with_its_members() -> None:
    # Every atom of the ring moves by one fraction step. The members move by its Cartesian vector, so the ring keeps its
    # shape, and the centroid (their mean) moves by the same vector.
    step = [0.05, -0.02, 0.03]
    frames = [
        {"lattice": RING_CELL, "fractional": [x for f in RING_FRACTIONS for x in f]},
        {"lattice": RING_CELL, "fractional": [x + s for f in RING_FRACTIONS for x, s in zip(f, step, strict=True)]},
    ]
    (result,) = run([{"fn": "ringPositionsForTest", "args": [_ring_scene(), frames, 1]}])
    assert "ok" in result, result
    scene = _ring_scene()
    rest = [x for point in scene["points"] for x in point["position"]]
    moved = result["ok"]
    vector = [10.0 * s for s in step]
    for k in range(4):
        for axis in range(AXES):
            offset = moved[k * AXES + axis] - rest[k * AXES + axis]
            assert offset == pytest.approx(vector[axis], abs=FLOAT32_TOLERANCE), (k, axis)
