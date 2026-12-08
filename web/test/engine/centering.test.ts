// Keep centered on synthetic inputs (engine/centering.ts): when it applies, the reference group, the target, t(k) per frame and
// the fragment that holds the reference on a split frame.
import { describe, expect, it } from "vitest";
import { centerRun, centerTarget, keepsCentered, referenceGroup } from "@/build/engine/centering";
import { type PlacementGroups } from "@/build/engine/groups";
import { type FragmentPartition } from "@/build/engine/types";
import { type Structure } from "@/read/structure/structure";
import { loadSceneConfig } from "../support/compile-fixture";

const CONFIG_UNSET = loadSceneConfig("config.json", "{}");
const CONFIG_CENTERED = loadSceneConfig("config.json", '{"motion": {"keep_centered": true}}');

// A structure of `count` carbon atoms with no residues; pbc decides molecule (no periodic axis) or crystal.
function structureOf(pbc: [boolean, boolean, boolean], count: number): Structure {
  return {
    comment: "",
    lattice: [
      [10, 0, 0],
      [0, 10, 0],
      [0, 0, 10],
    ],
    pbc,
    madeUpCorner: null,
    origin: [0, 0, 0],
    atoms: Array.from({ length: count }, () => ({ element: "C", fractional: [0, 0, 0], styleKey: "C" })),
    partial: [],
  };
}

const MOLECULE = structureOf([false, false, false], 4);
const CRYSTAL = structureOf([true, true, true], 4);
const WHOLE_CELL: [number, number] = [0, 1];
const OPEN_BOUNDS = [WHOLE_CELL, WHOLE_CELL, WHOLE_CELL];

// A placement group record that is finite and not residue-only.
const finite = (lowest: number) => ({ lowest, infinite: false, residueOnly: false });

// Four atoms in one group, zero offsets, x as given by a frame (y and z at 0.5).
const ONE_GROUP: PlacementGroups = {
  group: new Int32Array([0, 0, 0, 0]),
  offset: new Int32Array(12),
  groups: [finite(0)],
  wholeMolecules: true,
};
const frameAt = (xs: number[]): Float64Array => {
  const positions = new Float64Array(12);
  xs.forEach((x, atom) => {
    positions[atom * 3] = x;
    positions[atom * 3 + 1] = 0.5;
    positions[atom * 3 + 2] = 0.5;
  });
  return positions;
};

// No atom is far on any frame.
const noFar = (frames: Float64Array[]) => frames.map((frame) => new Uint8Array(frame.length / 3));

describe("keep centered applies", () => {
  it("never centers a structure, even with keep_centered true", () => {
    expect(keepsCentered("structure", CONFIG_CENTERED, MOLECULE)).toBe(false);
    const result = centerRun({
      kind: "structure",
      config: CONFIG_CENTERED,
      structure: MOLECULE,
      placement: ONE_GROUP,
      bounds: OPEN_BOUNDS,
      frames: [frameAt([0.1, 0.1, 0.1, 0.1])],
      far: noFar([frameAt([0.1, 0.1, 0.1, 0.1])]),
      partition: null,
    });
    expect(result).toBeNull();
  });

  it("centers a run with keep_centered unset for a molecule, not for a crystal", () => {
    expect(keepsCentered("run", CONFIG_UNSET, MOLECULE)).toBe(true);
    expect(keepsCentered("run", CONFIG_UNSET, CRYSTAL)).toBe(false);
  });
});

describe("target", () => {
  it("is the window midpoint on cut axes and 0.5 on an uncut open axis", () => {
    expect(centerTarget([[0.2, 0.6], null, [0, 1]])).toEqual([0.4, 0.5, 0.5]);
  });
});

describe("reference group (R7: a finite group of two or more atoms)", () => {
  it("breaks a size tie toward the group with the lowest atom", () => {
    const tied: PlacementGroups = {
      group: new Int32Array([1, 1, 0, 0]),
      offset: new Int32Array(12),
      groups: [finite(2), finite(0)],
      wholeMolecules: true,
    };
    const reference = referenceGroup(tied);
    expect(reference.group).toBe(1);
    expect(Array.from(reference.members)).toEqual([0, 1]);
  });

  it("an infinite group never counts, even when it is the largest", () => {
    // Atoms 0-2 form an infinite framework; atoms 3-4 are a finite molecule.
    const framework: PlacementGroups = {
      group: new Int32Array([0, 0, 0, 1, 1]),
      offset: new Int32Array(15),
      groups: [{ lowest: 0, infinite: true, residueOnly: false }, finite(3)],
      wholeMolecules: true,
    };
    const reference = referenceGroup(framework);
    expect(reference.group).toBe(1);
    expect(Array.from(reference.members)).toEqual([3, 4]);
  });

  it("only lone atoms (groups of one) give every atom", () => {
    const lone: PlacementGroups = {
      group: new Int32Array([0, 1, 2, 3]),
      offset: new Int32Array(12),
      groups: [finite(0), finite(1), finite(2), finite(3)],
      wholeMolecules: true,
    };
    const reference = referenceGroup(lone);
    expect(reference.group).toBeNull();
    expect(Array.from(reference.members)).toEqual([0, 1, 2, 3]);
  });

  it("takes the offsets into the center", () => {
    const shifted: PlacementGroups = {
      ...ONE_GROUP,
      offset: Int32Array.from({ length: 12 }, (_, i) => (i % 3 === 0 ? 1 : 0)),
    };
    const result = centerRun({
      kind: "run",
      config: CONFIG_CENTERED,
      structure: MOLECULE,
      placement: shifted,
      bounds: OPEN_BOUNDS,
      frames: [frameAt([0.1, 0.1, 0.1, 0.1])],
      far: noFar([frameAt([0.1, 0.1, 0.1, 0.1])]),
      partition: null,
    });
    // p + o = 1.1 on x, so the target 0.5 is 0.5 - 1.1 away.
    expect(result?.translation[0]).toBeCloseTo(-0.6, 12);
  });
});

describe("a split frame", () => {
  // Atoms 0 and 1 are one fragment on frame 1, atoms 2 and 3 the other (named by the atom 2). Frames 0 and 2 are whole.
  const partition: FragmentPartition = [
    new Map([[0, new Int32Array([0, 0, 0, 0])]]),
    new Map([[0, new Int32Array([0, 0, 2, 2])]]),
    new Map([[0, new Int32Array([0, 0, 0, 0])]]),
  ];
  const frames = [frameAt([0.5, 0.5, 0.5, 0.5]), frameAt([0.2, 0.2, 0.8, 0.8]), frameAt([0.5, 0.5, 0.5, 0.5])];

  it("follows the fragment holding the lowest atom, and returns to the whole molecule", () => {
    const result = centerRun({
      kind: "run",
      config: CONFIG_CENTERED,
      structure: MOLECULE,
      placement: ONE_GROUP,
      bounds: OPEN_BOUNDS,
      frames,
      far: noFar(frames),
      partition,
    });
    expect(result).not.toBeNull();
    const translation = Array.from(result?.translation ?? []);
    // Frame 0 and frame 2: the whole molecule centers at 0.5, so t(k) on x is 0.
    expect(translation[0]).toBeCloseTo(0, 12);
    expect(translation[6]).toBeCloseTo(0, 12);
    // Frame 1: the fragment of atoms 0 and 1 centers at 0.2, so t(1) on x is 0.3.
    expect(translation[3]).toBeCloseTo(0.3, 12);
  });
});

// Far atoms in the reference (R13.3): the mean leaves them out, and a frame with no drawable member keeps the last t(k).
describe("far atoms in the reference", () => {
  const run = (frames: Float64Array[], far: Uint8Array[]) =>
    centerRun({
      kind: "run",
      config: CONFIG_CENTERED,
      structure: MOLECULE,
      placement: ONE_GROUP,
      bounds: OPEN_BOUNDS,
      frames,
      far,
      partition: null,
    });
  const notFar = Uint8Array.from([0, 0, 0, 0]);
  const allFar = Uint8Array.from([1, 1, 1, 1]);

  it("takes the mean of the drawable members only", () => {
    // Atoms at 0.2, 0.4, 0.6 and 0.8 with atom 3 far: the mean of the other three is 0.4, so t = 0.5 - 0.4.
    const result = run([frameAt([0.2, 0.4, 0.6, 0.8])], [Uint8Array.from([0, 0, 0, 1])]);
    expect(result?.translation[0]).toBeCloseTo(0.1, 12);
  });

  it("centers on all drawable atoms once the reference translation expires", () => {
    const frames = [frameAt([0.2, 0.2, 0.2, 0.7]), frameAt([0.1, 0.1, 0.1, 0.7]), frameAt([0.1, 0.1, 0.1, 0.8])];
    const missing = Uint8Array.of(1, 1, 1, 0);
    const result = centerRun({
      kind: "run",
      config: CONFIG_CENTERED,
      structure: MOLECULE,
      placement: {
        ...ONE_GROUP,
        group: Int32Array.of(0, 0, 0, 1),
        groups: [finite(0), finite(3)],
      },
      bounds: OPEN_BOUNDS,
      frames,
      far: [notFar, missing, missing],
      partition: null,
      centeringWindow: 2,
    })!;
    expect(result.translation[0]).toBeCloseTo(0.3, 12);
    expect(result.translation[3]).toBeCloseTo(0.3, 12);
    expect(result.translation[6]).toBeCloseTo(-0.3, 12);
  });

  it("keeps t(k-1) on a frame with no drawable member", () => {
    // The second frame has every atom far: its t holds the first frame's 0.3 (its far positions alone would give -0.4).
    // The third frame is drawable again.
    const result = run(
      [frameAt([0.2, 0.2, 0.2, 0.2]), frameAt([0.9, 0.9, 0.9, 0.9]), frameAt([0.9, 0.9, 0.9, 0.9])],
      [notFar, allFar, notFar],
    );
    expect(result?.translation[0]).toBeCloseTo(0.3, 12);
    expect(result?.translation[3]).toBeCloseTo(0.3, 12);
    expect(result?.translation[6]).toBeCloseTo(-0.4, 12);
  });

  it("is 0 on frame 1 when frame 1 has no drawable member", () => {
    const result = run([frameAt([0.9, 0.9, 0.9, 0.9]), frameAt([0.2, 0.2, 0.2, 0.2])], [allFar, notFar]);
    expect(result?.translation[0]).toBe(0);
    expect(result?.translation[3]).toBeCloseTo(0.3, 12);
  });
});
