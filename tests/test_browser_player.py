"""The player bar in headless Chrome (web/src/react/player-bar.tsx, docs/ui.md "Player bar"): at 1280 x 800, 700 x 800
and 393 x 852, with the dock shut and open (the phone's sheet), the bar is level with the lens row and the corner island
when the room between them is enough, and above the bottom row when it is not. It never overlaps them, and its controls
share one line. The keys and the popups are checked on a trajectory too. Run with `scripts/check.sh --browser` (marker
`browser`). The driver is tests/browser/player.mjs; it needs Chrome and Node 22 as tests/test_browser.py does.
"""

from __future__ import annotations

import json
import math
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
DRIVER = ROOT / "tests" / "browser" / "player.mjs"  # the node driver; its header says this file reads its JSON
CONFIG = ROOT / "examples" / "stishovite" / "config.toml"
# A control's height is the stock button's (36 px) and the center lines agree to half a pixel.
CONTROL_HEIGHT = 36
LINE_TOLERANCE = 0.5
# How close the bar may come to a neighbor before it counts as overlapping (a rounding margin, in pixels).
NO_OVERLAP = 0.5
# The --gap between islands, and the bar's widest (style.css tokens).
GAP = 8
BAR_MAX = 560
# The bar's stack, by state: "level" when the room between the lens row and the corner island is at least
# --bar-level-min (320 px), else "above" the bottom row. The dock open at 1280 px leaves 272 px, so it goes above.
EXPECTED_STACK = {
    ("desktop", "shut"): "level",
    ("desktop", "open"): "above",
    ("narrow", "shut"): "above",
    ("narrow", "open"): "above",
    ("phone", "shut"): "above",
    ("phone", "sheet"): "above",
}


@pytest.fixture(scope="module")
def player_run(tmp_path_factory):
    """Builds the view page of the stishovite example, serves it, runs the driver in Chrome, and returns its JSON."""
    chrome = _program(CHROME)
    if chrome is None:
        pytest.skip("Google Chrome not found (set GEMMY_CHROME)")
    if not _node_ok():
        pytest.skip("Node 22 or later is needed for the browser driver")
    gemmy = Path(sys.executable).parent / "gemmy"
    work = tmp_path_factory.mktemp("player")
    subprocess.run(
        [str(gemmy), "compile", str(CONFIG), "--out", str(work / "stishovite.json")], check=True, capture_output=True
    )
    subprocess.run(
        [str(gemmy), "view", str(work / "stishovite.json"), "--out", str(work / "view.html")],
        check=True,
        capture_output=True,
    )
    port = _free_port()
    server = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(work)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    shots = os.environ.get("GEMMY_PLAYER_SHOTS")
    try:
        _wait_for_port(port, server)
        for flags in renderer_flag_sets():
            run = _drive(chrome, work, flags, f"http://127.0.0.1:{port}/view.html", shots)
            if run.returncode == DRIVER_NO_WEBGL:
                continue
            assert run.returncode == 0, f"the player driver failed:\n{run.stderr[-4000:]}"
            measured = json.loads(run.stdout)
            if shots:
                Path(shots).mkdir(parents=True, exist_ok=True)
                Path(shots, "measures.json").write_text(json.dumps(measured, indent=2), encoding="utf-8")
            return measured
        pytest.skip("WebGL 2 did not start, even with SwiftShader")
    finally:
        _stop(server)


def _drive(chrome: str, work: Path, flags: list[str], base: str, shots: str | None) -> subprocess.CompletedProcess:
    """One Chrome, started with `flags`, runs the player driver on the page at `base`; then it is ended."""
    with chrome_devtools(chrome, work, flags) as devtools:
        args = ["node", str(DRIVER), str(devtools), base]
        if shots:
            args.append(shots)
        return subprocess.run(args, capture_output=True, text=True, timeout=600)


def _state(player_run: dict, viewport: str, state: str, theme: str = "light") -> dict:
    return player_run[viewport][state][theme]


def _controls_failures(where: str, state: dict) -> list[str]:
    """The bar's controls share the bar's center line, and the play and speed buttons are the stock height."""
    bar = state["bar"]
    if bar is None:
        return [f"{where}: the player bar is not shown"]
    failures = []
    if state["motion"] != "paused":
        failures.append(f"{where}: data-motion is {state['motion']!r}, expected 'paused'")
    for name, control in state["controls"].items():
        if control is None:
            failures.append(f"{where}: the {name} is not shown")
        elif abs(control["cy"] - bar["cy"]) > LINE_TOLERANCE:
            failures.append(f"{where}: the {name} center {control['cy']:.2f} is off the bar's {bar['cy']:.2f}")
    for name in ("play", "speed"):
        control = state["controls"][name]
        if control and abs(control["height"] - CONTROL_HEIGHT) > LINE_TOLERANCE:
            failures.append(f"{where}: the {name} is {control['height']} px tall, expected {CONTROL_HEIGHT}")
    return failures


def _level_failures(where: str, state: dict) -> list[str]:
    """Level: on the center line of the lens row and the corner island, --gap from each, at most --bar-max wide."""
    failures = _controls_failures(where, state)
    bar, corner = state["bar"], state["corner"]
    if bar is None or corner is None or not state["lens"]:
        return failures + [f"{where}: the bar, the corner island or the lens row is not shown"]
    for island in state["lens"]:
        if abs(island["cy"] - bar["cy"]) > LINE_TOLERANCE:
            failures.append(f"{where}: the lens row's center {island['cy']:.2f} is off the bar's {bar['cy']:.2f}")
        if bar["left"] < island["right"] + GAP - NO_OVERLAP:
            failures.append(f"{where}: the bar starts at {bar['left']:.1f}, closer than --gap to the lens row")
    if abs(corner["cy"] - bar["cy"]) > LINE_TOLERANCE:
        failures.append(f"{where}: the corner island's center {corner['cy']:.2f} is off the bar's {bar['cy']:.2f}")
    if bar["right"] > corner["left"] - GAP + NO_OVERLAP:
        failures.append(f"{where}: the bar ends at {bar['right']:.1f}, closer than --gap to the corner island")
    if bar["width"] > BAR_MAX + LINE_TOLERANCE:
        failures.append(f"{where}: the bar is {bar['width']:.1f} px wide, more than --bar-max {BAR_MAX}")
    return failures


def _above_failures(where: str, state: dict) -> list[str]:
    """Above: the bar sits above the bottom row, its controls on one line, inside the window."""
    failures = _controls_failures(where, state)
    bar, corner = state["bar"], state["corner"]
    if bar is None or corner is None or not state["lens"]:
        return failures + [f"{where}: the bar, the corner island or the lens row is not shown"]
    bottom_row_top = min([corner["top"], *(island["top"] for island in state["lens"])])
    if bar["bottom"] > bottom_row_top - GAP + NO_OVERLAP:
        failures.append(
            f"{where}: the bar ends at {bar['bottom']:.1f}, not --gap above the bottom row from {bottom_row_top:.1f}"
        )
    if bar["left"] < 0 or bar["right"] > state["viewport"]["width"]:
        failures.append(f"{where}: the bar is outside the window")
    return failures


def _check(player_run: dict, viewport: str, state: str, theme: str = "light") -> list[str]:
    where = f"{viewport} {state} {theme}"
    measured = _state(player_run, viewport, state, theme)
    expected = EXPECTED_STACK[(viewport, state)]
    failures = []
    if measured["stack"] != expected:
        failures.append(f"{where}: the bar is {measured['stack']!r}, expected {expected!r}")
    if expected == "level":
        failures += _level_failures(where, measured)
    else:
        failures += _above_failures(where, measured)
    if measured["scrollWidth"] > measured["viewport"]["width"]:
        failures.append(f"{where}: the page is {measured['scrollWidth']} px wide")
    return failures


def test_the_bar_is_level_on_the_desktop_when_there_is_room(player_run: dict) -> None:
    failures = []
    for theme in ("light", "dark"):
        failures += _check(player_run, "desktop", "shut", theme)
    assert not failures, "\n".join(failures)


def test_the_bar_goes_above_the_bottom_row_when_the_room_is_under_the_minimum(player_run: dict) -> None:
    failures = []
    for viewport, state in [
        ("desktop", "open"),
        ("narrow", "shut"),
        ("narrow", "open"),
        ("phone", "shut"),
        ("phone", "sheet"),
    ]:
        failures += _check(player_run, viewport, state)
    assert not failures, "\n".join(failures)


def test_the_controls_share_the_bar_center_line_in_both_themes(player_run: dict) -> None:
    failures = []
    for viewport, state in EXPECTED_STACK:
        for theme in ("light", "dark"):
            failures += _controls_failures(f"{viewport} {state} {theme}", _state(player_run, viewport, state, theme))
    assert not failures, "\n".join(failures)


def test_the_page_does_not_scroll_sideways_at_any_width(player_run: dict) -> None:
    failures = []
    for viewport, state in EXPECTED_STACK:
        measured = _state(player_run, viewport, state)
        if measured["scrollWidth"] > measured["viewport"]["width"]:
            failures.append(f"{viewport} {state}: the page is {measured['scrollWidth']} px wide")
    assert not failures, "\n".join(failures)


def test_a_page_with_no_trajectory_shows_no_player_bar(player_run: dict) -> None:
    # Before any frames, data-motion is "none" and the CSS hides the bar: the page is as it was without a trajectory.
    assert player_run["none"]["motion"] == "none"
    assert player_run["none"]["bar"] is None


def test_the_keys_do_nothing_without_a_trajectory(player_run: dict) -> None:
    assert player_run["keysWithoutTrajectory"] == {"playing": False, "t": 0}


def test_the_arrows_turn_the_view_and_leave_the_head(player_run: dict) -> None:
    assert player_run["keys"]["afterArrow"] == {"playing": False, "t": pytest.approx(1.5)}


def test_comma_and_period_step_a_frame_and_space_plays_and_pauses(player_run: dict) -> None:
    keys = player_run["keys"]
    assert keys["start"]["t"] == pytest.approx(1.5)
    assert keys["stepped"] == {"playing": False, "t": pytest.approx(2)}, "the period key steps forward"
    assert keys["steppedBack"] == {"playing": False, "t": pytest.approx(1)}, "the comma key steps back"
    assert keys["playing"]["playing"] is True
    assert keys["playing"]["t"] != pytest.approx(keys["steppedBack"]["t"]), "the head did not move while it played"
    assert keys["paused"]["playing"] is False
    assert keys["pausedLater"]["t"] == pytest.approx(keys["paused"]["t"]), "the head moved while paused"
    # A step back from a fraction lands on the frame below it, as the store's step does.
    # A head paused at frame 0 (the loop can bring it there) stays on frame 0: a step back cannot go below it.
    assert keys["steppedBackPaused"]["t"] == pytest.approx(max(0, math.ceil(keys["paused"]["t"]) - 1))


def test_the_step_buttons_step_repeat_when_held_and_stop_at_the_ends(player_run: dict) -> None:
    steps = player_run["steps"]
    assert steps["startDisabled"] is True, "Previous is disabled at the first frame"
    assert steps["clicked"]["t"] == pytest.approx(1), "a click on Next steps a frame"
    assert steps["clickedBack"]["t"] == pytest.approx(0), "a click on Previous steps back"
    assert steps["held"]["t"] == pytest.approx(4), "held, Next repeats to the last frame and stops there"
    assert steps["endDisabled"] is True, "Next is disabled at the last frame"
    assert steps["heldBack"]["t"] == pytest.approx(0), "held, Previous repeats back to the first frame"
    assert steps["readingStepped"]["t"] == pytest.approx(2), "Next steps within the frames that have arrived"
    assert steps["readingEndDisabled"] is True, "Next is disabled at the last frame that has arrived"


def test_a_held_space_toggles_once_and_its_repeats_are_consumed(player_run: dict) -> None:
    # The head was playing; the hold is one press and three repeats. The press pauses it; the repeats do nothing.
    assert player_run["keys"]["afterHeldSpace"]["playing"] is False


def test_a_press_beside_the_play_head_grabs_the_thumb_and_does_not_jump(player_run: dict) -> None:
    # The grab area is wider than the 3 px line: a press 6 px to its side is on the thumb, so the head does not move.
    grab = player_run["grab"]
    assert grab["after"]["t"] == pytest.approx(grab["before"]["t"], abs=0.02), "the press jumped the head"


def test_a_press_above_the_track_on_the_bar_row_seeks_there(player_run: dict) -> None:
    # The slider's area is the bar's row: 12 px above the track's center line is in it, three quarters along the run.
    assert player_run["seekAbove"]["t"] == pytest.approx(3, abs=0.1)


def test_the_slider_keys_step_from_the_focused_thumb(player_run: dict) -> None:
    thumb = player_run["thumb"]
    assert thumb["start"]["t"] == pytest.approx(1.5)
    assert thumb["right"]["t"] == pytest.approx(2), "Right steps forward"
    assert thumb["down"]["t"] == pytest.approx(1), "Down steps back"
    assert thumb["pageUp"]["t"] == pytest.approx(4), "Page Up moves ten frames, held at the last frame"
    assert thumb["pageDown"]["t"] == pytest.approx(0), "Page Down moves ten frames back, held at the first"
    assert thumb["home"]["t"] == pytest.approx(0), "Home goes to the start (Radix's key)"


def test_scrubbing_pauses_a_playing_head_and_release_resumes_it(player_run: dict) -> None:
    assert player_run["scrub"]["during"]["playing"] is False, "the pointer down did not pause"
    assert player_run["scrub"]["after"]["playing"] is True, "the release did not resume"


def test_a_click_on_the_thumb_that_moves_nothing_resumes_a_playing_head(player_run: dict) -> None:
    assert player_run["thumbClick"]["playing"] is True, "a click that did not move the value left the head paused"


def test_a_touch_tap_on_the_phone_opens_the_speed_menu(player_run: dict) -> None:
    assert player_run["phoneTouch"] == {"speed": True, "exportMenu": False}


def test_the_speed_menu_and_the_export_menu_shut_each_other_both_ways(player_run: dict) -> None:
    popups = player_run["popups"]
    assert popups["speedAlone"] == {"speed": True, "exportMenu": False}
    assert popups["exportOpened"] == {"speed": False, "exportMenu": True}
    assert popups["speedOpened"] == {"speed": True, "exportMenu": False}


def test_the_bar_reads_play_separator_speed_slider_then_the_stepper(player_run: dict) -> None:
    # Play leads (the main action), the island's divider (the same one the lens row uses) sets it apart from the
    # settings and the run, speed sits beside the divider, the slider takes the room, and the stepper (a frame back,
    # the frame number, a frame forward) is on the right. The step boxes are 24 px on a fine pointer, close to the
    # readout. The divider is centered on the bar's line and clears both neighbors, so nothing overlaps on a 360 px
    # bar or a 375 px phone.
    failures = []
    for viewport, state in EXPECTED_STACK:
        measured = _state(player_run, viewport, state)
        c = measured["controls"]
        where = f"{viewport} {state}"
        if not (
            c["play"]["left"]
            < c["separator"]["left"]
            < c["speed"]["left"]
            < c["slider"]["left"]
            < c["stepBack"]["left"]
        ):
            failures.append(f"{where}: the order is not play, separator, speed, slider, stepper")
        if not (c["play"]["right"] <= c["separator"]["left"] and c["separator"]["right"] <= c["speed"]["left"]):
            failures.append(f"{where}: the separator overlaps play or speed")
        if abs(c["separator"]["cy"] - measured["bar"]["cy"]) > LINE_TOLERANCE:
            failures.append(f"{where}: the separator is not centered on the bar's line")
        if measured["separatorRole"] != "separator":
            failures.append(f"{where}: the divider is not the shared Divider (role separator)")
        if abs(c["separator"]["height"] - (CONTROL_HEIGHT - 12)) > LINE_TOLERANCE:
            failures.append(
                f"{where}: the divider is {c['separator']['height']} px tall, expected the row less its my-1.5"
            )
        if not (c["stepBack"]["right"] <= c["readout"]["left"] and c["readout"]["right"] <= c["stepForward"]["left"]):
            failures.append(f"{where}: the readout is not between the two steps")
        if c["stepForward"]["right"] > measured["bar"]["right"] + 0.5:
            failures.append(f"{where}: the stepper runs past the bar")
        for name in ("stepBack", "stepForward"):
            if abs(c[name]["width"] - 24) > LINE_TOLERANCE:
                failures.append(f"{where}: the {name} is {c[name]['width']} px wide, expected 24")
    assert not failures, "; ".join(failures)


def test_the_paused_readout_shows_the_exact_padded_frame(player_run: dict) -> None:
    # Paused at 122.5 of 1234 frames: frame 123, zero-padded to the run's digits, at once (no throttle when paused).
    assert player_run["pausedExact"] == "0123 / 1234"


def test_the_readout_counts_frames_from_one(player_run: dict) -> None:
    # The head is on the second frame of five: the readout says so, counting from 1.
    assert _state(player_run, "desktop", "shut")["readout"] == "2 / 5"
