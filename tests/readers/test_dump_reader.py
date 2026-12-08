"""The LAMMPS dump text rules (src/gemmy/readers/scan/dump.py, lammps_dump.py; R4 in docs/plans/reader-contract.md):
an indented ITEM line is a header, a row must have one field per ATOMS column (a row cut at the file's end is cut, any
other is an error), a frame with fewer rows than it declares is cut, and a cut frame with a frame after it is an
error. The UNITS and TIME blocks before a TIMESTEP belong to the frame that follows them. Synthetic texts; the
reader-contract cases (test_reader_contract.py) hold the values."""

from __future__ import annotations

import pytest

from gemmy.readers.lammps_dump import first_dump_frame


def first_dump_frame_text(text: str, name: str):
    """The bytes of `text`, read as the scanner reads a file."""
    return first_dump_frame(text.encode("utf-8"), name)


# The blocks LAMMPS writes before some frames' TIMESTEP block.
LEAD = "ITEM: UNITS\nmetal\nITEM: TIME\n0.5\n"


def _xs(*xs: str) -> tuple[str, ...]:
    """ATOMS rows (id, type 1, and the scaled coordinates x, y and z all equal to x) for the given x values."""
    return tuple(f"{atom} 1 {x} {x} {x}" for atom, x in enumerate(xs, start=1))


ROWS = _xs("0.25", "0.75")


def _timestep(step: int, rows: tuple[str, ...] = ROWS, declared: int | None = None) -> str:
    """One frame's blocks: TIMESTEP, NUMBER OF ATOMS, BOX BOUNDS and ATOMS with the rows; NUMBER OF ATOMS declares
    `declared` atoms, the number of rows by default."""
    count = len(rows) if declared is None else declared
    return (
        f"ITEM: TIMESTEP\n{step}\nITEM: NUMBER OF ATOMS\n{count}\nITEM: BOX BOUNDS pp pp pp\n"
        "0.0 4.0\n0.0 4.0\n0.0 4.0\nITEM: ATOMS id type xs ys zs\n" + "".join(f"{row}\n" for row in rows)
    )


def test_indented_item_headers_are_read_as_headers() -> None:
    # An ITEM line indented by spaces is a header, as the page reads it, so the dump is read.
    text = _timestep(0).replace("ITEM:", "   ITEM:")
    frame = first_dump_frame_text(text, "dump.step")
    assert [row[2] for row in frame.rows] == ["0.25", "0.75"]


def test_a_row_with_an_extra_field_in_a_middle_frame_is_an_error() -> None:
    text = _timestep(0, ("1 1 0.25 0.25 0.25 9", "2 1 0.75 0.75 0.75")) + _timestep(1)
    with pytest.raises(ValueError, match="frame 1 has a row with 6 fields, but its ITEM: ATOMS names 5 columns"):
        first_dump_frame_text(text, "dump.step")


def test_a_last_row_with_an_extra_field_is_the_r_a_error_too() -> None:
    # S1: a row with more fields than the ATOMS columns is always the R-a error, the last row included.
    text = _timestep(0) + _timestep(1, ("1 1 0.25 0.25 0.25", "2 1 0.75 0.75 0.75 9"))
    with pytest.raises(ValueError, match="frame 2 has a row with 6 fields, but its ITEM: ATOMS names 5 columns"):
        first_dump_frame_text(text, "dump.step")


def test_a_wide_last_row_followed_only_by_blank_lines_is_the_r_a_error() -> None:
    # S1: the width error does not depend on blank lines after the row.
    text = _timestep(0) + _timestep(1, ("1 1 0.25 0.25 0.25", "2 1 0.75 0.75 0.75 9")) + "\n\n"
    with pytest.raises(ValueError, match="frame 2 has a row with 6 fields"):
        first_dump_frame_text(text, "dump.step")


def test_a_short_row_in_a_middle_frame_cuts_it_and_is_an_error() -> None:
    # Frame 1 declares two atoms and its second row has too few fields: the frame is cut, and it is not the last one.
    text = _timestep(0, ROWS[:1] + ("2 1 3.0 2.0",)) + _timestep(1)
    with pytest.raises(ValueError, match="frame 1 is cut short, but only the last frame may be"):
        first_dump_frame_text(text, "dump.step")


def test_a_short_row_that_is_not_the_frame_last_is_an_error_even_in_the_last_frame() -> None:
    # Frame 2's second row is short and the third row follows it, so it is no cut row: an error naming frame 2.
    text = _timestep(0) + _timestep(1, ("1 1 0.1 0.1 0.1", "2 1 0.2 0.2", "3 1 0.3 0.3 0.3"), declared=3)
    with pytest.raises(ValueError, match="frame 2 has a row with 4 fields, but its ITEM: ATOMS names 5 columns"):
        first_dump_frame_text(text, "dump.step")


def test_a_wide_last_row_of_a_middle_frame_is_the_r_a_error() -> None:
    text = _timestep(0, ("1 1 0.25 0.25 0.25", "2 1 0.75 0.75 0.75 9")) + _timestep(1)
    with pytest.raises(ValueError, match="frame 1 has a row with 6 fields, but its ITEM: ATOMS names 5 columns"):
        first_dump_frame_text(text, "dump.step")


def test_a_cut_middle_frame_is_an_error_naming_it() -> None:
    # Frame 2 declares two atoms and has one, then frame 3 follows: frame 2 is cut in the middle of the file.
    text = _timestep(0) + _timestep(1, _xs("0.25"), declared=2) + _timestep(2)
    with pytest.raises(ValueError, match="frame 2 is cut short, but only the last frame may be"):
        first_dump_frame_text(text, "dump.step")


def test_more_rows_than_the_declared_count_is_an_error() -> None:
    text = _timestep(0, ROWS + ("3 1 0.5 0.5 0.5",), declared=2)
    with pytest.raises(ValueError, match="frame 1 has more atom rows than its ITEM: NUMBER OF ATOMS declares"):
        first_dump_frame_text(text, "dump.step")


def test_a_dump_with_no_timestep_has_no_complete_frame() -> None:
    # A text whose blocks start at NUMBER OF ATOMS has no frame to read: an error naming the file, not a crash.
    text = "ITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n0.0 4.0\n0.0 4.0\n0.0 4.0\n"
    with pytest.raises(ValueError, match="dump.step: no complete frame"):
        first_dump_frame_text(text, "dump.step")


def test_units_and_time_belong_to_the_frame_they_precede() -> None:
    frame = first_dump_frame_text(LEAD + _timestep(0) + _timestep(1), "dump.step")
    assert frame.header[:5] == ("ITEM: UNITS", "metal", "ITEM: TIME", "0.5", "ITEM: TIMESTEP")
    assert frame.header[5] == "0"


def test_a_cut_last_frame_leaves_its_leading_blocks_out_of_the_frame_before() -> None:
    frame = first_dump_frame_text(_timestep(0) + LEAD + _timestep(1, _xs("0.25"), declared=2), "dump.step")
    assert frame.header[0] == "ITEM: TIMESTEP" and frame.header[1] == "0"
    assert "ITEM: UNITS" not in frame.header


def test_a_timestep_block_with_no_number_is_an_error_in_a_middle_frame() -> None:
    text = (
        "ITEM: TIMESTEP\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\n"
        + ("ITEM: ATOMS id type xs ys zs\n" + "".join(f"{row}\n" for row in ROWS))
        + _timestep(1)
    )
    with pytest.raises(ValueError, match="frame 1 has an ITEM: TIMESTEP block with no number"):
        first_dump_frame_text(text, "dump.step")


def test_a_timestep_block_with_a_word_for_its_number_is_an_error_in_the_last_frame() -> None:
    text = _timestep(0) + _timestep(1).replace("ITEM: TIMESTEP\n1\n", "ITEM: TIMESTEP\nsoon\n")
    with pytest.raises(ValueError, match="frame 2 has an ITEM: TIMESTEP block with no number"):
        first_dump_frame_text(text, "dump.step")


def test_a_timestep_line_the_text_ends_on_is_a_cut_frame() -> None:
    frame = first_dump_frame_text(_timestep(0) + "ITEM: TIMESTEP\n\n", "dump.step")
    assert frame.header[1] == "0"


def test_mixed_line_endings_read_as_lf_does() -> None:
    # LF, CRLF and a lone CR in turn (R5): the frame is the one the LF text reads.
    lf = _timestep(0) + _timestep(1)
    endings = ("\n", "\r\n", "\r")
    mixed = "".join(line + endings[at % 3] for at, line in enumerate(lf.split("\n")[:-1]))
    frame, expected = first_dump_frame_text(mixed, "dump.step"), first_dump_frame_text(lf, "dump.step")
    assert (frame.header, frame.rows) == (expected.header, expected.rows)


def test_rows_stay_in_file_order_and_ids_stay_text() -> None:
    # R0, R16: nothing is sorted, and an id is the text the file writes ("007" is not "7").
    frame = first_dump_frame_text(
        _timestep(0, ("b 1 0.25 0.25 0.25", "007 1 0.5 0.5 0.5", "7 1 0.75 0.75 0.75")), "d.dump"
    )
    assert frame.ids() == ["b", "007", "7"]
    assert "\n1 1 0.25" in frame.neutralized_element_column()


def test_an_id_twice_in_a_frame_is_an_error_naming_it() -> None:
    with pytest.raises(ValueError, match="d.dump: the id 2 appears twice"):
        first_dump_frame_text(_timestep(0, ("2 1 0.25 0.25 0.25", "2 1 0.5 0.5 0.5")), "d.dump")
