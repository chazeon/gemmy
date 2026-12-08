// Epochs and hull occurrences (engine/run-epochs.ts) on hand-built ligand clouds: a center at the cell's middle with its
// ligands at offsets in angstroms, in a 10 angstrom cube. Covers the epoch rules (a return reuses its epoch identity), the two
// topology modes, the line frames, far ligands, the coordination bounds and translation invariance.
import { describe, expect, it } from "vitest";
import { type PolyhedronRule } from "@/build/config/config";
import { type Occurrence } from "@/build/engine/run-epochs";
import { type Vec3 } from "@/core/model/ids";
import { type LinkRuns } from "../support/machines/links";
import { type EpochInput, epochsOf, occurrenceAt } from "../support/oracle/run-epochs";

const CELL = 10;
const OCTAHEDRON: Vec3[] = [
  [2, 0, 0],
  [-2, 0, 0],
  [0, 2, 0],
  [0, -2, 0],
  [0, 0, 2],
  [0, 0, -2],
];

// A polyhedron rule for the epochs: its coordination bounds and its topology mode.
function rule(topology: "topology_locked" | "topology_adaptive", max: number | null = null): PolyhedronRule {
  return { min_coordination: 3, max_coordination: max, topology_mode: topology } as PolyhedronRule;
}

// A link from the center atom 0 to ligand atom `atom` with runs [start, end), and the images' cell shifts.
function link(atom: number, runs: [number, number][], center: Vec3 = [0, 0, 0], ligand: Vec3 = [0, 0, 0]): LinkRuns {
  return {
    key: `0|${atom}|0,0,0#0`,
    center: { atom: 0, n: center },
    ligand: { atom, n: ligand },
    rule: 0,
    runs: runs.map(([start, end]) => ({ start, end })),
  };
}

interface Frames {
  // Each frame's ligand offsets in angstroms from the center; ligand i is atom i + 1.
  offsets: Vec3[][];
  // The center's fraction and the links to every ligand that is linked on some runs.
  base?: Vec3;
  links: LinkRuns[];
  // Frames and atoms that are far.
  farAt?: [number, number][];
  polyhedron: PolyhedronRule;
}

// The epoch input for the frames: positions on the fractional basis, a cubic cell, and the far mask.
function inputOf(frames: Frames): EpochInput {
  const base = frames.base ?? [0.5, 0.5, 0.5];
  const atomCount = frames.offsets[0].length + 1;
  const far = frames.offsets.map(() => new Uint8Array(atomCount));
  for (const [k, atom] of frames.farAt ?? []) far[k][atom] = 1;
  return {
    frameCount: frames.offsets.length,
    links: frames.links,
    far,
    perFrame: false,
    window: 64,
    positions: frames.offsets.map((offsets) => {
      const positions = new Float64Array(3 * atomCount);
      for (let axis = 0; axis < 3; axis++) positions[axis] = base[axis];
      offsets.forEach((offset, i) => {
        for (let axis = 0; axis < 3; axis++) positions[3 * (i + 1) + axis] = base[axis] + offset[axis] / CELL;
      });
      return positions;
    }),
    lattices: frames.offsets.map(() => Float64Array.from([CELL, 0, 0, 0, CELL, 0, 0, 0, CELL])),
    rules: [frames.polyhedron],
  };
}

// The octahedron held on every frame, ligands 1 to 6 linked for all frames.
function steadyOctahedron(frameCount: number): Frames {
  return {
    offsets: Array.from({ length: frameCount }, () => OCTAHEDRON),
    links: OCTAHEDRON.map((_, i) => link(i + 1, [[0, frameCount]])),
    polyhedron: rule("topology_locked"),
  };
}

// A square pyramid: a square base in the plane z = 0 (ligand 1 lifted by `lift` on each frame) and an apex. Lifting ligand 1
// flips the base's diagonal, so its faces change with the sign of the lift.
function pyramid(lifts: number[], topology: "topology_locked" | "topology_adaptive"): Frames {
  const offsets = lifts.map((lift): Vec3[] => [
    [1, 0, lift],
    [0, 1, 0],
    [-1, 0, 0],
    [0, -1, 0],
    [0, 0, 3],
  ]);
  return {
    offsets,
    links: [1, 2, 3, 4, 5].map((atom) => link(atom, [[0, lifts.length]])),
    polyhedron: rule(topology),
  };
}

function only(occurrences: Map<string, Occurrence[]>): Occurrence[] {
  return occurrences.get("0#0") ?? [];
}

describe("epochs of a steady octahedron", () => {
  it("is one epoch with one occurrence over every frame", () => {
    const found = only(epochsOf(inputOf(steadyOctahedron(5))));
    expect(found).toHaveLength(1);
    expect(found[0].run).toEqual({ start: 0, end: 5 });
    expect(found[0].epoch.split(";")).toHaveLength(6);
    expect(found[0].hull.split(";")).toHaveLength(8);
    expect(found[0].ligands).toHaveLength(6);
    expect(found[0].faces).toHaveLength(8);
  });
});

describe("a ligand that leaves and returns", () => {
  it("gives three spans and reuses the returning epoch identity", () => {
    const frames = steadyOctahedron(10);
    frames.links[5] = link(6, [
      [0, 4],
      [7, 10],
    ]);
    const found = only(epochsOf(inputOf(frames)));
    expect(found.map(({ run }) => [run.start, run.end])).toEqual([
      [0, 4],
      [4, 7],
      [7, 10],
    ]);
    expect(found[0].epoch).toBe(found[2].epoch);
    expect(found[0].epoch).not.toBe(found[1].epoch);
    expect(found.map((occurrence) => occurrence.ligands.length)).toEqual([6, 5, 6]);
  });

  it("a far ligand removes its edge on its frame, which splits the epoch there", () => {
    const frames = steadyOctahedron(4);
    const found = only(epochsOf(inputOf({ ...frames, farAt: [[2, 6]] })));
    expect(found.map((occurrence) => occurrence.run)).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 3 },
      { start: 3, end: 4 },
    ]);
  });
});

describe("topology modes", () => {
  it.each([
    {
      name: "the first non-line frame anchors a block",
      lifts: [-0.2, 0.2],
      window: 64,
      winners: [[0, 0, 2]],
    },
    {
      name: "a later block anchors a different face set",
      lifts: [-0.2, -0.2, 0.2, 0.2, 0.2],
      window: 3,
      winners: [
        [0, 0, 3],
        [1, 3, 5],
      ],
    },
  ])("locked: $name", ({ lifts, window, winners }) => {
    const locked = only(epochsOf({ ...inputOf(pyramid(lifts, "topology_locked")), window }));
    const adaptive = only(epochsOf(inputOf(pyramid([-0.2, 0.2], "topology_adaptive"))));
    expect(locked.map(({ run }) => [run.start, run.end])).toEqual(winners.map(([, start, end]) => [start, end]));
    expect(new Set(locked.map(({ epoch }) => epoch)).size).toBe(1);
    expect(new Set(locked.map(({ hull }) => hull)).size).toBe(winners.length);
    expect(locked.map((occurrence) => occurrence.faces)).toEqual(
      adaptive.slice(0, winners.length).map((occurrence) => occurrence.faces),
    );
  });

  it("adaptive starts a new occurrence when a face flips", () => {
    const adaptive = only(epochsOf(inputOf(pyramid([-0.2, 0.2], "topology_adaptive"))));
    expect(adaptive.map(({ run }) => [run.start, run.end])).toEqual([
      [0, 1],
      [1, 2],
    ]);
    expect(adaptive[0].hull).not.toBe(adaptive[1].hull);
    expect(adaptive[0].faces).not.toEqual(adaptive[1].faces);
  });

  it("adaptive keeps one occurrence while the faces hold", () => {
    const adaptive = only(epochsOf(inputOf(pyramid([-0.2, -0.2, -0.2], "topology_adaptive"))));
    expect(adaptive.map((occurrence) => occurrence.run)).toEqual([{ start: 0, end: 3 }]);
  });
});

describe("collinear frames", () => {
  // Frames 0 and 1: the three ligands lie on the x axis; frames 2 and 3: one leaves the line.
  const threeLigands = (lifted: boolean): Vec3[] => [[-2, 0, 0], [2, 0, 0], lifted ? [0, 2, 0] : [4, 0, 0]];

  it("draws the block anchor on preceding line frames of the same epoch", () => {
    const frames: Frames = {
      offsets: [threeLigands(false), threeLigands(false), threeLigands(true), threeLigands(true)],
      links: [1, 2, 3].map((atom) => link(atom, [[0, 4]])),
      polyhedron: rule("topology_locked"),
    };
    const locked = only(epochsOf(inputOf(frames)));
    expect(locked.map((occurrence) => occurrence.run)).toEqual([{ start: 0, end: 4 }]);
  });

  it("skips an entirely collinear block and uses the next block's anchor throughout", () => {
    const frames: Frames = {
      offsets: [true, false, false, false, false, true].map(threeLigands),
      links: [1, 2, 3].map((atom) => link(atom, [[0, 6]])),
      polyhedron: rule("topology_locked"),
    };
    const locked = only(epochsOf({ ...inputOf(frames), window: 2 }));
    expect(locked.map(({ run }) => [run.start, run.end])).toEqual([
      [0, 2],
      [4, 6],
    ]);
    expect(locked[0].hull).toBe(locked[1].hull);
  });

  it("adaptive also draws nothing on the line frames", () => {
    const frames: Frames = {
      offsets: [threeLigands(false), threeLigands(true), threeLigands(true)],
      links: [1, 2, 3].map((atom) => link(atom, [[0, 3]])),
      polyhedron: rule("topology_adaptive"),
    };
    const adaptive = only(epochsOf(inputOf(frames)));
    expect(adaptive.map((occurrence) => occurrence.run)).toEqual([{ start: 1, end: 3 }]);
  });
});

describe("coordination bounds", () => {
  it("draws no hull when the ligand count is above the maximum", () => {
    const frames = steadyOctahedron(3);
    frames.polyhedron = rule("topology_locked", 4);
    expect(only(epochsOf(inputOf(frames)))).toEqual([]);
  });
});

describe("translation invariance", () => {
  it("gives the same occurrences when the center sits at another fraction", () => {
    const plain = epochsOf(inputOf(pyramid([-0.2, 0.2], "topology_adaptive")));
    const input = inputOf(pyramid([-0.2, 0.2], "topology_adaptive"));
    const moved = {
      ...input,
      positions: input.positions.map((positions) => translated(positions, [0.13, 0.07, 0.21])),
    };
    expect(sameOccurrences(epochsOf(moved), plain)).toBe(true);
  });

  it("gives the same occurrences for a link whose center and ligand carry one cell shift", () => {
    const plain = steadyOctahedron(3);
    const shiftedLinks = {
      ...plain,
      links: plain.links.map((entry) => ({
        ...entry,
        center: { atom: 0, n: [1, -1, 0] as Vec3 },
        ligand: { ...entry.ligand, n: [1, -1, 0] as Vec3 },
      })),
    };
    expect(sameOccurrences(epochsOf(inputOf(shiftedLinks)), epochsOf(inputOf(plain)))).toBe(true);
  });
});

describe("occurrenceAt", () => {
  it("finds the occurrence covering a frame, or none", () => {
    const found = only(epochsOf(inputOf(pyramid([-0.2, 0.2], "topology_adaptive"))));
    expect(occurrenceAt(found, 0)).toBe(found[0]);
    expect(occurrenceAt(found, 1)).toBe(found[1]);
    expect(occurrenceAt(found, 2)).toBeUndefined();
  });
});

// The positions with every atom moved by one fixed fraction vector (a whole-run translation).
function translated(positions: Float64Array, by: Vec3): Float64Array {
  return Float64Array.from(positions, (value, index) => value + by[index % 3]);
}

// Whether two maps of occurrences are the same: runs, ligands and the oriented face set (the order of the hull's
// triangles is not compared, since rounding may reorder them).
function sameOccurrences(a: Map<string, Occurrence[]>, b: Map<string, Occurrence[]>): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function canonical(found: Map<string, Occurrence[]>): unknown {
  return [...found].map(([key, list]) => [
    key,
    list.map((occurrence) => ({
      ...occurrence,
      faces: occurrence.faces.map((corners) => rotated(corners)).sort((x, y) => x.join().localeCompare(y.join())),
    })),
  ]);
}

// A triangle rotated to start at its lowest corner: the same oriented face.
function rotated([i, j, k]: [number, number, number]): number[] {
  return i <= j && i <= k ? [i, j, k] : j <= k ? [j, k, i] : [k, i, j];
}
