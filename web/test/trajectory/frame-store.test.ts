// The frame store (web/src/build/trajectory/store.ts): the times of the frames a read published, and the reset that forgets them.
import { describe, expect, it } from "vitest";
import { FrameStore } from "@/build/trajectory/store";

describe("the frame store", () => {
  it("answers the time of a frame once its count is loaded", () => {
    const store = new FrameStore(() => 0);
    store.addTimesteps([0, 10]);
    store.addTimesteps([null]);
    store.setExactFrames(3);
    store.setLoaded(3);
    expect([0, 1, 2, 3].map((k) => store.timestepAt(k))).toEqual([0, 10, null, null]);
  });

  it("forgets the times on reset", () => {
    const store = new FrameStore(() => 0);
    store.addTimesteps([0, 1]);
    store.reset();
    expect(store.timestepAt(0)).toBeNull();
  });
});
