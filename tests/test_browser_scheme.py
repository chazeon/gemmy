"""The color model, in headless Chrome (docs/ui.md "Colors: the config holds only choices").

A small PDB (OW, HW1, HW2, CA), a POSCAR crystal, a silica with two Si labels, a stishovite, a benzene and a water go
through every registered scheme and back to Auto, twice, with colors set by hand, the Bonds scheme switched, a scheme
change undone, and a config exported and dropped again. After each step the drawn colors (atoms, shapes, the halves of
the bonds) are compared with what the layers give: a label's own color, else its element's, else the scheme's; a shape
without a color takes its center's; a bond without a color is two halves in its atoms' colors, or gray. A color set
by hand is never touched by a scheme change. The driver is tests/browser/scheme.mjs. Run with
`scripts/check.sh --browser` (marker `browser`), with Chrome and Node 22 as tests/test_browser.py needs.
"""

from __future__ import annotations

import json
import math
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
from test_browser_labels import CONFIG, SMALL, WATER

pytestmark = pytest.mark.browser

ROOT = Path(__file__).resolve().parents[1]
DRIVER = ROOT / "tests" / "browser" / "scheme.mjs"
SCHEMES = ROOT / "src" / "gemmy" / "schemes"
ROCKSALT = ROOT / "tests" / "fixtures" / "rocksalt" / "POSCAR"
SILICA = ROOT / "tests" / "fixtures" / "mixed-labels" / "silica" / "POSCAR"
STISHOVITE = ROOT / "examples" / "stishovite" / "POSCAR"
TOLERANCE = 2.0 / 255
# The element each label of the small PDB stands for.
ELEMENT = {"OW": "O", "HW1": "H", "HW2": "H", "CA": "C"}
RED = [1.0, 0.0, 0.0, 1.0]
GREEN = [0.0, 1.0, 0.0, 1.0]
MAGENTA = [1.0, 0.0, 1.0, 1.0]
BOND_GRAY = [0.85, 0.85, 0.85, 1.0]  # the "bond" material of configs/default.json (config.py BOND_COLOR)
WHITE = [1.0, 1.0, 1.0, 1.0]


def _benzene() -> str:
    """Benzene as a PDB with no cell: six carbons on a 1.40 A circle, a hydrogen out from each."""
    lines = []
    for i in range(6):
        angle = math.pi / 3 * i
        for name, radius in ((f"C{i + 1}", 1.40), (f"H{i + 1}", 2.48)):
            x, y = radius * math.cos(angle), radius * math.sin(angle)
            lines.append(f"ATOM  {len(lines) + 1:5d} {name:<4s} BNZ     1    {x:8.3f}{y:8.3f}{0.0:8.3f}  1.00  0.00\n")
    return "".join(lines)


@pytest.fixture(scope="module")
def scheme_run(tmp_path_factory):
    """Builds the hosted viewer with the files the run drops beside it in drop/; runs the driver; returns its JSON."""
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed for the browser driver")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("scheme")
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
    (drop / "small.pdb").write_text(SMALL, encoding="utf-8")
    (drop / "water.pdb").write_text(WATER, encoding="utf-8")
    (drop / "rocksalt.poscar").write_text(ROCKSALT.read_text(encoding="utf-8"), encoding="utf-8")
    (drop / "silica.poscar").write_text(SILICA.read_text(encoding="utf-8"), encoding="utf-8")
    (drop / "stishovite.poscar").write_text(STISHOVITE.read_text(encoding="utf-8"), encoding="utf-8")
    (drop / "benzene.pdb").write_text(_benzene(), encoding="utf-8")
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
                run = subprocess.run(args, capture_output=True, text=True, timeout=900)
            if run.returncode == DRIVER_NO_WEBGL:
                continue
            assert run.returncode == 0, f"the scheme driver failed:\n{run.stderr[-4000:]}"
            return json.loads(run.stdout)
        pytest.skip("WebGL 2 did not start, even with SwiftShader")
    finally:
        _stop(server)


def _table(scheme_id: str) -> dict[str, list[float]]:
    colors = json.loads((SCHEMES / f"{scheme_id}.json").read_text(encoding="utf-8"))["colors"]
    return {symbol: [int(hex_[i : i + 2], 16) / 255 for i in (1, 3, 5)] + [1.0] for symbol, hex_ in colors.items()}


@pytest.fixture(scope="module")
def names(scheme_run) -> dict[str, str]:
    """Dropdown text -> scheme id, from the registry's files (each has its id and name)."""
    found = {}
    for path in SCHEMES.glob("*.json"):
        data = json.loads(path.read_text(encoding="utf-8"))
        found[data["name"]] = data["id"]
    return {text: found[text] for text in scheme_run["options"] if text != "Auto"}


def _close(left, right) -> bool:
    return all(abs(a - b) <= TOLERANCE for a, b in zip(left, right, strict=True))


def _scheme_of(choice: str, names, auto: dict) -> dict[str, list[float]] | None:
    """The table a step's choice gives; None for Auto (the colors the file had on opening are the expected ones)."""
    return None if choice == "Auto" else _table(names[choice])


def _expected(auto: dict[str, list[float]], choice: str, names, overrides=None, elements=None) -> dict:
    """The colors of the four labels after switching to `choice`: a label's own color, else its element's set color,
    else the scheme's color of its element (Auto: the colors the file had on opening)."""
    overrides = overrides or {}
    elements = elements or {}
    colors = {}
    for label, element in ELEMENT.items():
        if label in overrides:
            colors[label] = overrides[label]
        elif element in elements:
            colors[label] = elements[element]
        elif choice == "Auto":
            colors[label] = auto[label]
        else:
            colors[label] = _table(names[choice])[element]
    return colors


def _check(step: dict, expected: dict[str, list[float]], what: str) -> None:
    for label, color in expected.items():
        assert _close(step["drawn"][label], color), f"{what}: {label} is drawn {step['drawn'][label]}, wants {color}"


def test_the_atoms_scheme_row_offers_auto_then_every_scheme_and_the_config_holds_the_choice(scheme_run, names) -> None:
    assert scheme_run["options"][0] == "Auto" and len(scheme_run["options"]) == 1 + len(names)
    for step in scheme_run["pdb"]:
        assert scheme_run["pdb"][0]["scheme"]["bonds"] == "atoms"
        expected = "auto" if step["choice"] == "Auto" else names[step["choice"]]
        assert step["scheme"]["atoms"] == expected, step["choice"]


def test_the_untouched_pdb_follows_every_scheme_and_returns_to_auto(scheme_run, names) -> None:
    auto = scheme_run["start"]["drawn"]
    for step in scheme_run["pdb"]:
        _check(step, _expected(auto, step["choice"], names), f"pdb {step['choice']}")
    assert scheme_run["pageErrors"] == []


def test_a_label_color_set_by_hand_is_kept_through_every_switch(scheme_run, names) -> None:
    auto = scheme_run["start"]["drawn"]
    for step in scheme_run["label"]:
        _check(step, _expected(auto, step["choice"], names, overrides={"HW1": RED}), f"label {step['choice']}")


def test_an_element_color_set_by_hand_is_kept_through_every_switch_and_tab_changes_change_nothing(
    scheme_run, names
) -> None:
    auto = scheme_run["start"]["drawn"]
    for step in scheme_run["element"]:
        expected = _expected(auto, step["choice"], names, overrides={"HW1": RED}, elements={"H": GREEN})
        _check(step, expected, f"element {step['choice']}")


def test_a_crystal_follows_every_scheme(scheme_run, names) -> None:
    for step in scheme_run["crystal"]:
        if step["choice"] == "Auto":
            continue
        table = _table(names[step["choice"]])
        # Mg is the center of the polyhedra, which hide it: the atoms drawn are the O, and the polyhedron is Mg's.
        assert _close(step["drawn"]["O"], table["O"]), f"crystal {step['choice']}: O"
        assert _close(_only(step["shapes"]), table["Mg"]), f"crystal {step['choice']}: the Mg polyhedron"


def _only(shapes: dict[str, list[float]]) -> list[float]:
    assert len(shapes) == 1, shapes
    return next(iter(shapes.values()))


def test_a_polyhedron_follows_its_center_through_scheme_element_and_label_colors(scheme_run) -> None:
    silica = scheme_run["silica"]
    assert _close(_only(silica["start"]["shapes"]), _table("vesta")["Si"])  # a crystal under Auto: VESTA
    assert _close(_only(silica["jmol"]["shapes"]), _table("jmol")["Si"])
    assert _close(_only(silica["element"]["shapes"]), RED)
    # The one polyhedron rule covers both Si labels; each polyhedron takes its own center label's color, so the Si
    # polyhedron is green and the Si_b one keeps the element's red (the label's wins over the element's).
    for step in ("label", "afterScheme"):  # the colors set by hand stay through a scheme change
        colors = silica[step]["shapeColors"]
        assert any(_close(c, GREEN) for c in colors) and any(_close(c, RED) for c in colors), step
        assert all(_close(c, GREEN) or _close(c, RED) for c in colors), step
    # Reset colors to scheme removes every color the reader set: the polyhedron follows VESTA's Si again.
    assert _close(_only(silica["reset"]["shapes"]), _table("vesta")["Si"])
    config = silica["resetConfig"]  # no color is left in the labels, the elements or the shape rules
    assert all(color is None for colors in config.values() for color in colors) and config["shapes"] == [None]


def test_a_polyhedron_color_set_by_hand_survives_every_switch(scheme_run) -> None:
    for step in scheme_run["handShape"]["steps"]:
        assert _close(_only(step["shapes"]), MAGENTA), f"handShape {step['choice']}"


def test_a_ring_follows_its_first_atom_and_an_element_color_set_by_hand(scheme_run, names) -> None:
    start = _only(scheme_run["ring"]["start"]["shapes"])
    for step in scheme_run["ring"]["steps"]:
        expected = start if step["choice"] == "Auto" else _table(names[step["choice"]])["C"]
        assert _close(_only(step["shapes"]), expected), f"ring {step['choice']}"
    for step in scheme_run["ringHand"]:
        assert _close(_only(step["shapes"]), GREEN), f"ringHand {step['choice']}"


def test_the_bonds_scheme_row_is_by_atoms_or_gray(scheme_run) -> None:
    bonds = scheme_run["bonds"]
    assert bonds["options"] == ["By atoms", "Gray", "White"] and bonds["shown"] == "By atoms"


def _halves(bond: dict, colors: dict[str, list[float]]):
    return colors[bond["a_label"]], bond["a"], colors.get(bond["b_label"]), bond["b"]


def test_bonds_are_two_halves_in_the_atoms_colors_or_gray(scheme_run) -> None:
    bonds = scheme_run["bonds"]
    drawn = bonds["atoms"]["drawn"]
    assert bonds["atoms"]["bonds"], "the water has bonds"
    for bond in bonds["atoms"]["bonds"]:
        assert _close(bond["a"], drawn[bond["a_label"]]) and _close(bond["b"], drawn[bond["b_label"]]), bond
    for bond in bonds["gray"]["bonds"]:
        assert _close(bond["a"], BOND_GRAY) and bond["b"] is None, bond
    assert bonds["gray"]["scheme"]["bonds"] == "gray"
    assert bonds["atomsAgain"]["bonds"] == bonds["atoms"]["bonds"]
    for bond in bonds["white"]["bonds"]:
        assert _close(bond["a"], WHITE) and bond["b"] is None, bond
    assert bonds["white"]["scheme"]["bonds"] == "white"
    assert bonds["whiteBack"]["bonds"] == bonds["atoms"]["bonds"]


def test_a_bond_color_set_by_hand_survives_the_bonds_and_the_atoms_scheme(scheme_run) -> None:
    bonds = scheme_run["bonds"]
    for key in ("handGray", "handAtoms", "handAtomsScheme"):
        mine = [bond for bond in bonds[key]["bonds"] if _close(bond["a"], MAGENTA)]
        assert mine and all(bond["b"] is None for bond in mine), key
    # The rule's own color is one piece; the other rule, if any, still follows the scheme.
    assert bonds["handAtomsScheme"]["scheme"]["atoms"] == "jmol"
    # Reset colors to scheme clears the bond rule's color as well: no magenta is left, the bonds are halves again.
    assert all(color is None for color in bonds["resetRules"])
    assert not any(_close(bond["a"], MAGENTA) for bond in bonds["reset"]["bonds"])
    assert all(bond["b"] is not None for bond in bonds["reset"]["bonds"])


def test_undoing_a_scheme_change_restores_the_scheme_and_its_colors(scheme_run) -> None:
    undo = scheme_run["undo"]
    assert undo["changed"]["shown"] == "Print" and undo["changed"]["drawn"] != undo["before"]["drawn"]
    # The new tab started from the choice this browser remembered (the last one made), and the restore returns to it.
    assert undo["restored"]["shown"] == undo["before"]["shown"] != "Print"
    assert undo["restored"]["scheme"] == undo["before"]["scheme"] != undo["changed"]["scheme"]
    assert undo["restored"]["drawn"] == undo["before"]["drawn"]


def test_export_then_import_keeps_following_the_scheme(scheme_run) -> None:
    exported, imported = scheme_run["exported"], scheme_run["imported"]
    assert exported["jmol"] == {"atoms": "jmol"} and exported["auto"] is None  # Auto is the absent table
    assert imported["jmol"]["shown"] == "Jmol"
    for label, element in ELEMENT.items():
        assert _close(imported["jmol"]["drawn"][label], _table("jmol")[element]), label
    # A config with no scheme opens in Auto, whatever scheme this browser remembers (the last choice here was Print).
    assert imported["auto"]["shown"] == "Auto"


def test_a_stored_choice_seeds_a_new_tab_whose_config_has_none(scheme_run) -> None:
    jmol = _table("jmol")
    assert scheme_run["stored"]["shown"] == "Jmol"
    for label, element in ELEMENT.items():
        assert _close(scheme_run["stored"]["drawn"][label], jmol[element]), f"stored {label}"
