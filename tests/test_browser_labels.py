"""Labels and their elements, in headless Chrome (docs/ui.md "Labels and their elements"). A small PDB opens with one
Atoms folder per label and no filter box; CA's element is changed in the dock and its color, its atoms and the
config's labels.elements follow; a PDB of 25 labels shows the filter box; a PDB with a label that has no element gets
the card, and Open with a pick writes labels.elements, Open with none draws the atoms as unknown. The driver is
tests/browser/labels.mjs; it saves screenshots to the folder named by GEMMY_LABEL_SHOTS when that is set. Desktop and
phone; run with `scripts/check.sh --browser` (marker `browser`), with Chrome and Node 22 as tests/test_browser.py needs.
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
DRIVER = ROOT / "tests" / "browser" / "labels.mjs"
SHOTS_ENV = "GEMMY_LABEL_SHOTS"
CONFIG = ROOT / "examples" / "stishovite" / "config.toml"

HEAD = "CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1\n"


def atom_line(serial: int, name: str, residue: str, x: float) -> str:
    return f"ATOM  {serial:5d} {name:<4s} {residue:>3s}     1    {x:8.3f}  10.000  10.000  1.00  0.00\n"


# A GROMACS-style PDB (blank element columns): a water and a protein carbon.
SMALL = HEAD + "".join(
    atom_line(i + 1, name, residue, 10.0 + 2 * i)
    for i, (name, residue) in enumerate([("OW", "SOL"), ("HW1", "SOL"), ("HW2", "SOL"), ("CA", "ALA")])
)
# A water with GROMACS names (OW, HW1, HW2 at 0.96 A from the oxygen) and a carbon far away.
WATER = (
    HEAD
    + "ATOM      1 OW   SOL     1      10.000  10.000  10.000  1.00  0.00\n"
    + "ATOM      2 HW1  SOL     1      10.960  10.000  10.000  1.00  0.00\n"
    + "ATOM      3 HW2  SOL     1      10.000  10.960  10.000  1.00  0.00\n"
    + "ATOM      4 CA   ALA     2      20.000  20.000  20.000  1.00  0.00\n"
)
# Twenty-five labels, C1 to C25, one atom each.
MANY = HEAD + "".join(atom_line(i, f"C{i}", "LIG", 3.0 + i) for i in range(1, 26))
# A label, QX, whose name and element column name no element.
UNKNOWN = HEAD + atom_line(1, "CA", "ALA", 10.0) + atom_line(2, "QX", "LIG", 12.0) + atom_line(3, "QX", "LIG", 14.0)


@pytest.fixture(scope="module")
def labels_run(tmp_path_factory):
    """Builds the hosted viewer with the files the run drops beside it in drop/; runs the driver; returns its JSON."""
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed for the browser driver")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("labels")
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
    for name, text in {
        "small.pdb": SMALL,
        "water.pdb": WATER,
        "many.pdb": MANY,
        "unknown.pdb": UNKNOWN,
        "unknown2.pdb": UNKNOWN,
        "unknown3.pdb": UNKNOWN,
    }.items():
        (drop / name).write_text(text, encoding="utf-8")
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
            assert run.returncode == 0, f"the labels driver failed:\n{run.stderr[-4000:]}"
            return json.loads(run.stdout)
        pytest.skip("WebGL 2 did not start, even with SwiftShader")
    finally:
        _stop(server)


def test_a_small_pdb_has_one_folder_per_label_and_no_filter_box(labels_run: dict) -> None:
    small = labels_run["small"]
    assert small["card"] is False
    assert sorted(small["folders"]) == ["CA", "HW1", "HW2", "OW"]
    assert small["filter"] is False
    # H has two labels (HW1, HW2), so the Atoms, Bonds and Shapes sections each have the two tabs.
    assert small["tabs"] == ["Elements", "Labels"] * 3
    assert small["summaries"] == ["O · 1", "H · 1", "H · 1", "C · 1"]


def test_the_elements_tab_styles_every_label_of_an_element_and_a_label_can_override_one_field(labels_run: dict) -> None:
    assert [t for t in labels_run["elementsTab"]["folders"] if t in ("H", "C", "O")] == ["H", "C", "O"]
    assert labels_run["elementsTab"]["summary"] == "2 labels · 2"
    assert "mixed" not in labels_run["elementsTab"]["mixedBefore"]
    # H's radius reaches HW1 and HW2 and leaves OW alone, and it is written to element_styles, not to the labels.
    radius = labels_run["hRadius"]["radius"]
    assert radius != labels_run["hRadius"]["before"]
    assert labels_run["hRadius"]["hw1"] == labels_run["hRadius"]["hw2"] == radius == labels_run["hRadius"]["written"]
    assert labels_run["hRadius"]["ow"] is True
    # HW1's own color recolors HW1 alone; its radius still follows H.
    assert labels_run["hw1Color"] == {
        "hw1": [1, 0, 0, 1],
        "hw2Same": True,
        "hw1Radius": True,
        "own": {"visible": None, "representation": None, "radius": None, "color": [1, 0, 0, 1], "material": None},
    }
    assert labels_run["mixed"] == {"color": "Color (mixed)", "radius": "Radius"}


def test_changing_the_element_of_a_label_recolors_it_and_writes_labels_elements(labels_run: dict) -> None:
    change = labels_run["change"]
    assert change["labelsElements"] == {"CA": "Ca"}
    assert change["colorChanged"] is True
    assert "Ca" in change["elements"]
    assert change["summary"] == "Ca · 1"


def test_a_file_of_many_labels_has_a_filter_box_that_cuts_the_folders(labels_run: dict) -> None:
    titles = labels_run["many"]["titles"]
    # Within an element the numbers sort as numbers: C1, C2, ... C9, C10, not C1, C10, C11.
    order = [title for title in labels_run["many"]["order"] if title.startswith("C") and title[1:].isdigit()]
    assert order == [f"C{n}" for n in range(1, 26)]
    assert labels_run["many"]["filter"] is True
    # The other sections' folders are in the list too; the labels are the C-and-a-number titles.
    labels = [title for title in titles if title.startswith("C") and title[1:].isdigit()]
    assert sorted(labels) == ["C2", "C20", "C21", "C22", "C23", "C24", "C25"]


def test_the_card_lists_only_the_labels_with_no_element_and_a_pick_is_written_to_the_config(labels_run: dict) -> None:
    assert labels_run["card"]["rows"] == ["QX · 2 atoms"]
    assert "Some atoms have no element" in labels_run["card"]["text"]
    assert labels_run["searchAll"] == 118  # every element but the dummy; "zinc" then left Zn alone
    assert labels_run["picked"]["config"] == {"QX": "Zn"}
    assert "Zn" in labels_run["picked"]["elements"]


def test_open_with_no_pick_draws_the_label_as_unknown(labels_run: dict) -> None:
    assert labels_run["unpicked"]["config"] == {}
    assert "X" in labels_run["unpicked"]["elements"]
    assert labels_run["pageErrors"] == []


def test_bonds_have_element_and_label_rules_and_a_label_rule_makes_the_element_rule_mixed(labels_run: dict) -> None:
    bonds = labels_run["bonds"]
    # Detect from radii writes one H-O element rule, not two label rules.
    assert bonds["detected"] == [["H", "O", "elements"]]
    assert "mixed" not in bonds["mixedBefore"]
    # The label rule HW1-OW is added on the Labels tab (a label rule, with the window of its pair).
    assert [rule[:3] for rule in bonds["added"]] == [["H", "O", "elements"], ["HW1", "OW", "labels"]]
    assert "HW1–OW" in bonds["labelsTabTitles"] and "H–O" not in bonds["labelsTabTitles"]
    # A bond-rule folder's header keeps its title in full, on one line, with no ellipsis.
    assert bonds["labelHeader"] == {"text": "HW1–OW", "clipped": False, "lines": 1}, bonds["labelHeader"]
    assert "H–O" in bonds["elementsTabTitles"] and "HW1–OW" not in bonds["elementsTabTitles"]
    # The H-O folder reads "mixed" on its window.
    assert bonds["mixedAfter"] == "Window (mixed)"


def test_a_second_rule_for_a_pair_is_the_folder_shown_last_of_its_pair_and_titled_by_its_window(
    labels_run: dict,
) -> None:
    folders = labels_run["bonds"]["second"]["state"]
    assert len(folders) == 2
    old, new = folders
    assert old["title"] != new["title"] and all(f["title"].startswith("H–O ") and "Å" in f["title"] for f in folders)
    assert new["open"] and new["flash"]  # the new rule is the one revealed
    assert old["open"] and not old["flash"]  # the old rule keeps its open state and does not flash


def test_a_tab_switch_keeps_the_clicked_tab_bar_where_it_is_on_screen(labels_run: dict) -> None:
    anchor = labels_run["tabAnchor"]
    assert anchor["bondsTabs"] == ["Elements", "Labels"]
    # The Labels tab of Bonds switches Atoms too: its tab bar's section grows (three elements, then four labels), yet
    # the Bonds tab bar the user clicked does not move on screen.
    assert anchor["atomsHeight"][0] != anchor["atomsHeight"][1]
    assert abs(anchor["bondsMove"]) < 2
