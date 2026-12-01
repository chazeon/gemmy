"""The Cell section and the two outlines in headless Chrome (docs/ui.md, "Style panel: the window model" and
"Condensed type in the style panel"). A crystal with a display box of a = [0, 2]: the dock's sections run View, Cell,
Atoms, Bonds, Shapes; the View's Visible boxes folder has Unit cell on and Display box off; the stage holds both
outlines (the display box twice as long along a), and turning Display box on shows it; Reset box makes the display box
the unit cell, and it is still drawn. A PDB with no cell starts with the unit cell off and says the box is made up. A
water across a face of a PDB's cell is split with Whole molecules off and on. The panel's row labels are one line, in
the condensed face. The driver is tests/browser/cell.mjs; it saves screenshots (1280 x 800 and 390 x 844) to the
folder named by GEMMY_CELL_SHOTS when that is set. Run with `scripts/check.sh --browser` (marker `browser`), with
Chrome and Node 22 as tests/test_browser.py needs.
"""

from __future__ import annotations

import json
import os
import shutil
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
DRIVER = ROOT / "tests" / "browser" / "cell.mjs"
STISHOVITE = ROOT / "examples" / "stishovite"
SHOTS_ENV = "GEMMY_CELL_SHOTS"

# The crystal's window: two periods along a.
WINDOW_CONFIG = "[cells]\nbox = { a = [0, 2] }\n"

# A water residue across the x = 0 face of a 30 A cell: its oxygen at 0.5 A, one hydrogen at 29.7 A (0.3 A on the other
# side of the face) and the other at 1.3 A.
WATER_PDB = """\
CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
ATOM      1  OW  SOL     1       0.500  15.000  15.000  1.00  0.00
ATOM      2  HW1 SOL     1      29.700  15.000  15.000  1.00  0.00
ATOM      3  HW2 SOL     1       1.300  15.000  15.000  1.00  0.00
END
"""

# A PDB with no CRYST1 line: the page makes up a box around its atoms.
NO_CELL_PDB = """\
ATOM      1  OW  SOL     1       1.000   2.000   3.000  1.00  0.00
ATOM      2  HW1 SOL     1       1.900   2.000   3.000  1.00  0.00
ATOM      3  HW2 SOL     1       0.700   2.900   3.000  1.00  0.00
END
"""

# Three frames of two atoms in a 10 A cell, for a trajectory: the Motion section is on the dock while one is on show.
TRAJECTORY = "".join(
    f'2\nLattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3 pbc="T T T"\nO {x} 5 5\nH {x + 1} 5 5\n'
    for x in (2.0, 2.1, 2.2)
)

PANEL_ORDER = ["View", "Cell", "Atoms", "Bonds", "Shapes"]
CELL_ROWS = ["Periodic", "From", "To", "Reset box", "Whole molecules"]


@pytest.fixture(scope="module")
def cell_run(tmp_path_factory):
    """Builds the hosted viewer with the files the run drops beside it in drop/; runs the driver; returns its JSON."""
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed for the browser driver")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("cell")
    site = work / "site"
    subprocess.run(
        [str(gemmy), "compile", str(STISHOVITE / "config.toml"), "--out", str(work / "stishovite.json")],
        check=True,
        capture_output=True,
    )
    subprocess.run(
        [str(gemmy), "view", "--hosted", str(work / "stishovite.json"), "--out", str(site)],
        check=True,
        capture_output=True,
    )
    drop = site / "drop"
    (drop / "crystal").mkdir(parents=True)
    shutil.copy(STISHOVITE / "POSCAR", drop / "crystal" / "POSCAR")
    (drop / "crystal" / "config.toml").write_text(WINDOW_CONFIG, encoding="utf-8")
    (drop / "water.pdb").write_text(WATER_PDB, encoding="utf-8")
    (drop / "nocell.pdb").write_text(NO_CELL_PDB, encoding="utf-8")
    (drop / "traj.extxyz").write_text(TRAJECTORY, encoding="utf-8")
    port = _free_port()
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(site)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    shots = os.environ.get(SHOTS_ENV)
    try:
        _wait_for_port(port, server)
        for flags in renderer_flag_sets():
            run = _drive(chrome, work, flags, f"http://127.0.0.1:{port}/", shots)
            if run.returncode == DRIVER_NO_WEBGL:
                continue
            assert run.returncode == 0, f"the cell driver failed:\n{run.stderr[-4000:]}"
            return json.loads(run.stdout)
        pytest.skip("WebGL 2 did not start, even with SwiftShader")
    finally:
        _stop(server)


def _drive(chrome: str, work: Path, flags: list[str], base: str, shots: str | None) -> subprocess.CompletedProcess:
    """One Chrome, started with `flags`, runs the cell driver on the page at `base`; then it is ended."""
    with chrome_devtools(chrome, work, flags) as devtools:
        args = ["node", str(DRIVER), str(devtools), base, "0"]
        if shots:
            args.append(shots)
        return subprocess.run(args, capture_output=True, text=True, timeout=900)


def _outlines(shown: dict) -> dict:
    """The two outlines' flags of the stage's reading (the reading also holds the Bonds and Shapes flags)."""
    return {"unitCell": shown["unitCell"], "displayBox": shown["displayBox"]}


def _length_along_x(bounds: list[list[float]]) -> float:
    return bounds[1][0] - bounds[0][0]


def test_the_panel_runs_view_cell_atoms_bonds_shapes(cell_run: dict) -> None:
    assert cell_run["desktop"]["sections"] == PANEL_ORDER


def test_the_cell_section_is_periodic_the_box_keep_whole_and_reset(cell_run: dict) -> None:
    assert cell_run["desktop"]["cellRows"] == CELL_ROWS


def test_the_unit_cell_is_on_and_the_display_box_off_by_default(cell_run: dict) -> None:
    defaults = cell_run["desktop"]["defaults"]
    assert defaults["unitCell"] is True and defaults["displayBox"] is False
    assert _outlines(defaults["stage"]["shown"]) == {"unitCell": True, "displayBox": False}
    assert defaults["stage"]["displayBox"] is not None, "the scene holds the window; its outline is off"


def test_the_display_box_is_drawn_when_it_is_on_and_is_longer_than_the_unit_cell(cell_run: dict) -> None:
    shown = cell_run["desktop"]["shown"]
    assert shown["displayBox"] is True
    assert _outlines(shown["stage"]["shown"]) == {"unitCell": True, "displayBox": True}
    stage = shown["stage"]
    assert _length_along_x(stage["displayBox"]) == pytest.approx(2 * _length_along_x(stage["box"]), rel=1e-3)


def test_when_the_display_box_is_the_unit_cell_it_is_still_drawn_as_a_solid_outline(cell_run: dict) -> None:
    stage = cell_run["desktop"]["reset"]["stage"]
    assert stage["displayBox"] is not None
    assert _outlines(stage["shown"]) == {"unitCell": True, "displayBox": True}
    assert _length_along_x(stage["displayBox"]) == pytest.approx(_length_along_x(stage["box"]), rel=1e-3)


def test_whole_molecules_box_ends_flush_with_the_periodic_rows_a_box(cell_run: dict) -> None:
    align = cell_run["desktop"]["alignment"]
    assert abs(align["whole"] - align["periodicA"]) <= 0.5, align


def test_a_made_up_box_starts_with_the_unit_cell_off_and_says_so(cell_run: dict) -> None:
    made_up = cell_run["desktop"]["madeUp"]
    assert made_up["unitCell"] is False
    assert made_up["note"] == "No cell in the file: the box is made up around the atoms."
    assert made_up["periodic"] == [False, False, False]


def test_the_details_card_says_the_box_is_made_up_while_the_structure_is_open(cell_run: dict) -> None:
    assert "No cell in the file: shown in a non-periodic box around its atoms." in cell_run["desktop"]["madeUp"]["card"]


def test_a_unit_cell_the_user_hid_stays_hidden_for_the_next_crystal(cell_run: dict) -> None:
    # The user turned the made-up box on, then off; the periodic water that opens next does not show it again.
    assert cell_run["desktop"]["water"]["unitCell"] is False


def test_a_unit_cell_the_user_turned_on_stays_on_when_a_no_cell_tab_is_revisited(cell_run: dict) -> None:
    assert cell_run["desktop"]["revisitedNoCell"]["unitCell"] is True


def test_the_clipboard_warning_of_copy_link_stays_past_five_seconds(cell_run: dict) -> None:
    assert cell_run["desktop"]["clipboardWarning"]["stays"] is True


def test_keep_molecules_whole_shows_a_water_across_a_face_whole(cell_run: dict) -> None:
    split, whole = cell_run["desktop"]["water"], cell_run["desktop"]["waterWhole"]
    assert split["whole"] is False and split["pair"] > 20  # the hydrogen is on the far side of the cell
    assert whole["whole"] is True and whole["pair"] == pytest.approx(0.8, abs=0.01)


def test_the_motion_section_follows_shapes_on_a_trajectory(cell_run: dict) -> None:
    assert cell_run["desktop"]["motion"] == [*PANEL_ORDER, "Motion"]


@pytest.mark.parametrize(
    "label",
    ["Color scheme", "Metal pairs", "Hysteresis (%)", "Periodic", "From", "To", "Whole molecules"],
)
def test_the_condensed_row_labels_are_one_line_and_not_cut_off(cell_run: dict, label: str) -> None:
    assert cell_run["desktop"]["fontLoaded"] is True, "the condensed face did not load (the Google Fonts link)"
    read = cell_run["desktop"]["labels"][label]
    assert read is not None, f"no row labeled {label}"
    assert read["lines"] == 1 and read["clipped"] is False
    assert read["font"].startswith('"IBM Plex Sans Condensed"')


def test_the_folder_header_summaries_are_condensed_too(cell_run: dict) -> None:
    assert cell_run["desktop"]["summary"].startswith('"IBM Plex Sans Condensed"')


def test_a_reset_dot_starts_hidden_at_its_default_and_shows_off_it(cell_run: dict) -> None:
    dots = cell_run["desktop"]["resetDots"]
    assert dots["hysteresisDefault"] is True and dots["blipsDefault"] is True
    assert dots["hysteresisChanged"] is False, "a value off its default shows its dot"


def test_the_page_raised_no_errors(cell_run: dict) -> None:
    assert cell_run["pageErrors"] == []


def test_more_follows_the_detail_as_the_message_line_changes_width(cell_run: dict) -> None:
    assert cell_run["desktop"]["more"] == {"wide": False, "narrow": True, "wideAgain": False}
