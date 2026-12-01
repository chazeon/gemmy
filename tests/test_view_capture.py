"""Capture mode (?capture=1, web/src/ui/capture.ts) in headless Chrome: the page draws the stage alone, and window.gemmy
sets the view and exports a picture. Run with `scripts/check.sh --browser`."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import pytest

from test_browser import (
    CHROME,
    ROOT,
    _devtools_port,
    _free_port,
    _node_ok,
    _program,
    _stop,
    _wait_for_port,
    renderer_flag_sets,
)

pytestmark = pytest.mark.browser

SCRIPT = ROOT / "tests" / "browser" / "capture.mjs"
WIDTH, HEIGHT = 480, 320
PNG_SCALE = 2  # the PNG is twice the stage (ui/export.ts)


def _run(chrome: str, flags: list[str], work: Path, port: int, page: str) -> subprocess.CompletedProcess:
    profile = Path(tempfile.mkdtemp(prefix="chrome-", dir=work))
    process = subprocess.Popen(
        [chrome, "--headless=new", "--remote-debugging-port=0", f"--user-data-dir={profile}", "--no-first-run",
         "--no-default-browser-check", "--mute-audio", *flags, "about:blank"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )  # fmt: skip
    try:
        devtools = _devtools_port(profile, process)
        url = f"http://127.0.0.1:{port}/{page}?capture=1"
        return subprocess.run(["node", str(SCRIPT), str(devtools), url], capture_output=True, text=True, timeout=120)
    finally:
        _stop(process)


@pytest.fixture(scope="module")
def capture_run(tmp_path_factory) -> dict:
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("capture")
    example = ROOT / "examples" / "stishovite" / "config.toml"
    subprocess.run([str(gemmy), "compile", str(example), "--out", str(work / "scene.json")], check=True)
    subprocess.run([str(gemmy), "view", str(work / "scene.json"), "--out", str(work / "view.html")], check=True)
    # A scene whose window is its unit cell: the stishovite structure with no [cells] box (its cell edges are clear of
    # the atoms, so the traced export draws them).
    whole = work / "whole"
    whole.mkdir()
    shutil.copy(ROOT / "examples" / "stishovite" / "POSCAR", whole / "POSCAR")
    (whole / "config.toml").write_text('structure = "POSCAR"\n', encoding="utf-8")
    subprocess.run([str(gemmy), "compile", str(whole / "config.toml"), "--out", str(work / "whole.json")], check=True)
    subprocess.run([str(gemmy), "view", str(work / "whole.json"), "--out", str(work / "view-whole.html")], check=True)
    port = _free_port()
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(work)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        _wait_for_port(port, server)
        for flags in renderer_flag_sets():
            run = _run(chrome, flags, work, port, "view.html")
            if run.stdout.strip():
                result = json.loads(run.stdout)
                whole = _run(chrome, flags, work, port, "view-whole.html")
                result["wholeDisplaySvg"] = json.loads(whole.stdout)["displaySvg"]
                return result
        pytest.fail(f"the capture scenario printed nothing:\n{run.stderr[-2000:]}")
    finally:
        _stop(server)


def test_capture_page_has_no_ui(capture_run: dict) -> None:
    assert "error" not in capture_run, capture_run.get("error")
    assert capture_run["ui"] == {"overlayChildren": 0, "controls": 0, "canvases": 1}


def test_set_changes_the_state(capture_run: dict) -> None:
    assert capture_run["before"]["unitCell"] is True
    assert capture_run["after"]["unitCell"] is False
    assert capture_run["after"]["theme"] == "light"
    assert capture_run["after"]["transparent"] is True


def test_the_axes_toggle_puts_the_triad_in_the_svg_or_leaves_it_out(capture_run: dict) -> None:
    assert capture_run["before"]["axes"] is True
    assert capture_run["svg"] == {"shown": True, "hidden": False, "state": False}


def test_the_display_box_toggle_draws_one_solid_lighter_path_in_the_svg(capture_run: dict) -> None:
    assert capture_run["displaySvg"] == {"off": 0, "on": 1, "state": True}


def test_a_display_box_equal_to_the_unit_cell_is_drawn_in_the_svg_when_the_toggle_is_on(capture_run: dict) -> None:
    assert capture_run["wholeDisplaySvg"] == {"off": 0, "on": 1, "state": True}


def test_png_export_has_the_stage_size(capture_run: dict) -> None:
    assert capture_run["png"] == {"type": "image/png", "width": WIDTH * PNG_SCALE, "height": HEIGHT * PNG_SCALE}
