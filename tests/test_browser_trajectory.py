"""Dropped trajectories in headless Chrome (ui/trajectory-load.ts, docs/plans/motion.md §10.7a): the player shows the
frames and paused on frame 1; a step moves the drawn points; playing advances the head; a recompile keeps the head; a
revisited file starts again; two drops back to back show the shown tab's own count; a gzip trajectory and a LAMMPS dump
with its type map play; a big trajectory played while it streams never wraps before the read ends; a single-frame POSCAR
takes the player away. Desktop only (1280 x 800, light). Run with `scripts/check.sh --browser` (marker `browser`). The
driver is tests/browser/trajectory.mjs and needs Chrome and Node 22 as tests/test_browser.py does. The screenshots at
frame 1 and the last frame go to the folder named by GEMMY_TRAJECTORY_SHOTS, when it is set.
"""

from __future__ import annotations

import gzip
import json
import math
import os
import random
import re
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
from trajectory_text import extxyz_cartesian

pytestmark = pytest.mark.browser

ROOT = Path(__file__).resolve().parents[1]
DRIVER = ROOT / "tests" / "browser" / "trajectory.mjs"
MAKE_TRAJECTORY = ROOT / "scripts" / "make_trajectory.py"
POSCAR = ROOT / "examples" / "stishovite" / "POSCAR"
CONFIG = ROOT / "examples" / "stishovite" / "config.toml"
# About thirty atoms and twenty frames, as the task asks: the nearest supercell of the stishovite cell is used.
ATOMS = 30
FRAMES = 20
# The other files the run drops: a second trajectory, a quick one, a LAMMPS dump (6 frames, 4 atoms, with its type map
# in dump.toml), and a big trajectory that streams in while it plays.
SECOND_FRAMES = 8
QUICK_FRAMES = 5
DUMP_FRAMES = 6
BIG_FRAMES = 6000
# A file still streaming when the run clicks past its end: long enough to read for seconds on a desktop.
STREAM_FRAMES = 1200
STREAM_ATOMS = 400
SHOTS_ENV = "GEMMY_TRAJECTORY_SHOTS"
CELL = 6.0


def _extxyz_walk(frames: int, atoms: int, seed: int) -> str:
    """A cubic extended XYZ trajectory: Si and O atoms walking at random, wrapped into the cell (as MD output is)."""
    rng = random.Random(seed)
    position = [[rng.uniform(0, CELL) for _ in range(3)] for _ in range(atoms)]
    text = []
    for _ in range(frames):
        for atom in position:
            for axis in range(3):
                atom[axis] = (atom[axis] + rng.gauss(0, 0.02)) % CELL
        rows = "\n".join(
            f"{'O' if index % 3 == 0 else 'Si'} {x:.6f} {y:.6f} {z:.6f}" for index, (x, y, z) in enumerate(position)
        )
        text.append(
            f'{atoms}\nLattice="{CELL} 0 0 0 {CELL} 0 0 0 {CELL}" Properties=species:S:1:pos:R:3 pbc="T T T"\n{rows}\n'
        )
    return "".join(text)


# A pair whose bond (a config rule, max 2.0 A) holds on frames 1-4 and 11-15 and breaks on 5-10: 1.8 A is within the
# cutoff, 2.3 A is beyond it by more than the 5 % hysteresis, and the break is longer than the debounce (3).
PAIR_FRAMES = 15
PAIR_BROKEN = range(4, 10)
PAIR_CONFIG = '[[bonds]]\na = "Si"\nb = "O"\nmin = 1.0\nmax = 2.0\nradius = 0.1\nmaterial = "covalent"\n'


def _pair_walk() -> str:
    """Si and O, 1.8 A apart along x, and 2.3 A apart on the frames the bond is broken, in a 10 A cubic cell."""
    text = []
    for frame in range(PAIR_FRAMES):
        gap = 2.3 if frame in PAIR_BROKEN else 1.8
        atoms = [("Si", 4.0, 5.0, 5.0), ("O", 4.0 + gap, 5.0, 5.0)]
        text.append(extxyz_cartesian('"10 0 0 0 10 0 0 0 10"', "T T T", atoms))
    return "".join(text)


def _walker_walk() -> str:
    """Si walks +x by 0.2 A a frame across the right edge of a 10 A cell (from 9.0 A), O waits behind."""
    text = []
    for frame in range(PAIR_FRAMES):
        atoms = [("Si", 9.0 + 0.2 * frame, 5.0, 5.0), ("O", 7.5, 5.0, 5.0)]
        text.append(extxyz_cartesian('"10 0 0 0 10 0 0 0 10"', "T T T", atoms))
    return "".join(text)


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


# The types of the dump, in the config dropped with it (named after the dump, so it is picked for it).
DUMP_TYPES = '[types]\n1 = "Fe1"\n2 = "O1"\n'

# A VASP XDATCAR of a fixed cell: one Fe that crosses the x face (its raw fraction wraps) and one O that stays.
XDATCAR_FRAMES = 6


def _xdatcar_walk(frames: int) -> str:
    text = "Fe O\n1.0\n  6.0 0.0 0.0\n  0.0 6.0 0.0\n  0.0 0.0 6.0\nFe O\n1 1\n"
    for k in range(frames):
        x = round((0.9 + 0.1 * k) % 1.0, 6)
        text += f"Direct configuration={k + 1:>6}\n{x} 0.5 0.5\n0.5 0.5 0.5\n"
    return text


@pytest.fixture(scope="module")
def trajectory_run(tmp_path_factory):
    """Builds the hosted viewer with the files the run drops beside it in drop/; runs the driver; returns its JSON."""
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed for the browser driver")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("trajectory")
    site = work / "site"
    # The hosted viewer has the compiler and the motion worker: a single-file page cannot compile a structure.
    subprocess.run(
        [str(gemmy), "compile", str(CONFIG), "--out", str(work / "stishovite.json")], check=True, capture_output=True
    )
    subprocess.run(
        [str(gemmy), "view", "--hosted", str(work / "stishovite.json"), "--out", str(site)],
        check=True,
        capture_output=True,
    )
    # The dropped files are served beside the page (the driver fetches drop/<name>), so they live in the site's folder.
    drop = site / "drop"
    drop.mkdir()
    traj = drop / "traj.xyz"
    subprocess.run(
        [sys.executable, str(MAKE_TRAJECTORY), str(traj), "--atoms", str(ATOMS), "--frames", str(FRAMES)],
        check=True,
        capture_output=True,
    )
    (drop / "traj8.xyz").write_text(_extxyz_walk(SECOND_FRAMES, 12, seed=1), encoding="utf-8")
    (drop / "quick.xyz").write_text(_extxyz_walk(QUICK_FRAMES, 12, seed=2), encoding="utf-8")
    (drop / "five.xyz").write_text(_extxyz_walk(QUICK_FRAMES, 12, seed=3), encoding="utf-8")
    (drop / "big.xyz").write_text(_extxyz_walk(BIG_FRAMES, 30, seed=3), encoding="utf-8")
    (drop / "traj.xyz.gz").write_bytes(gzip.compress(traj.read_bytes()))
    (drop / "dump.dump").write_text(_lammps_dump(DUMP_FRAMES, seed=4), encoding="utf-8")
    (drop / "dump.toml").write_text(DUMP_TYPES, encoding="utf-8")
    (drop / "XDATCAR").write_text(_xdatcar_walk(XDATCAR_FRAMES), encoding="utf-8")
    (drop / "walker.xyz").write_text(_walker_walk(), encoding="utf-8")
    (drop / "pair.xyz").write_text(_pair_walk(), encoding="utf-8")
    (drop / "stream.xyz").write_text(_extxyz_walk(STREAM_FRAMES, STREAM_ATOMS, seed=5), encoding="utf-8")
    (drop / "pair.toml").write_text(PAIR_CONFIG, encoding="utf-8")
    shutil.copy(POSCAR, drop / "POSCAR")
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
            assert run.returncode == 0, f"the trajectory driver failed:\n{run.stderr[-4000:]}"
            return json.loads(run.stdout)
        pytest.skip("WebGL 2 did not start, even with SwiftShader")
    finally:
        _stop(server)


def _drive(chrome: str, work: Path, flags: list[str], base: str, shots: str | None) -> subprocess.CompletedProcess:
    """One Chrome, started with `flags`, runs the trajectory driver on the page at `base`; then it is ended."""
    with chrome_devtools(chrome, work, flags) as devtools:
        args = ["node", str(DRIVER), str(devtools), base, str(FRAMES)]
        if shots:
            args.append(shots)
        return subprocess.run(args, capture_output=True, text=True, timeout=900)


def test_the_player_appears_with_every_frame_paused_on_frame_one(trajectory_run: dict) -> None:
    dropped = trajectory_run["dropped"]
    assert dropped["player"] == {
        "frameCount": FRAMES,
        "loadedFrames": FRAMES,
        "t": 0,
        "playing": False,
        "reading": False,
    }
    assert dropped["motion"] == "paused"
    assert dropped["readout"] == f"1 / {FRAMES}"
    assert dropped["bar"] is True
    assert trajectory_run["pointCount"] > 0, "the drawn scene has points the motion moves"


def test_the_period_key_steps_a_frame_and_the_points_move(trajectory_run: dict) -> None:
    stepped = trajectory_run["stepped"]
    assert stepped["player"]["t"] == pytest.approx(1)
    assert stepped["player"]["playing"] is False
    assert stepped["readout"] == f"2 / {FRAMES}"
    assert stepped["moved"] > 0, "no drawn point moved between frame 1 and frame 2"


def test_playing_advances_the_head_and_space_pauses_it(trajectory_run: dict) -> None:
    assert trajectory_run["playing"]["playing"] is True
    assert trajectory_run["playing"]["t"] > 2
    assert trajectory_run["paused"]["playing"] is False


def test_the_last_frame_is_reached_and_read_as_the_last(trajectory_run: dict) -> None:
    assert trajectory_run["last"]["player"]["t"] == pytest.approx(FRAMES - 1)
    assert trajectory_run["last"]["readout"] == f"{FRAMES} / {FRAMES}"


def test_a_recompile_mid_play_keeps_the_head_and_the_points(trajectory_run: dict) -> None:
    recompiled = trajectory_run["recompiled"]
    assert recompiled["attachedAgain"] is True, "the config edit did not recompile the scene"
    assert recompiled["player"]["t"] == pytest.approx(5), "the recompile moved the head"
    assert recompiled["readout"] == f"6 / {FRAMES}"
    assert recompiled["largestDifference"] < 1e-6, "the drawn points moved on the recompile"


def test_a_recompile_while_paused_keeps_the_selection_on_the_head(trajectory_run: dict) -> None:
    # Audit 3 item 3: the scene is replaced while paused on frame 6 with an atom picked. The new meshes are moved to the
    # head, and the highlight and the card follow it, not the rest positions of frame 1.
    recompiled = trajectory_run["recompiled"]
    highlight = recompiled["highlight"]
    moved = math.dist(highlight["frameOne"], highlight["before"])
    assert moved > 1e-3, "the picked atom does not move from frame 1 to the head, so the check would not tell"
    assert math.dist(highlight["before"], highlight["after"]) < 1e-6, "the highlight stayed where frame 1 is"
    assert recompiled["card"]["after"] == recompiled["card"]["before"], "the card stayed on frame 1"
    # The same after a rebake (Ignore blips changed, the bake replaces the scene) while still paused on the head.
    rebaked = trajectory_run["rebaked"]
    assert rebaked["readout"] == f"6 / {FRAMES}"
    assert math.dist(rebaked["highlight"]["before"], rebaked["highlight"]["after"]) < 1e-6, (
        "the rebake moved the highlight"
    )
    assert rebaked["card"]["after"] == rebaked["card"]["before"], "the card changed on the rebake"


def test_a_late_frame_keeps_the_highlight_and_the_card_through_a_bake_and_a_recompile(trajectory_run: dict) -> None:
    # Paused on the last frame but one, with the atom picked: the presenter draws the highlight and the card from the
    # one snapshot of the head, so a bake and a recompile leave them at that frame's positions, not at frame 1's.
    late = trajectory_run["late"]
    assert late["readout"] == f"{late['frame']} / {FRAMES}"
    assert late["player"]["t"] == pytest.approx(late["frame"] - 1)
    moved = math.dist(late["frameOne"], late["highlight"]["before"])
    assert moved > 1e-3, "the picked atom does not move to the late frame, so the check would not tell"
    for step in ("rebaked", "recompiled"):
        assert math.dist(late["highlight"]["before"], late["highlight"][step]) < 1e-6, f"the {step} moved the highlight"
        assert late["card"][step] == late["card"]["before"], f"the card changed on the {step}"
    assert late["readoutAfter"] == late["readout"]


def test_a_failed_read_on_a_late_frame_puts_the_highlight_back_on_frame_one(trajectory_run: dict) -> None:
    # The read fails with the head on the late frame and the atom picked: the scene is drawn at frame 1's rest
    # positions, and the highlight goes there too (playback/presenter.ts copies it when the motion stops), not left on
    # the late frame.
    stop = trajectory_run["lateStop"]
    assert math.dist(stop["frameOne"], stop["late"]) > 1e-3, (
        "the late frame does not move the atom, so the check would not tell"
    )
    assert math.dist(stop["frameOne"], stop["stopped"]) < 1e-6, (
        "the highlight stayed on the late frame after the read stopped"
    )


def test_a_second_file_shows_its_own_count(trajectory_run: dict) -> None:
    second = trajectory_run["second"]
    assert second["player"]["frameCount"] == SECOND_FRAMES
    assert second["readout"] == f"1 / {SECOND_FRAMES}"


def test_a_revisited_file_starts_again_from_its_first_frame(trajectory_run: dict) -> None:
    revisited = trajectory_run["revisited"]
    assert revisited["player"]["t"] == pytest.approx(0)
    assert revisited["player"]["frameCount"] == FRAMES
    assert revisited["readout"] == f"1 / {FRAMES}"


def test_two_drops_back_to_back_show_the_last_files_count(trajectory_run: dict) -> None:
    quick = trajectory_run["quick"]
    assert quick["player"]["frameCount"] == DUMP_FRAMES, "the shown tab is the dump, with its own frame count"
    assert quick["readout"] == f"1 / {DUMP_FRAMES}"


def test_a_gzip_trajectory_plays(trajectory_run: dict) -> None:
    gzipped = trajectory_run["gzip"]
    assert gzipped["player"]["frameCount"] == FRAMES
    assert gzipped["readout"] == f"1 / {FRAMES}"


def test_a_trajectory_shows_the_loading_bar_until_its_first_frames_arrive(trajectory_run: dict) -> None:
    loading = trajectory_run["loading"]
    held = loading["held"]
    assert loading["motion"] == "loading"
    assert held["busy"] == "true"
    assert held["disabled"] is True
    assert held["sliderDisabled"] is True
    assert held["loaded"] == "0%"
    assert held["readout"] == "1 / …"
    assert loading["spaceIgnored"] is True
    after = loading["after"]
    assert after["motion"] == "paused"
    assert after["held"]["box"] == held["box"], "the bar must not move when the frames arrive"


def test_a_vasp_xdatcar_plays_with_its_frame_count_and_no_timestep(trajectory_run: dict) -> None:
    xdatcar = trajectory_run["xdatcar"]
    assert xdatcar["player"]["frameCount"] == XDATCAR_FRAMES
    assert xdatcar["player"]["loadedFrames"] == XDATCAR_FRAMES
    assert xdatcar["player"]["playing"] is False and xdatcar["player"]["t"] > 1
    # The readout counts frames. The configuration number is no time, so the title has no timestep (R23).
    assert re.fullmatch(rf"\d+ / {XDATCAR_FRAMES}", xdatcar["readout"]), xdatcar["readout"]
    assert re.fullmatch(rf"Frame \d+ of {XDATCAR_FRAMES}", xdatcar["title"]), xdatcar["title"]


def test_a_streaming_trajectory_never_wraps_before_its_read_ends(trajectory_run: dict) -> None:
    streaming = trajectory_run["streaming"]
    assert streaming["readingSamples"] > 0, "the play state was never seen while the file was being read"
    assert streaming["wrapped"] is False, "the head moved back while the file was still being read"
    assert streaming["passedLoaded"] is False, "the head passed the frames read so far"
    final = streaming["final"]
    assert final["reading"] is False
    assert final["frameCount"] == BIG_FRAMES and final["loadedFrames"] == BIG_FRAMES


def test_a_bond_breaks_and_re_forms_in_the_player(trajectory_run: dict) -> None:
    bond = trajectory_run["bond"]
    assert bond["bakeShown"] is True, "the bake was never shown"
    assert bond["aliveBonds"] == [1, 0, 1], "the bond is not alive on frames 1, 7 and 13 as the pair's distances say"


def test_ignore_blips_in_the_motion_section_rebakes_without_a_read(trajectory_run: dict) -> None:
    retuned = trajectory_run["retuned"]
    assert retuned["aliveInGap"] == 1, "ignoring blips shorter than 7 frames did not fill the bond's six-frame gap"
    assert retuned["reads"] == 0, "a debounce change read the file again instead of re-running pass 2"


def test_a_rebake_whose_worker_cannot_start_keeps_the_frames_and_the_player(trajectory_run: dict) -> None:
    rebake = trajectory_run["rebake"]
    assert rebake["player"]["loadedFrames"] == PAIR_FRAMES, "the failed rebake dropped the frames"
    assert rebake["player"]["frameCount"] == PAIR_FRAMES, "the failed rebake dropped the player's run"
    assert rebake["motion"] != "none", "the failed rebake took the player away"
    assert rebake["bar"] is True


def test_a_single_frame_dropped_after_it_has_no_player(trajectory_run: dict) -> None:
    poscar = trajectory_run["poscar"]
    assert poscar["motion"] == "none"
    assert poscar["bar"] is False
    assert poscar["drawnPositions"] == 0, "the single frame has no motion on show"


def test_the_screenshots_are_taken_when_asked(trajectory_run: dict) -> None:
    folder = os.environ.get(SHOTS_ENV)
    if not folder:
        pytest.skip(f"set {SHOTS_ENV} to a folder to keep the screenshots")
    assert (Path(folder) / "frame-1.png").is_file()
    assert (Path(folder) / f"frame-{FRAMES}.png").is_file()


def test_a_pause_shows_the_head_frame_and_its_card_at_once(trajectory_run: dict) -> None:
    # The readout holds a frame for up to 160 ms while playing; a pause must show the paused head's frame at once, with
    # the card on that frame (playback/presenter.ts draws the snapshot each frame).
    for pause in trajectory_run["pauses"]:
        assert pause["paused"]["readout"] == pause["expected"]
        assert pause["paused"]["readout"] == pause["redrawn"]["readout"]
        assert pause["paused"]["card"] == pause["redrawn"]["card"]


def test_a_pick_flashes_its_folder_and_playback_leaves_the_dock_and_the_card_on_the_frame(trajectory_run: dict) -> None:
    # A second click on the picked object flashes its folder again. Two seconds of playback with the selection on show
    # flash nothing and touch no dock node: the dock follows picks, not the readout (ui/picking.ts, inspector.tsx).
    picks = trajectory_run["picks"]
    assert picks["secondClickFlashes"] == 1
    assert picks["playbackFlashes"] == 0
    assert picks["playbackDockMutations"] == 0
    assert picks["readoutChanges"] >= 3, "the head should have played: the readout changed too little to judge"
    # The card changes when the frame number does, on the same frames; the readout is throttled to 13 changes in 2 s.
    assert abs(picks["cardChanges"] - picks["readoutChanges"]) <= 1, picks["cardChanges"]
    assert picks["cardChanges"] <= 13, f"the card changed {picks['cardChanges']} times in 2 s"


def test_a_paused_click_past_the_end_of_a_streaming_file_lands_on_the_limit_and_stays(trajectory_run: dict) -> None:
    # The head lands on the hold limit (short of the frame clicked, while the file is still read), and the frames that
    # arrive after it move neither the head nor the readout.
    stream = trajectory_run["streamSeek"]
    assert stream["readingAtClick"] is True, (
        "the file was read before the click: the test is not about a streaming file"
    )
    assert stream["landedT"] < 0.9 * stream["frameCount"], "the click should be past the hold limit"
    assert stream["finalT"] == stream["landedT"], "the head moved as the rest of the file arrived"
    assert stream["distinctT"] == 1
    assert stream["distinctReadouts"] == 1, "the readout changed while the frames arrived"
    assert stream["playing"] is False
    assert stream["loadedAtEnd"] == stream["frameCount"]


def _flat(value: object) -> list[float]:
    """Every number in a nested list, in order."""
    if isinstance(value, list):
        return [number for item in value for number in _flat(item)]
    return [] if value is None else [float(value)]  # type: ignore[arg-type]


def test_the_whole_run_scene_moves_nothing_the_eye_sees(trajectory_run: dict) -> None:
    """Bonds and shapes arriving keep the camera, zoom, frustum, structure place and cell box where they were."""
    for swap in (trajectory_run["swap"], trajectory_run["walkerSwap"]):
        _assert_unmoved(swap)


def _assert_unmoved(swap: dict) -> None:
    assert swap["before"] is not None and swap["after"] is not None, "the whole-run scene never replaced frame 0's"
    for name in ("position", "target", "zoom", "frustum", "root", "box", "extent"):
        before, after = _flat(swap["before"][name]), _flat(swap["after"][name])
        assert len(before) == len(after), name
        worst = max((abs(a - b) for a, b in zip(before, after, strict=True)), default=0.0)
        assert worst < 1e-6, f"{name} moved by {worst} across the whole-run swap: {before} -> {after}"


def test_the_loop_box_starts_ticked_and_a_click_unticks_it(trajectory_run: dict) -> None:
    modes = trajectory_run["endMode"]
    assert modes["initial"] is True
    assert modes["afterClick"] is False


def test_unticked_loop_stops_the_head_on_the_last_frame_and_the_bar_shows_play(trajectory_run: dict) -> None:
    stopped = trajectory_run["endMode"]["stopped"]
    assert stopped["t"] == QUICK_FRAMES - 1
    assert stopped["readout"] == f"{QUICK_FRAMES} / {QUICK_FRAMES}"
    assert stopped["motion"] == "paused"
    assert stopped["playLabel"] == "Play"


def test_the_end_mode_is_kept_by_a_second_page_of_the_browser(trajectory_run: dict) -> None:
    assert trajectory_run["endMode"]["reloaded"] == "once"
