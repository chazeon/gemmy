"""The head of a trajectory file and its frame starts (web/src/structure/frame-head.ts), and the page's read of a
dropped file (web/src/ui/trajectory-head.ts): the kind of a head, growing the head for a large first frame, the cap's
note, and gzip. The texts are in trajectory_text.py."""

from __future__ import annotations

import base64
import gzip
from typing import Any

import pytest

from trajectory_text import EXTXYZ_CROSSING, EXTXYZ_OPTIONS, LATTICE_4A, dump_frame, extxyz_cartesian, read_ok
from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")


# ---- the head of a file (ui/trajectory-load.ts decides from it) ----
# The frame starts of a head are the frames the splitters find in it: a count line (extended XYZ) or an
# ITEM: TIMESTEP block (dump). A head is cut anywhere, so its last piece counts only once its line break is in it.
# A cut frame that starts in the head is still a start (the head's last frame), and a first frame cut short with a
# later frame after it is an error.
DUMP_TWO_FRAMES = dump_frame(0, [(1, 1, 0.5, 0.5, 0.5)]) + dump_frame(1, [(1, 1, 0.6, 0.5, 0.5)])
EXTXYZ_ONE_FRAME = extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0)])
POSCAR_TEXT = "stishovite\n1.0\n4.0 0.0 0.0\n0.0 4.0 0.0\n0.0 0.0 4.0\nFe O\n1 1\nDirect\n0.5 0.5 0.5\n0.1 0.1 0.1\n"


def test_the_first_frame_of_a_head_is_frame_one_text() -> None:
    # The text readStructure reads for one frame: its canonical text (scan/README), each line with its one LF.
    first = extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0), ("O", 2.0, 2.0, 2.0)])
    assert _first(EXTXYZ_CROSSING) == first


def test_the_first_frame_of_a_dump_head_keeps_its_header_blocks() -> None:
    text = dump_frame(0, [(1, 1, 0.5, 0.5, 0.5)])
    assert _first(text + dump_frame(1, [(1, 1, 0.6, 0.5, 0.5)]), "traj.dump") == text


def _error_of(fn: str, head: str, name: str) -> str:
    (result,) = run([{"fn": fn, "args": [head, name]}])
    assert "error" in result, result
    return result["error"]


def _first(text: str, name: str = "traj.xyz") -> str:
    """The canonical text of a text's first frame, as the page reads a trajectory's first frame."""
    (result,) = run([{"fn": "firstFrameTextOf", "args": [text, name]}])
    return result["ok"]


# The page's read of a dropped file (ui/trajectory-head.ts): the kind of a head, growing the head for a large first
# frame, the cap's note, and gzip. The gzip bytes are made here and passed as base64.
def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def _text_of(base64_text: str, name: str, head: int | None = None, cap: int | None = None) -> dict[str, Any]:
    (result,) = run([{"fn": "structureTextPlain", "args": [base64_text, name, head, cap]}])
    assert "ok" in result, result
    return result["ok"]


def test_a_large_first_frame_is_found_by_reading_a_longer_head() -> None:
    # The first frame's comment is 3000 bytes. A 1000-byte head cuts it, so the page reads 2000, then 4000 bytes,
    # where the second frame starts. The text is the first frame, and there is no note.
    comment = "x" * 3000
    first = f'1\nLattice="{LATTICE_4A}" {comment}\nFe 3.8 2.0 2.0\n'
    text = first + extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 0.2, 2.0, 2.0)])
    result = _text_of(_b64(text.encode()), "big.xyz", head=1000, cap=10000)
    assert result == {"text": first, "trajectory": True, "note": None}


def test_a_first_frame_past_the_cap_is_read_as_one_frame_with_a_note() -> None:
    comment = "x" * 3000
    text = f'1\nLattice="{LATTICE_4A}" {comment}\nFe 3.8 2.0 2.0\n' + extxyz_cartesian(
        LATTICE_4A, "T T T", [("Fe", 0.2, 2.0, 2.0)]
    )
    result = _text_of(_b64(text.encode()), "big.xyz", head=1000, cap=2000)
    assert result["trajectory"] is False
    assert result["text"] == text, "read whole, as one frame"
    assert result["note"] == "big.xyz was read as one frame: its frames are larger than 0.0019073486328125 MB."


def test_a_small_plain_file_is_its_own_text_and_not_a_trajectory() -> None:
    result = _text_of(_b64(POSCAR_TEXT.encode()), "POSCAR")
    assert result == {"text": POSCAR_TEXT, "trajectory": False, "note": None}


def test_a_gzip_trajectory_gives_its_first_frame() -> None:
    text = EXTXYZ_CROSSING
    result = _text_of(_b64(gzip.compress(text.encode())), "traj.xyz.gz")
    assert result["trajectory"] is True
    assert result["text"] == _first(text)


def test_a_gzip_head_is_a_prefix_of_the_text() -> None:
    text = EXTXYZ_CROSSING
    compressed = gzip.compress(text.encode())
    (result,) = run([{"fn": "headTextPlain", "args": [_b64(compressed), len(text)]}])
    assert "ok" in result, result
    assert text.startswith(result["ok"]) and len(result["ok"]) > 0


# Audit 3 item 5: a truncated gzip file is an error, as the page's gzip read names it (scene/read.ts: "The gzip data
# could not be read"). The cut is 80 per cent of a three-frame file: its head decodes the first frames and then meets
# the cut, which must not open the file as one static frame (docs/plans/motion.md §10.2: a truncated .gz is an error).
def test_a_truncated_gzip_trajectory_is_the_gzip_error_not_a_static_frame() -> None:
    text = EXTXYZ_CROSSING * 3
    compressed = gzip.compress(text.encode())
    cut = compressed[: int(len(compressed) * 0.8)]
    (result,) = run([{"fn": "structureTextPlain", "args": [_b64(cut), "traj.xyz.gz", None, None]}])
    assert "error" in result, result
    assert "The gzip data could not be read" in result["error"], result["error"]


def test_a_gzip_trajectory_whose_first_frame_is_larger_than_the_file_is_a_trajectory() -> None:
    # The first frame's comment is 200 KB of one letter, which gzip shrinks to a few hundred bytes: the file is far
    # smaller than its first frame. The head counts decoded bytes, so the second frame start is found.
    comment = "x" * 200_000
    first = f'1\nLattice="{LATTICE_4A}" {comment}\nFe 3.8 2.0 2.0\n'
    text = first + extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 0.2, 2.0, 2.0)])
    compressed = gzip.compress(text.encode())
    assert len(compressed) < len(first)
    result = _text_of(_b64(compressed), "traj.xyz.gz")
    assert result == {"text": first, "trajectory": True, "note": None}


# Audit item 5: a complete frame, then a count line `1` with no line break after it, at the file's end. The `1` is a cut
# tail (Decided 24): the scanner completes one frame and drops the tail, so the file is one frame, not a trajectory.
EXTXYZ_ONE_THEN_COUNT = extxyz_cartesian(LATTICE_4A, "T T T", [("Fe", 3.8, 2.0, 2.0)]) + "1"


def test_a_complete_frame_then_a_lone_count_at_the_end_is_one_frame_not_a_trajectory() -> None:
    # The unterminated count opens no frame (Decided 24): the file is read whole, as one frame.
    result = _text_of(_b64(EXTXYZ_ONE_THEN_COUNT.encode()), "traj.xyz")
    assert result == {"text": EXTXYZ_ONE_THEN_COUNT, "trajectory": False, "note": None}


def test_a_lone_count_at_the_end_of_a_trajectory_reads_its_complete_frame_and_drops_the_tail() -> None:
    trajectory = read_ok(EXTXYZ_ONE_THEN_COUNT, EXTXYZ_OPTIONS)
    assert len(trajectory["frames"]) == 1
    assert trajectory["note"] is not None and "cut short" in trajectory["note"] and "1 frame kept" in trajectory["note"]


# ---- audit 4, finding 1: the format is decided on whole physical lines (R5) ----

XDATCAR_TWO = (
    "1\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\n"
    "Direct configuration=     1\n0.90 0.50 0.50\n0.50 0.50 0.50\n"
    "Direct configuration=     2\n0.10 0.50 0.50\n0.50 0.50 0.50\n"
)
