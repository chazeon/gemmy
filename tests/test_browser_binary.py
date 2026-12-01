"""Dropped binary trajectories in headless Chrome (ui/structure-load.ts loadBinary).

A DCD dropped alone says what it needs; an XTC with its extended XYZ topology plays its five frames; a cut DCD with its
topology plays four, and the note says the last frame was dropped. The fixtures are web/test/fixtures/binary/
(scripts/make_binary_fixtures.mjs). Desktop only; run with `scripts/check.sh --browser` (marker `browser`), with Chrome
and Node 22 as tests/test_browser.py needs.
"""

from __future__ import annotations

import json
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
DRIVER = ROOT / "tests" / "browser" / "binary.mjs"
FIXTURES = ROOT / "web" / "test" / "fixtures" / "binary"
CONFIG = ROOT / "examples" / "stishovite" / "config.toml"
DROPPED = ["orth.dcd", "orth.xtc", "topo6.xyz", "cut836.dcd", "multi.gro", "multi.pdb", "changing.gro", "topo6.pdb.gz"]


@pytest.fixture(scope="module")
def binary_run(tmp_path_factory):
    """Builds the hosted viewer, serves the binary fixtures beside it, runs the driver, and returns its JSON."""
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed for the browser driver")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("binary")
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
    for name in DROPPED:
        shutil.copy(FIXTURES / name, drop / name)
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
            assert run.returncode == 0, f"the binary driver failed:\n{run.stderr[-4000:]}"
            return json.loads(run.stdout)
        pytest.skip("WebGL 2 did not start, even with SwiftShader")
    finally:
        _stop(server)


def test_a_dcd_dropped_alone_says_it_needs_its_topology(binary_run: dict) -> None:
    assert binary_run["missingTopology"] is True


def test_an_xtc_with_its_topology_plays_its_five_frames(binary_run: dict) -> None:
    assert binary_run["xtc"] == {"frameCount": 5, "reading": False}


def test_a_held_binary_read_spans_the_whole_run_before_any_frame_loads(binary_run: dict) -> None:
    assert binary_run["held"] == {"frameCount": 5, "exactCount": True, "loadedFrames": 0}


def test_a_cut_dcd_plays_its_complete_frames_and_says_so(binary_run: dict) -> None:
    assert binary_run["cut"] == {"frameCount": 4, "reading": False}
    assert binary_run["note"] is True


def test_a_gro_or_pdb_of_three_frames_plays_as_a_trajectory_on_its_own(binary_run: dict) -> None:
    assert binary_run["gro"] == {"frameCount": 3, "reading": False}
    assert binary_run["pdb"] == {"frameCount": 3, "reading": False}


def test_a_gro_whose_atom_count_changes_names_the_frame(binary_run: dict) -> None:
    assert binary_run["changing"] is True


def test_an_xtc_with_a_gzipped_pdb_topology_plays_its_five_frames(binary_run: dict) -> None:
    assert binary_run["gzipTopology"] == {"frameCount": 5, "reading": False}


def test_an_xtc_with_a_plain_gro_topology_over_the_size_limit_plays_its_five_frames(binary_run: dict) -> None:
    # Only the GRO's first frame is the topology (R3.2): its size is not the limit's business.
    assert binary_run["largeTopology"] == {"frameCount": 5, "reading": False}


def test_an_xtc_with_a_byte_order_mark_pdb_topology_plays_its_five_frames(binary_run: dict) -> None:
    # The mark is cut off before chemfiles reads the topology, which would skip its first atom record.
    assert binary_run["bomTopology"] == {"frameCount": 5, "reading": False}
