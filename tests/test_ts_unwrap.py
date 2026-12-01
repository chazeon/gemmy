"""The dump reader's unwrap (web/src/structure/batch-frames.ts unwrapStep, R17): a periodic step moves by its
minimum image, so a value that crosses a face carries a whole-cell image with it. Hand-written dumps, read by the
page's reader, with the edge cases worked out here. The reader's general unwrap is covered by test_ts_trajectory.py.
"""

from __future__ import annotations

import pytest

from trajectory_text import read_ok
from ts_bundle import available

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

COORDS = 3
OPTIONS = {"fileName": "traj.dump", "configTypes": {"1": "Fe1", "2": "O1"}}


def _hand_dump(frames: list[list[float]]) -> str:
    """A dump of hand-written frames: one row per atom (ids 1..n in file order), the cell 4 x 4 x 4 with no tilt."""
    text = ""
    for frame, values in enumerate(frames):
        rows = "\n".join(
            f"{atom + 1} 1 " + " ".join(f"{values[atom * COORDS + axis]!r}" for axis in range(COORDS))
            for atom in range(len(values) // COORDS)
        )
        text += (
            f"ITEM: TIMESTEP\n{frame}\nITEM: NUMBER OF ATOMS\n{len(values) // COORDS}\n"
            f"ITEM: BOX BOUNDS xy xz yz pp pp pp\n0.0 4.0 0.0\n0.0 4.0 0.0\n0.0 4.0 0.0\n"
            f"ITEM: ATOMS id type xs ys zs\n{rows}\n"
        )
    return text


def _unwrapped_x(frames: list[list[float]]) -> list[float]:
    return [frame["fractional"][0] for frame in read_ok(_hand_dump(frames), OPTIONS)["frames"]]


def test_a_step_of_exactly_half_a_cell_is_moved_the_way_r17_says() -> None:
    # x goes 0.25 -> 0.75 -> 0.25. Step 1 is exactly +0.5: its minimum image is -0.5 (R17's [-0.5, 0.5)), so the atom
    # is unwrapped to 0.75 - 1 = -0.25. Step 2 is -0.5, whose minimum image is -0.5 again, so the image is kept:
    # -0.25 - 0.5 = -0.75.
    frames = [[0.25, 0.5, 0.5], [0.75, 0.5, 0.5], [0.25, 0.5, 0.5]]
    assert _unwrapped_x(frames) == pytest.approx([0.25, -0.25, -0.75], abs=1e-12)


def test_a_single_crossing_shifts_the_image_once_and_the_steps_after_it_are_kept() -> None:
    # x crosses once, from 0.9 to 0.1 (step -0.8, minimum image +0.2, so the image moves by +1 at frame 1). The steps
    # after it are small, so the unwrapped value follows them.
    frames = [[0.9, 0.5, 0.5], [0.1, 0.5, 0.5], [0.15, 0.5, 0.5], [0.2, 0.5, 0.5]]
    assert _unwrapped_x(frames) == pytest.approx([0.9, 1.1, 1.15, 1.2], abs=1e-12)
