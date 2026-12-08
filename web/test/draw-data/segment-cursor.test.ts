// The page's segment lookup agrees with the linear engine lookup through playback, seeks and new exact blocks.
import { describe, expect, it } from "vitest";
import { type RunPoint, type RunScene, segmentAt } from "@/build/engine/run-types";
import { columnsOfRun } from "@/build/motion/column-delta";
import { ExactStore } from "@/view/draw-data/exact-store";
import { DrawingStore } from "../support/drawing-store";
import { ATOM_POINTS, smallRun } from "./slot-fixture";

const KEY = ATOM_POINTS[0];
type Segments = RunPoint["segments"];

function span(start: number, end: number, label: string): Segments[number] {
  return { run: { start, end }, payload: { label, element: "C", ref: "0" } };
}

const SEGMENTS = [span(0, 3, "a"), span(3, 4, "b"), span(6, 9, "c"), span(10, 12, "d")];
const FRAMES = 14;

function install(store: ExactStore, segments: Segments, { from, to }: { from: number; to: number }): void {
  const {
    points: [point],
    ...header
  } = smallRun();
  const run: RunScene = {
    ...header,
    frameCount: to,
    lattice: new Float64Array(9 * (to - from)),
    origin: new Float64Array(3 * (to - from)),
    translation: new Float64Array(3 * (to - from)),
    points: [{ ...point, segments }],
    atoms: [],
    bonds: [],
    topologies: [],
    polyhedra: [],
    clusters: [],
    arrows: [],
  };
  store.adopt({ from, to, publisher: from, delta: columnsOfRun(run) });
}

function lookup(segments = SEGMENTS, to = FRAMES) {
  const store = new ExactStore(smallRun(), new DrawingStore());
  install(store, segments, { from: 0, to });
  return { at: (k: number) => store.segment("points", KEY, k), store };
}

function expectSameAt(cursor: ReturnType<typeof lookup>, segments: Segments, frames: number[]): void {
  for (const k of frames) expect(cursor.at(k)).toEqual(segmentAt(segments, k));
}

describe("the segment cursor", () => {
  it("gives segmentAt's segment on a forward play, a seek back and a seek forward", () => {
    const cursor = lookup();
    const forward = Array.from({ length: FRAMES }, (_, k) => k);
    expectSameAt(cursor, SEGMENTS, forward);
    expectSameAt(cursor, SEGMENTS, [2, 0, 1]);
    expectSameAt(cursor, SEGMENTS, [11, 4, 9, 10, 3]);
    expectSameAt(cursor, SEGMENTS, [7, 8, 9, 13, 6]);
    expect(cursor.at(0)!.payload).toBe(cursor.at(2)!.payload);
  });

  it("gives null in a gap and past the last segment, and keeps answering after one", () => {
    const cursor = lookup();
    expect(cursor.at(4)).toBeNull();
    expect(cursor.at(5)).toBeNull();
    expect(cursor.at(4)).toBeNull();
    expect(cursor.at(6)?.payload.label).toBe("c");
    expect(cursor.at(12)).toBeNull();
  });

  it("gives null on a record with no segments", () => {
    expect(lookup([]).at(0)).toBeNull();
  });

  it("sees the segments a delta appends after its last lookup", () => {
    const first = span(0, 2, "a");
    const second = span(2, 5, "b");
    const cursor = lookup([first], 2);
    expect(cursor.at(1)?.payload.label).toBe("a");
    install(cursor.store, [second], { from: 2, to: 5 });
    expectSameAt(cursor, [first, second], [1, 2, 4, 5, 0, 3]);
  });

  it("gives segmentAt's answers over a pseudo-random sequence of frames", () => {
    const cursor = lookup();
    let state = 7;
    const frames = Array.from({ length: 500 }, () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state % FRAMES;
    });
    expectSameAt(cursor, SEGMENTS, frames);
  });
});
