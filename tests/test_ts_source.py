"""The new trajectory source (web/src/trajectory/frame-source.ts: TextFrameSource, the scanner's refs and fastatoms'
batch reads) with the coordinator (coordinator.ts) gives the same frames as the old stream (structure/trajectory.ts) on
each trajectory text, however the frames are cut into batches. Run in node through tests/ts_bundle.py."""

from __future__ import annotations

from pathlib import Path

import pytest

from trajectory_text import DUMP_OPTIONS, DUMP_SHUFFLED, EXTXYZ_CROSSING, EXTXYZ_OPTIONS
from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

CASES = Path(__file__).parent / "fixtures" / "reader-contract"
XDATCAR_OPTIONS = {"fileName": "XDATCAR"}


def old_and_new(text: str, options: dict, per_batch: int) -> tuple[dict, dict]:
    old, new = run(
        [
            {"fn": "readTrajectoryPlain", "args": [text, options]},
            {"fn": "sourceTrajectory", "args": [text, options, per_batch]},
        ]
    )
    assert "ok" in old, old
    assert "ok" in new, new
    return old["ok"], new["ok"]


def assert_same_frames(old: dict, new: dict) -> None:
    assert len(new["frames"]) == len(old["frames"])
    for got, want in zip(new["frames"], old["frames"], strict=True):
        assert got["lattice"] == want["lattice"]
        assert got["timestep"] == want["timestep"]
        assert got["fractional"] == pytest.approx(want["fractional"], abs=1e-12)


@pytest.mark.parametrize("per_batch", [1, 2, 64])
@pytest.mark.parametrize(
    ("text", "options"),
    [
        (EXTXYZ_CROSSING, EXTXYZ_OPTIONS),
        (DUMP_SHUFFLED, DUMP_OPTIONS),
    ],
    ids=["extxyz", "dump"],
)
def test_source_frames_equal_the_stream_frames(text: str, options: dict, per_batch: int) -> None:
    old, new = old_and_new(text, options, per_batch)
    assert_same_frames(old, new)
    assert new["count"] == len(old["frames"])


XDATCAR_CASES = [
    "R19-xdatcar-fixed-cell",
    "R19-xdatcar-variable-cell",
    "R20-xdatcar-cartesian",
    "R21-xdatcar-vasp4-comment",
    "R22-xdatcar-cut-last-frame",
]


@pytest.mark.parametrize("folder", XDATCAR_CASES)
@pytest.mark.parametrize("per_batch", [1, 3])
def test_source_xdatcar_frames_equal_the_stream_frames(folder: str, per_batch: int) -> None:
    text = (CASES / folder / "XDATCAR").read_text(encoding="utf-8")
    old, new = old_and_new(text, XDATCAR_OPTIONS, per_batch)
    assert_same_frames(old, new)
