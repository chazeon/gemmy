"""The views that read point positions follow the frame (web/src/ui/picking.ts, readout.ts, export.ts;
docs/plans/motion.md section 10.7d), in headless Chrome on the desktop layout with mouse input. A synthetic
trajectory is dropped on the hosted viewer (scripts/make_trajectory.py), an atom is picked, and the last frame
is shown: the highlight and the details card moved with the atom, Center brings the atom to the middle of the
screen, and an SVG export at the last frame differs from frame 1's. Run with `scripts/check.sh --browser`
(marker `browser`). The driver is tests/browser/followview.mjs and needs Chrome and Node 22 as
tests/test_browser.py does (GEMMY_CHROME names the binary)."""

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

pytestmark = pytest.mark.browser

ROOT = Path(__file__).resolve().parents[1]
DRIVER = ROOT / "tests" / "browser" / "followview.mjs"
MAKE_TRAJECTORY = ROOT / "scripts" / "make_trajectory.py"
CONFIG = ROOT / "examples" / "stishovite" / "config.toml"
ATOMS = 30
FRAMES = 20
# A displacement (in angstroms) above which a position counts as moved.
MOVED_ABOVE = 1e-6
# The Center button brings the atom to the middle of the screen: normalized device coordinates within this of 0, 0.
CENTERD_WITHIN = 0.02


@pytest.fixture(scope="module")
def followview_run(tmp_path_factory):
    """Builds the hosted viewer with a trajectory dropped beside it; runs the driver; returns its JSON."""
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed for the browser driver")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("followview")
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
    subprocess.run(
        [sys.executable, str(MAKE_TRAJECTORY), str(drop / "traj.xyz"), "--atoms", str(ATOMS), "--frames", str(FRAMES)],
        check=True,
        capture_output=True,
    )
    port = _free_port()
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(site)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        _wait_for_port(port, server)
        for flags in renderer_flag_sets():
            run = _drive(chrome, work, flags, f"http://127.0.0.1:{port}/")
            if run.returncode == DRIVER_NO_WEBGL:
                continue
            assert run.returncode == 0, f"the follow-the-frame driver failed:\n{run.stderr[-4000:]}"
            return json.loads(run.stdout)
        pytest.skip("WebGL 2 did not start, even with SwiftShader")
    finally:
        _stop(server)


def _drive(chrome: str, work: Path, flags: list[str], base: str) -> subprocess.CompletedProcess:
    """One Chrome, started with `flags`, runs the driver on the page at `base`; then it is ended."""
    downloads = work / "downloads"
    with chrome_devtools(chrome, work, flags) as devtools:
        args = ["node", str(DRIVER), str(devtools), base, str(FRAMES), str(downloads)]
        return subprocess.run(args, capture_output=True, text=True, timeout=900)


def _distance(a: list[float], b: list[float]) -> float:
    return math.dist(a, b)


def test_the_highlight_moves_with_its_atom(followview_run: dict) -> None:
    first = followview_run["highlight"]["frameOne"]
    last = followview_run["highlight"]["last"]
    assert first is not None and last is not None, "an atom is picked, so its highlight is on the scene"
    assert _distance(first["center"], last["center"]) > MOVED_ABOVE


def test_the_details_card_shows_the_shown_frames_coordinates(followview_run: dict) -> None:
    first = followview_run["card"]["frameOne"]
    last = followview_run["card"]["last"]
    # The card's text is its title, then its rows (Fractional, then Cartesian ...). The same atom is picked, so the
    # title is the same, and the rows (the coordinates) are the last frame's.
    assert first.split("Fractional")[0] == last.split("Fractional")[0]
    assert first.split("Fractional")[1] != last.split("Fractional")[1]


def test_center_brings_the_moved_atom_to_the_middle(followview_run: dict) -> None:
    centered = followview_run["highlight"]["centered"]
    assert centered is not None
    assert abs(centered["ndc"][0]) < CENTERD_WITHIN
    assert abs(centered["ndc"][1]) < CENTERD_WITHIN


def test_an_svg_export_at_the_last_frame_differs_from_frame_one(followview_run: dict) -> None:
    frame_one = followview_run["svg"]["frameOne"]
    last = followview_run["svg"]["last"]
    assert frame_one.startswith("<svg")
    assert last.startswith("<svg")
    assert frame_one != last
