"""The trajectory's playback state (web/src/playback/model.ts): the clock, the loop at the end, the hold at the loaded
end, the steps, the seek's clamp, the speed, and the page's motion attribute. Run in node through
tests/viewer_bundle.py; skipped without node. Each test builds its own store, so the page's shared one is never
touched."""

from __future__ import annotations

import pytest

from viewer_bundle import available, node_json

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

# A store of `frames` frames with `loaded` of them here, the head at `t`, playing when `playing`.
SETUP = """
const snap = (s) => ({
  t: s.t.value,
  playing: s.playing.value,
  speed: s.speed.value,
  frameCount: s.supply.value.count,
  loadedFrames: s.supply.value.loaded,
  reading: s.supply.value.reading,
  exactCount: s.supply.value.exact,
});
const make = (frames, loaded = frames, t = 0, playing = false) => {
  const store = createPlayback();
  store.frames.setEstimatedFrames(frames);
  store.frames.setLoaded(loaded);
  if (t) store.seek(t);
  if (playing) store.play();
  return store;
};
"""


def run(script: str) -> dict:
    return node_json(SETUP + script)


def test_the_file_opens_paused_on_its_first_frame() -> None:
    result = run("const s = make(10); const result = { t: snap(s).t, playing: snap(s).playing };")
    assert result == {"t": 0, "playing": False}


def test_a_second_at_speed_one_moves_thirty_frames() -> None:
    result = run("const s = make(100, 100, 0, true); s.advance(1); const result = snap(s).t;")
    assert result == 30


def test_the_speed_multiplies_the_clock() -> None:
    result = run("const s = make(100, 100, 0, true); s.setSpeed(2); s.advance(0.5); const result = snap(s).t;")
    assert result == 30


def test_pause_holds_the_head_and_toggle_flips_the_play_state() -> None:
    result = run(
        """
        const s = make(100, 100, 5, true);
        s.pause();
        s.advance(1);
        const paused = snap(s);
        s.toggle();
        const playing = snap(s).playing;
        s.toggle();
        const result = { head: paused.t, playingAgain: playing, pausedAgain: snap(s).playing };
        """
    )
    assert result == {"head": 5, "playingAgain": True, "pausedAgain": False}


def test_playing_past_the_end_of_the_run_starts_again_from_the_first() -> None:
    # Ten frames, so the period is ten: 8 + 15 frames (half a second) = 23, and 23 - 2 * 10 = 3.
    result = run("const s = make(10, 10, 8, true); s.advance(0.5); const result = snap(s).t;")
    assert result == 3


def test_a_two_frame_loop_visits_both_frames() -> None:
    result = run(
        """
        const s = make(2, 2, 0, true);
        const shown = [];
        for (let step = 0; step < 4; step++) {
          s.advance(1 / FRAMES_PER_SECOND);
          shown.push(Math.floor(snap(s).t));
        }
        const result = shown;
        """
    )
    assert result == [1, 0, 1, 0]


def test_a_five_frame_loop_shows_the_last_frame_before_the_first() -> None:
    # Each step is one frame's time: the head is on frames 2, 3, 4, 5 (index 4), and then the first again.
    result = run(
        """
        const s = make(5, 5, 0, true);
        const shown = [];
        for (let step = 0; step < 5; step++) {
          s.advance(1 / FRAMES_PER_SECOND);
          shown.push(Math.floor(snap(s).t));
        }
        const result = shown;
        """
    )
    assert result == [1, 2, 3, 4, 0]


def test_play_at_the_last_frame_starts_from_the_first() -> None:
    result = run("const s = make(10, 10, 9); s.play(); const result = snap(s).t;")
    assert result == 0


def test_the_head_holds_at_the_loaded_end_while_frames_still_arrive() -> None:
    # Frames 0 to 3 are here: the head stops on frame 3 and keeps playing, so it is still playing when more arrive.
    result = run(
        """
        const s = make(10, 4, 0, true);
        s.advance(1);
        const held = snap(s);
        s.frames.setLoaded(10);
        s.advance(0.1);
        const result = { held: held.t, heldPlaying: held.playing, after: snap(s).t };
        """
    )
    assert result == {"held": 3, "heldPlaying": True, "after": 6}


def test_a_paused_seek_past_the_loaded_end_lands_on_the_limit_and_stays_there() -> None:
    # Four of ten frames are here: the seek lands on frame 3, the last one loaded, and the frames that arrive after it
    # do not move the head (no redraw per batch, and the playhead does not creep with the tail).
    result = run(
        """
        const s = make(10, 4);
        s.seek(8);
        const landed = snap(s).t;
        s.frames.setLoaded(7);
        s.frames.setLoaded(10);
        const result = { landed, later: snap(s).t, playing: snap(s).playing };
        """
    )
    assert result == {"landed": 3, "later": 3, "playing": False}


def test_a_playing_seek_past_the_loaded_end_plays_on_from_the_limit() -> None:
    # The head is held at the limit while it plays; once more frames arrive, it plays on from there.
    result = run(
        """
        const s = make(10, 4, 0, true);
        s.seek(8);
        s.advance(1);
        const held = snap(s);
        s.frames.setLoaded(10);
        s.advance(0.1);
        const result = { landed: held.t, held: held.playing, after: snap(s).t };
        """
    )
    assert result == {"landed": 3, "held": True, "after": 6}


def test_a_seek_inside_the_loaded_range_lands_on_the_frame() -> None:
    result = run(
        """
        const s = make(10, 10);
        s.seek(5);
        const result = snap(s).t;
        """
    )
    assert result == 5


def test_a_new_file_starts_at_its_first_frame_and_not_at_an_old_seek() -> None:
    # The page clears the old file (no frames), then the new one streams in: its head is on frame 1, not on the old
    # seek.
    result = run(
        """
        const s = make(100, 100);
        s.seek(71);
        s.frames.setEstimatedFrames(0);
        s.frames.setEstimatedFrames(8);
        s.frames.setLoaded(8);
        const result = snap(s).t;
        """
    )
    assert result == 0


def test_a_step_from_a_seek_past_the_edge_moves_one_frame_back() -> None:
    result = run(
        """
        const s = make(100, 10);
        s.seek(71);
        s.step(-1);
        s.frames.setLoaded(80);
        const result = snap(s).t;
        """
    )
    assert result == 8


def test_seek_clamps_to_the_first_and_last_frame_and_ignores_nan() -> None:
    result = run(
        """
        const s = make(10);
        s.seek(100);
        const high = snap(s).t;
        s.seek(-5);
        const low = snap(s).t;
        s.seek(4.25);
        s.seek(Number.NaN);
        const result = { high, low, kept: snap(s).t };
        """
    )
    assert result == {"high": 9, "low": 0, "kept": 4.25}


def test_a_step_lands_on_a_whole_frame_pauses_and_stops_at_the_ends() -> None:
    result = run(
        """
        const s = make(10, 10, 2.4, true);
        s.step(1);
        const forward = { t: snap(s).t, playing: snap(s).playing };
        s.step(-1);
        const back = snap(s).t;
        s.seek(0);
        s.step(-1);
        const atStart = snap(s).t;
        s.seek(9);
        s.step(1);
        const atEnd = snap(s).t;
        const result = { forward, back, atStart, atEnd };
        """
    )
    assert result == {
        "forward": {"t": 3, "playing": False},
        "back": 2,
        "atStart": 0,
        "atEnd": 9,
    }


def test_a_step_at_an_end_does_nothing_and_a_playing_head_keeps_playing() -> None:
    # The disabled step button's rule: no frame to step to, so the key neither moves the head nor pauses it.
    result = run(
        """
        const first = make(10, 10, 0, true);
        first.step(-1);
        const atStart = { t: snap(first).t, playing: snap(first).playing };
        const loadedEnd = make(10, 5, 4);
        loadedEnd.play();
        loadedEnd.step(1);
        const atLoadedEnd = { t: snap(loadedEnd).t, playing: snap(loadedEnd).playing };
        const result = { atStart, atLoadedEnd };
        """
    )
    assert result == {"atStart": {"t": 0, "playing": True}, "atLoadedEnd": {"t": 4, "playing": True}}


def test_a_step_back_from_a_fraction_lands_on_the_frame_below() -> None:
    result = run("const s = make(10, 10, 3.4); s.step(-1); const result = snap(s).t;")
    assert result == 3


def test_speed_takes_only_a_positive_number() -> None:
    result = run(
        """
        const s = make(10);
        s.setSpeed(4);
        const four = snap(s).speed;
        s.setSpeed(0);
        s.setSpeed(-1);
        s.setSpeed(Number.NaN);
        const result = { four, kept: snap(s).speed };
        """
    )
    assert result == {"four": 4, "kept": 4}


def test_a_file_with_one_frame_has_nothing_to_play() -> None:
    result = run(
        """
        const s = make(10, 10, 0, true);
        s.frames.setEstimatedFrames(1);
        const result = { playing: snap(s).playing, motion: motionOf(s) };
        s.play();
        result.afterPlay = snap(s).playing;
        """
    )
    assert result == {"playing": False, "motion": "none", "afterPlay": False}


def test_the_motion_state_follows_the_file_and_the_play_state() -> None:
    result = run(
        """
        const s = make(10);
        const shown = [motionOf(s)];
        s.play();
        shown.push(motionOf(s));
        s.pause();
        shown.push(motionOf(s));
        const result = shown;
        """
    )
    assert result == ["paused", "playing", "paused"]


def test_setting_frames_clamps_the_head_and_loaded_frames() -> None:
    result = run(
        """
        const s = make(10, 10, 8);
        s.frames.setEstimatedFrames(5);
        const snapshot = snap(s);
        const result = { t: snapshot.t, loaded: snapshot.loadedFrames, frames: snapshot.frameCount };
        """
    )
    assert result == {"t": 4, "loaded": 5, "frames": 5}


def test_listeners_hear_each_change_and_not_a_hold() -> None:
    # The head and the play state are signals: an effect hears each change of either, and not a hold (no change). Its
    # first run is not a change, so the counts start from one.
    result = run(
        """
        const s = make(10, 4, 0, true);
        let heard = 0;
        const stop = effect(() => { s.t.value; s.playing.value; heard++; });
        s.advance(1);
        const afterHold = heard - 1;
        s.pause();
        const afterPause = heard - 1;
        s.advance(1);
        stop();
        s.toggle();
        const result = { afterHold, afterPause, afterStop: heard - 1 };
        """
    )
    # The first advance runs into the loaded end (a change); the second is paused, and the last toggle is after stop.
    assert result["afterHold"] == 1
    assert result["afterPause"] == 2
    assert result["afterStop"] == 2


def test_timesteps_arrive_with_their_batches_in_one_list() -> None:
    # Each batch is appended to one list (no copy of the whole list), so a frame's timestep is there as soon as its
    # batch lands, while the file still streams. Clearing empties the list.
    result = run(
        """
        const s = make(4, 0);
        s.frames.appendTimesteps([0, null]);
        const first = [s.timestepAt(0), s.timestepAt(1)];
        s.frames.setLoaded(3);
        s.frames.appendTimesteps([2.5]);
        const all = [0, 1, 2].map((k) => s.timestepAt(k));
        s.frames.clearTimesteps();
        const result = { first, all, cleared: [s.timestepAt(0), s.timestepAt(2)] };
        """
    )
    assert result == {
        "first": [0, None],
        "all": [0, None, 2.5],
        "cleared": [None, None],
    }


def test_the_page_attribute_is_written_from_the_state() -> None:
    result = run(
        """
        const s = make(10);
        const root = { dataset: {} };
        const stop = mirrorToPage(s, root);
        const shown = [root.dataset.motion];
        s.play();
        shown.push(root.dataset.motion);
        stop();
        s.pause();
        shown.push(root.dataset.motion);
        const result = shown;
        """
    )
    assert result == ["paused", "playing", "playing"]


def test_the_clock_constant_is_thirty_frames_a_second() -> None:
    assert run("const result = FRAMES_PER_SECOND;") == 30


def test_while_the_file_streams_playback_holds_at_the_loaded_end_and_never_wraps() -> None:
    # Every estimated frame is here, but the read has not ended: the head holds on the last frame instead of looping.
    result = run(
        """
        const s = make(10, 10, 0, true);
        s.frames.setReading(true);
        s.advance(5);
        const held = snap(s);
        s.play();
        const result = { t: held.t, playing: held.playing, afterPlay: snap(s).t };
        """
    )
    assert result == {"t": 9, "playing": True, "afterPlay": 9}


def test_when_the_read_ends_the_loop_resumes_from_the_first_frame() -> None:
    result = run(
        """
        const s = make(10, 10, 0, true);
        s.frames.setReading(true);
        s.advance(5);
        s.frames.setReading(false);
        s.advance(0.05);
        const result = { t: snap(s).t, reading: snap(s).reading };
        """
    )
    assert result == {"t": 0.5, "reading": False}  # 9 + 1.5 frames, past the period of 10


def test_an_estimated_run_is_not_a_hold_once_its_frames_are_read() -> None:
    result = run(
        """
        const s = make(10, 4, 0, true);
        s.frames.setReading(true);
        s.frames.setEstimatedFrames(12);
        s.frames.setLoaded(12);
        s.advance(0.1);
        const result = { t: snap(s).t, frameCount: snap(s).frameCount };
        """
    )
    assert result == {"t": 3, "frameCount": 12}


# A streaming file whose frames arrive at a known rate: a fake clock (ms) and arrivals every 100 ms.
STREAM = """
let clock = 0;
const streaming = (frames, perStep, steps) => {
  const s = createPlayback(() => clock);
  s.frames.setEstimatedFrames(frames);
  s.frames.setReading(true);
  let loaded = 0;
  for (let k = 0; k < steps; k++) { loaded += perStep; s.frames.setLoaded(loaded); clock += 100; }
  return { s, loaded };
};
"""


def test_a_seek_to_the_loaded_end_is_held_at_the_buffer_edge() -> None:
    # Ten frames every 100 ms: a batch is 10 frames, so the buffer is two batches (20). A seek to the loaded end lands
    # short of it, not on the last frame that arrived (the stall that 1463cdee lifted; audit 2, item 2, reversed).
    result = run(
        STREAM
        + """
        const { s, loaded } = streaming(4000, 10, 60);
        s.seek(loaded);
        const result = { loaded, t: snap(s).t };
        """
    )
    assert result == {"loaded": 600, "t": 590}


def test_a_paused_seek_past_the_buffer_lands_on_the_edge_and_stays_there() -> None:
    # Paused, the seek to 900 lands on the buffer's edge (590 at 600 loaded); later arrivals leave the head.
    result = run(
        STREAM
        + """
        const { s } = streaming(4000, 10, 60);
        let loaded = 600;
        s.seek(900);
        const landed = snap(s).t;
        for (let n = 0; n < 40; n++) { loaded += 10; clock += 100; s.frames.setLoaded(loaded); }
        const result = { landed, later: snap(s).t };
        """
    )
    assert result == {"landed": 590, "later": 590}


def test_without_a_known_rate_or_once_read_the_head_reaches_the_loaded_end() -> None:
    result = run(
        STREAM
        + """
        const one = createPlayback(() => clock);
        one.frames.setEstimatedFrames(100); one.frames.setReading(true); one.frames.setLoaded(50); one.seek(99);
        const unknown = snap(one).t;
        const { s, loaded } = streaming(600, 10, 60);
        s.frames.setReading(false);
        s.seek(loaded);
        const result = { unknown, read: snap(s).t };
        """
    )
    assert result == {"unknown": 49, "read": 599}


def test_the_buffer_edge_never_moves_a_playing_head_back_when_the_rate_becomes_known() -> None:
    # Twenty frames are here and the head plays to the last of them. Twenty more arrive a second later: the rate is now
    # known, and the buffer's edge (2 s short of the loaded end) lies behind the head. The head holds where it is.
    result = run(
        STREAM
        + """
        const s = createPlayback(() => clock);
        s.frames.setEstimatedFrames(4000);
        s.frames.setReading(true);
        s.frames.setLoaded(20);
        s.play();
        s.advance(1);
        const reached = snap(s).t;
        clock += 1000;
        s.frames.setLoaded(40);
        const result = { reached, after: snap(s).t, playing: snap(s).playing };
        """
    )
    assert result == {"reached": 19, "after": 19, "playing": True}


def test_a_seek_past_the_buffer_does_not_follow_the_arrivals_once_the_read_ends() -> None:
    # 150 frames stream in while the head is paused and seeks to 145: it lands on the buffer's edge, and the read's end
    # does not move it on to the requested frame.
    result = run(
        STREAM
        + """
        const s = createPlayback(() => clock);
        s.frames.setEstimatedFrames(150);
        s.frames.setReading(true);
        s.frames.setLoaded(20);
        s.seek(145);
        const landed = snap(s).t;
        for (let loaded = 30; loaded <= 150; loaded += 10) { clock += 100; s.frames.setLoaded(loaded); }
        s.frames.setExactFrames(150);
        s.frames.setReading(false);
        const result = { landed, end: snap(s).t };
        """
    )
    assert result["landed"] < 145
    assert result["end"] == result["landed"]


def test_next_and_previous_move_one_frame_within_the_loaded_frames_while_streaming() -> None:
    result = run(
        """
        const s = createPlayback(() => 0);
        s.frames.setEstimatedFrames(100);
        s.frames.setReading(true);
        s.frames.setLoaded(20);
        s.seek(10);
        s.step(1);
        const next = snap(s).t;
        s.seek(10);
        s.step(-1);
        const previous = snap(s).t;
        const result = { next, previous };
        """
    )
    assert result == {"next": 11, "previous": 9}


# Audit 3 item 6: the period key at the loaded end, paused, is the on-screen Next's rule (disabled there): a step stays
# within the loaded frames, so a batch that arrives later does not move the paused head.
def test_a_step_past_the_loaded_end_while_paused_does_not_move_on_the_next_batch() -> None:
    result = run(
        """
        const s = createPlayback(() => 0);
        s.frames.setEstimatedFrames(100);
        s.frames.setLoaded(20);
        s.seek(19);
        s.step(1);
        const afterStep = snap(s).t;
        s.frames.setLoaded(30);
        const afterBatch = snap(s).t;
        const result = { afterStep, afterBatch };
        """
    )
    assert result == {"afterStep": 19, "afterBatch": 19}


def test_a_scrub_past_the_edge_while_playing_plays_on_from_the_limit() -> None:
    # Playing while the frames stream in; the pointer goes down (pause), the scrub seeks past the loaded end, and the
    # release resumes play. The head lands on the hold limit and plays on from there as the arrivals carry the limit on.
    result = run(
        STREAM
        + """
        const s = createPlayback(() => clock);
        s.frames.setEstimatedFrames(100);
        s.frames.setReading(true);
        s.frames.setLoaded(20);
        s.play();
        s.advance(0.1);
        s.pause();
        s.seek(60);
        const landed = snap(s).t;
        s.play();
        clock += 100;
        s.frames.setLoaded(80);
        const atArrival = snap(s).t;
        for (let step = 0; step < 60; step++) { clock += 50; s.advance(0.05); }
        const result = { landed, atArrival, playing: snap(s).playing, after: snap(s).t };
        """
    )
    assert result["landed"] == 19
    assert result["atArrival"] == 19
    assert result["playing"] is True
    assert result["after"] > 19


def test_a_count_change_clamps_the_head_so_the_loop_does_not_jump() -> None:
    # Playing, a seek to frame 100 of 200, then the file turns out to have 24: the head shows the last frame, and the
    # next tick goes on to the first.
    result = run(
        """
        const s = make(200, 200, 0, true);
        s.seek(99);
        s.frames.setExactFrames(24);
        const shown = snap(s).t;
        s.advance(1 / FRAMES_PER_SECOND);
        const result = { shown, next: snap(s).t };
        """
    )
    assert result == {"shown": 23, "next": 0}


# The adaptive buffer (docs/ui.md, Streaming; docs/plans/motion.md §11.7). A streaming store is driven the way the page
# drives it: a clock ticked every TICK ms, batches landing at their times (the arrivals), the head advanced by each
# tick. The same rules must hold whatever the arrivals are: a slow trickle, a fast burst, regular or irregular batches.
SIMULATE = """
const TICK = 16.7;
const WARM = 1500;
const lcg = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
// Batches every `every` ms of `frames` frames (the last one short), as [atMs, frames] pairs.
const regular = (every, frames, total) => {
  const out = [];
  let loaded = 0;
  for (let at = every; loaded < total; at += every) {
    const n = Math.min(frames, total - loaded);
    out.push([at, n]);
    loaded += n;
  }
  return out;
};
// Batches of 1 to `maxBatch` frames after gaps of 0 to `maxGap` ms, from a fixed seed.
const irregular = (total, maxBatch, maxGap, seed) => {
  const rand = lcg(seed);
  const out = [];
  let at = 0;
  let loaded = 0;
  while (loaded < total) {
    at += Math.floor(rand() * maxGap);
    const n = Math.min(total - loaded, 1 + Math.floor(rand() * maxBatch));
    out.push([at, n]);
    loaded += n;
  }
  return out;
};
// Plays a streaming file from frame 0 at `speed` for `seconds`, with the batches landing as given. Returns what the
// tests check: the fastest move against the playback speed, the head's move at the arrivals (none while playing), the
// longest stall with frames still ahead once the head has first moved (the buffer fills before that), the longest gap
// between arrivals, the gap to the loaded end while the buffer holds the head, the head's
// position each second, and the share of ticks that moved at the playback speed.
const simulate = ({ total, speed, batches, seconds }) => {
  let clock = 0;
  const store = createPlayback(() => clock);
  store.frames.setEstimatedFrames(total);
  store.frames.setReading(true);
  store.setSpeed(speed);
  store.play();
  const maxStep = (FRAMES_PER_SECOND * speed * TICK) / 1000;
  const maxBatch = Math.max(...batches.map((b) => b[1]));
  const maxGap = Math.max(...batches.map((b, i) => (i === 0 ? b[0] : b[0] - batches[i - 1][0])));
  let loaded = 0;
  let next = 0;
  let ended = false;
  let fastest = 0;
  let arrivalMoves = 0;
  let stall = 0;
  let longestStall = 0;
  let heldGap = 0;
  let atSpeed = 0;
  let ticks = 0;
  let started = false;
  const headAt = [];
  for (clock = TICK; clock <= seconds * 1000; clock += TICK) {
    while (next < batches.length && batches[next][0] <= clock) {
      const before = snap(store).t;
      loaded += batches[next][1];
      next += 1;
      store.frames.setLoaded(loaded);
      arrivalMoves += Math.abs(snap(store).t - before);
    }
    if (!ended && loaded >= total) {
      store.frames.setExactFrames(total);
      store.frames.setReading(false);
      ended = true;
    }
    const before = snap(store).t;
    store.advance(TICK / 1000);
    const after = snap(store).t;
    const move = after - before;
    headAt[Math.round(clock / 1000)] = after;
    fastest = Math.max(fastest, move);
    if (clock > WARM && !ended) {
      ticks += 1;
      if (Math.abs(move - maxStep) < 1e-6) atSpeed += 1;
      if (move < maxStep - 1e-9) heldGap = Math.max(heldGap, loaded - 1 - after);
    }
    if (move > 0) started = true;
    if (move < 1e-9 && after < loaded - 1 && started && clock > WARM) {
      stall += TICK;
      longestStall = Math.max(longestStall, stall);
    } else {
      stall = 0;
    }
    if (ended && after >= total - 1) break;
  }
  return {
    fastest: fastest / maxStep,
    arrivalMoves,
    longestStall,
    heldGap,
    maxBatch,
    maxGap,
    atSpeedShare: ticks === 0 ? 1 : atSpeed / ticks,
    headAt,
  };
};
const SCENARIOS = {
  slow: () => simulate({ total: 120, speed: 1, batches: regular(500, 1, 120), seconds: 75 }),
  trickle: () => simulate({ total: 400, speed: 1, batches: regular(100, 2, 400), seconds: 30 }),
  fast: () => simulate({ total: 4000, speed: 1, batches: regular(10, 500, 4000), seconds: 150 }),
  medium: () => simulate({ total: 4001, speed: 4, batches: regular(20, 72, 4001), seconds: 40 }),
  big: () => simulate({ total: 4001, speed: 4, batches: regular(20, 16, 4001), seconds: 40 }),
  synth: () => simulate({ total: 1200, speed: 4, batches: regular(40, 4, 1200), seconds: 40 }),
  irregularSlow: () => simulate({ total: 3000, speed: 1, batches: irregular(3000, 150, 400, 7), seconds: 150 }),
  irregularFast: () => simulate({ total: 3000, speed: 4, batches: irregular(3000, 150, 400, 11), seconds: 60 }),
  irregularTrickle: () => simulate({ total: 600, speed: 1, batches: irregular(600, 6, 400, 3), seconds: 60 }),
};
"""


def scenario(name: str) -> dict:
    return run(SIMULATE + f"const result = SCENARIOS[{name!r}]();")


SCENARIO_NAMES = [
    "slow",
    "trickle",
    "fast",
    "medium",
    "big",
    "synth",
    "irregularSlow",
    "irregularFast",
    "irregularTrickle",
]


@pytest.mark.parametrize("name", SCENARIO_NAMES)
def test_the_head_never_runs_faster_than_the_playback_speed(name: str) -> None:
    assert scenario(name)["fastest"] <= 1 + 1e-9


@pytest.mark.parametrize("name", SCENARIO_NAMES)
def test_a_batch_landing_while_the_head_plays_moves_nothing(name: str) -> None:
    assert scenario(name)["arrivalMoves"] == 0


@pytest.mark.parametrize("name", SCENARIO_NAMES)
def test_the_head_never_stalls_longer_than_two_batches_of_arrivals(name: str) -> None:
    # A stall is a tick with no move while frames past the head are loaded, after the head first moved (the buffer fills
    # before that). The head waits only while the arrivals refill the buffer: the buffer is two batches, so a stall is
    # never longer than the arrivals take to bring two batches in, which is at most two gaps between them.
    result = scenario(name)
    assert result["longestStall"] <= 2 * result["maxGap"] + 2 * 16.7 + 1e-6


@pytest.mark.parametrize("name", ["slow", "trickle", "synth", "irregularTrickle", "irregularSlow", "irregularFast"])
def test_the_buffer_holds_the_head_a_few_batches_short_of_the_loaded_end(name: str) -> None:
    # Held by the buffer, the head is a few batches behind the loaded end: never thousands of frames.
    result = scenario(name)
    assert result["heldGap"] <= 3 * result["maxBatch"] + 4


@pytest.mark.parametrize(
    ("name", "from_s", "to_s", "rate"),
    [("slow", 30, 60, 2.0), ("trickle", 5, 15, 20.0)],
)
def test_arrivals_slower_than_the_playback_are_followed_at_their_rate(
    name: str, from_s: int, to_s: int, rate: float
) -> None:
    head = scenario(name)["headAt"]
    velocity = (head[to_s] - head[from_s]) / (to_s - from_s)
    assert velocity == pytest.approx(rate, rel=0.15)


@pytest.mark.parametrize("name", ["fast", "medium", "big"])
def test_arrivals_faster_than_the_playback_let_the_head_play_at_its_speed(name: str) -> None:
    assert scenario(name)["atSpeedShare"] == pytest.approx(1.0)


def test_a_seek_to_a_frame_already_held_is_not_held_again() -> None:
    # Within the buffer, a seek goes exactly where it is asked: the hold-back is for the edge, not for every frame.
    result = run(
        STREAM
        + """
        const { s } = streaming(4000, 10, 60);
        s.seek(300);
        const result = snap(s).t;
        """
    )
    assert result == 300


def test_a_seek_past_a_limit_that_fell_behind_the_head_lands_on_the_limit() -> None:
    # The head plays to frame 15 while the rate is not yet known, so the hold is the loaded end. A batch then makes the
    # rate known: the buffer (2 s of a 25-frame batch) puts the limit at 10, behind the head. A seek to 20 lands on the
    # limit, as any seek past it does.
    result = run(
        STREAM
        + """
        const s = createPlayback(() => clock);
        s.frames.setEstimatedFrames(4000);
        s.frames.setReading(true);
        s.frames.setLoaded(10);
        s.frames.setLoaded(30);
        s.play();
        s.advance(0.5);
        const before = snap(s).t;
        clock += 1000;
        s.frames.setLoaded(35);
        s.seek(20);
        const result = { before, after: snap(s).t, playing: snap(s).playing };
        """
    )
    assert result == {"before": 15, "after": 10, "playing": True}


# The details card is described again when its key changes; paused, the drawn share is in the key (audit 6, item 1).
CARD = """
const card = (over) => ({ readout: 4, version: 1, selection: null, playing: false, k: 3, alpha: 0.2, ...over });
"""


def test_a_paused_scrub_inside_one_frame_describes_the_card_again() -> None:
    result = node_json(CARD + "const result = cardChanged(card({}), card({ alpha: 0.7 }));")
    assert result is True


def test_a_playing_head_moving_inside_one_frame_does_not_describe_the_card_again() -> None:
    result = node_json(
        CARD + "const result = cardChanged(card({ playing: true }), card({ playing: true, alpha: 0.7 }));"
    )
    assert result is False


def test_pausing_describes_the_card_again_even_on_the_frame_already_shown() -> None:
    result = node_json(
        CARD + "const result = cardChanged(card({ playing: true, alpha: 0.2 }), card({ playing: false, alpha: 0.2 }));"
    )
    assert result is True


def test_an_unchanged_paused_card_is_not_described_again_and_a_new_selection_is() -> None:
    result = node_json(
        CARD
        + """
        const same = cardChanged(card({}), card({}));
        const picked = cardChanged(card({}), card({ selection: { kind: "atom" } }));
        const result = { same, picked, first: cardChanged(null, card({})) };
        """
    )
    assert result == {"same": False, "picked": True, "first": True}


# A scene waiting for its bake keeps the selection until the bake's scene is shown (audit 6, item 2).
def test_a_scene_waiting_for_its_bake_is_pending_until_the_pairs_are_known() -> None:
    result = node_json(
        """
        const session = (over) => ({ bake: { rules: {}, pairs: null, owed: 1, ...over } });
        const pending = [];
        beginSession(session({}));
        pending.push(bakePending());
        beginSession(session({ owed: 0 }));
        pending.push(bakePending());
        beginSession(session({ pairs: {} }));
        pending.push(bakePending());
        beginSession(session({ rules: null, owed: 1 }));
        pending.push(bakePending());
        const result = pending;
        """
    )
    assert result == [True, False, False, False]


# ---- the end mode (playback/model.ts: played, setEndMode) ----

# Times rounded to a millionth, so a frame's share of a second does not leave float dust in a comparison.


def test_the_end_mode_is_loop_until_it_is_chosen_and_it_is_set_to_loop_or_once() -> None:
    result = run(
        """
        const s = make(5);
        const seen = [s.endMode.value];
        for (const mode of ["once", "loop", "once"]) { s.setEndMode(mode); seen.push(s.endMode.value); }
        const result = seen;
        """
    )
    assert result == ["loop", "once", "loop", "once"]


def test_loop_wraps_to_the_first_frame_after_the_read() -> None:
    result = run(
        "const s = make(5, 5, 3, true); s.advance(2 / FRAMES_PER_SECOND); const result = [snap(s).t, snap(s).playing];"
    )
    assert result == [0, True]


def test_once_stops_on_the_last_frame_and_the_next_play_starts_at_the_first() -> None:
    result = run(
        """
        const s = make(5, 5, 3, true);
        s.setEndMode("once");
        s.advance(10 / FRAMES_PER_SECOND);
        const stopped = snap(s);
        s.play();
        const again = snap(s);
        const result = { stopped: [stopped.t, stopped.playing], again: [again.t, again.playing] };
        """
    )
    assert result == {"stopped": [4, False], "again": [0, True]}


def test_once_plays_up_to_the_last_frame_without_stopping_early() -> None:
    result = run(
        "const s = make(5, 5, 0, true); s.setEndMode('once'); s.advance(3 / FRAMES_PER_SECOND);"
        " const result = [snap(s).t, snap(s).playing];"
    )
    assert result == [3, True]


@pytest.mark.parametrize("mode", ["loop", "once"])
def test_while_the_file_is_read_every_end_mode_holds_at_the_loaded_edge(mode: str) -> None:
    result = run(
        f"""
        const s = make(100, 5, 0, true);
        s.frames.setReading(true);
        s.setEndMode("{mode}");
        s.advance(10);
        const result = [snap(s).t, snap(s).playing];
        """
    )
    assert result == [4, True]


def test_a_known_trajectory_is_loading_until_a_frame_past_the_first_arrives() -> None:
    # The bar is loading from the read's start: play and steps do nothing, and the first frame past frame 1 ends it.
    result = run(
        """
        const s = createPlayback();
        s.frames.begin("text");
        s.frames.setEstimatedFrames(5);
        s.frames.setLoaded(1);
        const start = { motion: motionOf(s), loading: s.loading.value, hasTrajectory: s.hasTrajectory.value };
        s.play();
        s.step(1);
        const held = { playing: s.playing.value, t: s.t.value, motion: motionOf(s) };
        s.frames.setLoaded(2);
        const result = { start, held, after: motionOf(s), loading: s.loading.value };
        """
    )
    assert result == {
        "start": {"motion": "loading", "loading": True, "hasTrajectory": True},
        "held": {"playing": False, "t": 0, "motion": "loading"},
        "after": "paused",
        "loading": False,
    }


def test_a_binary_trajectory_stops_loading_once_its_count_is_known() -> None:
    result = run(
        """
        const s = createPlayback();
        s.frames.begin("binary");
        s.frames.setExactFrames(10);
        const result = { motion: motionOf(s), loading: s.loading.value };
        """
    )
    assert result == {"motion": "paused", "loading": False}


def test_a_file_with_no_trajectory_kind_is_never_loading() -> None:
    result = run("const s = make(10); const result = { motion: motionOf(s), loading: s.loading.value };")
    assert result == {"motion": "paused", "loading": False}


def test_the_slow_speeds_move_the_head_at_a_twentieth_and_a_tenth_of_a_second_run() -> None:
    result = run(
        """
        const s = make(1000, 1000, 0, true);
        s.setSpeed(0.05); s.advance(1);
        const slow = snap(s).t;
        s.pause(); s.seek(0); s.setSpeed(0.1); s.play(); s.advance(1);
        const result = { speeds: [...SPEEDS], slow, tenth: snap(s).t };
        """
    )
    assert result == {"speeds": [0.05, 0.1, 0.25, 0.5, 1, 2, 4], "slow": 1.5, "tenth": 3}


def test_resuming_after_a_scrub_at_the_last_frame_stops_with_loop_off_and_plays_on_with_loop_on() -> None:
    # A scrub release at the last frame obeys the end mode; only a Play press starts again from the first frame.
    result = run(
        """
        const out = {};
        for (const mode of ["once", "loop"]) {
          const s = make(5, 5, 0, true);
          s.setEndMode(mode);
          s.pause();
          s.seek(4);
          s.resume();
          out[mode] = [snap(s).t, snap(s).playing];
        }
        const s = make(5, 5, 4);
        s.setEndMode("once");
        s.play();
        out.press = [snap(s).t, snap(s).playing];
        const result = out;
        """
    )
    assert result == {"once": [4, False], "loop": [4, True], "press": [0, True]}


def test_a_binary_file_with_one_frame_is_no_trajectory_once_its_count_is_known() -> None:
    # The read starts as a trajectory (the bar waits); the exact count of one frame takes the player and Motion away.
    result = run(
        """
        const s = createPlayback();
        s.frames.begin("binary");
        const during = { motion: motionOf(s), hasTrajectory: s.hasTrajectory.value };
        s.frames.setExactFrames(1);
        const result = { during, after: motionOf(s), hasTrajectory: s.hasTrajectory.value };
        """
    )
    assert result == {
        "during": {"motion": "loading", "hasTrajectory": True},
        "after": "none",
        "hasTrajectory": False,
    }
