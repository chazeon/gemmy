"""The TypeScript bake (web/src/motion/bake.ts, motion.md §4 and §10.7h): a Baker fed one frame at a time gives the
bonds and the center–ligand links that candidatePairs and bondIntervals give on the whole trajectory; kinds -1 are
never baked; a link counts in either direction of its center. Each group runs its jobs in one node process
(tests/ts_bundle.py)."""

from __future__ import annotations

import random
from typing import Any

import pytest

from trajectory_text import EXTXYZ_CROSSING, EXTXYZ_OPTIONS
from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

CUBE10 = [[10.0, 0.0, 0.0], [0.0, 10.0, 0.0], [0.0, 0.0, 10.0]]
CUBE4 = [[4.0, 0.0, 0.0], [0.0, 4.0, 0.0], [0.0, 0.0, 4.0]]
ALL_PERIODIC = [True, True, True]
DEFAULTS = {"hysteresis": 0.05, "debounce": 3}

# Kind 0 (Fe) and kind 1 (O). A bond between them forms below 2.0 Å; a link with O as center around Fe, below 2.0 Å.
BOND_RULES = {
    "kindOf": [0, 1],
    "kindCount": 2,
    "pbc": ALL_PERIODIC,
    "bondDistance": [0.0, 2.0, 2.0, 0.0],
    "linkDistance": [0.0, 0.0, 0.0, 0.0],
    "skin": 0.6,
    **DEFAULTS,
}
LINK_RULES = {**BOND_RULES, "bondDistance": [0.0, 0.0, 0.0, 0.0], "linkDistance": [0.0, 0.0, 2.0, 0.0]}


def _pair_frames(distances: list[float]) -> list[dict]:
    """Fe (atom 0) at x = 0.1 and O (atom 1) on the same row, at distance d along x, in a 10 Å cube, one frame per d."""
    return [{"lattice": CUBE10, "fractional": [0.1, 0.5, 0.5, 0.1 + d / 10.0, 0.5, 0.5]} for d in distances]


def _bake(frames: list[dict], rules: dict[str, Any]) -> dict[str, Any]:
    (result,) = run([{"fn": "bakeStreamForTest", "args": [frames, rules]}])
    assert "ok" in result, result
    return result["ok"]


def _retune(frames: list[dict], rules: dict[str, Any], options: dict[str, Any]) -> dict[str, Any]:
    """The baker over the frames with `rules`, then a retune with `options` over the same candidates."""
    (result,) = run([{"fn": "bakeRetuneForTest", "args": [frames, rules, options]}])
    assert "ok" in result, result
    return result["ok"]


def _reference(frames: list[dict], rules: dict[str, Any]) -> dict[str, Any]:
    (result,) = run([{"fn": "bakeReferenceForTest", "args": [frames, rules]}])
    assert "ok" in result, result
    return result["ok"]


def _walk(seed: int, *, atoms: int = 6, frames: int = 40, step: float = 0.03) -> list[dict]:
    """A random walk of atoms in a 4 Å cube, unwrapped (each step a Gaussian of step cells per axis)."""
    rng = random.Random(seed)
    position = [rng.uniform(0.0, 1.0) for _ in range(3 * atoms)]
    out = []
    for _ in range(frames):
        out.append({"lattice": CUBE4, "fractional": list(position)})
        position = [x + rng.gauss(0.0, step) for x in position]
    return out


def test_a_bond_that_breaks_mid_run_gives_its_run() -> None:
    # The pair is 1.9 Å for five frames, then 3.0 Å: beyond the candidate cutoff (2.0 * 1.05), so absent from frame 5.
    baked = _bake(_pair_frames([1.9] * 5 + [3.0] * 5), BOND_RULES)
    assert baked["bonds"] == {"0-1:0,0,0": [{"start": 0, "end": 5}]}
    assert baked["links"] == {}


def test_a_bond_that_forms_mid_run_gives_its_run() -> None:
    baked = _bake(_pair_frames([3.0] * 3 + [1.9] * 4), BOND_RULES)
    assert baked["bonds"] == {"0-1:0,0,0": [{"start": 3, "end": 7}]}


def test_atoms_without_a_kind_are_never_baked() -> None:
    # Atom 2 (kind -1) sits 0.9 Å from the O and 1.0 Å from the Fe: both would form a bond if it had a kind.
    frames = [{"lattice": CUBE10, "fractional": [0.1, 0.5, 0.5, 0.29, 0.5, 0.5, 0.2, 0.5, 0.5]}] * 4
    rules = {**BOND_RULES, "kindOf": [0, 1, -1]}
    baked = _bake(frames, rules)
    assert baked["bonds"] == {"0-1:0,0,0": [{"start": 0, "end": 4}]}
    assert baked["links"] == {}


def test_a_link_bakes_from_either_direction_of_its_center() -> None:
    # Only the O (kind 1) names Fe (kind 0) as a ligand, so the rule's entry is in the O's row. The pair is baked as a
    # link because the bake takes the larger of the two directions; it is no bond, since no bond rule names it.
    baked = _bake(_pair_frames([1.9] * 3), LINK_RULES)
    assert baked["bonds"] == {}
    assert baked["links"] == {"0-1:0,0,0": [{"start": 0, "end": 3}]}


@pytest.mark.parametrize("skin", [0.6, 0.0])
@pytest.mark.parametrize("pbc", [ALL_PERIODIC, [True, True, False]])
def test_the_streamed_bake_equals_the_whole_run_reference(skin: float, pbc: list[bool]) -> None:
    # Six atoms: kinds Fe, O, Fe, O, no kind, Fe. Each frame is filled with NaN after it is pushed, so a baker that
    # kept a frame's buffer would differ from the reference.
    frames = _walk(seed=7)
    rules = {
        **BOND_RULES,
        "kindOf": [0, 1, 0, 1, -1, 0],
        "pbc": pbc,
        "bondDistance": [0.0, 2.2, 2.2, 0.0],
        "linkDistance": [0.0, 0.0, 2.4, 0.0],
        "skin": skin,
    }
    streamed = _bake(frames, rules)
    reference = _reference(frames, rules)
    assert streamed["bonds"] == reference["bonds"]
    assert streamed["links"] == reference["links"]
    assert streamed["bonds"], "the walk should form some bonds, or the comparison proves little"
    assert streamed["milliseconds"] >= 0


def test_the_streamed_bake_beyond_half_a_cell_equals_the_reference() -> None:
    # The bond cutoff (2.6 Å) is more than half the 4 Å cell, so bonds form through images. Atom 4 has no kind.
    frames = _walk(seed=11)
    rules = {
        **BOND_RULES,
        "kindOf": [0, 1, 0, 1, -1, 0],
        "bondDistance": [0.0, 2.6, 2.6, 0.0],
        "linkDistance": [0.0, 0.0, 2.6, 0.0],
    }
    streamed = _bake(frames, rules)
    reference = _reference(frames, rules)
    assert streamed["bonds"] == reference["bonds"]
    assert streamed["links"] == reference["links"]
    assert streamed["bonds"], "the walk should form some bonds, or the comparison proves little"


@pytest.mark.parametrize("batch", [1, 7, 64])
def test_the_batched_search_on_fastatoms_equals_the_reference(batch: int) -> None:
    # The real search: fastatoms' neighborListBatch with each kind pair's cutoff and the rules' skin, the frames pushed
    # in batches of `batch`. The bonds and links are those of the brute-force whole-run reference.
    frames = _walk(seed=7)
    rules = {
        **BOND_RULES,
        "kindOf": [0, 1, 0, 1, -1, 0],
        "bondDistance": [0.0, 2.2, 2.2, 0.0],
        "linkDistance": [0.0, 0.0, 2.4, 0.0],
        "skin": 0.6,
    }
    (result,) = run([{"fn": "bakeRealForTest", "args": [frames, rules, batch]}])
    assert "ok" in result, result
    real = result["ok"]
    reference = _reference(frames, rules)
    assert real["bonds"] == reference["bonds"]
    assert real["links"] == reference["links"]
    assert real["bonds"], "the walk should form some bonds, or the comparison proves little"


def _walk_in(seed: int, atoms: int, frames: int, lattice_at: Any, step: float = 0.03) -> list[dict]:
    """A random walk of fractional coordinates, with the lattice of each frame given by lattice_at(frame index)."""
    rng = random.Random(seed)
    position = [rng.uniform(0.0, 1.0) for _ in range(3 * atoms)]
    out = []
    for f in range(frames):
        out.append({"lattice": lattice_at(f), "fractional": list(position)})
        position = [x + rng.gauss(0.0, step) for x in position]
    return out


@pytest.mark.parametrize("batch", [1, 7, 64])
def test_the_batched_search_finds_self_images_on_a_small_cell(batch: int) -> None:
    # Kind 0 names itself as a bond partner at 2.2 Å in a 2 Å cube, so each Fe is bonded to its own images (2 Å along an
    # axis). The batched search must find those self pairs, with a skin.
    two_cube = [[2.0, 0.0, 0.0], [0.0, 2.0, 0.0], [0.0, 0.0, 2.0]]
    frames = _walk_in(seed=3, atoms=3, frames=40, lattice_at=lambda f: two_cube)
    rules = {
        **BOND_RULES,
        "kindOf": [0, 0, 1],
        "bondDistance": [2.2, 2.2, 2.2, 0.0],
        "linkDistance": [0.0, 0.0, 0.0, 0.0],
        "skin": 0.6,
    }
    (result,) = run([{"fn": "bakeRealForTest", "args": [frames, rules, batch]}])
    assert "ok" in result, result
    reference = _reference(frames, rules)
    assert result["ok"]["bonds"] == reference["bonds"]
    assert result["ok"]["links"] == reference["links"]
    assert any(key.startswith("0-0:") for key in reference["bonds"]), (
        "no self image was bonded, so the test proves little"
    )


@pytest.mark.parametrize("batch", [1, 7, 64])
def test_the_batched_search_follows_a_growing_and_shearing_cell(batch: int) -> None:
    # The lattice grows 2% a frame along x and shears in y, so the Cartesian positions and the cell change together. The
    # batch's skin must still give the reference's bonds, whatever the batch size.
    def lattice_at(f: int) -> list[list[float]]:
        return [[4.0 * (1 + 0.02 * f), 0.0, 0.0], [0.1 * f, 4.0, 0.0], [0.0, 0.0, 4.0]]

    frames = _walk_in(seed=5, atoms=6, frames=40, lattice_at=lattice_at)
    rules = {
        **BOND_RULES,
        "kindOf": [0, 1, 0, 1, -1, 0],
        "bondDistance": [0.0, 2.2, 2.2, 0.0],
        "linkDistance": [0.0, 0.0, 2.4, 0.0],
        "skin": 0.6,
    }
    (result,) = run([{"fn": "bakeRealForTest", "args": [frames, rules, batch]}])
    assert "ok" in result, result
    reference = _reference(frames, rules)
    assert result["ok"]["bonds"] == reference["bonds"]
    assert result["ok"]["links"] == reference["links"]
    assert reference["bonds"], "the walk should form some bonds, or the comparison proves little"


def _posted_bake(text: str, chunk_bytes: int, rules: dict[str, Any]) -> list[dict[str, Any]]:
    (result,) = run([{"fn": "postedBakeBatches", "args": [text, EXTXYZ_OPTIONS, chunk_bytes, rules]}])
    assert "ok" in result, result
    return result["ok"]


def test_the_frames_are_posted_and_the_read_returns_before_a_slow_bake_is_posted() -> None:
    # The bake's sink takes 20 ms to post its bake. The read's batches and "done" go to the page, and the read returns,
    # before that: the motion worker does not wait for the bake worker.
    (result,) = run([{"fn": "postedSlowBakeBatches", "args": [EXTXYZ_CROSSING, EXTXYZ_OPTIONS, 7]}])
    events = result["ok"]
    returned = events.index("returned")
    assert events.index("sink finish") < returned < events.index("bake") == len(events) - 1, events
    assert events.index("done") < returned, events
    assert any(event.startswith("frames") for event in events[:returned]), events


def test_a_bake_worker_that_fails_before_it_is_ready_gives_the_inline_bake() -> None:
    # The fake worker never starts: the requests the nested bake kept are replayed into an inline bake, so the bake
    # is the one the inline path gives, and it arrives after the read's done.
    rules = {**BOND_RULES, "bondDistance": [0.0, 2.5, 2.5, 0.0], "pbc": ALL_PERIODIC, "skin": 0.0}
    (result,) = run(
        [{"fn": "nestedBakeFallbackForTest", "args": [EXTXYZ_CROSSING, EXTXYZ_OPTIONS, 7, rules, "never-starts"]}]
    )
    events = result["ok"]["events"]
    inline = _posted_bake(EXTXYZ_CROSSING, 7, rules)
    assert events[-1]["event"] == "bake", events[-3:]
    assert events[-1]["bonds"] == inline[-1]["bonds"]
    assert [event["event"] for event in events[-2:]] == ["done", "bake"], events[-3:]


def test_a_bake_worker_that_stops_after_it_is_ready_reports_why_and_the_read_goes_on() -> None:
    rules = {**BOND_RULES, "bondDistance": [0.0, 2.5, 2.5, 0.0], "pbc": ALL_PERIODIC, "skin": 0.0}
    (result,) = run(
        [{"fn": "nestedBakeFallbackForTest", "args": [EXTXYZ_CROSSING, EXTXYZ_OPTIONS, 7, rules, "stops-after-ready"]}]
    )
    events = result["ok"]["events"]
    assert [event["event"] for event in events[-2:]] == ["done", "bake-failed"], events[-3:]
    message = events[-1]["message"]
    assert message.startswith("the bake failed: the bake worker stopped"), message
    assert "undefined" not in message


def test_a_retune_with_a_smaller_debounce_matches_a_fresh_bake() -> None:
    # A one-frame break (frame 4) between two runs: debounce 3 fills the gap, so one run; debounce 0 keeps two runs.
    frames = _pair_frames([1.9] * 4 + [3.0] + [1.9] * 4 + [3.0] * 3)
    fresh = _bake(frames, {**BOND_RULES, "debounce": 0})
    assert fresh["bonds"] == {"0-1:0,0,0": [{"start": 0, "end": 4}, {"start": 5, "end": 9}]}
    retuned = _retune(frames, BOND_RULES, {"hysteresis": 0.05, "debounce": 0})
    assert retuned["bonds"] == fresh["bonds"]
    assert retuned["links"] == fresh["links"]


@pytest.mark.parametrize("hysteresis", [0.15, 0.2])
def test_a_retune_with_a_larger_hysteresis_matches_a_fresh_bake(hysteresis: float) -> None:
    # The pair is 2.2 Å for three frames: beyond the break distance at hysteresis 0.05 (2.1), within it from 0.15 (2.3).
    frames = _pair_frames([1.9] * 2 + [2.2] * 3 + [3.0] * 2)
    fresh = _bake(frames, {**BOND_RULES, "hysteresis": hysteresis})
    assert fresh["bonds"] == {"0-1:0,0,0": [{"start": 0, "end": 5}]}
    assert _bake(frames, BOND_RULES)["bonds"] == {"0-1:0,0,0": [{"start": 0, "end": 2}]}
    retuned = _retune(frames, BOND_RULES, {"hysteresis": hysteresis, "debounce": 3})
    assert retuned["bonds"] == fresh["bonds"]
    assert retuned["links"] == fresh["links"]


@pytest.mark.parametrize(
    ("changes", "same"),
    [
        ({}, True),
        ({"hysteresis": 0.2, "debounce": 0}, True),
        ({"skin": 0.0}, False),
        ({"kindOf": [1, 0]}, False),
        ({"bondDistance": [0.0, 2.1, 2.1, 0.0]}, False),
        ({"linkDistance": [0.0, 0.0, 2.1, 0.0]}, False),
        ({"pbc": [True, True, False]}, False),
    ],
)
def test_same_except_tuning_ignores_only_hysteresis_and_debounce(changes: dict[str, Any], same: bool) -> None:
    (result,) = run([{"fn": "sameExceptTuningForTest", "args": [BOND_RULES, {**BOND_RULES, **changes}]}])
    assert result == {"ok": same}


def test_a_bond_at_exactly_its_break_distance_stays_one_run() -> None:
    # Form 1 Å, hysteresis 20%, debounce off: the bond breaks only above 1.2 Å (connectivity.ts), so a pair at exactly
    # 1.2 Å is still bonded. Pass 1 must keep that equality case, or pass 2 sees the pair as absent. The real search
    # (fastatoms) is the one that drops it, so the test runs it.
    rules = {
        **BOND_RULES,
        "bondDistance": [0.0, 1.0, 1.0, 0.0],
        "hysteresis": 0.2,
        "debounce": 0,
    }
    frames = [{"lattice": CUBE10, "fractional": [0.0, 0.5, 0.5, d / 10.0, 0.5, 0.5]} for d in (0.9, 1.2, 0.9)]
    (result,) = run([{"fn": "bakeRealForTest", "args": [frames, rules, 3]}])
    assert "ok" in result, result
    assert result["ok"]["bonds"] == {"0-1:0,0,0": [{"start": 0, "end": 3}]}


def test_a_bake_with_no_pair_rule_finds_no_pairs_and_does_not_fail() -> None:
    # Audit 2 item 5: an atoms-only scene bakes with zero form distances (its atom runs are the point). Two atoms at 1 Å
    # apart, which a bond rule would join, are not paired by such a bake.
    frames = _pair_frames([1.0, 1.0, 1.0, 1.0])
    no_pairs = {**BOND_RULES, "bondDistance": [0.0] * 4, "linkDistance": [0.0] * 4}
    out = _bake(frames, no_pairs)
    assert out["bonds"] == {}
    assert out["links"] == {}


def test_pass_one_with_no_kind_pair_runs_no_search_and_gives_no_pairs() -> None:
    # An atoms-only bake (its atom runs are the point) names no kind pair: pass 1 runs no search, so it wraps and
    # converts nothing, and gives every frame an empty candidate list. The search in the entry throws if it is called.
    frames = _pair_frames([1.0, 1.0, 1.0])
    (result,) = run([{"fn": "noPairPassForTest", "args": [frames, [True, True, True]]}])
    assert result["ok"] == {"frames": 3, "pairs": 0, "arrays": 12, "buffers": 12}


def test_a_read_that_ends_without_pair_rules_drops_the_bake_it_was_given() -> None:
    # Rules turned off during the read make the worker's bake obsolete: the read's end clears it (audit 6, item 5).
    session = {
        "fileName": "dump.lammpstrj",
        "read": {
            "atomCount": None,
            "base": [],
            "frames": [],
            "progress": 1,
            "consumed": None,
            "indexed": None,
            "done": True,
        },
        "bake": {
            "rules": None,
            "bakedRules": {"hysteresis": 0.05},
            "arrived": False,
            "owed": 1,
            "pairs": None,
            "pairsVersion": 0,
        },
    }
    [result] = run([{"fn": "readEndedBakeState", "args": [session]}])
    assert result["ok"] == {"bakedRules": None, "owed": 0, "pairs": True}
