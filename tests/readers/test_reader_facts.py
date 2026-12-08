"""What a reader reports besides the atoms (phase 4 contract §2 "Made-up box" and §3 "Membership"): the source
origin (R1), whether the reader made the box (R27), and each atom's residue where the file has one. Each Python
backend is held to the same facts on synthetic texts written here. The residue test runs on ASE only: the fastatoms
backend reads no PDB or GRO (format_of names neither), so it has no residues to report."""

from __future__ import annotations

from pathlib import Path

import pytest

from gemmy.readers.selection import READERS, problem
from ts_bundle import available as node_available
from ts_bundle import ts_entry

# A cell that encloses volume, and the same atoms with no cell at all (an extended XYZ without a Lattice).
OPEN_CELL = 'Lattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="F F F"'
NO_CELL = 'Properties=species:S:1:pos:R:3 pbc="F F F"'
ROWS = "2\n{comment}\nFe 1.0 2.0 3.0\nO 2.0 2.5 3.5\n"

# A restricted LAMMPS data file: its box starts at (2, 3, 4), so its absolute atom positions are that much more than the
# positions measured from the box origin.
DATA = """test
2 atoms
1 atom types

2.0 12.0 xlo xhi
3.0 13.0 ylo yhi
4.0 14.0 zlo zhi

Masses

1 55.845

Atoms # atomic

1 1 3.0 4.0 5.0
2 1 4.0 5.0 6.0
"""

# A restricted dump, its box at (2, 3, 4) as well (R1: the origin is the lower bound of each axis).
DUMP = """ITEM: TIMESTEP
0
ITEM: NUMBER OF ATOMS
1
ITEM: BOX BOUNDS pp pp pp
2.0 12.0
3.0 13.0
4.0 14.0
ITEM: ATOMS id type x y z
1 1 3.0 4.0 5.0
"""

PDB = """ATOM      1  N   ALA A   1       0.000   0.000   0.000  1.00  0.00           N
ATOM      2  CA  ALA A   1       1.000   0.000   0.000  1.00  0.00           C
ATOM      3  N   GLY A   2       0.000   1.000   0.000  1.00  0.00           N
CRYST1   10.000   10.000   10.000  90.00  90.00  90.00 P 1           1
END
"""

GRO = """a small molecule
    3
    1SOL     OW    1   1.000   1.000   1.000
    1SOL    HW1    2   1.100   1.000   1.000
    2SOL     OW    3   2.000   2.000   2.000
   5.00000   5.00000   5.00000
"""


def _backends() -> list:
    params = []
    for name in READERS:
        cause = problem(name)
        marks = [pytest.mark.skip(reason=cause)] if cause is not None else []
        params.append(pytest.param(name, id=name, marks=marks))
    return params


def _ase_only() -> list:
    return [
        pytest.param(name, id=name, marks=[] if name == "ase" else [pytest.mark.skip(reason="no PDB or GRO")])
        for name in READERS
    ]


def _read(reader: str, path: Path, types: dict[int, str] | None = None):
    return READERS[reader].read(path, types or {})


def _write(tmp_path: Path, name: str, text: str) -> Path:
    path = tmp_path / name
    path.write_text(text, encoding="utf-8")
    return path


# §2 (R27): a file with no cell gets a made-up box and says so; a file with an explicit open cell does not.
@pytest.mark.parametrize("reader", _backends())
def test_a_cell_less_xyz_reports_a_made_up_box(reader: str, tmp_path: Path) -> None:
    path = _write(tmp_path, "free.xyz", ROWS.format(comment=NO_CELL))
    assert _read(reader, path).made_up_box is True


@pytest.mark.parametrize("reader", _backends())
def test_an_explicit_open_cell_reports_no_made_up_box(reader: str, tmp_path: Path) -> None:
    path = _write(tmp_path, "open.xyz", ROWS.format(comment=OPEN_CELL))
    structure = _read(reader, path)
    assert structure.made_up_box is False
    assert structure.lattice[0] == (10.0, 0.0, 0.0)


# §2 (R1): a file with an origin reports it; a file with none reports zeros.
@pytest.mark.parametrize("reader", _backends())
def test_a_data_file_reports_its_box_origin(reader: str, tmp_path: Path) -> None:
    path = _write(tmp_path, "box.data", DATA)
    structure = _read(reader, path, {1: "Fe"})
    assert structure.origin == (2.0, 3.0, 4.0)
    assert structure.made_up_box is False
    # The positions are measured from that origin: 3 - 2, 4 - 3, 5 - 4.
    assert [round(x, 6) for x in structure.atoms[0].fractional] == [0.1, 0.1, 0.1]


@pytest.mark.parametrize("reader", _backends())
def test_a_dump_reports_its_box_origin(reader: str, tmp_path: Path) -> None:
    path = _write(tmp_path, "box.dump", DUMP)
    assert _read(reader, path, {1: "Fe"}).origin == (2.0, 3.0, 4.0)


@pytest.mark.parametrize("reader", _backends())
def test_a_file_with_no_origin_reports_zeros(reader: str, tmp_path: Path) -> None:
    path = _write(tmp_path, "open.xyz", ROWS.format(comment=OPEN_CELL))
    assert _read(reader, path).origin == (0.0, 0.0, 0.0)


# §3 (Membership): a PDB or GRO gives each atom its residue number; a file with none reports None.
@pytest.mark.parametrize("reader", _ase_only())
def test_a_pdb_reports_each_atoms_residue(reader: str, tmp_path: Path) -> None:
    path = _write(tmp_path, "peptide.pdb", PDB)
    assert _read(reader, path).residues == (0, 0, 1)


@pytest.mark.parametrize("reader", _ase_only())
def test_a_gro_reports_each_atoms_residue(reader: str, tmp_path: Path) -> None:
    path = _write(tmp_path, "water.gro", GRO)
    assert _read(reader, path).residues == (0, 0, 1)


@pytest.mark.parametrize("reader", _backends())
def test_a_file_with_no_residues_reports_none(reader: str, tmp_path: Path) -> None:
    path = _write(tmp_path, "open.xyz", ROWS.format(comment=OPEN_CELL))
    assert _read(reader, path).residues is None


# Frame 1 (phase 4 contract §3, 4g.0): a file of two frames is read as its first, on ASE's generic path too (ASE's own
# default reads the last frame). The two models differ, so the positions show which one was read.
TWO_MODELS = """CRYST1   10.000   10.000   10.000  90.00  90.00  90.00 P 1           1
ATOM      1  N   ALA A   1       1.000   1.000   1.000  1.00  0.00           N
END
ATOM      1  N   ALA A   1       8.000   8.000   8.000  1.00  0.00           N
END
"""


def test_a_multi_model_pdb_on_the_generic_path_reads_its_first_frame(tmp_path: Path) -> None:
    path = _write(tmp_path, "frames.pdb", TWO_MODELS)
    structure = _read("ase", path)
    assert [round(x, 6) for x in structure.atoms[0].fractional] == [0.1, 0.1, 0.1]


# R27: a file with no cell gets a made-up box whose corner is the atoms' minimum minus NO_CELL_MARGIN (2 A): Fe at
# (1, 2, 3) and O at (2, 2.5, 3.5) give the corner (-1, 0, 1). The TS twin (madeUpCorner) gives the same corner.
MADE_UP_CORNER = (-1.0, 0.0, 1.0)


@pytest.mark.parametrize("reader", _backends())
def test_a_cell_less_xyz_reports_its_made_up_corner(reader: str, tmp_path: Path) -> None:
    path = _write(tmp_path, "free.xyz", ROWS.format(comment=NO_CELL))
    structure = _read(reader, path)
    assert structure.made_up_corner == MADE_UP_CORNER
    assert structure.made_up_box is True
    assert structure.lattice[0] == (5.0, 0.0, 0.0)


@pytest.mark.parametrize("reader", _backends())
def test_an_explicit_open_cell_has_no_made_up_corner(reader: str, tmp_path: Path) -> None:
    path = _write(tmp_path, "open.xyz", ROWS.format(comment=OPEN_CELL))
    assert _read(reader, path).made_up_corner is None


@pytest.mark.skipif(not node_available(), reason="node or web/node_modules is missing (cd web && npm ci)")
def test_the_made_up_corner_is_the_page_s(tmp_path: Path) -> None:
    import base64

    path = _write(tmp_path, "free.xyz", ROWS.format(comment=NO_CELL))
    raw = base64.b64encode(path.read_bytes()).decode("ascii")
    [result] = ts_entry("structure").run([{"fn": "readStructureFromBase64", "args": [raw, {"fileName": path.name}]}])
    assert result["ok"]["structure"]["madeUpCorner"] == list(MADE_UP_CORNER)
    assert _read("ase", path).made_up_corner == MADE_UP_CORNER
