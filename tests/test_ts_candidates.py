"""The TypeScript candidate pairs (web/src/compile/candidates.ts, motion.md §5.2): a batch's candidates equal a full
search at the cutoff, by another method than the module's (the reference in web/test/compile-entry.ts). The batch's
search is a brute-force one here; fastatoms' own search is tested by its own suite and by test_ts_bake.py. The shifts
stay unwrapped across a face; a non-periodic axis is neither wrapped nor imaged; a triclinic cell is exact; an atom
bonded to its own image is found; a candidate at the cutoff is kept. Each group runs its jobs in one node process
(tests/ts_bundle.py)."""

from __future__ import annotations

import math
import random
from typing import Any

import pytest

from ts_bundle import available, run

TOLERANCE = 1e-9
CUTOFF = 2.0
CUBE = [[4.0, 0.0, 0.0], [0.0, 4.0, 0.0], [0.0, 0.0, 4.0]]
TRICLINIC = [[4.0, 0.0, 0.0], [1.0, 4.0, 0.0], [0.5, 0.7, 4.2]]
ALL_PERIODIC = [True, True, True]
AXES = 3
pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")


def _job(fn: str, *args: object) -> dict:
    return {"fn": fn, "args": list(args)}


def _ok(result: dict) -> Any:
    assert "ok" in result, result
    return result["ok"]


def _candidates(frames: list[dict], cutoff: float, pbc: list[bool] = ALL_PERIODIC) -> dict:
    (result,) = run([_job("candidatesForTest", frames, cutoff, 0.0, pbc)])
    return _ok(result)


def _reference(frames: list[dict], cutoff: float, pbc: list[bool] = ALL_PERIODIC) -> list[list[dict]]:
    (result,) = run([_job("candidateReferenceForTest", frames, cutoff, pbc)])
    return _ok(result)


def _assert_same(actual: list[list[dict]], expected: list[list[dict]]) -> None:
    assert len(actual) == len(expected), f"{len(actual)} frames != {len(expected)}"
    for k, (got, want) in enumerate(zip(actual, expected, strict=True)):
        assert [entry["key"] for entry in got] == [entry["key"] for entry in want], f"frame {k}: pairs differ"
        for entry, other in zip(got, want, strict=True):
            assert abs(entry["distance"] - other["distance"]) <= TOLERANCE, f"frame {k}: {entry} != {other}"


def _random_walk(
    seed: int,
    *,
    atoms: int = 6,
    frames: int = 50,
    step: float = 0.012,
    start: tuple[float, float] = (0.0, 1.0),
    lattice: list[list[float]] = CUBE,
    lattice_step: float = 0.0,
) -> list[dict]:
    """Unwrapped fractional coordinates of a random walk (a step of step cells per axis), and optionally a lattice that
    walks too (lattice_step per entry per frame)."""
    rng = random.Random(seed)
    position = [rng.uniform(*start) for _ in range(AXES * atoms)]
    cell = [list(row) for row in lattice]
    out = []
    for _ in range(frames):
        out.append({"lattice": [list(row) for row in cell], "fractional": list(position)})
        position = [x + rng.gauss(0.0, step) for x in position]
        if lattice_step > 0.0:
            cell = [[value + rng.gauss(0.0, lattice_step) for value in row] for row in cell]
    return out


def test_random_walk_equals_full_search() -> None:
    frames = _random_walk(seed=1)
    result = _candidates(frames, CUTOFF)
    _assert_same(result["frames"], _reference(frames, CUTOFF))


def test_cutoff_beyond_half_a_cell_finds_every_image() -> None:
    # The cutoff (2.6 Å) is more than half the 4 Å cell, so a pair is within it through a shifted image as well.
    frames = _random_walk(seed=9)
    result = _candidates(frames, 2.6)
    _assert_same(result["frames"], _reference(frames, 2.6))
    assert any(entry["key"].split(":")[1] != "0,0,0" for frame in result["frames"] for entry in frame)


# Atom 0 crosses the face at x = 1 (fractional), from 0.9 to 1.3; atom 1 stays at 0.2. The pair of atom 0 with the image
# of atom 1 shifted by +1 cell along x is the same bond on every frame, so its unwrapped shift must not change.
CROSSING = [
    {"lattice": CUBE, "fractional": [0.9, 0.5, 0.5, 0.2, 0.2, 0.2]},
    {"lattice": CUBE, "fractional": [1.1, 0.5, 0.5, 0.2, 0.2, 0.2]},
    {"lattice": CUBE, "fractional": [1.3, 0.5, 0.5, 0.2, 0.2, 0.2]},
]


def _image_distance(frame: dict, shift: int) -> float:
    """Distance of atom 0 to atom 1's image shifted by `shift` cells along x, from the frame's own fractional
    coordinates and its cubic cell (the edge is the lattice's first entry)."""
    edge = frame["lattice"][0][0]
    atom0 = frame["fractional"][0:AXES]
    atom1 = frame["fractional"][AXES : 2 * AXES]
    steps = [atom0[axis] - atom1[axis] - (shift if axis == 0 else 0) for axis in range(AXES)]
    return edge * math.sqrt(sum(step * step for step in steps))


def test_shift_stays_unwrapped_across_a_face() -> None:
    result = _candidates(CROSSING, 2.5)
    _assert_same(result["frames"], _reference(CROSSING, 2.5))
    # Within 2.5 Å on every frame, only the +1 image is: a wrapped shift would have read frame 2 as the 0 image.
    for k, frame in enumerate(CROSSING):
        entries = {entry["key"]: entry["distance"] for entry in result["frames"][k]}
        key = "0-1:1,0,0"
        assert key in entries, f"frame {k}: {key} missing from {sorted(entries)}"
        assert abs(entries[key] - _image_distance(frame, 1)) <= TOLERANCE, f"frame {k}: {key}"


def test_non_periodic_axis_is_neither_wrapped_nor_imaged() -> None:
    # z is not periodic: its fractional coordinates run past [0, 1) and must be left as they are.
    frames = _random_walk(seed=3, start=(-0.5, 1.5))
    pbc = [True, True, False]
    result = _candidates(frames, CUTOFF, pbc=pbc)
    _assert_same(result["frames"], _reference(frames, CUTOFF, pbc=pbc))


def test_triclinic_cell_with_a_walking_lattice_stays_exact() -> None:
    frames = _random_walk(seed=4, lattice=TRICLINIC, step=0.006, lattice_step=0.002)
    result = _candidates(frames, CUTOFF)
    _assert_same(result["frames"], _reference(frames, CUTOFF))


def test_atom_bonded_to_its_own_image() -> None:
    # One atom in a 2 Å cube with a 2.5 Å cutoff, longer than the cell: its images at 2 Å along each axis are bonds.
    frames = [
        {"lattice": [[2.0, 0.0, 0.0], [0.0, 2.0, 0.0], [0.0, 0.0, 2.0]], "fractional": [0.5 + d, 0.5, 0.5]}
        for d in (0.0, 0.01, 0.02)
    ]
    result = _candidates(frames, 2.5)
    _assert_same(result["frames"], _reference(frames, 2.5))
    for k, entries in enumerate(result["frames"]):
        keys = {entry["key"]: entry["distance"] for entry in entries}
        assert sorted(keys) == ["0-0:0,0,1", "0-0:0,1,0", "0-0:1,0,0"], f"frame {k}: {sorted(keys)}"
        assert abs(keys["0-0:1,0,0"] - 2.0) <= TOLERANCE, f"frame {k}"


# Codex's case: the pair (0, 1) goes 0.875 -> 1.0 Å on a 4 Å cube, with the cutoff at 1 Å. A bond breaks only above
# its break distance (r_on * (1 + hysteresis) = 0.9375 * 16 / 15 = 1.0 Å), so the frame at 1.0 Å is still a candidate
# and the bond stays alive there. The candidate at exactly the cutoff must not be dropped.
CODEX_FRAMES = [
    {"lattice": CUBE, "fractional": [0.0, 0.0, 0.0, 0.875 / 4, 0.0, 0.0]},
    {"lattice": CUBE, "fractional": [0.0, 0.0, 0.0, 0.25, 0.0, 0.0]},
]


def test_a_candidate_at_exactly_the_cutoff_is_kept() -> None:
    result = _candidates(CODEX_FRAMES, 1.0)
    _assert_same(result["frames"], _reference(CODEX_FRAMES, 1.0))
    assert [[entry["key"] for entry in frame] for frame in result["frames"]] == [["0-1:0,0,0"], ["0-1:0,0,0"]]


def test_a_bond_at_its_break_distance_stays_alive_on_the_cutoff_frame() -> None:
    result = _candidates(CODEX_FRAMES, 1.0)["frames"]
    bonds = [{"i": [0], "j": [1], "shift": [0, 0, 0], "distance": [frame[0]["distance"]]} for frame in result]
    (answer,) = run(
        [
            {
                "fn": "bondIntervalsForTest",
                "args": [bonds, {"0,1": 0.9375}, {"hysteresis": 1 / 15, "debounce": 1}],
            }
        ]
    )
    spans = [(span["start"], span["end"]) for span in _ok(answer)["0-1:0,0,0"]]
    assert spans == [(0, 2)]
