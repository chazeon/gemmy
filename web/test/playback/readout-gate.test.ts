// The frame readout's pure rules (src/view/playback/readout-gate.ts): the throttle while playing (a fake clock at 30 frames a
// second), the exact frame when paused, the muted fast digits, the padding with dim zeros and the afterglow's digits.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mutedDigits, padFrame, replacedDigits } from "@/view/playback/readout-gate";
import { replayGate } from "../support/readout-gate";

interface Sample {
  frame: number;
  playing: boolean;
  at: number;
}

// `frames` sampled every `stepMs`, each sample's time rounded to a thousandth of a millisecond (as the page's clock reads).
function samples(frames: number[], playing: boolean, stepMs: number): Sample[] {
  return frames.map((frame, i) => ({ frame, playing, at: Math.round(i * stepMs * 1000) / 1000 }));
}

beforeEach(() => {
  // The gate's clock is the sample times, but the timers are faked too, so nothing waits on the real clock.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the frame readout's pure rules", () => {
  it("changes about six times a second while playing", () => {
    // A head at 30 frames a second for one second (33.3 ms apart), a fake clock: the readout changes at most ~6 times.
    const frames = Array.from({ length: 31 }, (_, i) => 1 + i);
    const shown = replayGate(samples(frames, true, 1000 / 30));
    const changes = shown.filter((frame, i) => i > 0 && frame !== shown[i - 1]).length;
    expect(changes).toBeGreaterThanOrEqual(4);
    expect(changes).toBeLessThanOrEqual(7);
    expect(shown[0]).toBe(frames[0]);
  });

  it("shows the head's frame at once while paused", () => {
    const frames = [1, 2, 3, 40, 41];
    expect(replayGate(samples(frames, false, 5))).toEqual(frames);
  });

  it("shows a step or seek at once after a pause, while playing", () => {
    // Pausing mid-interval shows the head's frame at once, not the one held by the throttle.
    const playing = samples([1, 1, 1], true, 10);
    const paused: Sample[] = [{ frame: 7, playing: false, at: 12 }];
    const shown = replayGate([...playing, ...paused]);
    expect(shown[shown.length - 1]).toBe(7);
  });

  it("mutes the fast digits while playing, and none under ten frames", () => {
    const cases: [[number, number, boolean], number][] = [
      [[4001, 1, true], 1],
      [[4001, 2, true], 2],
      [[4001, 4, true], 2],
      [[4001, 1, false], 0],
      [[5, 1, true], 0],
      [[9, 4, true], 0],
    ];
    const results = cases.map(([args]) => mutedDigits(...args));
    expect(results).toEqual(cases.map(([, expected]) => expected));
  });

  it("pads the frame to the run's digits with dim zeros", () => {
    expect(padFrame(972, 4001)).toEqual({ text: "0972", zeros: 1 });
    expect(padFrame(1, 5)).toEqual({ text: "1", zeros: 0 });
    expect(padFrame(4001, 4001)).toEqual({ text: "4001", zeros: 0 });
  });

  it("keeps the old glyph of the digits that changed while playing", () => {
    expect(replacedDigits("0972", "0973", true)).toEqual([null, null, null, "2"]);
    expect(replacedDigits("0972", "0973", false)).toEqual([null, null, null, null]);
    expect(replacedDigits("0999", "1000", true)).toEqual(["0", "9", "9", "9"]);
  });
});
