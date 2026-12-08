"""The Python side of an extended XYZ trajectory (src/gemmy/readers/extxyz.py, R15 and R24): a frame is its count
line, its comment line and exactly that many rows, and a single read gives the last complete frame. Each Python
backend (ASE and fastatoms) is held to the same rules on synthetic texts. The page's rules are the same
(web/src/read/scan/lines.ts)."""

from __future__ import annotations

from pathlib import Path

import pytest

from gemmy.readers.selection import READERS, problem

LATTICE = 'Lattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3 pbc="T T T"'


def _frame(*rows: str) -> str:
    return f"{len(rows)}\n{LATTICE}\n" + "".join(f"{row}\n" for row in rows)


def _backends() -> list:
    params = []
    for name in READERS:
        cause = problem(name)
        marks = [pytest.mark.skip(reason=cause)] if cause is not None else []
        params.append(pytest.param(name, id=name, marks=marks))
    return params


def _read(reader: str, tmp_path: Path, text: str) -> list[str]:
    path = tmp_path / "traj.xyz"
    path.write_text(text, encoding="utf-8")
    return [atom.element for atom in READERS[reader].read(path, {}).atoms]


# Audit 3 item 2 (R15, as amended by R-f'): frame 2 declares ten atoms and supplies one row, then frame 3 is a complete
# frame. A count line with fewer fields than the columns ends frame 2, so it is cut short in the middle of the file: an
# error naming frame 2. It is not a cut tail that rolls the read back to frame 1.
@pytest.mark.parametrize("reader", _backends())
def test_a_cut_middle_frame_is_an_error_naming_it(reader: str, tmp_path: Path) -> None:
    text = _frame("Fe 3.8 2.0 2.0") + f"10\n{LATTICE}\nFe 1.2 2.0 2.0\n" + _frame("O 2.0 2.0 2.0")
    with pytest.raises(ValueError, match="frame 2 is cut short, but only the last frame may be"):
        _read(reader, tmp_path, text)


# A short row before a frame's last row is a parser error naming the frame (R15), wherever the frame is.
@pytest.mark.parametrize("reader", _backends())
def test_a_short_row_before_the_last_row_of_an_earlier_frame_is_an_error(reader: str, tmp_path: Path) -> None:
    text = f"2\n{LATTICE}\nFe 0.8 2.0\nO 2.0 2.0 2.0\n" + _frame("Fe 0.4 2.0 2.0")
    with pytest.raises(ValueError, match="frame 1 has a row with 3 fields, but"):
        _read(reader, tmp_path, text)


@pytest.mark.parametrize("reader", _backends())
def test_a_short_row_before_the_last_row_of_the_last_frame_is_an_error(reader: str, tmp_path: Path) -> None:
    text = _frame("Fe 0.4 2.0 2.0") + f"2\n{LATTICE}\nFe 0.8 2.0\nO 2.0 2.0 2.0\n"
    with pytest.raises(ValueError, match="frame 2 has a row with 3 fields, but"):
        _read(reader, tmp_path, text)


# A last frame cut short at the end of the file is dropped, and the frame before it is read (R15, R24).
@pytest.mark.parametrize("reader", _backends())
def test_a_cut_last_frame_is_dropped_and_the_frame_before_is_read(reader: str, tmp_path: Path) -> None:
    text = _frame("Fe 0.4 2.0 2.0") + f"2\n{LATTICE}\nFe 0.8 2.0 2.0\n"
    assert _read(reader, tmp_path, text) == ["Fe"]


# A row beyond a frame's declared rows is an error naming the frame that should start there, never a row dropped
# silently (the page reads the same text as an error).
@pytest.mark.parametrize("reader", _backends())
def test_a_row_beyond_the_declared_count_is_an_error_not_dropped(reader: str, tmp_path: Path) -> None:
    text = f"1\n{LATTICE}\nFe 0.8 2.0 2.0\nO 2.0 2.0 2.0\n"
    with pytest.raises(ValueError, match="frame 2 should start with an atom count"):
        _read(reader, tmp_path, text)


# A byte order mark is dropped before the frames are read, through each backend.
@pytest.mark.parametrize("reader", _backends())
def test_a_byte_order_mark_is_read_as_the_page_reads_it(reader: str, tmp_path: Path) -> None:
    path = tmp_path / "traj.xyz"
    path.write_bytes(b"\xef\xbb\xbf" + _frame("Fe 0.4 2.0 2.0", "O 2.0 2.0 2.0").encode("utf-8"))
    assert [atom.element for atom in READERS[reader].read(path, {}).atoms] == ["Fe", "O"]


# CRLF line ends are read as line ends, through each backend.
@pytest.mark.parametrize("reader", _backends())
def test_crlf_line_ends_are_read_as_line_ends(reader: str, tmp_path: Path) -> None:
    path = tmp_path / "traj.xyz"
    path.write_bytes(_frame("Fe 0.4 2.0 2.0", "O 2.0 2.0 2.0").replace("\n", "\r\n").encode("utf-8"))
    assert [atom.element for atom in READERS[reader].read(path, {}).atoms] == ["Fe", "O"]
