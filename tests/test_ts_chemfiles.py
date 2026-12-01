"""A PDB or GRO opened on its own, and the guess of its elements, in node (web/src/structure/chem-sniff.ts,
element-guess.ts, web/src/binary/chemfiles.ts). The chemfiles module is the node build, loaded by its file URL. Skipped
without node or web/node_modules."""

from __future__ import annotations

import base64
from pathlib import Path

import pytest

from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

WEB = Path(__file__).resolve().parents[1] / "web"
NODE_CHEMFILES = (WEB / "vendor" / "chemfiles" / "node" / "chemfiles.node.mjs").as_uri()

# A GROMACS PDB: the element columns (77 and 78) are blank. A water, a few protein atoms and a sodium ion.
GROMACS_PDB = """\
TITLE     SYNTHETIC GROMACS
CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
ATOM      1  N   ALA     1       1.000   1.000   1.000  1.00  0.00
ATOM      2  H1  ALA     1       1.500   1.000   1.000  1.00  0.00
ATOM      3  CA  ALA     1       2.000   2.000   1.000  1.00  0.00
ATOM      4  CB  ALA     1       2.500   2.500   1.500  1.00  0.00
ATOM      5  OG1 THR     2       3.000   3.000   3.000  1.00  0.00
ATOM      6  OW  SOL     3       5.000   5.000   5.000  1.00  0.00
ATOM      7  HW1 SOL     3       5.500   5.000   5.000  1.00  0.00
ATOM      8  NA  NA      4       9.000   9.000   9.000  1.00  0.00
END
"""

GRO = """\
synthetic
    4
    1ALA      N    1   0.100   0.100   0.100
    1ALA     CA    2   0.200   0.200   0.100
    2SOL     OW    3   0.500   0.500   0.500
    3CL      CL    4   0.900   0.900   0.900
   3.00000   3.00000   3.00000
"""

HEME_PDB = """\
CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
HETATM    1 FE   HEM A   1      10.000  10.000  10.000  1.00  0.00          FE
HETATM    2  NA  HEM A   1      11.000  10.000  10.000  1.00  0.00           N
ATOM      3  CA  ALA A   2      12.000  12.000  12.000  1.00  0.00
END
"""

NO_CELL_PDB = "ATOM      1  N   ALA A   1       1.000   2.000   3.000  1.00  0.00           N\nEND\n"


def read(text: str, name: str) -> dict:
    raw = base64.b64encode(text.encode()).decode("ascii")
    [result] = run([{"fn": "readChemFromBase64", "args": [NODE_CHEMFILES, raw, {"fileName": name}]}])
    return result


def labels(text: str, name: str) -> list[str]:
    result = read(text, name)
    assert "ok" in result, result
    return [atom["styleKey"] for atom in result["ok"]["structure"]["atoms"]]


def compiled(text: str, name: str, config: dict) -> list[tuple[str, str]]:
    """The (label, element) of each atom the scene draws, under the config."""
    raw = base64.b64encode(text.encode()).decode("ascii")
    [result] = run(
        [{"fn": "compileChemFromBase64", "args": [NODE_CHEMFILES, raw, {"fileName": name, "config": config}]}]
    )
    assert "ok" in result, result
    return [(atom["label"], atom["element"]) for atom in result["ok"]]


def elements(text: str, name: str) -> list[str]:
    result = read(text, name)
    assert "ok" in result, result
    return [atom["element"] for atom in result["ok"]["structure"]["atoms"]]


def test_a_gromacs_pdb_with_no_element_column_gets_its_elements_from_the_atom_names() -> None:
    assert elements(GROMACS_PDB, "protein.pdb") == ["N", "H", "C", "C", "O", "O", "H", "Na"]


def test_a_pdb_element_column_wins_over_the_atom_name() -> None:
    assert elements(HEME_PDB, "heme.pdb") == ["Fe", "N", "C"]


def test_a_gro_gets_its_elements_from_the_atom_names() -> None:
    assert elements(GRO, "protein.gro") == ["N", "C", "O", "Cl"]


def test_pdb_and_gro_atoms_are_labeled_by_their_names() -> None:
    """Two names are two labels even when they are one element: HW1 and HW2 stay apart, and CA stays CA."""
    assert labels(GROMACS_PDB, "protein.pdb") == ["N", "H1", "CA", "CB", "OG1", "OW", "HW1", "NA"]
    assert labels(GRO, "protein.gro") == ["N", "CA", "OW", "CL"]


def test_a_label_in_the_map_takes_its_element_over_the_column_and_the_guess() -> None:
    """The order is the map, then the file's element column, then the guess from the atom name."""
    plain = compiled(HEME_PDB, "heme.pdb", {})
    assert plain == [("FE", "Fe"), ("NA", "N"), ("CA", "C")]
    mapped = compiled(HEME_PDB, "heme.pdb", {"labels": {"elements": {"FE": "mn", "CA": "Ca"}}})
    # FE has a column (Fe) and the map says Mn; CA has no column (guess C) and the map says Ca; NA is not in the map.
    assert mapped == [("FE", "Mn"), ("NA", "N"), ("CA", "Ca")]


def test_the_labels_with_no_element_are_listed_with_their_counts_until_a_pick_gives_them_one() -> None:
    text = GROMACS_PDB.replace("ATOM      4  CB  ALA", "ATOM      4  Q9  ALA").replace(
        "ATOM      7  HW1", "ATOM      7  Q9 "
    )
    raw = base64.b64encode(text.encode()).decode("ascii")
    args = [NODE_CHEMFILES, raw, {"fileName": "q.pdb", "picks": {"Q9": "Zn"}}]
    [result] = run([{"fn": "unresolvedLabelsFromBase64", "args": args}])
    assert result["ok"]["before"] == [{"label": "Q9", "count": 2}]
    assert result["ok"]["after"] == []


def test_a_pdb_is_read_in_its_cell() -> None:
    structure = read(GROMACS_PDB, "protein.pdb")["ok"]["structure"]
    assert structure["pbc"] == [True, True, True]
    assert structure["lattice"][0][0] == pytest.approx(30)
    assert structure["atoms"][0]["fractional"] == pytest.approx([1 / 30, 1 / 30, 1 / 30])


def test_a_gro_is_read_in_angstroms() -> None:
    structure = read(GRO, "protein.gro")["ok"]["structure"]
    assert structure["lattice"][1][1] == pytest.approx(30)
    assert structure["atoms"][3]["fractional"] == pytest.approx([0.3, 0.3, 0.3])


def test_a_pdb_with_no_cell_gets_a_box_around_its_atom() -> None:
    structure = read(NO_CELL_PDB, "nocell.pdb")["ok"]["structure"]
    assert structure["pbc"] == [False, False, False]
    assert structure["lattice"] == [[4, 0, 0], [0, 4, 0], [0, 0, 4]]
    assert structure["atoms"][0]["fractional"] == [0.5, 0.5, 0.5]
    assert structure["madeUpCorner"] == [-1, 0, 1]


GUESSES = [
    # (atom name, residue name, element column, element)
    ("CA", "ALA", "", "C"),
    ("CA", "CA", "", "Ca"),
    ("NA", "NA", "", "Na"),
    ("NA", "ALA", "", "N"),
    ("CL", "CL", "", "Cl"),
    ("NA+", "ION", "", "Na"),
    ("CL-", "ION", "", "Cl"),
    ("MG2+", "MG", "", "Mg"),
    ("1HB", "ALA", "", "H"),
    ("OW", "SOL", "", "O"),
    ("HW1", "SOL", "", "H"),
    ("K", "K", "", "K"),
    ("ZN", "ZN", "", "Zn"),
    # A non-blank element column that spells an element wins, in any case, even when it equals the atom name.
    ("CA", "ALA", "C", "C"),
    ("FE", "HEM", "FE", "Fe"),
    ("FE", "HEM", "Fe", "Fe"),
    ("CL", "LIG", "CL", "Cl"),
    ("C", "ALA", "C", "C"),
    # An invalid column falls back to the names.
    ("CA", "ALA", "QQ", "C"),
]


@pytest.mark.parametrize(("atom", "residue", "column", "element"), GUESSES)
def test_the_element_guess(atom: str, residue: str, column: str, element: str) -> None:
    [result] = run([{"fn": "guessElement", "args": [atom, residue, column]}])
    assert result["ok"] == element


SNIFFS = [
    (GROMACS_PDB, "pdb"),
    ("HEADER    X\nREMARK   1\n", "pdb"),
    ("REMARK  1\nCRYST1    1.000    1.000    1.000  90.00  90.00  90.00 P 1           1\n", "pdb"),
    (GRO, "gro"),
    (GRO.replace("\n", "\r\n"), "gro"),
    # Not a PDB or GRO: a POSCAR, an extended XYZ, a LAMMPS dump, plain text.
    ("Si\n1.0\n5 0 0\n0 5 0\n0 0 5\nSi\n1\nDirect\n0 0 0\n", None),
    ('2\nLattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3\nSi 0 0 0\nSi 1 1 1\n', None),
    ("ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\n", None),
    ("notes\nabout atoms\n", None),
    # A GRO whose box line is missing where the count says it is.
    (GRO.replace("   3.00000   3.00000   3.00000\n", "x\n"), None),
]


@pytest.mark.parametrize(("text", "row"), SNIFFS)
def test_the_sniff_names_a_pdb_or_a_gro_by_its_layout(text: str, row: str | None) -> None:
    [result] = run([{"fn": "chemfilesRowOf", "args": [text]}])
    assert result["ok"] == row


# A 30 A cube holding one water residue across its x = 0 face (its oxygen at 0.5, one hydrogen at 29.7, which is -0.3
# unwrapped, and the other at 1.3), and one residue that is a lone sodium ion.
WATER_ACROSS_A_FACE_PDB = """\
CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
ATOM      1  OW  SOL     1       0.500  15.000  15.000  1.00  0.00
ATOM      2  HW1 SOL     1      29.700  15.000  15.000  1.00  0.00
ATOM      3  HW2 SOL     1       1.300  15.000  15.000  1.00  0.00
ATOM      4  NA  NA      2      10.000  10.000  10.000  1.00  0.00
END
"""


def positions_of(text: str, name: str, config: dict) -> list[float]:
    """The x of each atom the scene draws, under the config."""
    raw = base64.b64encode(text.encode()).decode("ascii")
    [result] = run(
        [{"fn": "compileChemPositionsFromBase64", "args": [NODE_CHEMFILES, raw, {"fileName": name, "config": config}]}]
    )
    assert "ok" in result, result
    return result["ok"]


def test_a_residue_is_kept_whole_by_its_center_and_a_lone_ion_stays_where_it_is() -> None:
    """With no bond rule at all, the residue is the molecule: the hydrogen the file wrote at 29.7 shows at -0.3."""
    off = positions_of(WATER_ACROSS_A_FACE_PDB, "water.pdb", {})
    on = positions_of(WATER_ACROSS_A_FACE_PDB, "water.pdb", {"cells": {"whole_molecules": True}})
    assert off == [0.5, 29.7, 1.3, 10.0]
    assert on == [0.5, -0.3, 1.3, 10.0]
