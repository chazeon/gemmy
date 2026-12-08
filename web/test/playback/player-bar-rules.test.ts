// The player bar's rules as the browser suite checked them (web/e2e/player.spec.ts, audit wave 2): the readout counts frames
// from one and pads them to the run's digits, a page with no trajectory has no motion and its keys do nothing. The values
// are the browser test's: the paused head at 122.5 of 1234 frames (frame 123, "0123 / 1234") and the second frame of five.
// The readout's frame is the gate's (src/view/playback/readout-gate.ts); the no-trajectory state is the playback model's
// (src/view/playback/model.ts). The DOM text is left to the browser's wiring test.
import { describe, expect, it } from "vitest";
import { createPlayback, motionOf } from "@/view/playback/model";
import { gateFrame, padFrame } from "@/view/playback/readout-gate";

describe("the player's readout, as the browser suite checked it", () => {
  it("the paused readout shows the exact padded frame", () => {
    // Paused at 122.5 of 1234 frames: the frame is 123, zero-padded to the run's digits, at once (no gate while paused).
    const frame = gateFrame(null, Math.floor(122.5) + 1, false, 0).frame;
    expect(`${padFrame(frame, 1234).text} / 1234`).toBe("0123 / 1234");
  });

  it("the readout counts frames from one", () => {
    // The head is on the second frame of five (t = 1): the readout says frame 2 of 5.
    const store = createPlayback();
    store.frames.setEstimatedFrames(5);
    store.frames.setLoaded(5);
    store.seek(1);
    const frame = gateFrame(null, Math.floor(store.t.value) + 1, store.playing.value, 0).frame;
    expect(`${padFrame(frame, 5).text} / 5`).toBe("2 / 5");
  });
});

describe("the player with no trajectory, as the browser suite checked it", () => {
  it("a page with no trajectory has no motion, so no player bar", () => {
    expect(motionOf(createPlayback())).toBe("none");
  });

  it("the keys do nothing without a trajectory: play and step leave the head at zero", () => {
    const store = createPlayback();
    store.play();
    store.step(1);
    expect({ playing: store.playing.value, t: store.t.value }).toEqual({ playing: false, t: 0 });
  });
});
