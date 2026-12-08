"""cell.periodic defaults to the structure file's pbc (reader contract R25): a config that leaves cell.periodic out
takes the file's flags, a config that sets it wins, and the page's compile (web/src/build/config/config.ts
resolvedPeriodic)
agrees with Python's (config.py resolved_periodic) on every case. The readers give the same pbc for the same file.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest

from compile_parity import Case, check_parity, python_document, ts_document
from ts_bundle import available, ts_entry

bundle = ts_entry("compile")

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"

DEPS_AVAILABLE = all(importlib.util.find_spec(m) is not None for m in ("ase", "numpy", "scipy", "pydantic"))

pytestmark = [
    pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)"),
    pytest.mark.skipif(not DEPS_AVAILABLE, reason="ASE, NumPy, SciPy and pydantic are required for these tests"),
]

# A 4 A cube with one atom at fractional (2.7, 0.5, 0.5): wrapped to x = 0.7 it sits at x = 2.8 A, unwrapped at 10.8 A.
POSCAR = """C at 2.7
1.0
4.0 0.0 0.0
0.0 4.0 0.0
0.0 0.0 4.0
C
1
Direct
2.7 0.5 0.5
"""

# The same 4 A cube with one atom at Cartesian (10.8, 2.0, 10.8): x and z are both 2.7 cells out. The file's pbc says
# which axes wrap: T T F wraps x and leaves z at 10.8 A.
EXTXYZ_PARTIAL = """1
Lattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3 pbc="T T F"
C 10.8 2.0 10.8
"""

EXTXYZ_NO_PBC = """1
Lattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3
C 10.8 2.0 10.8
"""

# A LAMMPS dump: its BOX BOUNDS say pp on x and z, ff on y. Both readers read the flags; a data file has none.
DUMP_PARTIAL = """ITEM: TIMESTEP
0
ITEM: NUMBER OF ATOMS
1
ITEM: BOX BOUNDS pp ff pp
0 4
0 4
0 4
ITEM: ATOMS id type xs ys zs
1 1 0.1 0.1 0.1
"""

DATA_FILE = """lammps data
1 atoms
1 atom types
0 4 xlo xhi
0 4 ylo yhi
0 4 zlo zhi

Masses

1 1.0

Atoms # atomic

1 1 0.1 0.1 0.1
"""


def DUMP_BOUNDS(bounds: str) -> str:
    """A one-atom dump whose BOX BOUNDS codes are `bounds` (x, y and z, each a lower and an upper code)."""
    return DUMP_PARTIAL.replace("pp ff pp", bounds)


def _case(tmp_path: Path, name: str, file_name: str, text: str, cells: dict | None = None) -> Case:
    """A case folder holding the structure file and a config that names it (`cells` is the config's cells table)."""
    folder = tmp_path / name
    folder.mkdir()
    structure = folder / file_name
    structure.write_text(text, encoding="utf-8")
    config: dict = {"structure": file_name}
    if cells is not None:
        config["cells"] = cells
    config_path = folder / "config.json"
    config_path.write_text(json.dumps(config), encoding="utf-8")
    return Case(name, config_path, structure)


def _positions_of(case: Case) -> tuple[list[float], list[float]]:
    """The first point's position in the Python scene and in the page's scene."""
    python, _ = python_document(case.config, case.structure)
    ts = ts_document(case)["scene"]
    return python["points"][0]["position"], ts["points"][0]["position"]


def _close(position: list[float], expected: list[float]) -> bool:
    return all(abs(a - b) < 1e-9 for a, b in zip(position, expected, strict=True))


def test_a_bare_config_wraps_a_periodic_poscar(tmp_path: Path) -> None:
    case = _case(tmp_path, "bare", "POSCAR", POSCAR)
    check_parity(case)
    for position in _positions_of(case):
        assert _close(position, [2.8, 2.0, 2.0])  # the file's pbc is T T T: x wraps from 10.8 to 2.8


def test_an_explicit_periodic_wins_over_a_periodic_file(tmp_path: Path) -> None:
    case = _case(tmp_path, "explicit-off", "POSCAR", POSCAR, {"periodic": [False, False, False]})
    check_parity(case)
    for position in _positions_of(case):
        assert _close(position, [10.8, 2.0, 2.0])  # not wrapped: the config says so


def test_an_explicit_periodic_wins_over_partial_pbc(tmp_path: Path) -> None:
    case = _case(tmp_path, "explicit-on", "structure.extxyz", EXTXYZ_PARTIAL, {"periodic": [True, True, True]})
    check_parity(case)
    for position in _positions_of(case):
        assert _close(position, [2.8, 2.0, 2.8])  # the config wraps z too, though the file's pbc says F


def test_partial_pbc_wraps_only_the_axes_the_file_makes_periodic(tmp_path: Path) -> None:
    case = _case(tmp_path, "partial", "structure.extxyz", EXTXYZ_PARTIAL)
    check_parity(case)
    for position in _positions_of(case):
        assert _close(position, [2.8, 2.0, 10.8])  # x wraps (T), z does not (F)


def test_an_extxyz_with_no_pbc_key_is_periodic_on_all_three_axes(tmp_path: Path) -> None:
    case = _case(tmp_path, "no-pbc-key", "structure.extxyz", EXTXYZ_NO_PBC)
    check_parity(case)
    for position in _positions_of(case):
        assert _close(position, [2.8, 2.0, 2.8])


def test_a_window_repeats_along_periodic_axes_and_cuts_along_the_files_open_axis(tmp_path: Path) -> None:
    repeated = _case(tmp_path, "window-x", "structure.extxyz", EXTXYZ_PARTIAL, {"box": {"a": [0, 2]}})
    check_parity(repeated)
    cut = _case(tmp_path, "window-z", "structure.extxyz", EXTXYZ_PARTIAL, {"box": {"c": [0, 2]}})
    check_parity(cut)


@pytest.mark.parametrize(
    ("name", "text", "file_name", "pbc"),
    [
        ("poscar", POSCAR, "POSCAR", [True, True, True]),
        ("extxyz-partial", EXTXYZ_PARTIAL, "structure.extxyz", [True, True, False]),
        ("extxyz-no-pbc-key", EXTXYZ_NO_PBC, "structure.extxyz", [True, True, True]),
        ("lammps-dump-partial", DUMP_PARTIAL, "dump.step", [True, False, True]),
        ("lammps-data", DATA_FILE, "structure.data", [True, True, True]),
        ("lammps-dump-pp-ss-pp", DUMP_BOUNDS("pp ss pp"), "dump.step", [True, False, True]),
        ("lammps-dump-sm-fs-pp", DUMP_BOUNDS("sm fs pp"), "dump.step", [False, False, True]),
        ("lammps-dump-contains-p", DUMP_BOUNDS("pf sp ff"), "dump.step", [True, True, False]),
    ],
)
def test_the_file_pbc_is_read_the_same_by_python_and_the_page(
    tmp_path: Path, name: str, text: str, file_name: str, pbc: list[bool]
) -> None:
    from gemmy.readers import load_structure

    path = tmp_path / name / file_name
    path.parent.mkdir()
    path.write_text(text, encoding="utf-8")
    (result,) = bundle.run([{"fn": "readStructure", "args": [text, {"fileName": file_name}]}])
    assert list(load_structure(path).pbc) == pbc
    assert result["ok"]["structure"]["pbc"] == pbc


def test_a_cif_is_periodic_on_all_three_axes() -> None:
    from gemmy.readers import load_structure

    text = (FIXTURES / "structures" / "cif" / "NaCl-fm3m.cif").read_text(encoding="utf-8")
    (result,) = bundle.run([{"fn": "readStructure", "args": [text, {"fileName": "NaCl-fm3m.cif"}]}])
    assert list(load_structure(FIXTURES / "structures" / "cif" / "NaCl-fm3m.cif").pbc) == [True, True, True]
    assert result["ok"]["structure"]["pbc"] == [True, True, True]


def test_a_gzipped_dump_reads_its_codes_the_same_in_python_and_on_the_page(tmp_path: Path) -> None:
    # The page unzips a .gz before it reads the text (scene/read.ts), so its reader gets the plain text under the
    # unzipped name; Python reads the gzip file itself.
    import gzip

    from gemmy.readers import load_structure

    text = DUMP_BOUNDS("sm fs pp")
    path = tmp_path / "dump.step.gz"
    path.write_bytes(gzip.compress(text.encode("utf-8")))
    (result,) = bundle.run([{"fn": "readStructure", "args": [text, {"fileName": "dump.step"}]}])
    assert list(load_structure(path).pbc) == [False, False, True]
    assert result["ok"]["structure"]["pbc"] == [False, False, True]


# A two-frame VASP XDATCAR (R19 to R24): the single read gives frame 1 (R4), whose Fe sits at fractional
# (2.7, 0.5, 0.5), so the all-periodic cell wraps it to x = 2.8 A.
XDATCAR = """Fe O
1.0
  4.0 0.0 0.0
  0.0 4.0 0.0
  0.0 0.0 4.0
Fe O
1 1
Direct configuration=     1
2.7 0.5 0.5
0.5 0.5 0.5
Direct configuration=     2
0.1 0.5 0.5
0.5 0.5 0.5
"""

# A two-frame dump whose BOX BOUNDS say pp on x and z, ff on y. Frame 1's atom, at scaled (2.7, 0.5, 2.7), wraps
# on x and z only: x and z read 2.8 A, and y stays 2.0 A (in the box either way).
DUMP_TRAJECTORY = (
    "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp ff pp\n0 4\n0 4\n0 4\n"
    "ITEM: ATOMS id type xs ys zs\n1 1 2.7 0.5 2.7\n"
    "ITEM: TIMESTEP\n1\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp ff pp\n0 4\n0 4\n0 4\n"
    "ITEM: ATOMS id type xs ys zs\n1 1 0.1 0.1 0.1\n"
)


def test_an_xdatcar_compiles_wrapped_from_its_first_frame_with_a_bare_config(tmp_path: Path) -> None:
    case = _case(tmp_path, "xdatcar", "XDATCAR", XDATCAR)
    check_parity(case)
    for position in _positions_of(case):
        assert _close(position, [2.8, 2.0, 2.0])


def test_a_multi_frame_dump_compiles_wrapped_on_its_pp_axes_with_a_bare_config(tmp_path: Path) -> None:
    case = _case(tmp_path, "dump", "traj.dump", DUMP_TRAJECTORY)
    check_parity(case)
    for position in _positions_of(case):
        assert _close(position, [2.8, 2.0, 2.8])


# A C and an O 1 A apart across the 10 A cell's x boundary (C at x = 0.5, O at x = 9.5), and 9 A apart inside it.
PERIODIC_EDGE = """C O
1.0
10.0 0.0 0.0
0.0 10.0 0.0
0.0 0.0 10.0
C O
1 1
Cartesian
0.5 5.0 5.0
9.5 5.0 5.0
"""


def test_a_periodic_edit_reads_the_panels_distances_again() -> None:
    # The panel offers the 1 A distance across the boundary while x is periodic. Unticking x must drop it (9 A is past
    # the panel's 4 A cutoff), so the distances are read again on that change.
    (result,) = bundle.run(
        [
            {
                "fn": "panelDistanceSequence",
                "args": [
                    "POSCAR",
                    PERIODIC_EDGE,
                    [{}, {"cells": {"periodic": [False, True, True]}}, {"cells": {"periodic": [True, True, True]}}],
                ],
            }
        ]
    )
    inherited, unticked, reticked = result["ok"]
    assert any(abs(d - 1.0) < 1e-9 for ds in inherited.values() for d in ds)
    assert not any(d < 4.0 for ds in unticked.values() for d in ds)
    assert any(abs(d - 1.0) < 1e-9 for ds in reticked.values() for d in ds)


def test_an_inherited_triple_and_the_same_triple_written_out_share_a_key() -> None:
    # The viewer rebuilds a neighbor source only when its cell key changes. An inherited cell and the same
    # flags written out are one cell; a different flag is another.
    def key(raw: dict, pbc: list[bool]) -> str:
        (result,) = bundle.run([{"fn": "cellKeyOf", "args": [raw, pbc]}])
        return result["ok"]

    inherited = key({}, [True, True, True])
    assert key({"cells": {"periodic": [True, True, True]}}, [True, True, True]) == inherited
    assert key({}, [True, True, False]) != inherited


# A C and an O 1.2 A apart, and a second C 5 A away.
LABELED = """C O
1.0
10.0 0.0 0.0
0.0 10.0 0.0
0.0 0.0 10.0
C O
2 1
Cartesian
1.0 5.0 5.0
6.0 5.0 5.0
2.2 5.0 5.0
"""


def test_the_panel_offers_the_labels_a_label_file_gives_the_atoms() -> None:
    # labels.file renames atom 1 (the second C) to C_surface: the compile draws C_surface, so the panel names it, counts
    # it apart from C, and offers its pairs, as it does for the file's own species labels.
    config = {"labels": {"file": "labels.json"}}
    (result,) = bundle.run(
        [{"fn": "panelLabelsWithFile", "args": ["POSCAR", LABELED, config, {"labels.json": '{"1": "C_surface"}'}]}]
    )
    read = result["ok"]
    assert read["names"] == ["C", "C_surface", "O"]
    assert read["labels"] == ["C:1", "C_surface:1", "O:1"]
    assert ["C_surface", "O"] in read["pairs"] or ["O", "C_surface"] in read["pairs"]
