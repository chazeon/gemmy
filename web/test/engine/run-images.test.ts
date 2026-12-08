// The image runs over a run (phase-4 contract §2, §3, R11.10, R12.3) on hand-worked cases. Positions are fractions of a
// unit cube (lattice I) unless a case says otherwise, so a shift is the number of cells an image is moved by.
import { describe, expect, it } from "vitest";
import { type RunFrame } from "@/build/engine/run-images";
import { type PlacementContext, type PlacementGroup } from "@/build/engine/types";
import { type AxisKind, type CartesianLimits, type Window } from "@/build/engine/window";
import { flatLattice } from "@/core/geom/lattice";
import { type Vec3 } from "@/core/model/ids";
import { type ImageRuns, imageRunsOf } from "../support/oracle/run-images";

const CUBE = flatLattice([
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]);
const EPS = 1e-4;
const PERIODIC: [AxisKind, AxisKind, AxisKind] = ["periodic", "periodic", "periodic"];
const NO_LIMITS: CartesianLimits = {
  low: [-Infinity, -Infinity, -Infinity],
  high: [Infinity, Infinity, Infinity],
};

// The unit window [low, high) on each periodic axis.
function windowOf(low: Vec3, high: Vec3): Window {
  return { low, high, kinds: PERIODIC };
}

// A frame's fractions from one point per atom, flat and atom-major.
function frameOf(points: Vec3[]): RunFrame {
  return { lattice: CUBE, fractions: Float64Array.from(points.flat()) };
}

// The frames of one atom at x, with y and z at 0.5: one point per frame.
function atomFrames(xs: number[]): RunFrame[] {
  return xs.map((x) => frameOf([[x, 0.5, 0.5]]));
}

const ALONE: PlacementGroup = { lowest: 0, infinite: false, residueOnly: false };

// A context of the given groups: group[a] is each atom's group, offsets are zero unless given. Translation is zero.
function contextOf(
  group: number[],
  groups: PlacementGroup[],
  frameCount: number,
  offsets: Vec3[] = group.map((): Vec3 => [0, 0, 0]),
): PlacementContext {
  return {
    kind: "run",
    atomCount: group.length,
    frameCount,
    wrapShift: new Int32Array(3 * group.length),
    group: Int32Array.from(group),
    offset: Int32Array.from(offsets.flat()),
    groups,
    reference: null,
    centerTarget: null,
    translation: new Float64Array(3 * frameCount),
  };
}

// A partition that keeps each group whole on every frame: its members' labels are its lowest atom.
function unsplit(group: number[], groups: PlacementGroup[], frameCount: number) {
  const labels = groups.map((_, g) => {
    const members = group.flatMap((gid, atom) => (gid === g ? [atom] : []));
    return Int32Array.from(members, () => groups[g].lowest);
  });
  return Array.from({ length: frameCount }, () => new Map(labels.map((entry, g): [number, Int32Array] => [g, entry])));
}

// The images of an atom in a result, by shift, for compact assertions.
function imagesOf(result: ImageRuns[][], atom: number): [Vec3, number, number][] {
  return result[atom].flatMap((image) =>
    image.runs.map((run) => [image.n, run.start, run.end] as [Vec3, number, number]),
  );
}

const far = (frameCount: number, atoms: number, flagged: [number, number][] = []): Uint8Array[] =>
  Array.from({ length: frameCount }, (_, k) => {
    const row = new Uint8Array(atoms);
    for (const [frame, atom] of flagged) if (frame === k) row[atom] = 1;
    return row;
  });

describe("an atom placed alone (§2, debounce and the drift across a face)", () => {
  const frames = atomFrames([0.5, 1.02, 1.04]);
  const run = (hysteresis: number) =>
    imageRunsOf({
      context: contextOf([0], [ALONE], 3),
      partition: unsplit([0], [ALONE], 3),
      frames,
      far: far(3, 1),
      wholeMolecules: true,
      window: windowOf([0, 0, 0], [1, 1, 1]),
      limits: NO_LIMITS,
      eps: EPS,
      hysteresis,
      maxDistance: 1,
      debounce: 1,
      holdWindow: 64,
    });

  it("without a band (h = 0) the atom folds at the face: its image changes from n = 0 to n = -1 on frame 1", () => {
    expect(imagesOf(run(0), 0)).toEqual([
      [[-1, 0, 0], 1, 3],
      [[0, 0, 0], 0, 1],
    ]);
  });

  it("with h = 0.1 the band holds n = 0 just outside (1.02 and 1.04 are within 0.1), beside the new image", () => {
    expect(imagesOf(run(0.1), 0)).toEqual([
      [[-1, 0, 0], 1, 3],
      [[0, 0, 0], 0, 3],
    ]);
  });
});

describe("a molecule's center (§2, half-open) and the copy status (R12.3)", () => {
  it("a center on the high face (1.0) takes the low-side copy: its image changes once", () => {
    // Two atoms at the center c, offsets zero; c = 0.5, then 1.0, then 1.0001.
    const groups = [{ lowest: 0, infinite: false, residueOnly: false }];
    const frames = [0.5, 1.0, 1.0001].map((c) =>
      frameOf([
        [c, 0.5, 0.5],
        [c, 0.5, 0.5],
      ]),
    );
    const result = imageRunsOf({
      context: contextOf([0, 0], groups, 3),
      partition: unsplit([0, 0], groups, 3),
      frames,
      far: far(3, 2),
      wholeMolecules: true,
      window: windowOf([0, 0, 0], [1, 1, 1]),
      limits: NO_LIMITS,
      eps: EPS,
      hysteresis: 0,
      maxDistance: 0,
      debounce: 1,
      holdWindow: 64,
    });
    expect(imagesOf(result, 0)).toEqual([
      [[-1, 0, 0], 1, 3],
      [[0, 0, 0], 0, 1],
    ]);
    expect(imagesOf(result, 1)).toEqual(imagesOf(result, 0));
  });

  it("an image shifted from the wrapped copy is a copy on its frames, the wrapped one is not", () => {
    // Window [-1, 1) on x: the atom at 0.5 has n = 0 (wrapped, not a copy) and n = -1 (a copy), on both frames.
    const groups = [ALONE];
    const result = imageRunsOf({
      context: contextOf([0], groups, 2),
      partition: unsplit([0], groups, 2),
      frames: atomFrames([0.5, 0.5]),
      far: far(2, 1),
      wholeMolecules: true,
      window: windowOf([-1, 0, 0], [1, 1, 1]),
      limits: NO_LIMITS,
      eps: EPS,
      hysteresis: 0,
      maxDistance: 0,
      debounce: 1,
      holdWindow: 64,
    });
    const [copy, wrapped] = result[0];
    expect(wrapped).toMatchObject({ n: [0, 0, 0], runs: [{ start: 0, end: 2 }], copies: [] });
    expect(copy).toMatchObject({ n: [-1, 0, 0], runs: [{ start: 0, end: 2 }], copies: [{ start: 0, end: 2 }] });
  });
});

describe("a fragment that splits off (§3, its own center)", () => {
  it("the fragment is placed by its own center: atom 2 takes n = -1 on the frames its center lies at 1.02", () => {
    // Atoms 0, 1, 2 form one molecule (group 0). On frame 0 all sit at 0.5. On frames 1 and 2, atom 2 is at 1.02 and its
    // fragment {2} is placed by its center there, while {0, 1} stays at 0.5.
    const groups = [{ lowest: 0, infinite: false, residueOnly: false }];
    const frames = [
      frameOf([
        [0.5, 0.5, 0.5],
        [0.5, 0.5, 0.5],
        [0.5, 0.5, 0.5],
      ]),
      frameOf([
        [0.5, 0.5, 0.5],
        [0.5, 0.5, 0.5],
        [1.02, 0.5, 0.5],
      ]),
      frameOf([
        [0.5, 0.5, 0.5],
        [0.5, 0.5, 0.5],
        [1.02, 0.5, 0.5],
      ]),
    ];
    const partition = [
      new Map([[0, Int32Array.from([0, 0, 0])]]),
      new Map([[0, Int32Array.from([0, 0, 2])]]),
      new Map([[0, Int32Array.from([0, 0, 2])]]),
    ];
    const result = imageRunsOf({
      context: contextOf([0, 0, 0], groups, 3),
      partition,
      frames,
      far: far(3, 3),
      wholeMolecules: true,
      window: windowOf([0, 0, 0], [1, 1, 1]),
      limits: NO_LIMITS,
      eps: EPS,
      hysteresis: 0,
      maxDistance: 0,
      debounce: 1,
      holdWindow: 64,
    });
    expect(imagesOf(result, 0)).toEqual([[[0, 0, 0], 0, 3]]);
    expect(imagesOf(result, 2)).toEqual([
      [[-1, 0, 0], 1, 3],
      [[0, 0, 0], 0, 1],
    ]);
  });
});

describe("a narrow periodic window (change 18)", () => {
  it("an atom outside the window on frame 1 enters on frame 2 and is drawn from there", () => {
    const result = imageRunsOf({
      context: contextOf([0], [ALONE], 3),
      partition: unsplit([0], [ALONE], 3),
      frames: atomFrames([0.7, 0.3, 0.3]),
      far: far(3, 1),
      wholeMolecules: true,
      window: windowOf([0, 0, 0], [0.5, 1, 1]),
      limits: NO_LIMITS,
      eps: EPS,
      hysteresis: 0,
      maxDistance: 0,
      debounce: 1,
      holdWindow: 64,
    });
    expect(imagesOf(result, 0)).toEqual([[[0, 0, 0], 1, 3]]);
  });
});

describe("Cartesian limits (R11.10)", () => {
  // The atom at x = 0.3, 0.5, 0.3 in [0, 1) with the limit x ≤ 0.4: the image is cut on frame 1 only.
  const limits: CartesianLimits = { low: [-Infinity, -Infinity, -Infinity], high: [0.4, Infinity, Infinity] };
  const frames = atomFrames([0.3, 0.5, 0.3]);
  const options = {
    context: contextOf([0], [ALONE], 3),
    partition: unsplit([0], [ALONE], 3),
    frames,
    far: far(3, 1),
    wholeMolecules: true,
    window: windowOf([0, 0, 0], [1, 1, 1]),
    eps: EPS,
    hysteresis: 0,
    maxDistance: 0,
    debounce: 1,
    holdWindow: 64,
  };

  it("cuts the image on exactly the frames it lies outside", () => {
    expect(imagesOf(imageRunsOf({ ...options, limits }), 0)).toEqual([
      [[0, 0, 0], 0, 1],
      [[0, 0, 0], 2, 3],
    ]);
  });

  it("leaves the window's run whole: the hold runs through the cut frame", () => {
    const whole = imageRunsOf({ ...options, limits: NO_LIMITS });
    expect(imagesOf(whole, 0)).toEqual([[[0, 0, 0], 0, 3]]);
  });
});

describe("far atoms (§5)", () => {
  it("a far atom has no image on its far frame", () => {
    const result = imageRunsOf({
      context: contextOf([0], [ALONE], 3),
      partition: unsplit([0], [ALONE], 3),
      frames: atomFrames([0.5, 0.5, 0.5]),
      far: far(3, 1, [[1, 0]]),
      wholeMolecules: true,
      window: windowOf([0, 0, 0], [1, 1, 1]),
      limits: NO_LIMITS,
      eps: EPS,
      hysteresis: 0,
      maxDistance: 0,
      debounce: 1,
      holdWindow: 64,
    });
    expect(imagesOf(result, 0)).toEqual([
      [[0, 0, 0], 0, 1],
      [[0, 0, 0], 2, 3],
    ]);
  });
});

describe("the debounce of images per unit (§2)", () => {
  const options = {
    context: contextOf([0], [ALONE], 3),
    partition: unsplit([0], [ALONE], 3),
    far: far(3, 1),
    wholeMolecules: true,
    window: windowOf([0, 0, 0], [1.2, 1, 1]),
    limits: NO_LIMITS,
    eps: EPS,
    hysteresis: 0,
    maxDistance: 0,
    debounce: 2,
    holdWindow: 64,
  };

  it("the §2 case (window [0, 1.2), anchors 2.6, 1.1, 2.6, m = 2): one image per frame survives", () => {
    // The two n = -2 runs are one frame apart, so they join (R53); the n = -1 run on frame 1 is then covered and removed.
    const result = imageRunsOf({ ...options, frames: atomFrames([2.6, 1.1, 2.6]) });
    expect(imagesOf(result, 0)).toEqual([[[-2, 0, 0], 0, 3]]);
  });

  it("removes a one-frame flicker that another image covers (n = -1 on frame 1 under n = 0)", () => {
    const result = imageRunsOf({ ...options, frames: atomFrames([0.5, 1.1, 0.5]) });
    expect(imagesOf(result, 0)).toEqual([[[0, 0, 0], 0, 3]]);
  });

  it("keeps a flicker that touches frame 0, though another image covers it", () => {
    const result = imageRunsOf({ ...options, frames: atomFrames([1.1, 0.5, 0.5]) });
    expect(imagesOf(result, 0)).toEqual([
      [[-1, 0, 0], 0, 1],
      [[0, 0, 0], 0, 3],
    ]);
  });
});
