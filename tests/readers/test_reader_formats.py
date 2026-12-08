"""Format detection by content, as the page detects it (src/gemmy/readers/formats.py): an indented ITEM line is a LAMMPS
dump, a count line with a comment line is an extended XYZ without a Lattice, and a POSCAR whose title is a number is
still a POSCAR. The file name decides only when the text does not."""

from __future__ import annotations

from pathlib import Path

from gemmy.readers.formats import format_by_content, format_of

POSCAR_WITH_NUMBER_TITLE = (
    "2\n1.0\n  4.0 0.0 0.0\n  0.0 4.0 0.0\n  0.0 0.0 4.0\nFe O\n1 1\nDirect\n0.0 0.0 0.0\n0.5 0.5 0.5\n"
)


def _format_of_text_file(tmp_path: Path, name: str, text: str) -> str | None:
    path = tmp_path / name
    path.write_text(text, encoding="utf-8")
    return format_of(path)


def test_an_indented_item_line_is_a_lammps_dump(tmp_path: Path) -> None:
    text = "  ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: ATOMS id type xs ys zs\n1 1 0 0 0\n"
    assert _format_of_text_file(tmp_path, "run.txt", text) == "lammps-dump"


def test_any_item_block_first_makes_a_lammps_dump(tmp_path: Path) -> None:
    assert _format_of_text_file(tmp_path, "run.txt", "ITEM: UNITS\nmetal\nITEM: TIMESTEP\n0\n") == "lammps-dump"


def test_a_count_line_and_a_comment_line_are_an_extended_xyz_without_lattice(tmp_path: Path) -> None:
    assert _format_of_text_file(tmp_path, "traj.txt", "2\nsome comment\nFe 0 0 0\nO 1 1 1\n") == "extxyz"


def test_a_poscar_with_a_number_as_its_title_is_still_a_poscar() -> None:
    assert format_by_content(POSCAR_WITH_NUMBER_TITLE.encode(), POSCAR_WITH_NUMBER_TITLE) == "vasp"


def test_a_lone_count_line_is_no_extended_xyz() -> None:
    assert format_by_content(b"2\n", "2\n") is None
