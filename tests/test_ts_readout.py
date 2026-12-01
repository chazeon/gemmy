"""The frame readout's pure rules (web/src/ui/readout-gate.ts): the throttle while playing (a fake clock at 30 frames a
second), the exact frame when paused, the muted fast digits, the padding with dim zeros and the afterglow's digits."""

from __future__ import annotations

from typing import Any

import pytest

from viewer_bundle import available, node_json

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")


def _call(name: str, *args: Any) -> Any:
    # Calls one export of web/src/ui/readout-gate.ts (through web/test/entry.ts) with JSON arguments.
    return node_json(f"const result = {name}(...args);", *args)


def _samples(frames: list[int], playing: bool, step_ms: float) -> list[dict[str, Any]]:
    return [{"frame": frame, "playing": playing, "at": round(i * step_ms, 3)} for i, frame in enumerate(frames)]


def test_while_playing_the_shown_frame_changes_about_six_times_a_second() -> None:
    # A head at 30 frames a second for one second (33.3 ms apart), a fake clock: the readout changes at most ~6 times.
    frames = [1 + i for i in range(31)]
    shown = _call("replayGate", _samples(frames, True, 1000 / 30))
    changes = sum(1 for a, b in zip(shown, shown[1:], strict=False) if a != b)
    assert 4 <= changes <= 7, f"the readout changed {changes} times in one second"
    assert shown[0] == frames[0]


def test_paused_the_shown_frame_is_the_head_s_frame_at_once() -> None:
    frames = [1, 2, 3, 40, 41]
    shown = _call("replayGate", _samples(frames, False, 5))
    assert shown == frames


def test_a_step_or_seek_while_playing_still_shows_at_once_after_a_pause() -> None:
    # Pausing mid-interval shows the head's frame at once, not the one held by the throttle.
    samples = _samples([1, 1, 1], True, 10) + _samples([7], False, 12)
    samples[-1]["at"] = 12.0
    shown = _call("replayGate", samples)
    assert shown[-1] == 7


def test_the_fast_digits_are_muted_while_playing_and_none_under_ten_frames() -> None:
    cases = [
        ((4001, 1, True), 1),
        ((4001, 2, True), 2),
        ((4001, 4, True), 2),
        ((4001, 1, False), 0),
        ((5, 1, True), 0),
        ((9, 4, True), 0),
    ]
    results = [_call("mutedDigits", *args) for args, _ in cases]
    assert results == [expected for _, expected in cases]


def test_the_frame_is_padded_to_the_run_s_digits_with_dim_zeros() -> None:
    padded = _call("padFrame", 972, 4001)
    assert padded == {"text": "0972", "zeros": 1}
    one = _call("padFrame", 1, 5)
    assert one == {"text": "1", "zeros": 0}
    full = _call("padFrame", 4001, 4001)
    assert full == {"text": "4001", "zeros": 0}


def test_the_digits_that_changed_while_playing_keep_their_old_glyph() -> None:
    changed = _call("replacedDigits", "0972", "0973", True)
    assert changed == [None, None, None, "2"]
    paused = _call("replacedDigits", "0972", "0973", False)
    assert paused == [None, None, None, None]
    grown = _call("replacedDigits", "0999", "1000", True)
    assert grown == ["0", "9", "9", "9"]
