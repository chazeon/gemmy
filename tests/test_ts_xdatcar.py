"""The page's VASP XDATCAR trajectory (the XDATCAR framer, splitter and stream, R19 to R23) on synthetic files.
The fixtures are the reader-contract folders named R19 to R22 (their XDATCAR files). The texts built here are the
variants the fixtures do not hold: CRLF, a byte order mark, chunks, the batch path, and the errors. Each expected value
is worked out by hand beside it. The reader runs in node (tests/ts_bundle.py).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from trajectory_text import read_error, read_ok
from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

CASES = Path(__file__).resolve().parent / "fixtures" / "reader-contract"
OPTIONS = {"fileName": "XDATCAR"}
# The cell of the synthetic files: 4 Å cubes, and Fe at x = 0.9 in frame 1.
HEADER = "Fe O\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\n"
FRAME_1 = "Direct configuration=     1\n0.9 0.5 0.5\n0.5 0.5 0.5\n"
FRAME_2 = "Direct configuration=     2\n0.05 0.5 0.5\n0.5 0.5 0.5\n"
FRAME_3 = "Direct configuration=     3\n0.1 0.5 0.5\n0.5 0.5 0.5\n"
FIXED_THREE = HEADER + FRAME_1 + FRAME_2 + FRAME_3


def _size(text: str) -> int:
    return len(text.encode())


def _x(trajectory: dict[str, Any]) -> list[float]:
    """The x fractional coordinate of each frame's Fe atom."""
    return [frame["fractional"][0] for frame in trajectory["frames"]]


def _fixture(name: str) -> str:
    return (CASES / name / "XDATCAR").read_text(encoding="utf-8")


def _crlf(text: str) -> str:
    return text.replace("\n", "\r\n")


def test_fixed_cell_crossing_frames_unwrap_as_the_fixture_says() -> None:
    # Fe's raw x is 0.90, 0.05, 0.10 (the file wraps it). Unwrapped: 0.90, 0.90 + minimum_image(-0.85) = 1.05, then
    # 1.05 + minimum_image(0.05) = 1.10 (R17). Frame 1 is as read.
    trajectory = read_ok(_fixture("R19-xdatcar-fixed-cell"), OPTIONS)
    assert trajectory["note"] is None
    assert _x(trajectory) == pytest.approx([0.9, 1.05, 1.10], abs=1e-9)
    assert trajectory["structure"]["atoms"][0]["fractional"] == pytest.approx([0.9, 0.5, 0.5], abs=1e-9)
    assert [atom["styleKey"] for atom in trajectory["structure"]["atoms"]] == ["Fe", "O"]


def test_no_frame_has_a_timestep_and_each_keeps_its_cell() -> None:
    # The configuration number is a label, not a time (R23): every frame's timestep is null.
    trajectory = read_ok(_fixture("R19-xdatcar-variable-cell"), OPTIONS)
    assert [frame["timestep"] for frame in trajectory["frames"]] == [None, None, None]
    assert [frame["lattice"][0][0] for frame in trajectory["frames"]] == [4.0, 4.2, 4.4]


def test_variable_cell_unwraps_in_fractions_across_the_cell_change() -> None:
    # The cells are 4.0, 4.2 and 4.4 Å and the raw fractions 0.90, 0.05, 0.10: the steps are taken in fractions, so the
    # unwrapped x is 0.90, 1.05, 1.10, whatever the cell (R17).
    trajectory = read_ok(_fixture("R19-xdatcar-variable-cell"), OPTIONS)
    assert _x(trajectory) == pytest.approx([0.9, 1.05, 1.10], abs=1e-9)


def test_cartesian_rows_are_converted_with_the_frame_cell() -> None:
    # Cartesian x of 3.6, 0.2 and 0.4 Å in a 4 Å cell: fractions 0.90, 0.05, 0.10, unwrapped as above.
    trajectory = read_ok(_fixture("R20-xdatcar-cartesian"), OPTIONS)
    assert _x(trajectory) == pytest.approx([0.9, 1.05, 1.10], abs=1e-9)


def test_cut_last_frame_is_dropped_with_a_note() -> None:
    # Frame 3 has one of its two rows: it is dropped (R22), and the note says two frames were kept.
    trajectory = read_ok(_fixture("R22-xdatcar-cut-last-frame"), OPTIONS)
    assert len(trajectory["frames"]) == 2
    assert (
        trajectory["note"] is not None and "cut short" in trajectory["note"] and "2 frames kept" in trajectory["note"]
    )
    assert _x(trajectory) == pytest.approx([0.9, 1.05], abs=1e-9)


def test_vasp4_comment_species_key_the_atoms_as_a_poscar_does() -> None:
    # The fixture's comment is `Fe_pv O`: its atoms are keyed by the labels (R21), and frame 2's Fe moves 0.0 -> 0.1.
    trajectory = read_ok(_fixture("R21-xdatcar-vasp4-comment"), OPTIONS)
    assert [atom["styleKey"] for atom in trajectory["structure"]["atoms"]] == ["Fe_pv", "O"]
    assert _x(trajectory) == pytest.approx([0.0, 0.1], abs=1e-9)


def test_crlf_and_a_byte_order_mark_read_the_same() -> None:
    text = "﻿" + _fixture("R19-xdatcar-fixed-cell").replace("\n", "\r\n")
    assert _x(read_ok(text, OPTIONS)) == pytest.approx([0.9, 1.05, 1.10], abs=1e-9)


def _long_run(frames: int) -> str:
    """A fixed-cell file of `frames` frames: Fe moves 0.02 a frame and wraps, so its unwrapped x is 0.5 + 0.02 k."""
    body = ""
    for k in range(frames):
        x = round((0.5 + 0.02 * k) % 1.0, 6)
        body += f"Direct configuration={k + 1:>6}\n{x} 0.5 0.5\n0.5 0.5 0.5\n"
    return HEADER + body


def test_more_than_sixty_four_frames_read_in_batches_and_split_them_right() -> None:
    # 70 frames: the batch holds 64 (BATCH_FRAMES), then 6. Each frame's unwrapped x is 0.5 + 0.02 k.
    trajectory = read_ok(_long_run(70), OPTIONS)
    assert len(trajectory["frames"]) == 70
    assert _x(trajectory) == pytest.approx([0.5 + 0.02 * k for k in range(70)], abs=1e-4)


def test_a_cut_frame_before_another_is_an_error_naming_it() -> None:
    # Frame 2 has one row of its two, and frame 3's configuration line comes where a row belongs (R22).
    text = HEADER + FRAME_1 + "Direct configuration=     2\n0.05 0.5 0.5\n" + FRAME_3
    assert "frame 2 is cut short, but only the last frame may be" in read_error(text, OPTIONS)


def test_a_variable_cell_frame_with_a_different_atom_count_names_the_frame() -> None:
    # Frame 2's header counts 2 Fe and 1 O: three atoms, against two in frame 1 (R16).
    later = "Fe O\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n2 1\n" + "Direct configuration=     2\n"
    text = HEADER + FRAME_1 + later + "0.1 0.5 0.5\n0.2 0.5 0.5\n0.5 0.5 0.5\n"
    assert "frame 2 has 3 atoms, but frame 1 has 2" in read_error(text, OPTIONS)


def test_a_file_whose_only_frame_is_cut_has_no_complete_frame() -> None:
    # Its configuration line is there, so the file is an XDATCAR, and its one frame has one of its two rows.
    text = HEADER + "Direct configuration=     1\n0.9 0.5 0.5\n"
    assert "no complete frame" in read_error(text, OPTIONS)


def _two_frames_then_partial_header() -> str:
    lines = _fixture("R19-xdatcar-variable-cell").splitlines(keepends=True)
    # Each variable-cell frame is its 7-line header, its configuration line and two rows: 10 lines.
    return "".join(lines[:20]) + "run\n1\n10 0 0\n"


def test_two_complete_variable_cell_frames_then_a_partial_header_keep_the_two() -> None:
    trajectory = read_ok(_two_frames_then_partial_header(), OPTIONS)
    assert len(trajectory["frames"]) == 2
    assert (
        trajectory["note"] is not None and "cut short" in trajectory["note"] and "2 frames kept" in trajectory["note"]
    )


def _vasp4_frame(comment: str, x: float) -> str:
    return (
        f"{comment}\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\n"
        f"{comment}\n1\nDirect configuration=     1\n{x} 0.5 0.5\n"
    )


def test_a_batch_whose_later_frame_names_another_element_is_refused_at_that_frame() -> None:
    text = _vasp4_frame("Fe", 0.9) + _vasp4_frame("Fe", 0.05) + _vasp4_frame("O", 0.1) + _vasp4_frame("Fe", 0.2)
    assert "frame 3 differs from frame 1 at atom 1: Fe (Fe) in frame 1, O (O) in frame 3" in read_error(text, OPTIONS)


# Each such frame is about 94 bytes, so a 200-byte batch holds frames 2 and 3 together (frame 1 is read first, alone),
# and a 100000-byte batch holds all three. The pool refuses at frame 3 at each size, and the scrambled reply order does
# not change it.
@pytest.mark.parametrize("batch_bytes", [200, 100000])
@pytest.mark.parametrize("scrambled", [False, True])
def test_the_pool_refuses_the_same_batch_at_the_same_frame(batch_bytes: int, scrambled: bool) -> None:
    text = _vasp4_frame("Fe", 0.9) + _vasp4_frame("Fe", 0.05) + _vasp4_frame("O", 0.1) + _vasp4_frame("Fe", 0.2)
    (pooled,) = run([{"fn": "poolReadOfText", "args": [text, OPTIONS, batch_bytes, scrambled, 64]}])
    assert "frame 3 differs from frame 1 at atom 1: Fe (Fe) in frame 1, O (O) in frame 3" in pooled["error"]


def test_a_batch_whose_later_frame_has_another_label_of_the_same_element_is_refused() -> None:
    text = _vasp4_frame("Fe_a", 0.05) + _vasp4_frame("Fe_b", 0.1) + _vasp4_frame("Fe_b", 0.2)
    assert "frame 2 differs from frame 1 at atom 1: Fe (Fe_a) in frame 1, Fe (Fe_b) in frame 2" in read_error(
        text, OPTIONS
    )


def test_a_single_frame_with_a_blank_title_reads_as_its_trajectory_frame_does() -> None:
    # A one-frame file reads as a structure through the same frame text a trajectory gives: its blank title is a line of
    # the header, so the header is 7 lines (VASP 5) and the cell is the 4 Å cube of the header.
    text = "\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\n" + FRAME_1
    (result,) = run([{"fn": "readStructure", "args": [text, OPTIONS]}])
    atoms = result["ok"]["structure"]["atoms"]
    assert [atom["element"] for atom in atoms] == ["Fe", "O"]
    assert atoms[0]["fractional"] == pytest.approx([0.9, 0.5, 0.5])


def test_a_vasp4_blank_title_names_no_species_in_its_error() -> None:
    # A VASP 4 file's title is its species, so a blank one has none: the error says that, and names no placeholder.
    text = "\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\n1 1\n" + FRAME_1
    error = read_error(text, OPTIONS)
    assert "the VASP 4 comment line is blank, so it names no species" in error
    assert "untitled" not in error
