// The window and the images (phase-4 contract §2) on hand-worked cases. Each expected value is worked out in the comment
// beside it: the tests are the spec, so a change here is a change to the contract.

import { describe, expect, it } from "vitest";
import { type FrameCell } from "@/build/engine/transform";
import {
  type AxisKind,
  atomShiftTests,
  type CartesianLimits,
  centerShiftTests,
  edgeBand,
  imageWithinLimits,
  type ShiftTest,
  type Window,
  withinLimits,
} from "@/build/engine/window";
import { flatLattice } from "@/core/geom/lattice";
import { type Vec3 } from "@/core/model/ids";
import { imageRuns } from "../support/oracle/image-runs";
import { cellOutline, windowOutline } from "../support/oracle/window-outlines";

const EPS = 1e-4;
const CUBE = flatLattice([
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]);
const CELL: FrameCell = { lattice: CUBE, translation: [0, 0, 0] };
const EPS_BAND: Vec3 = [EPS, EPS, EPS];
const PERIODIC: [AxisKind, AxisKind, AxisKind] = ["periodic", "periodic", "periodic"];

// A window of the given bounds on every axis (periodic unless kinds say otherwise).
function windowOf(low: Vec3, high: Vec3, kinds: [AxisKind, AxisKind, AxisKind] = PERIODIC): Window {
  return { low, high, kinds };
}

// No frame is far: the unit has a position on every frame (the barrier of imageRuns is off).
function noFar(frames: readonly unknown[]): boolean[] {
  return frames.map(() => false);
}

// The shifts of the candidates that start (or hold), in the order the function returns them.
function startShifts(tests: readonly ShiftTest[]): Vec3[] {
  return tests.filter((test) => test.starts).map((test) => test.shift);
}

describe("edgeBand (§1.4)", () => {
  it("a cubic 4 A cell: h d = 0.05 · 2.4 = 0.12 A is below the 0.5 A floor, so b = 0.5 / 4 = 0.125 on every axis", () => {
    const band = edgeBand(
      flatLattice([
        [4, 0, 0],
        [0, 4, 0],
        [0, 0, 4],
      ]),
      EPS,
      0.05,
      2.4,
    );
    expect(band[0]).toBeCloseTo(0.125, 12);
    expect(band[1]).toBeCloseTo(0.125, 12);
    expect(band[2]).toBeCloseTo(0.125, 12);
  });

  it("the 0.5 A floor (R53) on a 3.9 A cell: h d = 0.12 A, so b = 0.5 / 3.9 per axis", () => {
    const cube39 = flatLattice([
      [3.9, 0, 0],
      [0, 3.9, 0],
      [0, 0, 3.9],
    ]);
    const band = edgeBand(cube39, EPS, 0.05, 2.4);
    for (let axis = 0; axis < 3; axis++) expect(band[axis]).toBeCloseTo(0.5 / 3.9, 12);
  });

  it("above the floor the length is h d: 0.05 · 12 = 0.6 A, so b = 0.6 / 3.9 per axis", () => {
    const cube39 = flatLattice([
      [3.9, 0, 0],
      [0, 3.9, 0],
      [0, 0, 3.9],
    ]);
    const band = edgeBand(cube39, EPS, 0.05, 12);
    for (let axis = 0; axis < 3; axis++) expect(band[axis]).toBeCloseTo(0.6 / 3.9, 12);
  });

  it("the skew cell of §2: the plane spacings are 2, 6/sqrt(5) and 1, so b = (0.25, h d √5/6, 0.5) with h = 0.5, d = 1", () => {
    const skew = flatLattice([
      [2, 1, 0],
      [0, 3, 0],
      [0, 0, 1],
    ]);
    const band = edgeBand(skew, EPS, 0.5, 1);
    expect(band[0]).toBeCloseTo(0.25, 12);
    expect(band[1]).toBeCloseTo((0.5 * Math.sqrt(5)) / 6, 12);
    expect(band[2]).toBeCloseTo(0.5, 12);
  });

  it("with h = 0 the band is eps, whatever d is (R53: λ = 0)", () => {
    expect(edgeBand(CUBE, EPS, 0, 2.4)).toEqual(EPS_BAND);
    expect(edgeBand(CUBE, EPS, 0, 12)).toEqual(EPS_BAND);
  });

  it("with h > 0 and d = 0 the floor still applies: λ = 0.5 A, so b = 0.5 on the unit cube (R53)", () => {
    expect(edgeBand(CUBE, EPS, 0.05, 0)).toEqual([0.5, 0.5, 0.5]);
  });

  it("a tiny h d is lifted to the floor: 0.001 · 0.01 = 1e-5 A gives b = 0.5 on the unit cube, not eps (R53)", () => {
    expect(edgeBand(CUBE, EPS, 0.001, 0.01)).toEqual([0.5, 0.5, 0.5]);
  });
});

describe("atoms placed alone (§2, inclusive)", () => {
  it("f = 0 in [0, 2] has the images 0, 1, 2", () => {
    const tests = atomShiftTests([0, 0.5, 0.5], windowOf([0, 0, 0], [2, 1, 1]), EPS, EPS_BAND);
    // n runs from ceil(0 - eps - 0) = 0 to floor(2 + eps - 0) = 2 on axis 0; the other axes admit only 0.
    expect(startShifts(tests)).toEqual([
      [0, 0, 0],
      [1, 0, 0],
      [2, 0, 0],
    ]);
  });

  it("a corner of [0, 1]^3 at f = 0 has 8 images, the zero triple first", () => {
    const tests = atomShiftTests([0, 0, 0], windowOf([0, 0, 0], [1, 1, 1]), EPS, EPS_BAND);
    const shifts = startShifts(tests);
    expect(shifts).toHaveLength(8);
    expect(shifts[0]).toEqual([0, 0, 0]);
    expect(shifts).toContainEqual([1, 1, 1]);
  });

  it("an atom at 0.99996 in [0, 1] keeps its own image and the one at -0.00004 (inside -eps)", () => {
    const tests = atomShiftTests([0.99996, 0.5, 0.5], windowOf([0, 0, 0], [1, 1, 1]), EPS, EPS_BAND);
    expect(startShifts(tests)).toEqual([
      [0, 0, 0],
      [-1, 0, 0],
    ]);
  });

  it("an atom 5e-4 outside the face starts only in the shifted copy, but a 0.002 band holds the unshifted one", () => {
    // f = 1.0005 in [0, 1]: n = 0 is 0.0005 above the face (no start, since 1 + eps < 1.0005); n = -1 is 0.0005 inside.
    // The band 0.002 holds n = 0 (1.0005 ≤ 1 + 0.002), and it holds n = -1 too.
    const band: Vec3 = [0.002, EPS, EPS];
    const tests = atomShiftTests([1.0005, 0.5, 0.5], windowOf([0, 0, 0], [1, 1, 1]), EPS, band);
    expect(startShifts(tests)).toEqual([[-1, 0, 0]]);
    expect(tests.find((test) => test.shift[0] === 0)).toMatchObject({ starts: false, holds: true });
  });

  it("with h = 0 the hold test equals the start test", () => {
    const tests = atomShiftTests([0.99996, 0.5, 0.5], windowOf([0, 0, 0], [1, 1, 1]), EPS, EPS_BAND);
    expect(tests.every((test) => test.starts === test.holds)).toBe(true);
  });

  it("a zero-width window keeps the images the bounds give (an atom on the bound)", () => {
    const tests = atomShiftTests([0.5, 0.5, 0.5], windowOf([0.5, 0, 0], [0.5, 1, 1]), EPS, EPS_BAND);
    expect(startShifts(tests)).toEqual([[0, 0, 0]]);
  });

  it("a Cartesian limit cuts the image on the frames it lies outside (inclusive, no eps), and not its hold", () => {
    // Window [-1, 1] on x; the atom at 0.5 has images 0.5 (n = 0) and -0.5 (n = -1). Limit x ≤ 0.4 cuts 0.5 only.
    const limits: CartesianLimits = { low: [-Infinity, -Infinity, -Infinity], high: [0.4, Infinity, Infinity] };
    const tests = atomShiftTests([0.5, 0.5, 0.5], windowOf([-1, 0, 0], [1, 1, 1]), EPS, EPS_BAND);
    expect(startShifts(tests)).toEqual([
      [0, 0, 0],
      [-1, 0, 0],
    ]);
    const cut = tests.filter((test) => test.starts && imageWithinLimits([0.5, 0.5, 0.5], test.shift, CELL, limits));
    expect(cut.map((test) => test.shift)).toEqual([[-1, 0, 0]]);
    expect(tests.find((test) => test.shift[0] === 0)).toMatchObject({ starts: true, holds: true });
  });

  it("an uncut open axis admits always, a cut open axis is tested, a periodic axis takes the shifts", () => {
    const kinds: [AxisKind, AxisKind, AxisKind] = ["cut", "uncut", "periodic"];
    const window = windowOf([0, 0, 0], [1, 1, 1], kinds);
    expect(startShifts(atomShiftTests([0.5, 5, 0.5], window, EPS, EPS_BAND))).toEqual([[0, 0, 0]]);
    expect(startShifts(atomShiftTests([1.5, 5, 0.5], window, EPS, EPS_BAND))).toEqual([]);
  });
});

describe("molecule and fragment centers (§2, half-open)", () => {
  it("c = 0.99996 in [0, 1) keeps -0.00004 (one copy per period)", () => {
    const tests = centerShiftTests([0.99996, 0.5, 0.5], windowOf([0, 0, 0], [1, 1, 1]), EPS, EPS_BAND);
    const starts = tests.filter((test) => test.starts);
    expect(starts.map((test) => test.shift)).toEqual([[-1, 0, 0]]);
    expect(0.99996 + starts[0].shift[0]).toBeCloseTo(-0.00004, 12);
  });

  it("c = 0.24996 in [-0.75, 0.25) keeps -0.75004", () => {
    // The admitted interval is [-0.7501, 0.2499): n = 0 (0.24996) is above it, n = -1 (-0.75004) is inside.
    const tests = centerShiftTests([0.24996, 0.5, 0.5], windowOf([-0.75, 0, 0], [0.25, 1, 1]), EPS, EPS_BAND);
    expect(startShifts(tests)).toEqual([[-1, 0, 0]]);
    expect(0.24996 - 1).toBeCloseTo(-0.75004, 12);
  });

  it("a zero-width window and a window below eps admit no center", () => {
    // [0.5, 0.5): the admitted interval is [0.4999, 0.4999): empty.
    expect(startShifts(centerShiftTests([0.5, 0.5, 0.5], windowOf([0.5, 0, 0], [0.5, 1, 1]), EPS, EPS_BAND))).toEqual(
      [],
    );
    // [0.5, 0.50005): the admitted interval is [0.4999, 0.49995): 0.5 is above it.
    expect(
      startShifts(centerShiftTests([0.5, 0.5, 0.5], windowOf([0.5, 0, 0], [0.50005, 1, 1]), EPS, EPS_BAND)),
    ).toEqual([]);
  });

  it("with h = 0 a center leaves the high face on the frame its start test fails", () => {
    // c = 1.0001 in [0, 1): the start interval is [-1e-4, 0.9999). n = 0 (1.0001) is above it, so the molecule leaves
    // the high face; n = -1 (0.0001) is inside, so the low-side copy keeps.
    const tests = centerShiftTests([1.0001, 0.5, 0.5], windowOf([0, 0, 0], [1, 1, 1]), EPS, EPS_BAND);
    expect(startShifts(tests)).toEqual([[-1, 0, 0]]);
    expect(tests.find((test) => test.shift[0] === 0)).toBeUndefined();
  });

  it("a center 0.0005 above the high face is held (not started) by a 0.002 band", () => {
    // c = 1.0005: the start test fails for n = 0. The hold interval is [-0.002, 1.0018): n = 0 holds.
    const band: Vec3 = [0.002, EPS, EPS];
    const tests = centerShiftTests([1.0005, 0.5, 0.5], windowOf([0, 0, 0], [1, 1, 1]), EPS, band);
    expect(tests.find((test) => test.shift[0] === 0)).toMatchObject({ starts: false, holds: true });
  });
});

describe("the debounce of images (§2)", () => {
  // The window [0, 1.2) with the anchors 2.6, 1.1, 2.6 on three frames. Raw runs: shift -2 on frames 0 and 2 (0.6), shift -1
  // on frame 1 (0.1), shift 0 on frame 1 (1.1). The two frame-1 runs are short and touch neither end, so the shift-0 run goes
  // first (larger n on a tie); -1 then has no other run to cover it and stays.
  const WINDOW = windowOf([0, 0, 0], [1.2, 1, 1]);
  const anchors = [2.6, 1.1, 2.6];
  const frames = anchors.map((x) => atomShiftTests([x, 0.5, 0.5], WINDOW, EPS, EPS_BAND));

  it("keeps at least one image every frame (anchors 2.6, 1.1, 2.6; window [0, 1.2); m = 2)", () => {
    // The -2 runs are one frame apart, shorter than m, so they join (R53) into one run over all three frames; the two
    // frame-1 runs are then covered by it and removed.
    const runs = imageRuns(frames, { debounce: 2, window: 64 }, noFar(frames));
    expect(runs).toEqual([{ shift: [-2, 0, 0], start: 0, end: 3 }]);
    for (const frame of [0, 1, 2]) {
      expect(runs.some((run) => run.start <= frame && frame < run.end)).toBe(true);
    }
  });

  it("expires a stable hold band and waits for a new start decision", () => {
    const shift: Vec3 = [0, 0, 0];
    const start = { shift, starts: true, holds: true };
    const band = { shift, starts: false, holds: true };
    const tests = [[start], [band], [band], [band], [band], [start], [band]];
    expect(imageRuns(tests, { debounce: 1, window: 3 }, noFar(tests))).toEqual([
      { shift, start: 0, end: 3 },
      { shift, start: 5, end: 7 },
    ]);
  });

  it("with m = 1 no run is removed", () => {
    expect(imageRuns(frames, { debounce: 1, window: 64 }, noFar(frames))).toEqual([
      { shift: [-2, 0, 0], start: 0, end: 1 },
      { shift: [-2, 0, 0], start: 2, end: 3 },
      { shift: [-1, 0, 0], start: 1, end: 2 },
      { shift: [0, 0, 0], start: 1, end: 2 },
    ]);
  });

  it("a run that touches frame 0 or the last frame is never removed", () => {
    // The joined -2 run covers all three frames and touches both ends (R53), so it is kept.
    const runs = imageRuns(frames, { debounce: 2, window: 64 }, noFar(frames));
    expect(runs.filter((run) => run.shift[0] === -2)).toEqual([{ shift: [-2, 0, 0], start: 0, end: 3 }]);
  });

  it("recovers uncovered frames with the latest-start filled run", () => {
    // Shift 1 is long and covers frames 1 to 5. Frame 6 has only short runs at shifts 0 and 2.
    // Shift 2 started at 6 and wins over shift 0, which started at 5.
    const on = [[], [0, 1], [1, 2], [1], [1], [0, 1], [0, 2], []];
    const tests = on.map((shifts) =>
      shifts.map((shift): ShiftTest => ({ shift: [shift, 0, 0], starts: true, holds: true })),
    );
    expect(imageRuns(tests, { debounce: 3, window: 64 }, noFar(tests))).toEqual([
      { shift: [1, 0, 0], start: 1, end: 6 },
      { shift: [2, 0, 0], start: 6, end: 7 },
    ]);
  });

  it("recovers just the uncovered portions of overlapping short images", () => {
    const tests = [[0], [0], [0, 1], [1, 2], [2], []].map((on) =>
      on.map((shift): ShiftTest => ({ shift: [shift, 0, 0], starts: true, holds: true })),
    );
    expect(imageRuns(tests, { debounce: 3, window: 64 }, noFar(tests))).toEqual([
      { shift: [0, 0, 0], start: 0, end: 3 },
      { shift: [2, 0, 0], start: 3, end: 5 },
    ]);
  });

  it("a gap shorter than m is filled (R53): on, off for 2 frames, on, with m = 3 is one run", () => {
    // Frames 0 and 3 start; the gap is frames 1 and 2 (3 - 1 = 2 < 3), so the two runs join into [0, 4).
    const starting: ShiftTest = { shift: [0, 0, 0], starts: true, holds: true };
    const gapped: ShiftTest[][] = [[starting], [], [], [starting]];
    expect(imageRuns(gapped, { debounce: 3, window: 64 }, noFar(gapped))).toEqual([
      { shift: [0, 0, 0], start: 0, end: 4 },
    ]);
  });

  it("a gap of m frames or more is not filled (R53): on, off for 3 frames, on, with m = 3 stays two runs", () => {
    // The gap is frames 1, 2 and 3 (4 - 1 = 3, not < 3): the runs stay apart, and each touches an end of the file.
    const starting: ShiftTest = { shift: [0, 0, 0], starts: true, holds: true };
    const gapped: ShiftTest[][] = [[starting], [], [], [], [starting]];
    expect(imageRuns(gapped, { debounce: 3, window: 64 }, noFar(gapped))).toEqual([
      { shift: [0, 0, 0], start: 0, end: 1 },
      { shift: [0, 0, 0], start: 4, end: 5 },
    ]);
  });

  it("a gap at either end of the file is never filled (R53): no run exists before the first or after the last frame", () => {
    // Frames 0 and 1 are off, frame 2 on, frame 3 off: the only run is [2, 3), and nothing is joined across the ends.
    const starting: ShiftTest = { shift: [0, 0, 0], starts: true, holds: true };
    expect(imageRuns([[], [], [starting], []], { debounce: 3, window: 64 }, noFar([[], [], [starting], []]))).toEqual([
      { shift: [0, 0, 0], start: 2, end: 3 },
    ]);
  });

  it("a gap holding a frame with no position is not filled (R53): on, far, on, with m = 3 stays two runs", () => {
    // Frame 1 is far (the unit has no position there), so the gap of one frame is not joined: nothing is drawn there.
    const starting: ShiftTest = { shift: [0, 0, 0], starts: true, holds: true };
    const gapped: ShiftTest[][] = [[starting], [], [starting]];
    expect(imageRuns(gapped, { debounce: 3, window: 64 }, [false, true, false])).toEqual([
      { shift: [0, 0, 0], start: 0, end: 1 },
      { shift: [0, 0, 0], start: 2, end: 3 },
    ]);
  });

  it("R53's fixture: one atom at ±0.05 (0.2 A) alternating from +0.05, 3.9 A cell, h 0.05, d 2.4, m 3, 10 frames", () => {
    // The floor band is 0.5 / 3.9 on the fraction axis, so the hold test passes on the other side of the face (-0.05 is
    // within -0.128) and shift 0 holds on every frame: it starts on frame 0 (+0.05). Shift +1 starts on frame 1 (0.95 at
    // -0.05); at +0.05 its position 1.05 is beyond the start margin, so it is not drawn on frame 0. The runs are [0, 10) and
    // [1, 10), and every frame is covered.
    const cube39 = flatLattice([
      [3.9, 0, 0],
      [0, 3.9, 0],
      [0, 0, 3.9],
    ]);
    const window = windowOf([0, 0, 0], [1, 1, 1]);
    const at = (k: number): Vec3 => [k % 2 === 0 ? 0.05 : -0.05, 0.5, 0.5];
    const frames = Array.from({ length: 10 }, (_, k) =>
      atomShiftTests(at(k), window, EPS, edgeBand(cube39, EPS, 0.05, 2.4)),
    );
    const runs = imageRuns(frames, { debounce: 3, window: 64 }, noFar(frames));
    expect(runs).toEqual([
      { shift: [0, 0, 0], start: 0, end: 10 },
      { shift: [1, 0, 0], start: 1, end: 10 },
    ]);
    for (let k = 0; k < 10; k++) {
      expect(runs.some((run) => run.start <= k && k < run.end)).toBe(true);
    }
  });

  it("the old 0.12 A band (h d, no floor) alternates on the same fixture: shift 0 is absent on the odd frames", () => {
    // Without the floor the band is 0.12 / 3.9 = 0.031, and -0.05 lies beyond it: shift 0 neither starts nor holds on frame 1.
    const window = windowOf([0, 0, 0], [1, 1, 1]);
    const oldBand: Vec3 = [0.12 / 3.9, 0.12 / 3.9, 0.12 / 3.9];
    const frames = Array.from({ length: 10 }, (_, k) =>
      atomShiftTests([k % 2 === 0 ? 0.05 : -0.05, 0.5, 0.5], window, EPS, oldBand),
    );
    expect(frames[0].find((test) => test.shift[0] === 0)).toMatchObject({ starts: true });
    expect(frames[1].find((test) => test.shift[0] === 0)).toBeUndefined();
  });
});

describe("the Cartesian limit (§2, inclusive)", () => {
  it("a position on the limit is inside, one past it is outside", () => {
    const limits: CartesianLimits = { low: [-Infinity, -Infinity, -Infinity], high: [0.4, Infinity, Infinity] };
    expect(withinLimits([0.4, 0, 0], limits)).toBe(true);
    expect(withinLimits([0.40001, 0, 0], limits)).toBe(false);
  });
});

describe("outlines (§2)", () => {
  // The endpoints of the outline's segments, as their coordinates on one axis.
  const endpointsOn = (segments: ReturnType<typeof cellOutline>, axis: number): number[] =>
    segments.flatMap(([a, b]) => [a[axis], b[axis]]);

  it("the cell outline is the twelve unit edges of the cube", () => {
    const segments = cellOutline(CUBE);
    expect(segments).toHaveLength(12);
    const total = segments.reduce((sum, [a, b]) => sum + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), 0);
    expect(total).toBeCloseTo(12, 12);
  });

  it("an uncut open y axis spans the visible centers' extent: y in [-1, 2]", () => {
    const window = windowOf([0, 0, 0], [1, 1, 1], ["periodic", "uncut", "periodic"]);
    const visible: Vec3[] = [
      [0.2, -1, 0.3],
      [0.6, 2, 0.4],
    ];
    const segments = windowOutline(window, CUBE, visible);
    const ys = endpointsOn(segments, 1);
    expect(Math.min(...ys)).toBeCloseTo(-1, 12);
    expect(Math.max(...ys)).toBeCloseTo(2, 12);
  });

  it("with no visible center the uncut y axis spans the window's own bounds: y in [0, 1]", () => {
    const window = windowOf([0, 0, 0], [1, 1, 1], ["periodic", "uncut", "periodic"]);
    const ys = endpointsOn(windowOutline(window, CUBE, []), 1);
    expect(Math.min(...ys)).toBeCloseTo(0, 12);
    expect(Math.max(...ys)).toBeCloseTo(1, 12);
  });
});
