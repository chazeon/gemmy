"""The TypeScript motion math (web/src/compile/motion.ts): the play head time, the shares, and the point positions of a
synthetic trajectory worked by hand. Each group runs its jobs in one node process (tests/ts_bundle.py)."""

from __future__ import annotations

import pytest

from ts_bundle import available, run

TOLERANCE = 1e-5  # the positions come back as float32
pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

IDENTITY_A2 = [[2.0, 0.0, 0.0], [0.0, 2.0, 0.0], [0.0, 0.0, 2.0]]

# Atom 0 moves along a, unwrapped: its x goes 0.9 -> 1.1 -> 1.3 (across the face at 1). Atom 1 stays put.
CROSSING = [
    {"lattice": IDENTITY_A2, "fractional": [0.9, 0.5, 0.5, 0.2, 0.2, 0.2]},
    {"lattice": IDENTITY_A2, "fractional": [1.1, 0.5, 0.5, 0.2, 0.2, 0.2]},
    {"lattice": IDENTITY_A2, "fractional": [1.3, 0.5, 0.5, 0.2, 0.2, 0.2]},
]
# Cubic cell of edge 2 Å: a fractional coordinate f is 2f Å.
P_ATOM0 = {"atom": 0, "fractional": [0.9, 0.5, 0.5]}
P_IMAGE = {"atom": 0, "fractional": [1.9, 0.5, 0.5]}  # atom 0 shifted by +1 along a
P_ATOM1 = {"atom": 1, "fractional": [0.2, 0.2, 0.2]}
CROSSING_POINTS = [P_ATOM0, P_IMAGE, P_ATOM1]

# A cell that grows along a (a = 2, 2.5, 3 Å). Both atoms keep their fractional coordinates: they move with the cell.
GROWING = [
    {"lattice": [[2.0, 0.0, 0.0], [0.0, 2.0, 0.0], [0.0, 0.0, 2.0]], "fractional": [0.5, 0.5, 0.5, 0.2, 0.2, 0.2]},
    {"lattice": [[2.5, 0.0, 0.0], [0.0, 2.0, 0.0], [0.0, 0.0, 2.0]], "fractional": [0.5, 0.5, 0.5, 0.2, 0.2, 0.2]},
    {"lattice": [[3.0, 0.0, 0.0], [0.0, 2.0, 0.0], [0.0, 0.0, 2.0]], "fractional": [0.5, 0.5, 0.5, 0.2, 0.2, 0.2]},
]
G_ATOM0 = {"atom": 0, "fractional": [0.5, 0.5, 0.5]}
G_IMAGE = {"atom": 0, "fractional": [1.5, 0.5, 0.5]}
G_ATOM1 = {"atom": 1, "fractional": [0.2, 0.2, 0.2]}
GROWING_POINTS = [G_ATOM0, G_IMAGE, G_ATOM1]


def _job(fn: str, *args: object) -> dict:
    return {"fn": fn, "args": list(args)}


def _positions(points: list[dict], frames: list[dict], t: float) -> list[float]:
    (result,) = run([_job("motionPositionsForTest", points, frames, t)])
    assert "ok" in result, result
    return result["ok"]


def _assert_positions(actual: list[float], expected: list[list[float]]) -> None:
    flat = [x for point in expected for x in point]
    assert len(actual) == len(flat), f"{actual} != {flat}"
    for k, (a, e) in enumerate(zip(actual, flat, strict=True)):
        assert abs(a - e) <= TOLERANCE, f"coordinate {k}: {a} != {e} (all: {actual})"


# ---------------------------------------------------------------------------
# Play head and shares (pure numbers)
# ---------------------------------------------------------------------------


def test_playhead_splits_time_into_frame_and_share() -> None:
    cases = [
        (0.0, 3, {"k": 0, "alpha": 0.0}),
        (1.25, 3, {"k": 1, "alpha": 0.25}),
        (2.0, 3, {"k": 2, "alpha": 0.0}),  # the last frame rests with alpha 0
        (5.0, 3, {"k": 2, "alpha": 0.0}),  # past the end clamps
        (-1.0, 3, {"k": 0, "alpha": 0.0}),  # before the start clamps
        (0.5, 1, {"k": 0, "alpha": 0.0}),  # one frame: always frame 0
    ]
    results = run([_job("playhead", t, n) for t, n, _ in cases])
    for (t, n, expected), result in zip(cases, results, strict=True):
        assert result == {"ok": expected}, f"playhead({t}, {n})"


def test_shares_are_fractions_of_the_run() -> None:
    results = run(
        [
            _job("shareOf", 1.0, 3),
            _job("shareOf", 5.0, 3),
            _job("shareOf", 0.3, 1),
            _job("timeAtShare", 0.5, 3),
            _job("timeAtShare", 1.7, 3),
            _job("timeAtShare", 0.9, 1),
        ]
    )
    assert [r["ok"] for r in results] == [0.5, 1.0, 0.0, 1.0, 2.0, 0.0]


def test_share_round_trip() -> None:
    (share,) = run([_job("shareOf", 0.7, 5)])
    (back,) = run([_job("timeAtShare", share["ok"], 5)])
    assert abs(back["ok"] - 0.7) <= TOLERANCE


# ---------------------------------------------------------------------------
# Point positions (Å): hand-worked
# ---------------------------------------------------------------------------


def test_frame_zero_is_the_compiled_position() -> None:
    # Fractional times 2 Å: P0 (0.9, 0.5, 0.5) -> (1.8, 1, 1); the image (1.9, ...) -> (3.8, 1, 1); atom 1 -> (0.4, ..).
    _assert_positions(
        _positions(CROSSING_POINTS, CROSSING, 0.0),
        [[1.8, 1.0, 1.0], [3.8, 1.0, 1.0], [0.4, 0.4, 0.4]],
    )


def test_atom_crossing_a_face_moves_continuously() -> None:
    # Frame 1 and frame 2 have the atom past the face (x > 1): its Cartesian x goes 1.8 -> 2.2 -> 2.6, not back to 0.2.
    _assert_positions(
        _positions(CROSSING_POINTS, CROSSING, 1.0),
        [[2.2, 1.0, 1.0], [4.2, 1.0, 1.0], [0.4, 0.4, 0.4]],
    )
    _assert_positions(
        _positions(CROSSING_POINTS, CROSSING, 2.0),
        [[2.6, 1.0, 1.0], [4.6, 1.0, 1.0], [0.4, 0.4, 0.4]],
    )
    # Sampled every tenth of a frame, each step is a tenth of the 0.4 Å per frame the atom moves, so no jump appears.
    samples = [_positions(CROSSING_POINTS[:1], CROSSING, i / 10) for i in range(21)]
    steps = [abs(b[0] - a[0]) for a, b in zip(samples, samples[1:], strict=False)]
    assert max(steps) <= 0.04 + TOLERANCE, steps


def test_half_a_frame_lerps_fractional_coordinates() -> None:
    # Halfway from frame 0 to frame 1: atom 0 at x = 1.0 frac (2.0 Å); its image at 2.0 frac (4.0 Å).
    _assert_positions(
        _positions(CROSSING_POINTS, CROSSING, 0.5),
        [[2.0, 1.0, 1.0], [4.0, 1.0, 1.0], [0.4, 0.4, 0.4]],
    )


def test_image_point_follows_its_atom() -> None:
    # The image is one cell length (2 Å) from its atom at every time.
    for t in (0.0, 0.3, 1.0, 1.7, 2.0):
        positions = _positions(CROSSING_POINTS, CROSSING, t)
        assert abs((positions[3] - positions[0]) - 2.0) <= TOLERANCE, t
        assert abs(positions[4] - positions[1]) <= TOLERANCE, t
        assert abs(positions[5] - positions[2]) <= TOLERANCE, t


def test_time_past_the_end_and_before_the_start_clamp() -> None:
    last = _positions(CROSSING_POINTS, CROSSING, 2.0)
    assert _positions(CROSSING_POINTS, CROSSING, 5.0) == last
    assert _positions(CROSSING_POINTS, CROSSING, -1.0) == _positions(CROSSING_POINTS, CROSSING, 0.0)


def test_growing_cell_moves_points_with_it() -> None:
    # Atom 1 keeps fractional 0.2, so its x is 0.2 * a(t): 0.4, 0.5, 0.6 Å. The image (1.5) is 1.5 * a(t).
    _assert_positions(
        _positions(GROWING_POINTS, GROWING, 0.0),
        [[1.0, 1.0, 1.0], [3.0, 1.0, 1.0], [0.4, 0.4, 0.4]],
    )
    _assert_positions(
        _positions(GROWING_POINTS, GROWING, 1.0),
        [[1.25, 1.0, 1.0], [3.75, 1.0, 1.0], [0.5, 0.4, 0.4]],
    )
    # Half way: a = 2.25 Å (lerped lattice), so the image is 3.375 Å and atom 1 is 0.45 Å.
    _assert_positions(
        _positions(GROWING_POINTS, GROWING, 0.5),
        [[1.125, 1.0, 1.0], [3.375, 1.0, 1.0], [0.45, 0.4, 0.4]],
    )
    _assert_positions(
        _positions(GROWING_POINTS, GROWING, 2.0),
        [[1.5, 1.0, 1.0], [4.5, 1.0, 1.0], [0.6, 0.4, 0.4]],
    )


def test_cell_and_fraction_change_together_lerp_the_fraction_then_multiply() -> None:
    # Frame 0: a = 2 Å, atom 0 at x = 0.5. Frame 1: a = 3 Å, atom 0 at x = 1.0. Halfway: the fraction is 0.75 and the
    # lerped a is 2.5 Å, so x = 0.75 * 2.5 = 1.875 Å. This pins the choice (docs/plans/motion.md §6): the fraction and
    # the lattice are lerped separately and then multiplied, not the two Cartesian positions lerped.
    frames = [
        {"lattice": IDENTITY_A2, "fractional": [0.5, 0.5, 0.5]},
        {"lattice": [[3.0, 0.0, 0.0], [0.0, 2.0, 0.0], [0.0, 0.0, 2.0]], "fractional": [1.0, 0.5, 0.5]},
    ]
    _assert_positions(_positions([{"atom": 0, "fractional": [0.5, 0.5, 0.5]}], frames, 0.5), [[1.875, 1.0, 1.0]])


def test_point_offset_by_a_whole_cell_follows_its_wrapped_atom() -> None:
    # Frame 0 has atom 0 at x = -0.1; the point is its image at 0.9 (one cell further). Frame 1 has the atom at 0.1, so
    # the point must follow it to 1.1: 1.8 Å at frame 0, 2.2 Å at frame 1.
    frames = [
        {"lattice": IDENTITY_A2, "fractional": [-0.1, 0.5, 0.5]},
        {"lattice": IDENTITY_A2, "fractional": [0.1, 0.5, 0.5]},
    ]
    point = [{"atom": 0, "fractional": [0.9, 0.5, 0.5]}]
    _assert_positions(_positions(point, frames, 0.0), [[1.8, 1.0, 1.0]])
    _assert_positions(_positions(point, frames, 1.0), [[2.2, 1.0, 1.0]])


def test_nan_is_an_error_and_infinite_times_clamp() -> None:
    results = run(
        [
            _job("motionPositionsForTest", CROSSING_POINTS, CROSSING, "NaN"),
            _job("timeAtShare", "NaN", 3),
        ]
    )
    assert "error" in results[0] and "NaN" in results[0]["error"], results[0]
    assert "error" in results[1] and "NaN" in results[1]["error"], results[1]
    assert _positions(CROSSING_POINTS, CROSSING, "Infinity") == _positions(CROSSING_POINTS, CROSSING, 2.0)
    assert _positions(CROSSING_POINTS, CROSSING, "-Infinity") == _positions(CROSSING_POINTS, CROSSING, 0.0)
    assert run([_job("playhead", "Infinity", 3)])[0]["ok"] == {"k": 2, "alpha": 0.0}
    assert run([_job("shareOf", "Infinity", 3)])[0]["ok"] == 1.0


def test_one_frame_run_shows_frame_zero_at_any_time() -> None:
    expected = [[1.8, 1.0, 1.0], [3.8, 1.0, 1.0], [0.4, 0.4, 0.4]]
    for t in (0.0, 0.5, 9.0):
        _assert_positions(_positions(CROSSING_POINTS, CROSSING[:1], t), expected)


def test_a_batch_past_the_head_leaves_the_drawn_sample_unchanged() -> None:
    # Paused on frame 3 (of 4 held) and then 7 more frames arrive: the head still draws frame 3, so the meshes need no
    # rewrite. Paused between frames 3 and 4 (3.5), the frame after arrives and the drawn sample changes.
    results = run(
        [
            _job("playhead", 3.0, 4),
            _job("playhead", 3.0, 11),
            _job("playhead", 3.5, 4),
            _job("playhead", 3.5, 11),
        ]
    )
    assert results[0] == results[1] == {"ok": {"k": 3, "alpha": 0.0}}
    assert results[2] != results[3]
