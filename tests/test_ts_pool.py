"""The parse pool's coordinator (web/src/motion/pool-read.ts, motion.md §11.9) against the stream's read, on every text
the suite has: the stream's cases (test_ts_worker_loop.py) and each file under tests/fixtures. Each text is read whole
by readTrajectory, and by the pool at four batch sizes (one frame, a few, the whole file), with the parses answered in
order and scrambled (later batches first). The structure, frames and note must be equal, and a read error must be the
same message. A text with no frame index is the pool's "none", and the reference must fail there too."""

from __future__ import annotations

from pathlib import Path

import pytest

from trajectory_text import (
    DUMP_BOX,
    DUMP_OPTIONS,
    DUMP_SHUFFLED,
    EXTXYZ_CROSSING,
    EXTXYZ_OPTIONS,
    LATTICE_4A,
    extxyz_cartesian,
    extxyz_fractional,
)
from ts_bundle import available, run

CUT_LAST_EXTXYZ = (
    EXTXYZ_CROSSING + f'2\nLattice={LATTICE_4A} Properties=species:S:1:pos:R:3 pbc="T T T"\nFe 0.4 2.0 2.0\n'
)
ELEMENT_CHANGE_EXTXYZ = (
    extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0), ("O", 2.0, 2.0, 2.0)])
    + extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 0.2, 2.0, 2.0), ("O", 2.0, 2.0, 2.0)])
    + extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 0.4, 2.0, 2.0), ("N", 2.0, 2.0, 2.0)])
)
CUT_LAST_DUMP = (
    DUMP_SHUFFLED + f"ITEM: TIMESTEP\n400\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n{DUMP_BOX}\n"
)
CUT_IN_MIDDLE_DUMP = DUMP_SHUFFLED.replace(
    "ITEM: TIMESTEP\n200",
    "ITEM: TIMESTEP\n200\nITEM: NUMBER OF ATOMS\n3\nITEM: BOX BOUNDS pp pp pp\n"
    + DUMP_BOX
    + "\nITEM: ATOMS id type xs ys zs\n1 1 0.1 0.5 0.5\nITEM: TIMESTEP\n201",
    1,
)

STREAM_CASES = [
    ("extxyz crossing", EXTXYZ_CROSSING, EXTXYZ_OPTIONS),
    ("extxyz crossing crlf", EXTXYZ_CROSSING.replace("\n", "\r\n"), EXTXYZ_OPTIONS),
    ("extxyz cut last", CUT_LAST_EXTXYZ, EXTXYZ_OPTIONS),
    ("extxyz element change", ELEMENT_CHANGE_EXTXYZ, EXTXYZ_OPTIONS),
    ("dump shuffled", DUMP_SHUFFLED, DUMP_OPTIONS),
    ("dump shuffled crlf", DUMP_SHUFFLED.replace("\n", "\r\n"), DUMP_OPTIONS),
    ("dump cut last", CUT_LAST_DUMP, DUMP_OPTIONS),
    ("dump cut in middle", CUT_IN_MIDDLE_DUMP, DUMP_OPTIONS),
]

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

FIXTURES = Path(__file__).resolve().parent / "fixtures"
# Files that are not trajectory texts, or are binary.
SKIPPED_SUFFIXES = {".json", ".toml", ".md", ".py", ".gz", ".png", ".jpg", ".pdf", ".zip", ".npz", ".h5"}
BATCH_BYTES = [1, 40, 300, 1 << 40]
# Fixture texts where the pool and the reference read differ on this base (the reference keeps the first XDATCAR
# header; the pool takes the latest, which U-A5 names). The rule is met on reader-fix5-ts; the case is excluded here.
POOL_DIVERGES_ON_BASE = {"U-A5-R-g-xdatcar-latest-header"}
CUBE10 = [[10.0, 0.0, 0.0], [0.0, 10.0, 0.0], [0.0, 0.0, 10.0]]


def _fixture_cases() -> list[tuple[str, str, dict]]:
    cases = []
    for path in sorted(FIXTURES.rglob("*")):
        if not path.is_file() or path.suffix.lower() in SKIPPED_SUFFIXES:
            continue
        if path.parent.name in POOL_DIVERGES_ON_BASE:
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        cases.append((f"fixture {path.relative_to(FIXTURES)}", text, {"fileName": path.name}))
    return cases


def same_read(actual: dict, expected: dict) -> bool:
    """The pool's read and the stream's are the same read: the structure and the note exactly, the frames' cells and
    timesteps exactly, and their fractional coordinates to single precision (the page keeps Float32 copies, so the
    pool's frames are those; the reference is Float64)."""
    if actual["structure"] != expected["structure"] or actual["note"] != expected["note"]:
        return False
    if len(actual["frames"]) != len(expected["frames"]):
        return False
    for got, want in zip(actual["frames"], expected["frames"], strict=True):
        if got["lattice"] != want["lattice"] or got["timestep"] != want["timestep"]:
            return False
        if len(got["fractional"]) != len(want["fractional"]):
            return False
        if any(abs(a - b) > 1e-6 for a, b in zip(got["fractional"], want["fractional"], strict=True)):
            return False
    return True


def test_pool_read_gives_the_readtrajectory_result_for_every_text() -> None:
    cases = [(name, text, options) for name, text, options in STREAM_CASES] + _fixture_cases()
    jobs: list[dict] = []
    keys: list[tuple[str, int, bool]] = []
    for name, text, options in cases:
        jobs.append({"fn": "readTrajectoryPlain", "args": [text, options]})
        keys.append((name, 0, False))
        for batch in BATCH_BYTES:
            for scrambled in (False, True):
                jobs.append({"fn": "poolReadOfText", "args": [text, options, batch, scrambled]})
                keys.append((name, batch, scrambled))
    results = run(jobs)
    reference: dict[str, dict] = {}
    checked = 0
    for (name, batch, scrambled), result in zip(keys, results, strict=True):
        if batch == 0:
            reference[name] = result
            continue
        ref = reference[name]
        where = f"{name} (batch {batch} bytes, scrambled {scrambled})"
        if "ok" in result and "none" in result["ok"]:
            assert "error" in ref, f"{where}: the pool has no index, but the reference read {ref!r}"
            continue
        if "error" in ref:
            assert result == {"error": ref["error"], "type": result.get("type")}, where
            assert result.get("error") == ref["error"], where
            checked += 1
            continue
        assert "ok" in result, f"{where}: {result}"
        assert same_read(result["ok"], ref["ok"]), where
        checked += 1
    # Every text is either a read or an error the pool repeats; a silent run of nothing is a failure.
    assert checked > 100


def _extxyz_frames(frames: int, atoms: int = 4) -> str:
    """A synthetic extended XYZ trajectory: `frames` frames of `atoms` atoms in a cubic cell, the atoms drifting."""
    lines: list[str] = []
    for frame in range(frames):
        lines.append(str(atoms))
        lines.append('Lattice="5 0 0 0 5 0 0 0 5" Properties=species:S:1:pos:R:3')
        for atom in range(atoms):
            x = (atom * 1.1 + frame * 0.37) % 5.0
            lines.append(f"C {x:.4f} {(atom * 0.9) % 5:.4f} {(frame * 0.21 + atom) % 5:.4f}")
    return "\n".join(lines) + "\n"


SYNTHETIC = _extxyz_frames(30)
OPTIONS = {"fileName": "synthetic.xyz"}


def _ok(result: dict):
    """A job's value: run() wraps each one as {"ok": value}."""
    assert "ok" in result, result
    return result["ok"]


def test_pool_redispatches_a_worker_that_stops_mid_run() -> None:
    """A worker that stops after its second request (no reply): its held requests go again to the others, and the
    read is the stream's. Few workers start, and no more than the lanes."""
    results = run(
        [
            {"fn": "readTrajectoryPlain", "args": [SYNTHETIC, OPTIONS]},
            {"fn": "poolReadWithWorkers", "args": [SYNTHETIC, OPTIONS, 100, 3, 2]},
        ]
    )
    reference, pooled = (_ok(result) for result in results)
    assert same_read(pooled, reference)
    assert 1 <= pooled["spawned"] <= 3
    assert sum(pooled["given"]) > pooled["spawned"]


def test_pool_starts_workers_as_batches_need_them() -> None:
    """Six lanes, but the file cuts into two batches: at most two workers start."""
    file_bytes = len(SYNTHETIC.encode())
    batch = file_bytes // 2
    pooled = _ok(run([{"fn": "poolReadWithWorkers", "args": [SYNTHETIC, OPTIONS, batch, 6, 0]}])[0])
    assert pooled["spawned"] <= 2


def test_ready_workers_take_the_next_batches_in_file_order_while_the_rest_wait_to_start() -> None:
    """Five batches, three workers. The first goes to one worker alone. When it answers, the next batches go to it
    and two more, one each, in file order. A worker that answers takes the next batch in the queue, whichever it is."""
    snapshots = _ok(run([{"fn": "poolWhileWorkersAnswer", "args": [3, 5, [0, 2, 1, 3]]}])[0])

    def given(snapshot: dict) -> list[tuple[int, int]]:
        return [(g["worker"], g["batch"]) for g in snapshot["given"]]

    start, first, second, third, fourth = snapshots
    assert given(start) == [(0, 0)] and start["started"] == 1
    assert given(first) == [(0, 0), (0, 1), (1, 2), (2, 3)] and first["resolved"] == [0]
    assert given(second) == [*given(first), (1, 4)] and second["resolved"] == [0, 2]
    assert given(third) == given(second) and third["resolved"] == [0, 2, 1]
    assert third["started"] == fourth["started"] == 3
    assert fourth["resolved"] == [0, 2, 1, 3]


def test_a_pool_read_with_no_pair_rule_gives_no_candidates_and_the_stream_s_empty_bake() -> None:
    # Pairless (no bond or link rule): the pool's parses give every batch empty candidates, the bake is empty, and it
    # equals the stream's (the stream's bake has no pair either). The batches are still given, so the bake runs.
    jobs = [
        {"fn": "bakeOfPoolRead", "args": [text, options, batch, mode, None, True]}
        for batch in BATCH_BYTES
        for mode in ["workers", "fake-workers"]
        for text, options in [(SYNTHETIC, OPTIONS)]
    ]
    results = run(jobs)
    for job, result in zip(jobs, results, strict=True):
        assert "ok" in result, job
        assert result["ok"]["bonds"] == {}, job
        assert result["ok"]["links"] == {}, job
        assert result["ok"]["given"]["pairs"] == 0, job
        assert result["ok"]["given"]["candidates"] > 0, job


# The file is periodic on every axis; the scene disables x. Fe (kind 0) moves 0.5, 0.95, then crosses the x face
# (raw 0.05) and stays there; O (kind 1) stays at 0.10. The crossing is inside a batch, and the coordinator unwraps Fe
# to 1.05, 9.5 Å from O on the scene's nonperiodic x, so there is no bond. A pass 1 that unwraps with the scene's axes
# sees Fe at 0.05, 0.5 Å from O for longer than the debounce, and bakes a bond that is not there.
OVERRIDE_TEXT = "".join(
    extxyz_fractional(CUBE10, [True, True, True], [("Fe", [x, 0.5, 0.5]), ("O", [0.10, 0.5, 0.5])])
    for x in (0.5, 0.95, 0.05, 0.05, 0.05, 0.05, 0.05)
)
OVERRIDE_SCENE_PBC = [False, True, True]
OVERRIDE_OPTIONS = {"fileName": "override.xyz"}


def test_pool_refuses_a_batch_frame_whose_species_change_under_a_type_column() -> None:
    # Audit item 1: frame 2 changes atom 1 from Fe to O with the same id and type. The pool's batch must fail, so the
    # read falls back to the exact read, which names frame 2.
    def typed(species: str) -> str:
        return (
            f'2\nLattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3:id:I:1:type:I:1 pbc="T T T"\n'
            f"{species} 1.0 2.0 2.0 1 1\nO 2.0 2.0 2.0 2 2\n"
        )

    text = typed("Fe") + typed("O") + typed("Fe")
    (result,) = run([{"fn": "poolReadOfText", "args": [text, {"fileName": "traj.xyz"}, 1 << 40, False]}])
    assert "error" in result and "frame 2 differs from frame 1" in result["error"], result


def test_pool_keeps_the_frames_before_a_partial_xdatcar_header() -> None:
    # Audit item 6: two complete variable-cell frames and a partial header at the end (test_ts_xdatcar.py). The pool's
    # read is the stream's: the two frames and the note, at every batch size and order.
    lines = (FIXTURES / "reader-contract" / "R19-xdatcar-variable-cell" / "XDATCAR").read_text().splitlines(True)
    text = "".join(lines[:20]) + "run\n1\n10 0 0\n"
    options = {"fileName": "XDATCAR"}
    (reference,) = run([{"fn": "readTrajectoryPlain", "args": [text, options]}])
    assert "ok" in reference and len(reference["ok"]["frames"]) == 2, reference
    jobs = [
        {"fn": "poolReadOfText", "args": [text, options, batch, scrambled]}
        for batch in BATCH_BYTES
        for scrambled in (False, True)
    ]
    for result in run(jobs):
        assert same_read(result["ok"], reference["ok"]) if "ok" in result else False, result


# Audit A3.1 and A4.1: far atoms left out. The middle atom (file index 1) is dropped, so the page keeps atoms 0 and 2 as
# kinds 0 and 1. Atom 2 is 1.5 A from atom 0, a bond inside the 2.2 A rule; the dropped atom is 2.0 A from atom 0
# across the cell face and must not take part.
KEPT_TEXT = "".join(
    extxyz_cartesian(
        LATTICE_4A, "T T T", [("Fe", 1.0 + 0.01 * k, 2.0, 2.0), ("N", 3.0, 2.0, 2.0), ("O", 2.5, 2.0, 2.0)]
    )
    for k in range(6)
)


@pytest.mark.parametrize("mode", ["bake", "workers", "fake-workers"])
def test_a_read_with_far_atoms_left_out_has_only_the_kept_atoms_in_every_frame_and_the_bake(mode: str) -> None:
    kept = [0, 2]
    args = [KEPT_TEXT, {"fileName": "kept.xyz"}, 1 << 40, mode, None, False, kept]
    (result,) = run([{"fn": "bakeOfPoolRead", "args": args}])
    assert "ok" in result, result
    read = result["ok"]
    assert read["frameLengths"] == [3 * len(kept)] * 6
    # Fe (kept atom 0, kind 0) and O (kept atom 1, kind 1) are bonded in every frame.
    assert read["bonds"] == {"0-1:0,0,0": [{"start": 0, "end": 6}]}


def test_a_changed_atom_is_named_among_the_kept_atoms_when_far_atoms_are_left_out() -> None:
    # Frame 3 changes the second kept atom (file atom 3) from O to C: the error names atom 2 of the kept atoms, with the
    # elements of the kept atoms, not the dropped N that sits at file atom 2.
    def frame(last: str) -> str:
        return extxyz_cartesian(
            LATTICE_4A, "T T T", [("Fe", 1.0, 2.0, 2.0), ("N", 3.0, 2.0, 2.0), (last, 2.5, 2.0, 2.0)]
        )

    text = frame("O") + frame("O") + frame("C")
    args = [text, {"fileName": "kept.xyz"}, 1 << 40, "bake", None, False, [0, 2]]
    (result,) = run([{"fn": "bakeOfPoolRead", "args": args}])
    assert "frame 3 differs from frame 1 at atom 2: O (O) in frame 1, C (C) in frame 3" in result["error"], result


def test_a_frame_that_loses_an_atom_the_page_dropped_is_refused_by_its_whole_count() -> None:
    # R16: frame 2 drops the file's third atom, one the page leaves out as far. The kept atoms (0 and 1) are the same in
    # both frames, but the file went from three atoms to two, and R16 says so.
    first = extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 1.0, 2.0, 2.0), ("O", 2.5, 2.0, 2.0), ("Ne", 3.5, 2.0, 2.0)])
    second = extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 1.0, 2.0, 2.0), ("O", 2.5, 2.0, 2.0)])
    args = [first + second, {"fileName": "lost.xyz"}, 1 << 40, "bake", None, False, [0, 1]]
    (result,) = run([{"fn": "bakeOfPoolRead", "args": args}])
    assert "frame 2 has 2 atoms, but frame 1 has 3" in result["error"], result
