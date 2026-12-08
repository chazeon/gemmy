import { describe, expect, it } from "vitest";
import { DRAWING_BUDGET, packFrames } from "@/build/trajectory/drawing-frames";
import { DrawingStore } from "../support/drawing-store";
import { driftSource } from "../support/run-drift";

describe("the packed drawing window", () => {
  it("keeps a small run, including integer image shifts", () => {
    const { frames } = driftSource([0, 1, 2, 3, 4]);
    const store = new DrawingStore();
    store.count(frames.length);
    store.add(packFrames(frames));
    expect(store.windowed).toBe(false);
    expect(store.nearest(4)).toBe(4);
    expect(store.at(4).positions.imageFlags).toEqual(frames[4].positions.imageFlags);
  });

  it("prefetches, keeps the nearest drawable frame on seek and ignores the superseded reply", () => {
    const frame = driftSource([0]).frames[0];
    const batch = (first: number, last: number) =>
      packFrames(Array.from({ length: last - first }, (_, k) => ({ ...frame, index: first + k })));
    const requests: number[] = [];
    const store = new DrawingStore({ request: (center) => requests.push(center), changed: () => {} });
    store.count(Math.floor(DRAWING_BUDGET / (2 * frame.positions.fractions.length)) + 1);
    store.add(batch(0, 65));
    store.add(batch(65, 240));
    expect(store.windowed).toBe(true);
    expect(store.nearest(50)).toBe(50);
    expect(requests).toEqual([]);
    store.follow(50, true);
    store.follow(51, true);
    expect(requests).toEqual([50]);
    store.follow(170, false);
    expect(store.nearest(170)).toBe(64);
    expect(requests).toEqual([50, 170]);
    store.accept(50, batch(0, 115));
    expect(store.nearest(170)).toBe(64);
    store.accept(170, batch(106, 235));
    expect(store.nearest(170)).toBe(170);
    expect(store.at(170).index).toBe(170);
    expect(store.has(105)).toBe(false);
    expect(store.has(235)).toBe(false);
    store.follow(115, true);
    expect(requests).toEqual([50, 170, 115]);
    store.accept(115, batch(51, 180));
    expect(store.has(51)).toBe(true);
    expect(store.has(179)).toBe(true);
  });
});
