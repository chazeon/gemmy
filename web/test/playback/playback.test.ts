// The trajectory's playback state (src/view/playback/model.ts): the clock, the loop at the end, the hold at the loaded end, the
// steps, the seek's clamp, the speed, the page's motion attribute, the readout's card and the end mode. Each test builds its
// own store, so the page's shared one is never touched. Time is fake: a streaming store reads a clock the test moves, and the
// timers are faked too, so nothing waits on the real clock.

import { effect } from "@preact/signals-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cardChanged,
  createPlayback,
  FRAMES_PER_SECOND,
  mirrorToPage,
  motionOf,
  SETTLE_MS,
  SPEEDS,
} from "@/view/playback/model";

type Store = ReturnType<typeof createPlayback>;
type Card = NonNullable<Parameters<typeof cardChanged>[0]>;
type Batch = [number, number];

interface Snapshot {
  t: number;
  playing: boolean;
  speed: number;
  frameCount: number;
  loadedFrames: number;
  reading: boolean;
  exactCount: boolean;
}

function snap(s: Store): Snapshot {
  return {
    t: s.t.value,
    playing: s.playing.value,
    speed: s.speed.value,
    frameCount: s.supply.value.count,
    loadedFrames: s.supply.value.loaded,
    reading: s.supply.value.reading,
    exactCount: s.supply.value.exact,
  };
}

// A store of `frames` frames with `loaded` of them here, the head at `t`, playing when `playing`.
function make(frames: number, loaded = frames, t = 0, playing = false): Store {
  const store = createPlayback();
  store.frames.setEstimatedFrames(frames);
  store.frames.setLoaded(loaded);
  if (t) store.seek(t);
  if (playing) store.play();
  return store;
}

// A streaming file whose frames arrive at a known rate: a fake clock (ms) and arrivals every 100 ms.
let clock = 0;
function streaming(frames: number, perStep: number, steps: number): { s: Store; loaded: number } {
  const s = createPlayback(() => clock);
  s.frames.setEstimatedFrames(frames);
  s.frames.setReading(true);
  let loaded = 0;
  for (let k = 0; k < steps; k++) {
    loaded += perStep;
    s.frames.setLoaded(loaded);
    clock += 100;
  }
  return { s, loaded };
}

beforeEach(() => {
  clock = 0;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  // A pause or a release eases the head, and reads the reduced-motion preference from the window (none in node: no motion).
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the playback clock", () => {
  it("opens paused on the first frame", () => {
    const s = make(10);
    expect({ t: snap(s).t, playing: snap(s).playing }).toEqual({ t: 0, playing: false });
  });

  it("moves thirty frames in a second at speed one", () => {
    const s = make(100, 100, 0, true);
    s.advance(1);
    expect(snap(s).t).toBe(30);
  });

  it("multiplies the clock by the speed", () => {
    const s = make(100, 100, 0, true);
    s.setSpeed(2);
    s.advance(0.5);
    expect(snap(s).t).toBe(30);
  });

  it("holds the head on pause, and toggle flips the play state", () => {
    const s = make(100, 100, 5, true);
    s.pause();
    s.advance(1);
    const paused = snap(s);
    s.toggle();
    const playing = snap(s).playing;
    s.toggle();
    expect({ head: paused.t, playingAgain: playing, pausedAgain: snap(s).playing }).toEqual({
      head: 5,
      playingAgain: true,
      pausedAgain: false,
    });
  });

  it("starts again from the first frame when it plays past the end of the run", () => {
    // Ten frames, so the period is ten: 8 + 15 frames (half a second) = 23, and 23 - 2 * 10 = 3.
    const s = make(10, 10, 8, true);
    s.advance(0.5);
    expect(snap(s).t).toBe(3);
  });

  it("visits both frames of a two-frame loop", () => {
    const s = make(2, 2, 0, true);
    const shown: number[] = [];
    for (let step = 0; step < 4; step++) {
      s.advance(1 / FRAMES_PER_SECOND);
      shown.push(Math.floor(snap(s).t));
    }
    expect(shown).toEqual([1, 0, 1, 0]);
  });

  it("shows the last frame before the first in a five-frame loop", () => {
    // Each step is one frame's time: the head is on frames 2, 3, 4, 5 (index 4), and then the first again.
    const s = make(5, 5, 0, true);
    const shown: number[] = [];
    for (let step = 0; step < 5; step++) {
      s.advance(1 / FRAMES_PER_SECOND);
      shown.push(Math.floor(snap(s).t));
    }
    expect(shown).toEqual([1, 2, 3, 4, 0]);
  });

  it("starts from the first frame when play is pressed at the last frame", () => {
    const s = make(10, 10, 9);
    s.play();
    expect(snap(s).t).toBe(0);
  });

  it("holds the head at the loaded end while frames still arrive", () => {
    // Frames 0 to 3 are here: the head stops on frame 3 and keeps playing, so it is still playing when more arrive.
    const s = make(10, 4, 0, true);
    s.advance(1);
    const held = snap(s);
    s.frames.setLoaded(10);
    s.advance(0.1);
    expect({ held: held.t, heldPlaying: held.playing, after: snap(s).t }).toEqual({
      held: 3,
      heldPlaying: true,
      after: 6,
    });
  });

  it("lands a paused seek past the loaded end on the limit, and stays there", () => {
    // Four of ten frames are here: the seek lands on frame 3, the last one loaded, and the frames that arrive after it
    // do not move the head (no redraw per batch, and the playhead does not creep with the tail).
    const s = make(10, 4);
    s.seek(8);
    const landed = snap(s).t;
    s.frames.setLoaded(7);
    s.frames.setLoaded(10);
    expect({ landed, later: snap(s).t, playing: snap(s).playing }).toEqual({ landed: 3, later: 3, playing: false });
  });

  it("plays on from the limit when a playing seek lands past the loaded end", () => {
    // The head is held at the limit while it plays; once more frames arrive, it plays on from there.
    const s = make(10, 4, 0, true);
    s.seek(8);
    s.advance(1);
    const held = snap(s);
    s.frames.setLoaded(10);
    s.advance(0.1);
    expect({ landed: held.t, held: held.playing, after: snap(s).t }).toEqual({ landed: 3, held: true, after: 6 });
  });

  it("lands a seek inside the loaded range on the frame", () => {
    const s = make(10, 10);
    s.seek(5);
    expect(snap(s).t).toBe(5);
  });

  it("starts a new file at its first frame, and not at an old seek", () => {
    // The page clears the old file (no frames), then the new one streams in: its head is on frame 1, not on the old seek.
    const s = make(100, 100);
    s.seek(71);
    s.frames.setEstimatedFrames(0);
    s.frames.setEstimatedFrames(8);
    s.frames.setLoaded(8);
    expect(snap(s).t).toBe(0);
  });

  it("moves one frame back on a step from a seek past the edge", () => {
    const s = make(100, 10);
    s.seek(71);
    s.step(-1);
    s.frames.setLoaded(80);
    expect(snap(s).t).toBe(8);
  });

  it("clamps a seek to the first and last frame, and ignores NaN", () => {
    const s = make(10);
    s.seek(100);
    const high = snap(s).t;
    s.seek(-5);
    const low = snap(s).t;
    s.seek(4.25);
    s.seek(Number.NaN);
    expect({ high, low, kept: snap(s).t }).toEqual({ high: 9, low: 0, kept: 4.25 });
  });

  it("lands a step on a whole frame, pauses, and stops at the ends", () => {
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
    expect({ forward, back, atStart, atEnd }).toEqual({
      forward: { t: 3, playing: false },
      back: 2,
      atStart: 0,
      atEnd: 9,
    });
  });

  it("does nothing on a step at an end, and a playing head keeps playing", () => {
    // The disabled step button's rule: no frame to step to, so the key neither moves the head nor pauses it.
    const first = make(10, 10, 0, true);
    first.step(-1);
    const atStart = { t: snap(first).t, playing: snap(first).playing };
    const loadedEnd = make(10, 5, 4);
    loadedEnd.play();
    loadedEnd.step(1);
    const atLoadedEnd = { t: snap(loadedEnd).t, playing: snap(loadedEnd).playing };
    expect({ atStart, atLoadedEnd }).toEqual({
      atStart: { t: 0, playing: true },
      atLoadedEnd: { t: 4, playing: true },
    });
  });

  it("steps back from the frame a playing head is on, with Smooth playback on", () => {
    // The head at 3.4 is on frame 3 (the readout's frame); Previous goes to 2, and the head rests on it.
    const s = make(10, 10, 0, true);
    s.setSmoothPlayback(true);
    s.advance(3.4 / FRAMES_PER_SECOND);
    s.step(-1);
    expect(snap(s).t).toBe(2);
  });

  it("steps from the frame drawn, with Smooth playback off, from a fraction inside a frame", () => {
    // Smooth playback off draws floor(t): the head at 10.7 is drawn on frame 10, so Previous goes to 9 and Next to 11.
    const back = make(20, 20, 10.7);
    back.setSmoothPlayback(false);
    back.step(-1);
    const forward = make(20, 20, 10.7);
    forward.setSmoothPlayback(false);
    forward.step(1);
    expect({ back: snap(back).t, forward: snap(forward).t }).toEqual({ back: 9, forward: 11 });
  });

  it("steps back from a fraction past the last frame to the frame below, with Smooth playback on", () => {
    // Playing a 12-frame run loops past the last frame: the head reaches 11.3, which the last frame draws (the drawn time holds
    // at the last index), so Previous goes to 10 rather than stalling on 11.
    const s = make(12, 12, 0, true);
    s.setSmoothPlayback(true);
    s.advance(11.3 / FRAMES_PER_SECOND);
    const head = snap(s).t;
    s.step(-1);
    expect({ head: Math.round(head * 10) / 10, back: snap(s).t }).toEqual({ head: 11.3, back: 10 });
  });

  it("steps back from a fraction past the last frame to the frame below, with Smooth playback off", () => {
    const s = make(12, 12, 0, true);
    s.setSmoothPlayback(false);
    s.advance(11.3 / FRAMES_PER_SECOND);
    s.step(-1);
    expect(snap(s).t).toBe(10);
  });

  it("disables Previous on the frame drawn at the first frame, with Smooth playback off", () => {
    // At 0.6 the frame drawn is the first, so there is no frame to step back to: the step does nothing, and a playing head plays on.
    const s = make(10, 10, 0.6, true);
    s.setSmoothPlayback(false);
    const disabled = s.atEnd(-1).peek();
    s.step(-1);
    expect({ disabled, t: snap(s).t, playing: snap(s).playing }).toEqual({ disabled: true, t: 0.6, playing: true });
  });

  it("takes only a positive number as the speed", () => {
    const s = make(10);
    s.setSpeed(4);
    const four = snap(s).speed;
    s.setSpeed(0);
    s.setSpeed(-1);
    s.setSpeed(Number.NaN);
    expect({ four, kept: snap(s).speed }).toEqual({ four: 4, kept: 4 });
  });

  it("has nothing to play in a file of one frame", () => {
    const s = make(10, 10, 0, true);
    s.frames.setEstimatedFrames(1);
    const result: { playing: boolean; motion: string; afterPlay?: boolean } = {
      playing: snap(s).playing,
      motion: motionOf(s),
    };
    s.play();
    result.afterPlay = snap(s).playing;
    expect(result).toEqual({ playing: false, motion: "none", afterPlay: false });
  });

  it("follows the file and the play state in the motion state", () => {
    const s = make(10);
    const shown = [motionOf(s)];
    s.play();
    shown.push(motionOf(s));
    s.pause();
    shown.push(motionOf(s));
    expect(shown).toEqual(["paused", "playing", "paused"]);
  });

  it("clamps the head and the loaded frames when the frame count is set", () => {
    const s = make(10, 10, 8);
    s.frames.setEstimatedFrames(5);
    const snapshot = snap(s);
    expect({ t: snapshot.t, loaded: snapshot.loadedFrames, frames: snapshot.frameCount }).toEqual({
      t: 4,
      loaded: 5,
      frames: 5,
    });
  });

  it("tells listeners of each change and not of a hold", () => {
    // The head and the play state are signals: an effect hears each change of either, and not a hold (no change). Its
    // first run is not a change, so the counts start from one.
    const s = make(10, 4, 0, true);
    let heard = 0;
    const stop = effect(() => {
      s.t.value;
      s.playing.value;
      heard++;
    });
    s.advance(1);
    const afterHold = heard - 1;
    s.pause();
    const afterPause = heard - 1;
    s.advance(1);
    stop();
    s.toggle();
    // The first advance runs into the loaded end (a change); the second is paused, and the last toggle is after stop.
    expect({ afterHold, afterPause, afterStop: heard - 1 }).toEqual({ afterHold: 1, afterPause: 2, afterStop: 2 });
  });

  it("writes the page attribute from the state", () => {
    const s = make(10);
    const root = { dataset: {} as Record<string, string | undefined> };
    const stop = mirrorToPage(s, root as unknown as HTMLElement);
    const shown = [root.dataset.motion];
    s.play();
    shown.push(root.dataset.motion);
    stop();
    s.pause();
    shown.push(root.dataset.motion);
    expect(shown).toEqual(["paused", "playing", "playing"]);
  });

  it("runs the clock at thirty frames a second", () => {
    expect(FRAMES_PER_SECOND).toBe(30);
  });

  it("holds at the loaded end while the file streams, and never wraps", () => {
    // Every estimated frame is here, but the read has not ended: the head holds on the last frame instead of looping.
    const s = make(10, 10, 0, true);
    s.frames.setReading(true);
    s.advance(5);
    const held = snap(s);
    s.play();
    expect({ t: held.t, playing: held.playing, afterPlay: snap(s).t }).toEqual({ t: 9, playing: true, afterPlay: 9 });
  });

  it("resumes the loop from the first frame when the read ends", () => {
    const s = make(10, 10, 0, true);
    s.frames.setReading(true);
    s.advance(5);
    s.frames.setReading(false);
    s.advance(0.05);
    // 9 + 1.5 frames, past the period of 10.
    expect({ t: snap(s).t, reading: snap(s).reading }).toEqual({ t: 0.5, reading: false });
  });

  it("is no hold for an estimated run once its frames are read", () => {
    const s = make(10, 4, 0, true);
    s.frames.setReading(true);
    s.frames.setEstimatedFrames(12);
    s.frames.setLoaded(12);
    s.advance(0.1);
    expect({ t: snap(s).t, frameCount: snap(s).frameCount }).toEqual({ t: 3, frameCount: 12 });
  });
});

describe("the streaming buffer", () => {
  it("holds a seek to the loaded end at the buffer's edge", () => {
    // Ten frames every 100 ms: a batch is 10 frames, so the buffer is two batches (20). A seek to the loaded end lands
    // short of it, not on the last frame that arrived (the stall that 1463cdee lifted; audit 2, item 2, reversed).
    const { s, loaded } = streaming(4000, 10, 60);
    s.seek(loaded);
    expect({ loaded, t: snap(s).t }).toEqual({ loaded: 600, t: 590 });
  });

  it("lands a paused seek past the buffer on the edge, and leaves it there", () => {
    // Paused, the seek to 900 lands on the buffer's edge (590 at 600 loaded); later arrivals leave the head.
    const { s } = streaming(4000, 10, 60);
    let loaded = 600;
    s.seek(900);
    const landed = snap(s).t;
    for (let n = 0; n < 40; n++) {
      loaded += 10;
      clock += 100;
      s.frames.setLoaded(loaded);
    }
    expect({ landed, later: snap(s).t }).toEqual({ landed: 590, later: 590 });
  });

  it("reaches the loaded end without a known rate, or once read", () => {
    const one = createPlayback(() => clock);
    one.frames.setEstimatedFrames(100);
    one.frames.setReading(true);
    one.frames.setLoaded(50);
    one.seek(99);
    const unknown = snap(one).t;
    const { s, loaded } = streaming(600, 10, 60);
    s.frames.setReading(false);
    s.seek(loaded);
    expect({ unknown, read: snap(s).t }).toEqual({ unknown: 49, read: 599 });
  });

  it("never moves a playing head back when the rate becomes known", () => {
    // Twenty frames are here and the head plays to the last of them. Twenty more arrive a second later: the rate is now
    // known, and the buffer's edge (2 s short of the loaded end) lies behind the head. The head holds where it is.
    const s = createPlayback(() => clock);
    s.frames.setEstimatedFrames(4000);
    s.frames.setReading(true);
    s.frames.setLoaded(20);
    s.play();
    s.advance(1);
    const reached = snap(s).t;
    clock += 1000;
    s.frames.setLoaded(40);
    expect({ reached, after: snap(s).t, playing: snap(s).playing }).toEqual({ reached: 19, after: 19, playing: true });
  });

  it("does not follow the arrivals past a seek once the read ends", () => {
    // 150 frames stream in while the head is paused and seeks to 145: it lands on the buffer's edge, and the read's end
    // does not move it on to the requested frame.
    const s = createPlayback(() => clock);
    s.frames.setEstimatedFrames(150);
    s.frames.setReading(true);
    s.frames.setLoaded(20);
    s.seek(145);
    const landed = snap(s).t;
    for (let loaded = 30; loaded <= 150; loaded += 10) {
      clock += 100;
      s.frames.setLoaded(loaded);
    }
    s.frames.setExactFrames(150);
    s.frames.setReading(false);
    expect(landed).toBeLessThan(145);
    expect(snap(s).t).toBe(landed);
  });

  it("moves one frame in each direction within the loaded frames while streaming", () => {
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
    expect({ next, previous }).toEqual({ next: 11, previous: 9 });
  });

  it("does not move a paused head on the next batch after a step past the loaded end", () => {
    // Audit 3 item 6: the period key at the loaded end, paused, is the on-screen Next's rule (disabled there): a step
    // stays within the loaded frames, so a batch that arrives later does not move the paused head.
    const s = createPlayback(() => 0);
    s.frames.setEstimatedFrames(100);
    s.frames.setLoaded(20);
    s.seek(19);
    s.step(1);
    const afterStep = snap(s).t;
    s.frames.setLoaded(30);
    expect({ afterStep, afterBatch: snap(s).t }).toEqual({ afterStep: 19, afterBatch: 19 });
  });

  it("plays on from the limit after a scrub past the edge while playing", () => {
    // Playing while the frames stream in; the pointer goes down (pause), the scrub seeks past the loaded end, and the
    // release resumes play. The head lands on the hold limit and plays on from there as the arrivals carry the limit on.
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
    for (let step = 0; step < 60; step++) {
      clock += 50;
      s.advance(0.05);
    }
    expect(landed).toBe(19);
    expect(atArrival).toBe(19);
    expect(snap(s).playing).toBe(true);
    expect(snap(s).t).toBeGreaterThan(19);
  });

  it("clamps the head on a count change, so the loop does not jump", () => {
    // Playing, a seek to frame 100 of 200, then the file turns out to have 24: the head shows the last frame, and the next
    // tick goes on to the first.
    const s = make(200, 200, 0, true);
    s.seek(99);
    s.frames.setExactFrames(24);
    const shown = snap(s).t;
    s.advance(1 / FRAMES_PER_SECOND);
    expect({ shown, next: snap(s).t }).toEqual({ shown: 23, next: 0 });
  });

  it("does not hold a seek to a frame already in the buffer", () => {
    // Within the buffer, a seek goes exactly where it is asked: the hold-back is for the edge, not for every frame.
    const { s } = streaming(4000, 10, 60);
    s.seek(300);
    expect(snap(s).t).toBe(300);
  });

  it("lands a seek past a limit that fell behind the head on the limit", () => {
    // The head plays to frame 15 while the rate is not yet known, so the hold is the loaded end. A batch then makes the
    // rate known: the buffer (2 s of a 25-frame batch) puts the limit at 10, behind the head. A seek to 20 lands on the
    // limit, as any seek past it does.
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
    expect({ before, after: snap(s).t, playing: snap(s).playing }).toEqual({ before: 15, after: 10, playing: true });
  });
});

// The simulated runs: a streaming file played from frame 1, with its batches landing at
// their times, the head advanced by each tick. The same rules must hold whatever the arrivals are.
const TICK = 16.7;
const WARM = 1500;

function lcg(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Batches every `every` ms of `frames` frames (the last one short), as [atMs, frames] pairs.
function regular(every: number, frames: number, total: number): Batch[] {
  const out: Batch[] = [];
  let loaded = 0;
  for (let at = every; loaded < total; at += every) {
    const n = Math.min(frames, total - loaded);
    out.push([at, n]);
    loaded += n;
  }
  return out;
}

// Batches of 1 to `maxBatch` frames after gaps of 0 to `maxGap` ms, from a fixed seed.
function irregular(total: number, maxBatch: number, maxGap: number, seed: number): Batch[] {
  const rand = lcg(seed);
  const out: Batch[] = [];
  let at = 0;
  let loaded = 0;
  while (loaded < total) {
    at += Math.floor(rand() * maxGap);
    const n = Math.min(total - loaded, 1 + Math.floor(rand() * maxBatch));
    out.push([at, n]);
    loaded += n;
  }
  return out;
}

interface Simulation {
  total: number;
  speed: number;
  batches: Batch[];
  seconds: number;
}

// Plays a streaming file from frame 1 at `speed` for `seconds`, with the batches landing as given. Returns what the tests
// check: the fastest move against the playback speed, the head's move at the arrivals (none while playing), the longest
// stall with frames still ahead once the head has first moved (the buffer fills before that), the longest gap between
// arrivals, the gap to the loaded end while the buffer holds the head, the head's position each second, and the share of
// ticks that moved at the playback speed.
function simulate({ total, speed, batches, seconds }: Simulation) {
  let now = 0;
  const store = createPlayback(() => now);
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
  const headAt: number[] = [];
  for (now = TICK; now <= seconds * 1000; now += TICK) {
    while (next < batches.length && batches[next][0] <= now) {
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
    headAt[Math.round(now / 1000)] = after;
    fastest = Math.max(fastest, move);
    if (now > WARM && !ended) {
      ticks += 1;
      if (Math.abs(move - maxStep) < 1e-6) atSpeed += 1;
      if (move < maxStep - 1e-9) heldGap = Math.max(heldGap, loaded - 1 - after);
    }
    if (move > 0) started = true;
    if (move < 1e-9 && after < loaded - 1 && started && now > WARM) {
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
}

const SCENARIOS: Record<string, () => ReturnType<typeof simulate>> = {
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

// Each scenario is simulated once, and its checks read the same run.
const runs = new Map<string, ReturnType<typeof simulate>>();
function scenario(name: string): ReturnType<typeof simulate> {
  let run = runs.get(name);
  if (run === undefined) {
    run = SCENARIOS[name]();
    runs.set(name, run);
  }
  return run;
}

const SCENARIO_NAMES = [
  "slow",
  "trickle",
  "fast",
  "medium",
  "big",
  "synth",
  "irregularSlow",
  "irregularFast",
  "irregularTrickle",
];

describe("a streaming run follows the arrivals", () => {
  it.each(SCENARIO_NAMES)("never runs the head faster than the playback speed (%s)", (name) => {
    expect(scenario(name).fastest).toBeLessThanOrEqual(1 + 1e-9);
  });

  it.each(SCENARIO_NAMES)("moves nothing on a batch landing while the head plays (%s)", (name) => {
    expect(scenario(name).arrivalMoves).toBe(0);
  });

  it.each(SCENARIO_NAMES)("never stalls longer than two batches of arrivals (%s)", (name) => {
    // A stall is a tick with no move while frames past the head are loaded, after the head first moved (the buffer fills
    // before that). The head waits only while the arrivals refill the buffer: the buffer is two batches, so a stall is
    // never longer than the arrivals take to bring two batches in, which is at most two gaps between them.
    const result = scenario(name);
    expect(result.longestStall).toBeLessThanOrEqual(2 * result.maxGap + 2 * 16.7 + 1e-6);
  });

  it.each(["slow", "trickle", "synth", "irregularTrickle", "irregularSlow", "irregularFast"])(
    "holds the head a few batches short of the loaded end (%s)",
    (name) => {
      // Held by the buffer, the head is a few batches behind the loaded end: never thousands of frames.
      const result = scenario(name);
      expect(result.heldGap).toBeLessThanOrEqual(3 * result.maxBatch + 4);
    },
  );

  it.each([
    ["slow", 30, 60, 2.0],
    ["trickle", 5, 15, 20.0],
  ] as const)("follows arrivals slower than the playback at their rate (%s)", (name, fromS, toS, rate) => {
    const head = scenario(name).headAt;
    const velocity = (head[toS] - head[fromS]) / (toS - fromS);
    expect(Math.abs(velocity - rate)).toBeLessThanOrEqual(0.15 * Math.abs(rate));
  });

  it.each(["fast", "medium", "big"])("lets the head play at its speed when arrivals are faster (%s)", (name) => {
    expect(scenario(name).atSpeedShare).toBeCloseTo(1.0, 6);
  });
});

describe("the details card", () => {
  // The details card is described again when its key changes; paused, the drawn share is in the key (audit 6, item 1).
  const card = (over: Partial<Card> = {}): Card =>
    ({
      readout: 4,
      version: 1,
      selection: null,
      playing: false,
      k: 3,
      alpha: 0.2,
      held: false,
      ...over,
    }) as Card;

  it("is described again when a paused scrub changes inside one frame", () => {
    expect(cardChanged(card({}), card({ alpha: 0.7 }))).toBe(true);
  });

  it("is not described again when a playing head moves inside one frame", () => {
    expect(cardChanged(card({ playing: true }), card({ playing: true, alpha: 0.7 }))).toBe(false);
  });

  it("is described again on a pause, even on the frame already shown", () => {
    expect(cardChanged(card({ playing: true, alpha: 0.2 }), card({ playing: false, alpha: 0.2 }))).toBe(true);
  });

  it("is not described again when unchanged, and is when a new selection is made", () => {
    const same = cardChanged(card({}), card({}));
    const picked = cardChanged(
      card({}),
      card({ selection: { collection: "atoms", entity: "1", instance: "1" } as Card["selection"] }),
    );
    expect({ same, picked, first: cardChanged(null, card({})) }).toEqual({ same: false, picked: true, first: true });
  });

  // The card's key takes the slider's held state (app/stage/presenter.ts describes the card only while it is not held): the
  // release is a change, so the card is described once on it, even when the frame is the one it was described for.
  it("takes the release as a change, and a repeat while held or at rest as none", () => {
    const heldSame = cardChanged(card({ held: true }), card({ held: true }));
    const released = cardChanged(card({ held: true }), card({ held: false }));
    const repeated = cardChanged(card({ held: false }), card({ held: false }));
    expect({ heldSame, released, repeated }).toEqual({ heldSame: false, released: true, repeated: false });
  });
});

describe("the end mode", () => {
  it("is loop until it is chosen, and is set to loop or once", () => {
    const s = make(5);
    const seen = [s.endMode.value];
    for (const mode of ["once", "loop", "once"] as const) {
      s.setEndMode(mode);
      seen.push(s.endMode.value);
    }
    expect(seen).toEqual(["loop", "once", "loop", "once"]);
  });

  it("wraps to the first frame after the read in loop mode", () => {
    const s = make(5, 5, 3, true);
    s.advance(2 / FRAMES_PER_SECOND);
    expect([snap(s).t, snap(s).playing]).toEqual([0, true]);
  });

  it("stops on the last frame in once mode, and the next play starts at the first", () => {
    const s = make(5, 5, 3, true);
    s.setEndMode("once");
    s.advance(10 / FRAMES_PER_SECOND);
    const stopped = snap(s);
    s.play();
    const again = snap(s);
    expect({ stopped: [stopped.t, stopped.playing], again: [again.t, again.playing] }).toEqual({
      stopped: [4, false],
      again: [0, true],
    });
  });

  it("plays up to the last frame in once mode without stopping early", () => {
    const s = make(5, 5, 0, true);
    s.setEndMode("once");
    s.advance(3 / FRAMES_PER_SECOND);
    expect([snap(s).t, snap(s).playing]).toEqual([3, true]);
  });

  it.each(["loop", "once"] as const)("holds at the loaded edge while the file is read, in %s mode", (mode) => {
    const s = make(100, 5, 0, true);
    s.frames.setReading(true);
    s.setEndMode(mode);
    s.advance(10);
    expect([snap(s).t, snap(s).playing]).toEqual([4, true]);
  });

  it("is loading until a frame past the first arrives, for a known trajectory", () => {
    // The bar is loading from the read's start: play and steps do nothing, and the first frame past frame 1 ends it.
    const s = createPlayback();
    s.frames.begin("text");
    s.frames.setEstimatedFrames(5);
    s.frames.setLoaded(1);
    const start = { motion: motionOf(s), loading: s.loading.value, hasTrajectory: s.hasTrajectory.value };
    s.play();
    s.step(1);
    const held = { playing: s.playing.value, t: s.t.value, motion: motionOf(s) };
    s.frames.setLoaded(2);
    expect({ start, held, after: motionOf(s), loading: s.loading.value }).toEqual({
      start: { motion: "loading", loading: true, hasTrajectory: true },
      held: { playing: false, t: 0, motion: "loading" },
      after: "paused",
      loading: false,
    });
  });

  it("stops loading once a binary trajectory's count is known", () => {
    const s = createPlayback();
    s.frames.begin("binary");
    s.frames.setExactFrames(10);
    expect({ motion: motionOf(s), loading: s.loading.value }).toEqual({ motion: "paused", loading: false });
  });

  it("is never loading for a file with no trajectory kind", () => {
    const s = make(10);
    expect({ motion: motionOf(s), loading: s.loading.value }).toEqual({ motion: "paused", loading: false });
  });

  it("is on Smooth playback by default, and a second browser keeps the choice", () => {
    const s = make(10, 10);
    expect(s.smoothPlayback.value).toBe(true);
    s.setSmoothPlayback(false);
    expect(s.smoothPlayback.value).toBe(false);
  });

  it("draws a paused head on the frame, whole, even with Smooth playback on", () => {
    const s = make(10, 10, 0, true);
    s.advance(4.4 / FRAMES_PER_SECOND);
    s.pause();
    s.advance(1);
    expect(s.drawTime.value).toBe(5);
  });

  it("draws a playing head at its own time with Smooth playback on, and on the frame with it off", () => {
    const on = make(10, 10, 0, true);
    on.advance(3.4 / FRAMES_PER_SECOND);
    const off = make(10, 10, 0, true);
    off.setSmoothPlayback(false);
    off.advance(3.4 / FRAMES_PER_SECOND);
    expect({ on: on.drawTime.value, off: off.drawTime.value }).toEqual({ on: expect.closeTo(3.4, 6), off: 3 });
  });

  it.each([
    { smooth: true, head: 3.6, frame: 4 },
    { smooth: false, head: 3.6, frame: 4 },
    { smooth: true, head: 3.4, frame: 3 },
    { smooth: false, head: 3.4, frame: 3 },
  ])("draws frame $frame throughout a drag to $head with Smooth playback $smooth", ({ smooth, head, frame }) => {
    const s = make(10);
    s.setSmoothPlayback(smooth);
    s.press();
    s.seek(head);
    expect(s.drawTime.value).toBe(frame);
    s.release();
    expect(s.drawTime.value).toBe(frame);
    s.advance(SETTLE_MS / 2000);
    expect(s.drawTime.value).toBe(frame);
    s.advance(SETTLE_MS / 2000);
    expect({ draw: s.drawTime.value, head: s.t.value, settle: s.settledFrame.value }).toEqual({
      draw: frame,
      head: frame,
      settle: null,
    });
  });

  it("holds a drag's frame while resuming Smooth playback after release", () => {
    const s = make(10);
    s.setSmoothPlayback(true);
    s.press();
    s.seek(3.6);
    s.release();
    s.resume();
    expect(s.drawTime.value).toBe(4);
    s.advance(SETTLE_MS / 1000);
    expect(s.drawTime.value).toBe(4);
    s.advance(0.4 / FRAMES_PER_SECOND);
    expect(s.drawTime.value).toBeCloseTo(4.4, 6);
  });

  it("rounds down for a paused seek and leaves a grab without a drag unchanged", () => {
    const s = make(10);
    s.setSmoothPlayback(true);
    s.seek(3.4);
    expect(s.drawTime.value).toBe(3);
    s.seek(3.6);
    s.press();
    expect(s.drawTime.value).toBe(3);
    s.release();
    expect(s.drawTime.value).toBe(3);
  });

  it("draws no frame beyond a fractional hold while dragging and settling", () => {
    const { s } = streaming(50, 1, 10);
    clock = 960;
    s.press();
    s.seek(15);
    expect(s.t.value).toBeCloseTo(8.6, 6);
    expect(s.drawTime.value).toBe(8);
    s.release();
    expect(s.drawTime.value).toBe(8);
    s.advance(SETTLE_MS / 1000);
    expect(s.drawTime.value).toBe(8);
  });

  it("lands a whole-frame seek at or below a fractional hold", () => {
    const { s } = streaming(50, 1, 10);
    clock = 960;
    s.press();
    s.seek(9, true);
    expect(s.t.value).toBe(8);
    s.release();
    expect(s.t.value).toBe(8);
  });

  it("leaves a head at 1.5 where a press on the thumb and its release without a drag put it", () => {
    // A grab with no movement is a press and a release at the same time: the head is not settled to a frame.
    const s = make(5, 5, 1.5);
    s.press();
    s.release();
    s.advance(1);
    expect({ t: s.t.value, moving: s.moving.value, settled: s.settledFrame.value }).toEqual({
      t: 1.5,
      moving: false,
      settled: null,
    });
  });

  it("eases a pause forward to the next frame, from 4.7 and from 4.3, within SETTLE_MS", () => {
    const late = make(10, 10, 0, true);
    late.advance(4.7 / FRAMES_PER_SECOND);
    late.pause();
    expect(late.settledFrame.value).toBe(5);
    late.advance(SETTLE_MS / 2000);
    const middle = late.t.value;
    late.advance(SETTLE_MS / 1000);
    const early = make(10, 10, 0, true);
    early.advance(4.3 / FRAMES_PER_SECOND);
    early.pause();
    early.advance(SETTLE_MS / 1000);
    expect({
      middle: middle > 4.7 && middle < 5,
      late: late.t.value,
      lateSettled: late.settledFrame.value,
      moving: late.moving.value,
      early: early.t.value,
      earlySettled: early.settledFrame.value,
    }).toEqual({ middle: true, late: 5, lateSettled: null, moving: false, early: 5, earlySettled: null });
  });

  it.each([4.3, 4.7])("draws forward when Smooth playback pauses at %s", (head) => {
    const s = make(10, 10, 0, true);
    s.setSmoothPlayback(true);
    s.advance(head / FRAMES_PER_SECOND);
    const drawn: number[] = [];
    const unsubscribe = effect(() => {
      drawn.push(s.drawTime.value);
    });
    s.pause();
    s.advance(SETTLE_MS / 2000);
    s.advance(SETTLE_MS / 2000);
    unsubscribe();
    expect(drawn).toEqual([expect.closeTo(head, 6), 5]);
  });

  it("stops a settle where it is when the slider is pressed", () => {
    const s = make(10, 10, 0, true);
    s.advance(4.3 / FRAMES_PER_SECOND);
    s.pause();
    s.press();
    expect({ settled: s.settledFrame.value, t: s.t.value }).toEqual({ settled: null, t: 4.3 });
  });

  it("names the settle frame while it eases, and a step goes from it", () => {
    const s = make(10, 10, 0, true);
    s.advance(4.3 / FRAMES_PER_SECOND);
    s.pause();
    s.step(-1);
    expect({ t: s.t.value, playing: s.playing.value }).toEqual({ t: 4, playing: false });
  });

  it("jumps a pause to its next frame at once under reduced motion", () => {
    const s = createPlayback(
      () => 0,
      undefined,
      () => true,
    );
    s.frames.setEstimatedFrames(10);
    s.frames.setLoaded(10);
    s.play();
    s.advance(4.7 / FRAMES_PER_SECOND);
    s.pause();
    expect({ t: s.t.value, settled: s.settledFrame.value }).toEqual({ t: 5, settled: null });
  });

  it("moves the head at a twentieth and a tenth of a second run at the slow speeds", () => {
    const s = make(1000, 1000, 0, true);
    s.setSpeed(0.05);
    s.advance(1);
    const slow = snap(s).t;
    s.pause();
    s.seek(0);
    s.setSpeed(0.1);
    s.play();
    s.advance(1);
    expect({ speeds: [...SPEEDS], slow, tenth: snap(s).t }).toEqual({
      speeds: [0.05, 0.1, 0.25, 0.5, 1, 2, 4],
      slow: 1.5,
      tenth: 3,
    });
  });

  it("stops with loop off and plays on with loop on after a scrub release at the last frame", () => {
    // A scrub release at the last frame obeys the end mode; only a Play press starts again from the first frame.
    const out: Record<string, [number, boolean]> = {};
    for (const mode of ["once", "loop"] as const) {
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
    expect(out).toEqual({ once: [4, false], loop: [4, true], press: [0, true] });
  });

  it("is no trajectory for a binary file of one frame, once its count is known", () => {
    // The read starts as a trajectory (the bar waits); the exact count of one frame takes the player and Motion away.
    const s = createPlayback();
    s.frames.begin("binary");
    const during = { motion: motionOf(s), hasTrajectory: s.hasTrajectory.value };
    s.frames.setExactFrames(1);
    expect({ during, after: motionOf(s), hasTrajectory: s.hasTrajectory.value }).toEqual({
      during: { motion: "loading", hasTrajectory: true },
      after: "none",
      hasTrajectory: false,
    });
  });

  it("calls the hand-move listeners on a seek and a step, and not on play", () => {
    // The stage's quality hears the head move by hand (app/stage/stage.ts); the clock that plays the head calls none.
    const s = make(100, 100, 10, false);
    let calls = 0;
    s.onMovedByHand(() => {
      calls += 1;
    });
    s.seek(20);
    const afterSeek = calls;
    s.step(1);
    const afterStep = calls;
    s.play();
    s.advance(1);
    expect({ afterSeek, afterStep, afterAdvance: calls }).toEqual({ afterSeek: 1, afterStep: 2, afterAdvance: 2 });
  });
});
