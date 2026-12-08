"""A PDB or GRO read by the ASE backend gives the atoms the TS readers give (web/src/read/binary/chemfiles.ts, which
reads the file with chemfiles): the residue each atom is in, the labels and the elements (phase 4 contract R26 and
R19.2). The TS values in these tests were read from the page's chemfiles path on the same texts (the node build of
the vendored chemfiles). TS numbers a residue by its lowest atom index; Python numbers them in first-seen order, so
the tests compare which atoms share a residue, and the order the residues first appear in."""

from __future__ import annotations

import base64
from pathlib import Path

import pytest

from gemmy.readers.selection import READERS
from ts_bundle import available as node_available
from ts_bundle import ts_entry

ts_binary = ts_entry("binary")
WEB = Path(__file__).resolve().parents[2] / "web"
NODE_CHEMFILES = (WEB / "vendor" / "chemfiles" / "node" / "chemfiles.node.mjs").as_uri()

CELL = "CRYST1   20.000   20.000   20.000  90.00  90.00  90.00 P 1           1\n"


def _atom_line(
    serial: int, name: str, resname: str, chain: str, resseq: int, icode: str, x: float, column: str | None = None
) -> str:
    """One ATOM line in the PDB's fixed columns: the name at 13, the residue name at 18, the chain at 22, the residue
    number at 23 to 26, the insertion code at 27, the coordinates from 31, the element at 77 and 78 (`column`, or the
    name's first letter when not given)."""
    element = name[:1] if column is None else column
    return (
        f"ATOM  {serial:5d} {' ' + name:<4}{'':1}{resname:>3} {chain}{resseq:>4}{icode}   "
        f"{x:8.3f}{10.0:8.3f}{10.0:8.3f}{1.0:6.2f}{0.0:6.2f}          {element:>2}\n"
    )


def _gro_line(resnum: int, resname: str, name: str, serial: int, x: float) -> str:
    """One GRO atom row in its fixed columns: the residue number, the residue name, the atom name, the serial number and
    the position (nm)."""
    return f"{resnum:5d}{resname:<5}{name:>5}{serial:5d}{x:8.3f}{0.2:8.3f}{0.3:8.3f}\n"


# Atom names that need a rule to find their element (TS gives the element in the comment of each line): a blank element
# column in HEM takes the first letter (F), FE in residue FE is Fe, a column that spells Fe is Fe, NA+ and CL- are their
# letters, and CA in ALA is carbon.
AWKWARD_PDB = (
    CELL
    + "".join(
        [
            _atom_line(1, "CA", "ALA", "A", 1, " ", 10.0),
            _atom_line(2, "FE", "HEM", "A", 5, " ", 11.0, column=""),
            _atom_line(3, "FE", "FE", "A", 6, " ", 12.0, column=""),
            _atom_line(4, "FE", "FE", "B", 7, " ", 13.0, column="FE"),
            _atom_line(5, "NA+", "NA", "C", 8, " ", 14.0, column=""),
            _atom_line(6, "CL-", "CL", "C", 8, " ", 15.0, column=""),
        ]
    )
    + "END\n"
)
AWKWARD_PDB_ELEMENTS = ["C", "F", "Fe", "Fe", "Na", "Cl"]
AWKWARD_PDB_LABELS = ["CA", "FE", "FE", "FE", "NA+", "CL-"]

AWKWARD_GRO = (
    "awkward names\n    4\n"
    + _gro_line(1, "SOL", "OW", 1, 0.1)
    + _gro_line(2, "ALA", "CA", 2, 0.2)
    + _gro_line(3, "NA", "NA", 3, 0.3)
    + _gro_line(1, "SOL", "HW1", 4, 0.4)
    + "   0.80000   0.90000   1.00000\n"
)
AWKWARD_GRO_ELEMENTS = ["O", "C", "Na", "H"]
AWKWARD_GRO_LABELS = ["OW", "CA", "NA", "HW1"]


# Two chains that share residue numbers, a residue number with another name (GLY 1), an insertion code (1A), and a
# residue whose atoms come back after another residue's (the last two atoms are ALA A 1 again).
PDB_TWO_CHAINS = (
    CELL
    + "".join(
        [
            _atom_line(1, "N", "ALA", "A", 1, " ", 10.0),
            _atom_line(2, "CA", "ALA", "A", 1, " ", 11.0),
            _atom_line(3, "N", "GLY", "A", 1, " ", 12.0),
            _atom_line(4, "CA", "GLY", "A", 1, " ", 13.0),
            _atom_line(5, "N", "ALA", "B", 1, " ", 10.0),
            _atom_line(6, "CA", "ALA", "B", 1, " ", 11.0),
            _atom_line(7, "N", "ALA", "A", 1, "A", 10.0),
            _atom_line(8, "CA", "ALA", "A", 1, "A", 11.0),
            _atom_line(9, "N", "ALA", "A", 1, " ", 10.0),
            _atom_line(10, "CA", "ALA", "A", 1, " ", 11.0),
        ]
    )
    + "END\n"
)

# TS (chemfiles) gives the residue of each of the ten atoms as its lowest atom index: the two ALA A 1 atoms at the end
# are in the first residue, since chemfiles groups a residue's atoms by its key, not by their place in the file.
TS_PDB_RESIDUES = (0, 0, 2, 2, 4, 4, 6, 6, 0, 0)
PY_PDB_RESIDUES = (0, 0, 1, 1, 2, 2, 3, 3, 0, 0)

# GRO: a residue is its number, whatever its name (TS names it by its first atom: the GLY atom 4 is in ALA 2's residue).
GRO_TWO_FRAMES = """first
    3
    1SOL     OW    1   0.100   0.200   0.300
    1SOL    HW1    2   0.200   0.200   0.300
    2ALA     CA    3   0.300   0.200   0.300
   0.80000   0.90000   1.00000
second
    3
    1SOL     OW    1   0.500   0.500   0.500
    1SOL    HW1    2   0.600   0.500   0.500
    2ALA     CA    3   0.700   0.500   0.500
   0.80000   0.90000   1.00000
"""
# TS gives the residue lowest atom index 0 for the two SOL atoms and 2 for the ALA atom.
TS_GRO_RESIDUES = (0, 0, 2)
PY_GRO_RESIDUES = (0, 0, 1)


def _write(tmp_path: Path, name: str, text: str) -> Path:
    path = tmp_path / name
    path.write_text(text, encoding="utf-8")
    return path


def _ts_residues(path: Path) -> tuple[int | None, ...]:
    """The page's chemfiles read of the file: each atom's residue (its lowest atom index), None when it has none."""
    raw = base64.b64encode(path.read_bytes()).decode("ascii")
    [result] = ts_binary.run([{"fn": "readChemFromBase64", "args": [NODE_CHEMFILES, raw, {"fileName": path.name}]}])
    assert "ok" in result, result
    return tuple(atom.get("residue") for atom in result["ok"]["structure"]["atoms"])


def _first_seen_order(ts: tuple[int, ...]) -> tuple[int, ...]:
    """The residue numbers of TS's ids, renumbered in the order each first appears (what Python gives)."""
    ranks: dict[int, int] = {}
    return tuple(ranks.setdefault(value, len(ranks)) for value in ts)


@pytest.mark.skipif(not node_available(), reason="node or web/node_modules is missing (cd web && npm ci)")
def test_pdb_residues_are_chemfiles_residues(tmp_path: Path) -> None:
    path = _write(tmp_path, "chains.pdb", PDB_TWO_CHAINS)
    assert _ts_residues(path) == TS_PDB_RESIDUES
    assert READERS["ase"].read(path, {}).residues == PY_PDB_RESIDUES
    assert _first_seen_order(TS_PDB_RESIDUES) == PY_PDB_RESIDUES


def test_pdb_residues_distinguish_chains_insertion_codes_and_names(tmp_path: Path) -> None:
    """Runs without node: chain B's ALA 1 is not chain A's, the insertion code 1A is not 1, GLY 1 is not ALA 1, and
    ALA A 1 again is the first residue."""
    path = _write(tmp_path, "chains.pdb", PDB_TWO_CHAINS)
    assert READERS["ase"].read(path, {}).residues == PY_PDB_RESIDUES


def test_gro_residues_are_residue_numbers_numbered_in_first_seen_order(tmp_path: Path) -> None:
    path = _write(tmp_path, "frames.gro", GRO_TWO_FRAMES)
    assert READERS["ase"].read(path, {}).residues == PY_GRO_RESIDUES
    assert _first_seen_order(TS_GRO_RESIDUES) == PY_GRO_RESIDUES


@pytest.mark.skipif(not node_available(), reason="node or web/node_modules is missing (cd web && npm ci)")
def test_gro_residues_match_chemfiles(tmp_path: Path) -> None:
    path = _write(tmp_path, "frames.gro", GRO_TWO_FRAMES)
    assert _ts_residues(path) == TS_GRO_RESIDUES


def test_a_gro_with_two_frames_is_read_as_its_first(tmp_path: Path) -> None:
    """ASE's GRO reader takes one frame: the first, once the text is cut to it. Frame 1's positions are read."""
    path = _write(tmp_path, "frames.gro", GRO_TWO_FRAMES)
    structure = READERS["ase"].read(path, {})
    assert len(structure.atoms) == 3
    assert [round(x, 6) for x in structure.atoms[0].fractional] == [0.125, 0.222222, 0.3]


def _ts_atoms(path: Path) -> list[dict]:
    """The page's chemfiles read of the file: each atom's label (styleKey) and element."""
    raw = base64.b64encode(path.read_bytes()).decode("ascii")
    [result] = ts_binary.run([{"fn": "readChemFromBase64", "args": [NODE_CHEMFILES, raw, {"fileName": path.name}]}])
    assert "ok" in result, result
    return result["ok"]["structure"]["atoms"]


def test_pdb_labels_are_the_names_as_written(tmp_path: Path) -> None:
    path = _write(tmp_path, "chains.pdb", PDB_TWO_CHAINS)
    keys = [atom.style_key for atom in READERS["ase"].read(path, {}).atoms]
    assert keys == ["N", "CA", "N", "CA", "N", "CA", "N", "CA", "N", "CA"]


@pytest.mark.skipif(not node_available(), reason="node or web/node_modules is missing (cd web && npm ci)")
def test_pdb_elements_and_labels_match_chemfiles_on_awkward_names(tmp_path: Path) -> None:
    """The TS values (chemfiles, the page's element guess): a blank column in HEM takes F (the first letter of FE),
    FE in FE is Fe, NA+ is Na, CL- is Cl, and CA in ALA is C."""
    path = _write(tmp_path, "awkward.pdb", AWKWARD_PDB)
    ts = _ts_atoms(path)
    assert [atom["element"] for atom in ts] == AWKWARD_PDB_ELEMENTS
    assert [atom["styleKey"] for atom in ts] == AWKWARD_PDB_LABELS
    structure = READERS["ase"].read(path, {})
    assert [atom.element for atom in structure.atoms] == AWKWARD_PDB_ELEMENTS
    assert [atom.style_key for atom in structure.atoms] == AWKWARD_PDB_LABELS


def test_pdb_elements_on_awkward_names_without_node(tmp_path: Path) -> None:
    path = _write(tmp_path, "awkward.pdb", AWKWARD_PDB)
    structure = READERS["ase"].read(path, {})
    assert [atom.element for atom in structure.atoms] == AWKWARD_PDB_ELEMENTS
    assert [atom.style_key for atom in structure.atoms] == AWKWARD_PDB_LABELS


@pytest.mark.skipif(not node_available(), reason="node or web/node_modules is missing (cd web && npm ci)")
def test_gro_elements_and_labels_match_chemfiles(tmp_path: Path) -> None:
    """A GRO has no element column: OW is O, CA in ALA is C, NA in residue NA is Na, HW1 is H."""
    path = _write(tmp_path, "awkward.gro", AWKWARD_GRO)
    ts = _ts_atoms(path)
    assert [atom["element"] for atom in ts] == AWKWARD_GRO_ELEMENTS
    assert [atom["styleKey"] for atom in ts] == AWKWARD_GRO_LABELS
    structure = READERS["ase"].read(path, {})
    assert [atom.element for atom in structure.atoms] == AWKWARD_GRO_ELEMENTS
    assert [atom.style_key for atom in structure.atoms] == AWKWARD_GRO_LABELS
