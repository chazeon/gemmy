// Where the play head is on a run's frames (view/playback/head.ts).
import { describe, expect, it } from "vitest";
import { lastFrame, type Playhead, playheadInto } from "@/view/playback/head";

function headAt(t: number, frames: number): Playhead {
  const head: Playhead = { k: -1, alpha: -1 };
  playheadInto(head, t, frames);
  return head;
}

describe("the play head", () => {
  it("is on the frame below its time, with the share of the way to the next", () => {
    expect(headAt(2.25, 5)).toEqual({ k: 2, alpha: 0.25 });
    expect(headAt(0, 5)).toEqual({ k: 0, alpha: 0 });
  });

  it("rests on the last frame with no share", () => {
    expect(headAt(4, 5)).toEqual({ k: 4, alpha: 0 });
    expect(headAt(99, 5)).toEqual({ k: 4, alpha: 0 });
    expect(headAt(Infinity, 5)).toEqual({ k: 4, alpha: 0 });
  });

  it("clamps a time before the run to the first frame", () => {
    expect(headAt(-3, 5)).toEqual({ k: 0, alpha: 0 });
  });

  it("treats a run with no frames as one frame", () => {
    expect(lastFrame(0)).toBe(0);
    expect(headAt(3, 0)).toEqual({ k: 0, alpha: 0 });
  });

  it("refuses a time that is not a number", () => {
    expect(() => headAt(Number.NaN, 5)).toThrow("NaN");
  });
});
