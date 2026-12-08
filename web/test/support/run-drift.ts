// Test-only (engine runs): the drifting case the run's cache, paint and stream tests share (the one test/engine/run.test.ts
// builds): an octahedral Fe with six O (the O at -x leaves for frames 4 and 5), and an H2 molecule that drifts along x across
// the x = 1 face, its bond broken on frame 3. A far rule search (an atom with no neighbor at the cutoff is far) is here too.
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { type PairSearch } from "@/build/engine/run-candidates";
import { type RunSource } from "./oracle/compile-run";
import { bruteSearch, runSourceOf } from "./run-frames";
import { skinSearchOf } from "./skin-candidates";

export const DRIFT_ELEMENTS = ["Fe", "O", "O", "O", "O", "O", "O", "H", "H"];

// The atoms at frame k (fractions of the 10 A cell; the H pair crosses the x = 1 face, so it has an image outside the cell).
export function driftAt(k: number): [number, number, number][] {
  const x = 0.95 + 0.02 * k;
  const bond = k === 3 ? 0.095 : 0.037;
  const left = k === 4 || k === 5 ? 0.2 : 0.3;
  return [
    [0.5, 0.5, 0.5],
    [0.7, 0.5, 0.5],
    [left, 0.5, 0.5],
    [0.5, 0.7, 0.5],
    [0.5, 0.3, 0.5],
    [0.5, 0.5, 0.7],
    [0.5, 0.5, 0.3],
    [x - 0.037, 0.2, 0.2],
    [x - 0.037 + bond, 0.2, 0.2],
  ];
}

// The run's config (the H-H bond, the Fe-O6 polyhedron, keep centered on) with the given fields of the parsed input replaced.
export function driftConfig(patch: Record<string, unknown> = {}): SceneConfig {
  return parseSceneConfig({
    cells: { whole_molecules: false },
    motion: { keep_centered: true },
    bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.9 }],
    polyhedra: [
      {
        name: "FeO6",
        center: "Fe",
        ligands: ["O"],
        min: 1.8,
        max: 2.4,
        min_coordination: 4,
        max_coordination: 6,
        topology_mode: "topology_locked",
        material: "polyhedron",
      },
    ],
    ...patch,
  });
}

// A run source over the frames of the drifting case at the given indices.
export function driftSource(
  indices: readonly number[],
  config: SceneConfig = driftConfig(),
  search: PairSearch = bruteSearch(),
): RunSource {
  return runSourceOf(config, DRIFT_ELEMENTS, indices.map(driftAt), search);
}

// The brute-force search with the static far rule: an atom is far when no pair at the far cutoff names it.
export function farRuleSearch(): PairSearch {
  const search = bruteSearch();
  return {
    skin: skinSearchOf,
    pairs: search.pairs,
    far({ points, lattice, pbc }, cutoff) {
      const near = search.pairs({ points, lattice, pbc }, cutoff);
      const touched = new Set([...near.i, ...near.j]);
      return Int32Array.from({ length: points.length / 3 }, (_, atom) => atom).filter((atom) => !touched.has(atom));
    },
  };
}

// A search that counts the frames it is asked to search: each frame asks `far` once (the far cutoff is never zero here).
export function countingSearch(inner: PairSearch = bruteSearch()): PairSearch & { searches: () => number } {
  let searches = 0;
  return {
    skin: skinSearchOf,
    pairs: (...args) => inner.pairs(...args),
    far(...args) {
      searches += 1;
      return inner.far(...args);
    },
    searches: () => searches,
  };
}

// Frame k of a bonded H pair and an O. On frame 2 the pair has come apart and the O is alone, so every atom is far and the
// reference group has no drawable member; the O returns beside an H on frame 3, which gives a bond no earlier frame had, and the
// H-H bond returns. Keep centered is on, so the reference's t(k) matters.
function farAt(k: number): [number, number, number][] {
  if (k === 2)
    return [
      [0.2, 0.2, 0.2],
      [0.6, 0.2, 0.2],
      [0.2, 0.7, 0.7],
    ];
  const home = 0.2 + 0.01 * k;
  const o: [number, number, number] = k >= 3 ? [home + 0.074 + 0.076, 0.2, 0.2] : [0.6, 0.6, 0.6];
  return [[home, 0.2, 0.2], [home + 0.074, 0.2, 0.2], o];
}

export function farSource(count: number, search = farRuleSearch()): RunSource {
  const config = parseSceneConfig({
    cells: { whole_molecules: false },
    motion: { keep_centered: true },
    bonds: [
      { a: "H", b: "H", match: "elements", min: 0, max: 0.9 },
      { a: "H", b: "O", match: "elements", min: 0, max: 1.0 },
    ],
  });
  return runSourceOf(
    config,
    ["H", "H", "O"],
    Array.from({ length: count }, (_, k) => farAt(k)),
    search,
  );
}
