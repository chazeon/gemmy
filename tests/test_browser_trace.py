"""The SVG export's dashes on a motion frame, in headless Chrome (web/src/trace/traced.ts, motion-frame.ts; audit 3
item 4). A dashed Si-O bond is 6 A long on frame 1 and 12 A long on frame 2, and the canvas decides its dashes at rest,
so both frames have the same dashes. The SVG export, traced through the page's own export (ui/export.ts makeSvg) at the
shown frame's drawn positions, must show the canvas's dashes on each frame. Desktop only: run with
`scripts/check.sh --browser` (marker `browser`). The driver is tests/browser/trace.mjs, and needs Chrome and Node 22 as
tests/test_browser.py does.
"""

from __future__ import annotations

import json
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
from trajectory_text import extxyz_cartesian

pytestmark = pytest.mark.browser

ROOT = Path(__file__).resolve().parents[1]
DRIVER = ROOT / "tests" / "browser" / "trace.mjs"
CONFIG = ROOT / "examples" / "stishovite" / "config.toml"
CELL = 40.0
SI_X = 5.0
O_FRAME_ONE = 11.0  # 6 A from the Si
O_FRAME_TWO = 17.0  # 12 A from the Si
O_FRAME_THREE = 25.0  # 20 A from the Si: past the bond's break length (15 A and its hysteresis), so it is hidden
# A rule that holds the bond at both lengths (the break is past 15 A) and is drawn dashed.
TRACE_CONFIG = (
    '[[bonds]]\na = "Si"\nb = "O"\nmin = 1.0\nmax = 15.0\nradius = 0.1\nmaterial = "covalent"\nstyle = "dashed"\n'
)
LATTICE = f'"{CELL} 0 0 0 {CELL} 0 0 0 {CELL}"'


def _trace_walk() -> str:
    """Three frames of one Si and one O on the x axis: the O is 6 A away, then 12 A, then 20 A."""
    frames = [(O_FRAME_ONE, "O"), (O_FRAME_TWO, "O"), (O_FRAME_THREE, "O")]
    return "".join(
        extxyz_cartesian(LATTICE, "T T T", [("Si", SI_X, 20.0, 20.0), (element, x, 20.0, 20.0)])
        for x, element in frames
    )


@pytest.fixture(scope="module")
def trace_run(tmp_path_factory):
    """Builds the hosted viewer, drops the walk with its config, runs the driver; returns its JSON."""
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed for the browser driver")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("trace")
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
    (drop / "trace.xyz").write_text(_trace_walk(), encoding="utf-8")
    (drop / "trace.toml").write_text(TRACE_CONFIG, encoding="utf-8")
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
            assert run.returncode == 0, f"the trace driver failed:\n{run.stderr[-4000:]}"
            return json.loads(run.stdout)
        pytest.skip("WebGL 2 did not start, even with SwiftShader")
    finally:
        _stop(server)


def _drive(chrome: str, work: Path, flags: list[str], base: str) -> subprocess.CompletedProcess:
    with chrome_devtools(chrome, work, flags) as devtools:
        return subprocess.run(["node", str(DRIVER), str(devtools), base], capture_output=True, text=True, timeout=900)


def test_the_player_is_on_frame_one_and_the_bond_has_dashes_on_the_canvas(trace_run: dict) -> None:
    first = trace_run["frames"][0]
    assert first["readout"] == "1 / 3"
    assert first["pieces"]["canvas"] > 0, trace_run


@pytest.mark.parametrize("index", [0, 1])
def test_the_svg_export_has_the_canvas_dashes_on_a_shown_frame(trace_run: dict, index: int) -> None:
    # Frame 2 is stretched to 12 A: the canvas decides its dashes at rest, so the trace must show the same count.
    frame = trace_run["frames"][index]
    assert frame["pieces"]["svg"] == frame["pieces"]["canvas"], trace_run


def test_the_stretched_frame_has_the_dashes_the_rest_frame_has(trace_run: dict) -> None:
    rest, stretched = trace_run["frames"][0]["pieces"], trace_run["frames"][1]["pieces"]
    assert stretched["canvas"] == rest["canvas"], trace_run


def test_a_hidden_bond_has_no_dashes_on_the_canvas_or_in_the_svg(trace_run: dict) -> None:
    last = trace_run["frames"][2]
    assert last["readout"] == "3 / 3"
    assert last["pieces"] == {"canvas": 0, "svg": 0}, trace_run
