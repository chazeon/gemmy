"""A PDB and a GRO opened on their own, in headless Chrome (ui/structure-load.ts loadChemfiles, docs/ui.md "A PDB or
GRO on its own"). A GROMACS-style PDB (no element column) and a GRO open by their names with elements from their atom
names; a GRO named mystery.txt gets the format card with GRO guessed, and the card lists PDB and GRO; a PDB and an XYZ
with no cell open in a made-up box and say so. The driver is tests/browser/pdb.mjs; it saves screenshots to the folder
named by GEMMY_PDB_SHOTS when that is set. Desktop only; run with `scripts/check.sh --browser` (marker `browser`), with
Chrome and Node 22 as tests/test_browser.py needs.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from test_browser import (
    CHROME,
    DRIVER_NO_WEBGL,
    _free_port,
    _node_ok,
    _program,
    _stop,
    _wait_for_port,
    chrome_devtools,
    renderer_flag_sets,
)

pytestmark = pytest.mark.browser

ROOT = Path(__file__).resolve().parents[1]
DRIVER = ROOT / "tests" / "browser" / "pdb.mjs"
SHOTS_ENV = "GEMMY_PDB_SHOTS"
CONFIG = ROOT / "examples" / "stishovite" / "config.toml"

# A GROMACS PDB: blank element columns. A protein residue, a water and a sodium ion, in a 30 Å cell.
PDB = """\
CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
ATOM      1  N   ALA     1      10.000  10.000  10.000  1.00  0.00
ATOM      2  H1  ALA     1      10.500  10.000  10.000  1.00  0.00
ATOM      3  CA  ALA     1      11.000  11.000  10.000  1.00  0.00
ATOM      4  OW  SOL     2      15.000  15.000  15.000  1.00  0.00
ATOM      5  HW1 SOL     2      15.500  15.000  15.000  1.00  0.00
ATOM      6  NA  NA      3      20.000  20.000  20.000  1.00  0.00
END
"""

NO_CELL_PDB = """\
ATOM      1  N   ALA     1      10.000  10.000  10.000  1.00  0.00
ATOM      2  CA  ALA     1      11.000  11.000  10.000  1.00  0.00
END
"""

WATER_XYZ = "3\nwater\nO 0.000 0.000 0.000\nH 0.757 0.586 0.000\nH -0.757 0.586 0.000\n"

GRO = """\
water
    3
    1SOL     OW    1   1.500   1.500   1.500
    1SOL    HW1    2   1.550   1.500   1.500
    1SOL    HW2    3   1.500   1.550   1.500
   3.00000   3.00000   3.00000
"""


@pytest.fixture(scope="module")
def pdb_run(tmp_path_factory):
    """Builds the hosted viewer with the files the run drops beside it in drop/; runs the driver; returns its JSON."""
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed for the browser driver")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("pdb")
    site = work / "site"
    subprocess.run(
        [str(gemmy), "compile", str(CONFIG), "--out", str(work / "stishovite.json")], check=True, capture_output=True
    )
    subprocess.run(
        [str(gemmy), "view", "--hosted", str(work / "stishovite.json"), "--out", str(site)],
        check=True,
        capture_output=True,
    )
    drop = site / "drop"
    drop.mkdir()
    (drop / "water.pdb").write_text(PDB, encoding="utf-8")
    (drop / "water.gro").write_text(GRO, encoding="utf-8")
    (drop / "nocell.pdb").write_text(NO_CELL_PDB, encoding="utf-8")
    (drop / "water-nocell.xyz").write_text(WATER_XYZ, encoding="utf-8")
    (drop / "notes.txt").write_text("just some notes\nabout nothing\n", encoding="utf-8")
    (drop / "mystery.txt").write_text(GRO, encoding="utf-8")
    shots = os.environ.get(SHOTS_ENV)
    port = _free_port()
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(site)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        _wait_for_port(port, server)
        for flags in renderer_flag_sets():
            with chrome_devtools(chrome, work, flags) as devtools:
                args = ["node", str(DRIVER), str(devtools), f"http://127.0.0.1:{port}/"]
                if shots:
                    args.append(shots)
                run = subprocess.run(args, capture_output=True, text=True, timeout=900)
            if run.returncode == DRIVER_NO_WEBGL:
                continue
            assert run.returncode == 0, f"the pdb driver failed:\n{run.stderr[-4000:]}"
            return json.loads(run.stdout)
        pytest.skip("WebGL 2 did not start, even with SwiftShader")
    finally:
        _stop(server)


def test_a_pdb_dropped_alone_opens_with_elements_from_its_atom_names(pdb_run: dict) -> None:
    assert pdb_run["pdb"] == {"card": None, "elements": ["C", "H", "N", "Na", "O"]}


def test_a_gro_dropped_alone_opens(pdb_run: dict) -> None:
    assert pdb_run["gro"] == {"card": None, "elements": ["H", "O"]}


def test_a_gro_with_no_name_is_guessed_and_the_card_lists_pdb_and_gro(pdb_run: dict) -> None:
    assert pdb_run["mystery"]["selected"] == "GRO"
    assert "PDB(.pdb, .ent)" in pdb_run["options"]
    assert "GRO(.gro)" in pdb_run["options"]
    assert pdb_run["pageErrors"] == []


def test_a_pdb_with_no_cell_opens_in_a_made_up_box_with_the_note(pdb_run: dict) -> None:
    assert pdb_run["nocell"] == {"elements": 2, "card": None}


def test_an_xyz_water_with_no_lattice_opens_in_a_made_up_box_and_says_so(pdb_run: dict) -> None:
    assert pdb_run["xyz"] == {"atoms": 3, "card": None}
