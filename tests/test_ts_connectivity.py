"""The TypeScript bond intervals (web/src/compile/connectivity.ts): hysteresis and debounce on hand-worked candidate
pairs. Each group runs its jobs in one node process (tests/ts_bundle.py)."""

from __future__ import annotations

import pytest

from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

R_ON = 2.0  # the form distance of the pair (0, 1)
NEAR = 0.99 * R_ON  # below r_on: forms the bond
BAND = 1.03 * R_ON  # between r_on and r_on * 1.05: keeps its state
FAR = 2.5  # above r_on * 1.05: breaks the bond
FORM = {"0,1": R_ON}
KEY = "0-1:0,0,0"
DEFAULTS = {"hysteresis": 0.05, "debounce": 3}


def _frame(distance: float | None) -> dict:
    """One frame with the candidate pair (0, 1) at this distance, or no candidate when the distance is None."""
    if distance is None:
        return {"i": [], "j": [], "shift": [], "distance": []}
    return {"i": [0], "j": [1], "shift": [0, 0, 0], "distance": [distance]}


def _intervals(distances: list[float | None], *, hysteresis: float, debounce: int) -> list[tuple[int, int]]:
    """The intervals of the pair (0, 1) over frames with these distances, as (start, end) tuples."""
    frames = [_frame(d) for d in distances]
    options = {"hysteresis": hysteresis, "debounce": debounce}
    (result,) = run([{"fn": "bondIntervalsForTest", "args": [frames, FORM, options]}])
    assert "ok" in result, result
    return [(span["start"], span["end"]) for span in result["ok"].get(KEY, [])]


def test_hysteresis_keeps_a_bond_oscillating_in_the_band_as_one_interval() -> None:
    # Near and in-band frames alternate; the bond forms on frame 0 and stays through the band.
    distances = [NEAR, BAND] * 5
    assert _intervals(distances, hysteresis=0.05, debounce=0) == [(0, 10)]
    assert _intervals(distances, **DEFAULTS) == [(0, 10)]


def test_without_hysteresis_the_same_oscillation_flickers() -> None:
    # With h = 0 the break distance is r_on itself, so every in-band frame is far. Debounce is 0 here: with the default
    # debounce the one-frame gaps are filled and the flicker disappears, which is not what this test isolates.
    distances = [NEAR, BAND] * 5
    assert _intervals(distances, hysteresis=0.0, debounce=0) == [(0, 1), (2, 3), (4, 5), (6, 7), (8, 9)]


def test_one_frame_break_is_filled_by_debounce() -> None:
    distances = [NEAR] * 3 + [FAR] + [NEAR] * 3
    assert _intervals(distances, hysteresis=0.05, debounce=3) == [(0, 7)]
    assert _intervals(distances, hysteresis=0.05, debounce=0) == [(0, 3), (4, 7)]


def test_one_frame_bond_is_dropped_by_debounce() -> None:
    distances = [FAR] * 3 + [NEAR] + [FAR] * 3
    assert _intervals(distances, hysteresis=0.05, debounce=3) == []
    assert _intervals(distances, hysteresis=0.05, debounce=0) == [(3, 4)]


def test_short_runs_at_the_first_and_last_frame_are_kept() -> None:
    assert _intervals([NEAR] + [FAR] * 4, hysteresis=0.05, debounce=3) == [(0, 1)]
    assert _intervals([FAR] * 4 + [NEAR], hysteresis=0.05, debounce=3) == [(4, 5)]


def test_fill_runs_before_drop() -> None:
    # Raw runs [1, 3) and [4, 10), split by a one-frame break at frame 3. Filling the break first gives one run [1, 10),
    # which survives. Dropping first would remove the short [1, 3) and leave [4, 10).
    distances = [FAR] + [NEAR] * 2 + [FAR] + [NEAR] * 6
    assert _intervals(distances, hysteresis=0.05, debounce=3) == [(1, 10)]


def test_a_missing_pair_counts_as_far() -> None:
    distances = [NEAR, NEAR, None, NEAR, NEAR]
    assert _intervals(distances, hysteresis=0.05, debounce=0) == [(0, 2), (3, 5)]
    # The one-frame absence is a gap, so debounce fills it.
    assert _intervals(distances, hysteresis=0.05, debounce=3) == [(0, 5)]


def test_the_first_frame_forms_only_when_near() -> None:
    assert _intervals([BAND, BAND, BAND], hysteresis=0.05, debounce=0) == []
    assert _intervals([NEAR], hysteresis=0.05, debounce=0) == [(0, 1)]


def test_both_orders_of_a_pair_are_one_bond() -> None:
    frames = [
        {"i": [0], "j": [1], "shift": [1, 0, 0], "distance": [NEAR]},
        {"i": [1], "j": [0], "shift": [-1, 0, 0], "distance": [NEAR]},
        # Both orders in one frame: the bond counts once.
        {"i": [0, 1], "j": [1, 0], "shift": [1, 0, 0, -1, 0, 0], "distance": [NEAR, NEAR]},
    ]
    (result,) = run([{"fn": "bondIntervalsForTest", "args": [frames, FORM, DEFAULTS]}])
    assert "ok" in result, result
    assert result["ok"] == {"0-1:1,0,0": [{"start": 0, "end": 3}]}


def test_different_shifts_are_different_bonds() -> None:
    frames = [{"i": [0, 0], "j": [1, 1], "shift": [0, 0, 0, 1, 0, 0], "distance": [NEAR, NEAR]}]
    (result,) = run([{"fn": "bondIntervalsForTest", "args": [frames, FORM, DEFAULTS]}])
    assert "ok" in result, result
    assert result["ok"] == {"0-1:0,0,0": [{"start": 0, "end": 1}], "0-1:1,0,0": [{"start": 0, "end": 1}]}


def test_a_pair_no_rule_joins_is_ignored() -> None:
    frames = [{"i": [0], "j": [1], "shift": [0, 0, 0], "distance": [NEAR]}] * 5
    (result,) = run([{"fn": "bondIntervalsForTest", "args": [frames, {}, DEFAULTS]}])
    assert "ok" in result, result
    assert result["ok"] == {}


def test_debounce_zero_leaves_the_raw_states() -> None:
    assert _intervals([FAR, FAR, NEAR, FAR, FAR], hysteresis=0.05, debounce=0) == [(2, 3)]


def test_a_gap_of_exactly_debounce_frames_is_not_filled() -> None:
    # The gap [4, 7) is 3 frames, not shorter than 3, so the two runs of 3 stay apart.
    distances = [FAR] + [NEAR] * 3 + [FAR] * 3 + [NEAR] * 3 + [FAR]
    assert _intervals(distances, hysteresis=0.05, debounce=3) == [(1, 4), (7, 10)]


def test_a_run_of_exactly_debounce_frames_is_kept() -> None:
    distances = [FAR] + [NEAR] * 3 + [FAR]
    assert _intervals(distances, hysteresis=0.05, debounce=3) == [(1, 4)]


def test_a_pair_absent_while_in_the_band_ends_its_bond() -> None:
    # Frame 2 has no candidate, so the bond ends there; frame 3 is in the band, and a bond that is not alive stays dead.
    distances = [NEAR, BAND, None, BAND]
    assert _intervals(distances, hysteresis=0.05, debounce=0) == [(0, 2)]


def test_leading_and_trailing_gaps_are_left_alone() -> None:
    # The gaps before and after the run are not between two runs, so neither is filled. The run of 3 is kept.
    distances = [FAR, FAR, NEAR, NEAR, NEAR, FAR, FAR]
    assert _intervals(distances, hysteresis=0.05, debounce=3) == [(2, 5)]


def test_a_pair_first_seen_in_the_band_stays_dead() -> None:
    assert _intervals([FAR, BAND, BAND, BAND], hysteresis=0.05, debounce=0) == []


def test_a_run_touching_both_the_first_and_last_frame_is_kept() -> None:
    assert _intervals([NEAR], hysteresis=0.05, debounce=3) == [(0, 1)]
    assert _intervals([NEAR] * 2, hysteresis=0.05, debounce=5) == [(0, 2)]
