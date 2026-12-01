"""The page's frames (docs/plans/motion.md §11.7 step 2): the motion worker posts each frame's fractional coordinates
as Float32Array, converted after the unwrap, which runs in Float64 in the stream. The check is one trajectory read two
ways, the worker's Float64 frames (readTrajectory) and the page's Float32 frames (the motion worker's batches), through
pointPositions at every frame and between frames. Synthetic files in a triclinic cell, with atoms that cross a face, a
cell that changes (R17) and one atom that drifts over twenty cells. Expected values are written by hand."""

from __future__ import annotations

import math

import pytest

from trajectory_text import EXTXYZ_OPTIONS, extxyz_cartesian
from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

LATTICE_A = [[4.0, 0.0, 0.0], [1.2, 4.5, 0.0], [0.7, 0.9, 4.2]]
LATTICE_B = [[4.4, 0.0, 0.0], [1.3, 4.9, 0.0], [0.8, 1.0, 4.6]]


def _text(frames: list[tuple[list[list[float]], list[tuple[float, float, float]]]]) -> str:
    """Extended XYZ frames. The file holds each atom wrapped into the cell; the fractions given are unwrapped."""
    text = ""
    for lattice, fractions in frames:
        rows = []
        for fraction in fractions:
            wrapped = [x - math.floor(x) for x in fraction]
            cartesian = [sum(wrapped[k] * lattice[k][i] for k in range(3)) for i in range(3)]
            rows.append(("Fe", *cartesian))
        cell = '"' + " ".join(f"{value}" for row in lattice for value in row) + '"'
        text += extxyz_cartesian(cell, "T T T", rows)
    return text


def _page_frames(text: str) -> dict:
    (result,) = run([{"fn": "pageFramePrecisionForTest", "args": [text, EXTXYZ_OPTIONS]}])
    assert "ok" in result, result
    return result["ok"]


def _flat(frames: list[list[float]]) -> list[float]:
    return [value for frame in frames for value in frame]


def test_triclinic_crossing_and_changing_cell_stay_within_1e4_angstrom() -> None:
    # Atom 0 crosses the a face and walks back; atom 1 crosses the c face downward; atom 2 stays. Frames 4 to 6 are
    # in a changing cell, which the unwrap takes in fractions, so the designed fractions are the same in either cell.
    atom0 = [0.90, 1.05, 1.20, 1.35, 1.25, 1.10]
    atom1 = [0.10, 0.02, -0.08, -0.20, -0.30, -0.35]
    fractions = [((atom0[k], 0.3, 0.6), (0.7, 0.2, atom1[k]), (0.5, 0.5, 0.5)) for k in range(6)]
    lattices = [LATTICE_A] * 3 + [LATTICE_B] * 3
    result = _page_frames(_text(list(zip(lattices, fractions, strict=True))))
    assert result["frames"] == 6
    # The unwrap (in Float64) gives the designed fractions on the reference path, and the page keeps them to Float32.
    assert _flat(result["referenceFractional"]) == pytest.approx(
        _flat([[v for atom in frame for v in atom] for frame in fractions]), abs=1e-7
    )
    assert _flat(result["pageFractional"]) == pytest.approx(_flat(result["referenceFractional"]), abs=1e-6)
    assert result["maxFraction"] > 1.3
    assert result["roundingMismatches"] == 0
    assert result["maxDifference"] < 1e-4


def test_drift_over_twenty_cells_stays_within_1e4_angstrom() -> None:
    # Atom 0 moves 0.4 cell a frame for 60 frames (to 23.7 cells): the largest Float32 error is the case the page's
    # precision has to hold for. The unwrap steps stay under half a cell, so each step is the one written.
    frames = [((LATTICE_A), ((0.1 + 0.4 * k, 0.3, 0.6), (0.7, 0.2, 0.4))) for k in range(60)]
    result = _page_frames(_text(frames))
    assert result["frames"] == 60
    assert result["maxFraction"] == pytest.approx(0.1 + 0.4 * 59, abs=1e-6)
    expected = [[0.1 + 0.4 * k, 0.3, 0.6, 0.7, 0.2, 0.4] for k in range(60)]
    assert _flat(result["pageFractional"]) == pytest.approx(_flat(expected), abs=1e-5)
    assert result["roundingMismatches"] == 0
    assert result["maxDifference"] < 1e-4


def test_a_small_step_far_from_the_cell_origin_survives_float32() -> None:
    # An atom 1024 cells out (fraction 1024.00001 to 1024.00005 in a 10 A cell) steps 0.0004 A. The page's Float32
    # fractions keep the step only when they are kept relative to the atom's whole cell (motion.md section 11.7).
    cubic = [[10.0, 0.0, 0.0], [0.0, 10.0, 0.0], [0.0, 0.0, 10.0]]
    (result,) = run(
        [
            {
                "fn": "pageStepForTest",
                "args": [cubic, [0.00001, 0.3, 0.6], [1024.00001, 0.3, 0.6], [1024.00005, 0.3, 0.6]],
            }
        ]
    )
    assert "ok" in result, result
    assert result["ok"][0] == pytest.approx(0.0004, abs=1e-6)
    assert result["ok"][1] == pytest.approx(0.0, abs=1e-9)
