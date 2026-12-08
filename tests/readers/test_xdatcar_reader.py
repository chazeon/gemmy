"""The Python side of a VASP XDATCAR (src/gemmy/readers/xdatcar.py, R5 and R19 to R24): the format by its text
and by its name, the last complete frame, and the errors, on synthetic texts. The reader-contract cases
(test_reader_contract.py) hold the frames' values; these hold what the cases do not."""

from __future__ import annotations

from pathlib import Path

import pytest

from gemmy.readers.formats import format_by_name, format_of
from gemmy.readers.scan.sniff import sniff_row
from gemmy.readers.xdatcar import first_frame_as_poscar as _as_poscar

HEADER = "Fe O\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\n"
FRAME_1 = "Direct configuration=     1\n0.9 0.5 0.5\n0.5 0.5 0.5\n"
FRAME_2 = "Cartesian configuration=     2\n0.2 2.0 2.0\n2.0 2.0 2.0\n"
POSCAR = "Fe O\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\nDirect\n0.0 0.0 0.0\n0.5 0.5 0.5\n"


def test_content_names_an_xdatcar_whatever_the_file_is_called(tmp_path: Path) -> None:
    path = tmp_path / "traj.dat"
    path.write_text(HEADER + FRAME_1 + FRAME_2, encoding="utf-8")
    assert format_of(path) == "xdatcar"


def test_a_poscar_is_still_a_poscar(tmp_path: Path) -> None:
    # A POSCAR has a POSCAR layout but no configuration line after its header (R5).
    path = tmp_path / "POSCAR"
    path.write_text(POSCAR, encoding="utf-8")
    assert sniff_row(POSCAR.encode("utf-8")) is None
    assert format_of(path) == "vasp"


def test_the_xdatcar_name_is_its_format_when_the_text_says_nothing() -> None:
    assert format_by_name(Path("XDATCAR.run2.gz")) == "xdatcar"
    assert format_by_name(Path("run.xdatcar")) == "xdatcar"


def test_the_first_complete_frame_is_written_out_as_a_poscar() -> None:
    # Frame 1 is Cartesian: its row is 0.2 Å, and the POSCAR it becomes says Cartesian, so the reader converts it.
    text = HEADER + FRAME_2 + FRAME_1
    assert _as_poscar(text.encode("utf-8"), "XDATCAR") == HEADER + "Cartesian\n0.2 2.0 2.0\n2.0 2.0 2.0\n"


def test_a_byte_order_mark_and_crlf_are_read_as_the_page_reads_them() -> None:
    raw = ("﻿" + HEADER + FRAME_2 + FRAME_1).replace("\n", "\r\n").encode("utf-8")
    assert _as_poscar(raw, "XDATCAR") == HEADER + "Cartesian\n0.2 2.0 2.0\n2.0 2.0 2.0\n"


def test_a_cut_frame_before_another_is_an_error_naming_it() -> None:
    text = HEADER + FRAME_1 + "Cartesian configuration=     2\n0.2 2.0 2.0\n" + FRAME_1
    with pytest.raises(ValueError, match="frame 2 is cut short, but only the last frame may be"):
        _as_poscar(text.encode("utf-8"), "XDATCAR")


def test_a_cut_last_frame_is_dropped() -> None:
    text = HEADER + FRAME_1 + "Cartesian configuration=     2\n0.2 2.0 2.0\n"
    assert _as_poscar(text.encode("utf-8"), "XDATCAR") == HEADER + "Direct\n0.9 0.5 0.5\n0.5 0.5 0.5\n"


def test_a_file_with_no_complete_frame_is_an_error() -> None:
    with pytest.raises(ValueError, match="no complete frame"):
        _as_poscar((HEADER + "Direct configuration=     1\n0.9 0.5 0.5\n").encode("utf-8"), "XDATCAR")


def test_a_final_frame_with_a_short_earlier_row_and_a_whole_last_row_is_an_error_naming_it() -> None:
    # Audit 2 item 8: only the last row decides whether a frame is cut (R22). Frame 2 has its last row, so it is
    # complete, and its short first row is a parser error naming frame 2; the reader must not return frame 1 instead.
    text = HEADER + FRAME_1 + "Direct configuration=     2\n0.05 0.5\n0.5 0.5 0.5\n"
    with pytest.raises(ValueError, match="frame 2"):
        _as_poscar(text.encode("utf-8"), "XDATCAR")


def test_a_blank_title_line_is_the_title_of_a_seven_line_header() -> None:
    # The signature is tried from line 0 first, so the blank title is the header's first line, not a skipped one.
    blank_title = "\n" + HEADER.split("\n", 1)[1]
    text = blank_title + FRAME_2 + FRAME_1
    assert sniff_row(text.encode("utf-8")) == "xdatcar"
    assert _as_poscar(text.encode("utf-8"), "XDATCAR") == blank_title + "Cartesian\n0.2 2.0 2.0\n2.0 2.0 2.0\n"
