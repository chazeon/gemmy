"""The format card in headless Chrome (ui/format-flow.ts, react/format-form.tsx, docs/ui.md "A file whose name does not
say its format"): a LAMMPS dump named traj.atom, with its type map in dump.toml, shows the card with LAMMPS dump
preselected, and Open plays it as a trajectory with ten frames; a POSCAR named frames.txt shows the card with no
guess, Open is disabled, and VASP POSCAR opens it; a POSCAR named wrong.txt read as a LAMMPS dump shows the read's
error on the card, which stays open until VASP is chosen. A gallery card whose file has such a name asks on its own tab,
and Open loads that tab again with the choice. Desktop only (1280 x 800, light), with the mouse. Run with
`scripts/check.sh --browser` (marker `browser`). The driver is tests/browser/format.mjs and needs Chrome and Node 22
as tests/test_browser.py does. The card's screenshot goes to the folder named by GEMMY_FORMAT_SHOTS, when it is set.
"""

from __future__ import annotations

import json
import os
import random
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
DRIVER = ROOT / "tests" / "browser" / "format.mjs"
POSCAR = ROOT / "examples" / "stishovite" / "POSCAR"
CONFIG = ROOT / "examples" / "stishovite" / "config.toml"
FRAMES = 10
CELL = 6.0
SHOTS_ENV = "GEMMY_FORMAT_SHOTS"
# The dump's types, in the config dropped with it (named after the dump, so it is picked for it).
DUMP_TYPES = '[types]\n1 = "Fe1"\n2 = "O1"\n'


def _lammps_dump(frames: int, seed: int) -> str:
    """A LAMMPS dump of four atoms of types 1 and 2, scaled coordinates, wrapped into the box."""
    rng = random.Random(seed)
    position = [[rng.random() for _ in range(3)] for _ in range(4)]
    text = []
    for step in range(frames):
        for atom in position:
            for axis in range(3):
                atom[axis] = (atom[axis] + rng.gauss(0, 0.01)) % 1.0
        rows = "\n".join(
            f"{index + 1} {1 if index % 2 == 0 else 2} {x:.6f} {y:.6f} {z:.6f}"
            for index, (x, y, z) in enumerate(position)
        )
        text.append(
            f"ITEM: TIMESTEP\n{step * 10}\nITEM: NUMBER OF ATOMS\n4\n"
            f"ITEM: BOX BOUNDS pp pp pp\n0.0 {CELL}\n0.0 {CELL}\n"
            f"0.0 {CELL}\nITEM: ATOMS id type xs ys zs\n{rows}\n"
        )
    return "".join(text)


@pytest.fixture(scope="module")
def format_run(tmp_path_factory):
    """Builds the hosted viewer with the files the run drops beside it in drop/; runs the driver; returns its JSON."""
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed for the browser driver")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("format")
    site = work / "site"
    # The hosted viewer has the compiler and the motion worker: a single-file page cannot compile a structure. Its one
    # gallery card opens a POSCAR named frames.txt, so the format card asks for it on a gallery tab.
    card = work / "card"
    card.mkdir()
    shutil.copy(POSCAR, card / "frames.txt")
    config_text = CONFIG.read_text(encoding="utf-8").replace('structure = "POSCAR"', 'structure = "frames.txt"')
    (card / "config.toml").write_text(config_text, encoding="utf-8")
    (work / "gallery" / "frames").mkdir(parents=True)
    (work / "gallery" / "frames" / "gallery.json").write_text('{"title": "Frames", "description": "A card"}')
    (work / "thumbs").mkdir()
    shutil.copy(ROOT / "docs" / "images" / "gallery" / "stishovite.png", work / "thumbs" / "frames.png")
    subprocess.run(
        [str(gemmy), "compile", str(card / "config.toml"), "--out", str(work / "frames.json")],
        check=True,
        capture_output=True,
    )
    subprocess.run(
        [
            str(gemmy),
            "view",
            "--hosted",
            str(work / "frames.json"),
            "--structure",
            f"frames={card / 'config.toml'}",
            "--gallery",
            str(work / "gallery"),
            "--thumbnails",
            str(work / "thumbs"),
            "--out",
            str(site),
        ],
        check=True,
        capture_output=True,
    )
    drop = site / "drop"
    drop.mkdir()
    (drop / "traj.atom").write_text(_lammps_dump(FRAMES, seed=4), encoding="utf-8")
    (drop / "dump.toml").write_text(DUMP_TYPES, encoding="utf-8")
    shutil.copy(POSCAR, drop / "frames.txt")
    shutil.copy(POSCAR, drop / "wrong.txt")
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
            assert run.returncode == 0, f"the format driver failed:\n{run.stderr[-4000:]}"
            return json.loads(run.stdout)
        pytest.skip("WebGL 2 did not start, even with SwiftShader")
    finally:
        _stop(server)


def _drive(chrome: str, work: Path, flags: list[str], base: str, shots: str | None) -> subprocess.CompletedProcess:
    """One Chrome, started with `flags`, runs the format driver on the page at `base`; then it is ended."""
    with chrome_devtools(chrome, work, flags) as devtools:
        args = ["node", str(DRIVER), str(devtools), base, str(FRAMES)]
        if shots:
            args.append(shots)
        return subprocess.run(args, capture_output=True, text=True, timeout=900)


def test_a_lammps_dump_with_no_name_is_preselected_and_plays(format_run: dict) -> None:
    guessed = format_run["guessed"]
    assert guessed["title"] == "traj.atom"
    assert guessed["selected"] == "LAMMPS dump"
    assert guessed["openDisabled"] is False
    opened = format_run["opened"]
    assert opened["card"] is None, "the card stays up after Open"
    assert opened["player"]["frameCount"] == FRAMES
    assert opened["player"]["loadedFrames"] == FRAMES
    assert opened["readout"] == f"1 / {FRAMES}"


def test_a_poscar_with_no_name_has_no_guess_and_opens_as_vasp(format_run: dict) -> None:
    unguessed = format_run["unguessed"]
    assert unguessed["title"] == "frames.txt"
    assert unguessed["selected"] == "Choose a format", "no guess: the Select shows its placeholder"
    assert unguessed["openDisabled"] is True
    assert format_run["structure"] == {"card": None, "title": "gemmy: frames.txt"}


def test_a_wrong_format_shows_its_error_on_the_card_and_the_card_stays(format_run: dict) -> None:
    wrong = format_run["wrong"]
    assert wrong["title"] == "wrong.txt"
    assert wrong["selected"] == "LAMMPS dump"
    assert "wrong.txt" in wrong["alert"] and "LAMMPS dump" in wrong["alert"]
    assert format_run["retried"] == {"card": None, "title": "gemmy: wrong.txt"}
    assert format_run["pageErrors"] == []


def test_a_gallery_tab_takes_the_format_choice_and_opens(format_run: dict) -> None:
    # The gallery card's file name takes no format: its card asks, and Open loads the tab again with the choice.
    gallery = format_run["gallery"]
    assert gallery["card"] is True
    assert gallery["title"] == "gemmy: frames.txt"
