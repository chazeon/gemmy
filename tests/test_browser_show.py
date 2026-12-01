"""The View section's two folders in headless Chrome (docs/ui.md, "Style panel"): Visible boxes (Unit cell, Display
box) and Visible objects (Atoms, Bonds, Shapes). Both start collapsed, and each header sums up its ticks ("Atoms ·
Bonds · Shapes", "None" when none is shown). Bonds off hides every bond and arrow on the stage and in the SVG export;
Shapes off hides every polyhedron the same way; ticking either back restores the export exactly. The summaries fit the
header at 1280 x 800 in both themes, the title on one line and at least 8 px from the summary. The driver is
tests/browser/show.mjs; with GEMMY_SHOW_SHOTS set to a folder it saves show-folder-closed.png, show-folder-open.png
and visible-folders-dark.png there. Run with `scripts/check.sh --browser` (marker `browser`), with Chrome and Node 22
as tests/test_browser.py needs.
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
DRIVER = ROOT / "tests" / "browser" / "show.mjs"
STISHOVITE = ROOT / "examples" / "stishovite"
C60 = ROOT / "examples" / "c60"
SHOTS_ENV = "GEMMY_SHOW_SHOTS"


@pytest.fixture(scope="module")
def show_run(tmp_path_factory):
    """Builds the hosted viewer of stishovite, with c60 beside it in drop/; runs the driver; returns its JSON."""
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed for the browser driver")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("show")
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
    stishovite = site / "drop" / "stishovite"
    stishovite.mkdir(parents=True)
    shutil.copy(STISHOVITE / "POSCAR", stishovite / "POSCAR")
    shutil.copy(STISHOVITE / "config.toml", stishovite / "config.toml")
    # c60 without its cage (the [[clusters]] block): the cage hull is a polyhedron that covers the bonds inside it.
    bonds = site / "drop" / "c60bonds"
    bonds.mkdir(parents=True)
    shutil.copy(C60 / "POSCAR", bonds / "POSCAR")
    config = (C60 / "config.toml").read_text(encoding="utf-8")
    (bonds / "config.toml").write_text(config.split("# One cage per molecule")[0], encoding="utf-8")
    # Rocksalt, with its bonds and its displacement arrows (the test fixture).
    rocksalt = ROOT / "tests" / "fixtures" / "rocksalt"
    folder = site / "drop" / "rocksalt"
    folder.mkdir(parents=True)
    for file in ("POSCAR", "config.json", "disp.json"):
        shutil.copy(rocksalt / file, folder / file)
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
            assert run.returncode == 0, f"the show driver failed:\n{run.stderr[-4000:]}"
            return json.loads(run.stdout)
        pytest.skip("WebGL 2 did not start, even with SwiftShader")
    finally:
        _stop(server)


def _drive(chrome: str, work: Path, flags: list[str], base: str, shots: str | None) -> subprocess.CompletedProcess:
    """One Chrome, started with `flags`, runs the show driver on the page at `base`; then it is ended."""
    with chrome_devtools(chrome, work, flags) as devtools:
        args = ["node", str(DRIVER), str(devtools), base, "0"]
        if shots:
            args.append(shots)
        return subprocess.run(args, capture_output=True, text=True, timeout=900)


def test_the_folders_start_collapsed_with_their_summaries(show_run: dict) -> None:
    defaults = show_run["state"]["defaults"]
    assert defaults["folderExpanded"] is False
    assert defaults["summary"] == "Atoms · Bonds · Shapes"
    assert defaults["checks"] == {"atoms": True, "bonds": True, "shapes": True}
    assert defaults["shown"]["bonds"] is True and defaults["shown"]["shapes"] is True
    assert defaults["folderRows"] == ["Atoms", "Bonds", "Shapes"]
    assert defaults["afterAxes"] is True, "the Visible objects folder comes after the Axes row"
    boxes = show_run["state"]["boxesDefaults"]
    assert boxes["folderExpanded"] is False
    # Display box is off by default (view state), so the summary names the unit cell alone.
    assert boxes["checks"] == {"unitCell": True, "displayBox": False}
    assert boxes["summary"] == "Unit cell"
    assert boxes["folderRows"] == ["Unit cell", "Display box"]
    assert boxes["afterAxes"] is True, "the Visible boxes folder comes after the Axes row"
    assert boxes["beforeObjects"] is True, "Visible boxes comes before Visible objects"


def test_the_objects_summary_follows_its_ticks_shut_or_open(show_run: dict) -> None:
    state = show_run["state"]
    assert state["bondsOff"]["checks"] is False and state["bondsOff"]["atoms"] is True
    assert state["bondsOff"]["folderExpanded"] is True
    assert state["bondsOff"]["summary"] == "Atoms · Shapes"
    assert state["bondsBackSummary"] == "Atoms · Bonds · Shapes"
    summary = show_run["summary"]
    assert summary["nothing"] == "None"
    assert summary["atomsShut"] == "Atoms"
    assert summary["restored"] == "Atoms · Bonds · Shapes"
    assert summary["folderExpanded"] is False


def test_the_boxes_summary_follows_its_ticks(show_run: dict) -> None:
    assert [case["summary"] for case in show_run["boxes"]] == [
        "Unit cell",
        "Unit cell · Display box",
        "Display box",
        "None",
        "Unit cell",
    ]
    assert all(case["folderExpanded"] is False for case in show_run["boxes"])


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_every_summary_fits_the_collapsed_header_at_1280_by_800(show_run: dict, theme: str) -> None:
    # The title keeps its natural width on one line; the summary fills the rest, right-aligned, 8 px or more from it.
    fit = show_run["fit"][theme]
    assert set(fit["objects"]) == {
        "Atoms · Bonds · Shapes",
        "Bonds · Shapes",
        "Atoms · Shapes",
        "Atoms · Bonds",
        "Atoms",
        "Bonds",
        "Shapes",
        "None",
    }
    assert set(fit["boxes"]) == {"Unit cell · Display box", "Unit cell", "Display box", "None"}
    for folder, title in (("objects", "Visible objects"), ("boxes", "Visible boxes")):
        for text, case in fit[folder].items():
            assert case["title"] == title, (theme, text, case)
            assert case["titleLines"] == 1 and case["titleClipped"] is False, (theme, text, case)
            assert case["fits"] is True and case["gap"] >= 8, (theme, text, case)
            assert "Condensed" in case["font"] and case["condensedLoaded"] is True, (theme, text, case)


def test_bonds_off_hides_the_bonds_on_the_stage_and_in_the_svg(show_run: dict) -> None:
    state = show_run["state"]
    assert state["c60Default"]["shown"]["bonds"] is True
    assert state["bondsOff"]["checks"] is False
    assert state["bondsOff"]["shown"]["bonds"] is False
    assert state["bondsOff"]["atoms"] is True, "Atoms stays on"
    svg = show_run["svg"]
    assert svg["bondsOffPaths"] < svg["bondsOnPaths"], svg


def test_ticking_bonds_back_restores_the_bonds_exactly(show_run: dict) -> None:
    assert show_run["state"]["bondsBack"]["shown"]["bonds"] is True
    assert show_run["svg"]["bondsBackSameAsOn"] is True


def test_bonds_off_keeps_the_displacement_arrows_on_the_stage_and_in_the_svg(show_run: dict) -> None:
    arrows = show_run["arrows"]
    assert arrows["bondsOffShown"]["bonds"] is False and arrows["bondsOffShown"]["arrows"] is True
    assert arrows["bondsOffPaths"] < arrows["bondsOnPaths"], arrows
    # With Atoms and Shapes off too, the export holds only the bonds (on) or only the arrows (bonds off).
    assert arrows["aloneShown"]["bonds"] is False and arrows["aloneShown"]["arrows"] is True
    assert 0 < arrows["aloneBondsOff"] < arrows["aloneBondsOn"], arrows


def test_a_click_on_a_polyhedron_picks_it_only_while_the_shapes_are_shown(show_run: dict) -> None:
    pick = show_run["pick"]
    assert pick["picked"] is True, "no click on the stage picked a polyhedron"
    assert pick["shapesOn"] is True
    assert pick["shapesOff"] is False, pick.get("info")


def test_shapes_off_hides_the_polyhedra_on_the_stage_and_in_the_svg(show_run: dict) -> None:
    assert show_run["state"]["shapesOff"]["shown"]["shapes"] is False
    svg = show_run["svg"]
    assert svg["shapesOffPaths"] < svg["shapesOnPaths"], svg


def test_ticking_shapes_back_restores_them_exactly(show_run: dict) -> None:
    assert show_run["state"]["shapesBack"]["shown"]["shapes"] is True
    assert show_run["svg"]["shapesBackSameAsOn"] is True


def test_the_page_raised_no_errors(show_run: dict) -> None:
    assert show_run["pageErrors"] == []
