// Transition change 3, the run's far rule (phase-4 contract §5, "Far atoms"): a run masks far atoms by the static rule at the
// cutoff bondCutoff(config) on each frame, not by the bake's fixed 1e6 A bound. An atom with no other atom within the cutoff on
// some frame has no image on those frames and is drawn on the others. Synthetic: an H-H pair (bonded, 0.74 A) and an O that
// sits 0.76 A from the second H on frames 0, 1 and 4, and 4 to 7 A from every atom on frames 2 and 3.
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { type RunOptions } from "@/build/engine/run";
import { type PairSearch } from "@/build/engine/run-candidates";
import { bondCutoff } from "@/build/rules/bonds";
import { type Scene } from "@/core/model/scene";
import { compileRun } from "../support/oracle/compile-run";
import { bruteSearch, runSourceOf, sampleAt } from "../support/run-frames";
import { skinSearchOf } from "../support/skin-candidates";

const ELEMENTS = ["H", "H", "O"];
const CONFIG = parseSceneConfig({
  cells: { whole_molecules: false },
  motion: { keep_centered: false },
  bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.9 }],
});
// No history: the frames' own candidates, no debounce to bridge a gap, so the far mask alone decides the frames.
const PLAIN: RunOptions = { hysteresis: 0, debounce: 0, history: true };

// The H pair stays put; the O is near on frames 0, 1 and 4 and far on frames 2 and 3.
const POSITIONS: [number, number, number][][] = [0, 1, 2, 3, 4].map((k) => [
  [0.2, 0.2, 0.2],
  [0.274, 0.2, 0.2],
  k === 2 || k === 3 ? [0.6, 0.6, 0.6] : [0.35, 0.2, 0.2],
]);

// The atom refs a document draws (its atoms' point refs), sorted.
function atomRefsOf(doc: Scene): string[] {
  const refOf = new Map(doc.points.map((point) => [point.key, point.ref] as const));
  return doc.atoms.map((atom) => refOf.get(atom.point) ?? "").sort();
}

// The brute-force search with a far rule that records the cutoff it is asked at: an atom is far when no pair at the cutoff
// names it.
function recordingSearch(cutoffs: number[]): PairSearch {
  const search = bruteSearch();
  return {
    skin: skinSearchOf,
    pairs: search.pairs,
    far({ points, lattice, pbc }, cutoff) {
      cutoffs.push(cutoff);
      const near = search.pairs({ points, lattice, pbc }, cutoff);
      const touched = new Set([...near.i, ...near.j]);
      const count = points.length / 3;
      return Int32Array.from({ length: count }, (_, atom) => atom).filter((atom) => !touched.has(atom));
    },
  };
}

describe("change 3: the run's far rule", () => {
  it("masks the far atom on the frames it is far, by the static rule at bondCutoff(config)", () => {
    const cutoffs: number[] = [];
    const source = runSourceOf(CONFIG, ELEMENTS, POSITIONS, recordingSearch(cutoffs));
    const run = compileRun(source, PLAIN);

    // Frames 0, 1 and 4: the O is drawn with both H; frames 2 and 3: the O is far and has no image.
    expect(atomRefsOf(sampleAt(run, source.frames, 0))).toEqual(["0", "1", "2"]);
    expect(atomRefsOf(sampleAt(run, source.frames, 1))).toEqual(["0", "1", "2"]);
    expect(atomRefsOf(sampleAt(run, source.frames, 2))).toEqual(["0", "1"]);
    expect(atomRefsOf(sampleAt(run, source.frames, 3))).toEqual(["0", "1"]);
    expect(atomRefsOf(sampleAt(run, source.frames, 4))).toEqual(["0", "1", "2"]);
  });

  it("asks the search for the far atoms at bondCutoff(config) on every frame, not at a fixed 1e6 A bound", () => {
    const cutoffs: number[] = [];
    compileRun(runSourceOf(CONFIG, ELEMENTS, POSITIONS, recordingSearch(cutoffs)), PLAIN);
    expect(cutoffs.length).toBeGreaterThan(0);
    expect(new Set(cutoffs)).toEqual(new Set([bondCutoff(CONFIG)]));
    expect(cutoffs.every((cutoff) => cutoff < 1e6)).toBe(true);
  });
});
