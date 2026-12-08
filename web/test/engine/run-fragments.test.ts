// The engine's fragments from bond runs (engine/run-fragments.ts), on hand-built placement groups and machine runs: a
// bond break splits a molecule on its frames, a short break does not (§3's debounce), far atoms remove their edges,
// residue-only and infinite groups never split, and a part is named by its lowest atom.
import { describe, expect, it } from "vitest";
import { type PlacementGroups } from "@/build/engine/groups";
import { pairKey } from "../support/machines/distances";
import { type PairRuns } from "../support/machines/rules";
import { fragmentPartition } from "../support/oracle/run-fragments";

// Atoms in one group, placed on the origin cell (all offsets zero).
function oneGroup(atomCount: number, residueOnly = false, infinite = false): PlacementGroups {
  return {
    group: new Int32Array(atomCount),
    offset: new Int32Array(3 * atomCount),
    groups: [{ lowest: 0, infinite, residueOnly }],
    wholeMolecules: true,
  };
}

// A bond machine's runs for the pair i-j, with shift S (zero by default), as half-open [start, end) pairs.
function bond(i: number, j: number, runs: [number, number][], shift: [number, number, number] = [0, 0, 0]): PairRuns {
  return { pair: pairKey(i, j, shift), rule: 0, runs: runs.map(([start, end]) => ({ start, end })) };
}

function noFar(frameCount: number, atomCount: number): Uint8Array[] {
  return Array.from({ length: frameCount }, () => new Uint8Array(atomCount));
}

// The fragment id of each member of group 0 on frame k.
function idsAt(partition: ReturnType<typeof fragmentPartition>, k: number): number[] {
  return Array.from(partition[k].get(0) ?? []);
}

describe("fragments from bond runs: one molecule", () => {
  it("splits a two-atom molecule on the five frames its bond is broken", () => {
    const partition = fragmentPartition({
      placement: oneGroup(2),
      bonds: [
        bond(0, 1, [
          [0, 5],
          [10, 15],
        ]),
      ],
      far: noFar(15, 2),
      frameCount: 15,
      debounce: 2,
      window: 64,
    });
    for (let k = 0; k < 5; k++) expect(idsAt(partition, k)).toEqual([0, 0]);
    for (let k = 5; k < 10; k++) expect(idsAt(partition, k)).toEqual([0, 1]);
    for (let k = 10; k < 15; k++) expect(idsAt(partition, k)).toEqual([0, 0]);
  });

  it("does not split on a one-frame break shorter than the debounce, but does on a two-frame break", () => {
    const short = fragmentPartition({
      placement: oneGroup(2),
      bonds: [
        bond(0, 1, [
          [0, 4],
          [5, 8],
        ]),
      ],
      far: noFar(8, 2),
      frameCount: 8,
      debounce: 2,
      window: 64,
    });
    for (let k = 0; k < 8; k++) expect(idsAt(short, k)).toEqual([0, 0]);

    const long = fragmentPartition({
      placement: oneGroup(2),
      bonds: [
        bond(0, 1, [
          [0, 4],
          [6, 8],
        ]),
      ],
      far: noFar(8, 2),
      frameCount: 8,
      debounce: 2,
      window: 64,
    });
    expect(idsAt(long, 4)).toEqual([0, 1]);
    expect(idsAt(long, 5)).toEqual([0, 1]);
    expect(idsAt(long, 6)).toEqual([0, 0]);
  });

  it("uses raw partitions after the last decided run leaves the window", () => {
    const partition = fragmentPartition({
      placement: oneGroup(3),
      bonds: [
        bond(0, 1, [
          [0, 2],
          [4, 5],
          [6, 8],
        ]),
        bond(1, 2, [
          [0, 2],
          [3, 4],
          [5, 6],
          [7, 8],
        ]),
      ],
      far: noFar(8, 3),
      frameCount: 8,
      debounce: 2,
      window: 3,
    });
    expect(partition.map((_, k) => idsAt(partition, k))).toEqual([
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 2],
      [0, 1, 1],
      [0, 0, 2],
      [0, 0, 0],
    ]);
  });

  it("removes a far atom's edges on its frame only", () => {
    const far = noFar(6, 2);
    far[3][1] = 1;
    const partition = fragmentPartition({
      placement: oneGroup(2),
      bonds: [bond(0, 1, [[0, 6]])],
      far,
      frameCount: 6,
      debounce: 1,
      window: 64,
    });
    for (let k = 0; k < 6; k++) expect(idsAt(partition, k)).toEqual(k === 3 ? [0, 1] : [0, 0]);
  });

  it("never splits a residue-only group, even with a bond gap", () => {
    const partition = fragmentPartition({
      placement: oneGroup(2, true),
      bonds: [
        bond(0, 1, [
          [0, 2],
          [4, 6],
        ]),
      ],
      far: noFar(6, 2),
      frameCount: 6,
      debounce: 0,
      window: 64,
    });
    for (let k = 0; k < 6; k++) expect(idsAt(partition, k)).toEqual([0, 0]);
  });

  it("never splits an infinite group (R14): its atoms are placed alone", () => {
    const partition = fragmentPartition({
      placement: oneGroup(2, false, true),
      bonds: [
        bond(0, 1, [
          [0, 2],
          [4, 6],
        ]),
      ],
      far: noFar(6, 2),
      frameCount: 6,
      debounce: 0,
      window: 64,
    });
    for (let k = 0; k < 6; k++) expect(idsAt(partition, k)).toEqual([0, 0]);
  });

  it("names each part of a three-atom chain by its lowest atom", () => {
    const breakFirst = fragmentPartition({
      placement: oneGroup(3),
      bonds: [
        bond(0, 1, [
          [0, 2],
          [4, 6],
        ]),
        bond(1, 2, [[0, 6]]),
      ],
      far: noFar(6, 3),
      frameCount: 6,
      debounce: 2,
      window: 64,
    });
    expect(idsAt(breakFirst, 2)).toEqual([0, 1, 1]);
    expect(idsAt(breakFirst, 0)).toEqual([0, 0, 0]);

    const breakSecond = fragmentPartition({
      placement: oneGroup(3),
      bonds: [
        bond(0, 1, [[0, 6]]),
        bond(1, 2, [
          [0, 2],
          [4, 6],
        ]),
      ],
      far: noFar(6, 3),
      frameCount: 6,
      debounce: 2,
      window: 64,
    });
    expect(idsAt(breakSecond, 2)).toEqual([0, 0, 2]);
  });

  it("merges a short change back into the history (A A B C A A with m = 2 gives all A)", () => {
    // Frame 2 breaks bond 1-2 and frame 3 breaks bond 0-1: two one-frame partitions between joined ones.
    const partition = fragmentPartition({
      placement: oneGroup(3),
      bonds: [
        bond(0, 1, [
          [0, 3],
          [4, 6],
        ]),
        bond(1, 2, [
          [0, 2],
          [3, 6],
        ]),
      ],
      far: noFar(6, 3),
      frameCount: 6,
      debounce: 2,
      window: 64,
    });
    for (let k = 0; k < 6; k++) expect(idsAt(partition, k)).toEqual([0, 0, 0]);
  });

  it("does not join an edge whose shift misfits the offsets", () => {
    const partition = fragmentPartition({
      placement: oneGroup(2),
      bonds: [bond(0, 1, [[0, 3]], [1, 0, 0])],
      far: noFar(3, 2),
      frameCount: 3,
      debounce: 1,
      window: 64,
    });
    for (let k = 0; k < 3; k++) expect(idsAt(partition, k)).toEqual([0, 1]);
  });
});
