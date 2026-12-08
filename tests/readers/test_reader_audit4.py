"""The Python readers on the Codex audit 4 findings (codex-motion-4.txt) and the decided rules R-a to R-f
(audit4-rules.md). Each finding's tests are named for the rule. Synthetic texts only; both trajectory formats are read
with the scanners directly, so the tests need neither ASE nor the fastatoms binding."""

from __future__ import annotations

from pathlib import Path

import pytest

from gemmy.readers.extxyz import first_frame
from gemmy.readers.formats import format_of
from gemmy.readers.lammps_dump import first_dump_frame
from gemmy.readers.scan.classify import dump_header
from gemmy.readers.xdatcar import first_frame_as_poscar

LATTICE = 'Lattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3 pbc="T T T"'
XDATCAR_HEAD = "Fe O\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\n"
XDATCAR_FRAME_1 = "Direct configuration=     1\n0.9 0.5 0.5\n0.5 0.5 0.5\n"


def first_frame_text(text: str, name: str):
    """The extended XYZ reader's frame of the text (the scanner reads bytes)."""
    return first_frame(text.encode("utf-8"), name)


def last_poscar_text(text: str, name: str):
    """The XDATCAR reader's POSCAR text of the text."""
    return first_frame_as_poscar(text.encode("utf-8"), name)


def first_dump_frame_text(text: str, name: str):
    """The dump reader's last frame of the text."""
    return first_dump_frame(text.encode("utf-8"), name)


def _extxyz_frame(*rows: str) -> str:
    return f"{len(rows)}\n{LATTICE}\n" + "".join(f"{row}\n" for row in rows)


# R-b (audit 4 finding 2): the frame after a cut frame is never read. Frame 2 is cut short (it declares two atoms and
# supplies one, and frame 3's count line ends it), and frame 3 has a short row before its last row. The error is the
# cut one of frame 2, the first error in the text.
def test_extxyz_stops_at_a_cut_frame_before_a_later_framing_error() -> None:
    text = _extxyz_frame("Fe 0.8 2.0 2.0") + f"2\n{LATTICE}\nFe 1.2 2.0 2.0\n" + f"2\n{LATTICE}\nFe 1\nFe 0 0 0\n"
    with pytest.raises(ValueError, match="frame 2 is cut short, but only the last frame may be"):
        first_frame_text(text, "traj.xyz")


# R-b: the same for XDATCAR. Frame 1 has two rows of three and is cut after one; frame 2 has a short row before a whole
# one, which is an error of its own, but the cut of frame 1 comes first.
def test_xdatcar_stops_at_a_cut_frame_before_a_later_row_error() -> None:
    text = (
        XDATCAR_HEAD
        + "Direct configuration=     1\n0.9 0.5 0.5\n"
        + "Direct configuration=     2\n0.05 0.5\n0.5 0.5 0.5\n"
    )
    with pytest.raises(ValueError, match="frame 1 is cut short, but only the last frame may be"):
        last_poscar_text(text, "XDATCAR")


# R-a (audit 4 finding 3): only a frame's last row may be short. Frame 2 declares three rows and has a short row
# before a whole one, so it is cut short (two rows of three). The short row is an error naming frame 2, not a cut.
def test_xdatcar_short_row_before_another_row_is_an_error_in_a_cut_frame() -> None:
    head = XDATCAR_HEAD.replace("1 1\n", "1 2\n")
    frame_1 = "Direct configuration=     1\n0.9 0.5 0.5\n0.5 0.5 0.5\n0.1 0.1 0.1\n"
    text = head + frame_1 + "Direct configuration=     2\n0.05 0.5\n0.5 0.5 0.5\n"
    with pytest.raises(ValueError, match="frame 2 has a row with 2 fields, but"):
        last_poscar_text(text, "XDATCAR")


# R-a, as the audit's extxyz inputs: a short row before another row is an error naming the frame, both before a
# complete frame and as the last frame's own short row. The page's reader gives the same errors.
def test_extxyz_short_row_before_another_row_is_an_error_naming_its_frame() -> None:
    text = f"2\n{LATTICE}\nFe 1\nFe 0 0 0\n" + _extxyz_frame("O 2.0 2.0 2.0")
    with pytest.raises(ValueError, match="frame 1 has a row with 2 fields, but"):
        first_frame_text(text, "traj.xyz")


def test_extxyz_short_row_before_a_last_row_of_the_last_frame_is_an_error() -> None:
    text = _extxyz_frame("Fe 0.8 2.0 2.0") + f"2\n{LATTICE}\nFe 1\nFe 2\n"
    with pytest.raises(ValueError, match="frame 2 has a row with 2 fields, but"):
        first_frame_text(text, "traj.xyz")


VASP5_HEADER = "Fe O\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\n"
ONE_ATOM_HEAD = "Fe\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe\n1\n"


# R-c (audit 4 finding 4): the next header is found by its own signature, not by counting the current header's lines.
# Frame 2 declares two atoms and has none, so it is cut short; frame 3's header is not read as frame 2's rows.
def test_xdatcar_a_frame_with_no_rows_before_the_next_header_is_cut_short() -> None:
    text = (
        VASP5_HEADER
        + "Direct configuration=     1\n0.9 0.5 0.5\n0.5 0.5 0.5\n"
        + VASP5_HEADER
        + "Direct configuration=     2\n"
        + VASP5_HEADER
        + "Direct configuration=     3\n0.1 0.1 0.1\n0.2 0.2 0.2\n"
    )
    with pytest.raises(ValueError, match="frame 2 is cut short, but only the last frame may be"):
        last_poscar_text(text, "XDATCAR")


# R-c: a blank title line is kept as the title of its header, so the POSCAR it becomes has the blank title.
def test_xdatcar_a_blank_second_title_does_not_disturb_frame_1() -> None:
    # The blank title opens frame 2's header, after frame 1's rows: frame 1 is read, and the title is no row of it.
    blank_title = "\n" + VASP5_HEADER.split("\n", 1)[1]
    text = VASP5_HEADER + "Direct configuration=     1\n0.9 0.5 0.5\n0.5 0.5 0.5\n" + blank_title
    text += "Direct configuration=     2\n0.2 0.2 0.2\n0.3 0.3 0.3\n"
    assert last_poscar_text(text, "XDATCAR") == VASP5_HEADER + "Direct\n0.9 0.5 0.5\n0.5 0.5 0.5\n"


# R-c: a fixed-cell frame has one row per atom. Surplus coordinate rows after a one-atom frame are an error, not a
# surplus that is ignored. Two of them: a single line at the end of the file may be the start of a cut header, which is
# a cut tail (README, Decided 26).
def test_xdatcar_surplus_fixed_cell_rows_are_an_error() -> None:
    text = ONE_ATOM_HEAD + "Direct configuration=     1\n0.9 0.5 0.5\n0.5 0.5 0.5\n0.5 0.5 0.5\n"
    with pytest.raises(ValueError, match="frame 1 has more atom rows than its counts line gives"):
        last_poscar_text(text, "XDATCAR")


# R-c, as the audit's blank-line case: blank lines before a fixed-cell configuration are not rows and make no boundary.
def test_xdatcar_blank_lines_before_a_fixed_cell_configuration_are_not_rows() -> None:
    text = (
        ONE_ATOM_HEAD
        + "Direct configuration=     1\n0.9 0.5 0.5\n"
        + "\n" * 6
        + "Direct configuration=     2\n0.2 0.2 0.2\n"
    )
    assert last_poscar_text(text, "XDATCAR") == ONE_ATOM_HEAD + "Direct\n0.9 0.5 0.5\n"


DUMP_BOX = "ITEM: BOX BOUNDS pp pp pp\n0.0 4.0\n0.0 4.0\n0.0 4.0\n"


def _dump_frame(step: int, rows: tuple[str, ...] = ("1 1 0.25 0.25 0.25", "2 1 0.75 0.75 0.75")) -> str:
    """One whole dump frame: TIMESTEP, NUMBER OF ATOMS (the row count), the box and ATOMS with the rows."""
    return (
        f"ITEM: TIMESTEP\n{step}\nITEM: NUMBER OF ATOMS\n{len(rows)}\n{DUMP_BOX}"
        "ITEM: ATOMS id type xs ys zs\n" + "".join(f"{row}\n" for row in rows)
    )


# R-b in the dump scanner: the cut frame 2 is an error before frame 3, which has no number, is read.
def test_dump_stops_at_a_cut_frame_before_a_later_timestep_error() -> None:
    frame_2 = (
        "ITEM: TIMESTEP\n1\nITEM: NUMBER OF ATOMS\n2\n" + DUMP_BOX + "ITEM: ATOMS id type xs ys zs\n1 1 0.25 0.25\n"
    )
    frame_3 = (
        "ITEM: TIMESTEP\nITEM: NUMBER OF ATOMS\n1\n" + DUMP_BOX + "ITEM: ATOMS id type xs ys zs\n1 1 0.5 0.5 0.5\n"
    )
    with pytest.raises(ValueError, match="frame 2 is cut short, but only the last frame may be"):
        first_dump_frame_text(_dump_frame(0) + frame_2 + frame_3, "traj.dump")


# R-d: a TIME block after a frame's ATOMS block opens a frame of its own, so a short-row frame followed by a TIME block
# is a cut middle frame (the audit's dump case).
def test_dump_a_time_block_after_a_short_row_frame_opens_a_frame_of_its_own() -> None:
    short = "ITEM: TIMESTEP\n1\nITEM: NUMBER OF ATOMS\n2\n" + DUMP_BOX + "ITEM: ATOMS id type xs ys zs\n1 1 0.25 0.25\n"
    text = _dump_frame(0) + short + "ITEM: TIME\n2\n"
    with pytest.raises(ValueError, match="frame 2 is cut short, but only the last frame may be"):
        first_dump_frame_text(text, "traj.dump")


# R-d: a TIMESTEP block followed by another ITEM block has no number: an error naming the frame (the audit's case).
def test_dump_timestep_followed_by_an_item_block_is_an_error_naming_its_frame() -> None:
    text = "ITEM: TIMESTEP\nITEM: TIMESTEP\n2\n" + DUMP_BOX + "ITEM: ATOMS id type xs ys zs\n1 1 0.25 0.25 0.25\n"
    with pytest.raises(ValueError, match="frame 1 has an ITEM: TIMESTEP block with no number"):
        first_dump_frame_text(text, "traj.dump")


# R-d: BOX BOUNDS needs exactly three lines. Two lines followed by another block is an error naming the frame.
def test_dump_a_two_line_box_followed_by_another_block_is_an_error_naming_its_frame() -> None:
    frame_1 = "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0.0 4.0\n0.0 4.0\n"
    text = frame_1 + "ITEM: ATOMS id type xs ys zs\n1 1 0.25 0.25 0.25\n" + _dump_frame(1)
    with pytest.raises(ValueError, match="frame 1 has a BOX BOUNDS block with 2 lines, but it needs 3"):
        first_dump_frame_text(text, "traj.dump")


# R-d: row widths are checked whether or not the frame has a box. A short row before another row in a frame with no box
# is an error naming the frame, not a cut middle frame.
def test_dump_a_short_row_is_an_error_in_a_frame_with_no_box() -> None:
    frame_1 = (
        "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n3\nITEM: ATOMS id type xs ys zs\n"
        "1 1 0.25 0.25 0.25\n2 1 0.75 0.75\n3 1 0.5 0.5 0.5\n"
    )
    with pytest.raises(ValueError, match="frame 1 has a row with 4 fields"):
        first_dump_frame_text(frame_1 + _dump_frame(1), "traj.dump")


# R-d, as the audit's zero-count case: NUMBER OF ATOMS 0 with an empty ATOMS block is a complete frame with no atoms.
def test_dump_a_zero_count_frame_with_an_empty_atoms_block_is_complete() -> None:
    text = "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n0\n" + DUMP_BOX + "ITEM: ATOMS id type xs ys zs\n"
    assert first_dump_frame_text(text, "traj.dump").rows == ()


# R-f (audit 4 finding 8): a bare integer that fits the frame's columns is a row. Frame 1 declares two one-column rows,
# and the integers 7 and 8 are both of them, so the text is one frame. That frame has no species column, which the atom
# parse needs, so the read is an error naming the frame.
def test_extxyz_a_bare_integer_inside_declared_rows_is_a_row() -> None:
    text = "2\nProperties=id:I:1\n7\n8\n"
    with pytest.raises(ValueError, match="frame 1's Properties name no species column"):
        first_frame_text(text, "traj.xyz")


# R-e (audit 4 finding 9): the content decides the format from the first non-blank line, wherever it is. A dump after 41
# blank lines, named like a LAMMPS data file, is a dump.
def test_a_dump_after_41_blank_lines_is_read_as_a_dump_whatever_its_name(tmp_path: Path) -> None:
    dump = (
        "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\n" + DUMP_BOX + "ITEM: ATOMS id type xs ys zs\n1 1 0.5 0.5 0.5\n"
    )
    path = tmp_path / "data.test"
    path.write_text("\n" * 41 + dump, encoding="utf-8")
    assert format_of(path) == "lammps-dump"


# R-e: an ITEM name is matched on token boundaries, and tabs separate its words as spaces do.
def test_a_tab_between_the_words_of_an_item_name_is_the_name() -> None:
    assert dump_header("ITEM: BOX BOUNDS\tpp pp pp") == ("BOX BOUNDS", ["pp", "pp", "pp"])
    assert dump_header("ITEM: BOX\tBOUNDS\tpp pp pp") == ("BOX BOUNDS", ["pp", "pp", "pp"])


def test_an_item_name_that_only_starts_like_a_multi_word_name_is_not_that_name() -> None:
    assert dump_header("ITEM: BOX BOUNDSX pp pp pp") == ("BOX", ["BOUNDSX", "pp", "pp", "pp"])


# R-d' (audit 4 amendment): every ITEM: TIMESTEP starts a frame, with the UNITS and TIME blocks just before it. A frame
# that has not reached its ATOMS rows when the next TIMESTEP comes is cut, so here frame 1 is a cut middle frame, and
# frames never merge.
def test_dump_a_frame_without_atoms_is_cut_and_does_not_merge_with_the_next_timestep() -> None:
    frame_1 = "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n2\n" + DUMP_BOX
    with pytest.raises(ValueError, match="frame 1 is cut short, but only the last frame may be"):
        first_dump_frame_text(frame_1 + _dump_frame(1), "traj.dump")


# R-d': the UNITS and TIME blocks before the next TIMESTEP belong to that next frame, not to the cut one before it.
def test_dump_the_units_and_time_before_a_timestep_open_that_frame() -> None:
    frame_1 = "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n2\n" + DUMP_BOX
    text = frame_1 + "ITEM: UNITS\nmetal\nITEM: TIME\n0.5\n" + _dump_frame(1)
    with pytest.raises(ValueError, match="frame 1 is cut short, but only the last frame may be"):
        first_dump_frame_text(text, "traj.dump")
