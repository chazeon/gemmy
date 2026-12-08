// The frame facts (engine/frame-facts.ts and engine/run-facts.ts, phase-4 contract §5.2 and §7): the stages on a structure's facts
// equal the one-frame driver; a run's frame k equals the frame alone without history (h = 0, m = 0); a debounce-held bond
// beyond reach is in the graph on its gap frame, a far atom's edges are absent, and a hull at a copy of a center is the hull
// at the center shifted by the lattice vector (R11.1 to R11.3, R12.1).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { loadLabels, loadVectors } from "@/build/compile/pipeline";
import { checkRefs } from "@/build/compile/selection";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { compileFacts, compileStructureFrame } from "@/build/engine/assemble-frame";
import { structureFacts } from "@/build/engine/frame-facts";
import { type PairSearch } from "@/build/engine/run-candidates";
import { type PreparedRun } from "@/build/engine/run-facts";
import { type PlacementContext } from "@/build/engine/types";
import { type LatticeRows } from "@/build/rules/lattice";
import { image, type Site } from "@/build/rules/sites";
import { flatLattice } from "@/core/geom/lattice";
import { initStructureReader } from "@/read/structure/fastatoms";
import { type NeighborPairs, type Structure } from "@/read/structure/structure";
import { loadSceneConfig } from "../support/compile-fixture";
import { type Loaded, loadFixture } from "../support/engine-fixtures";
import { createRunCache, settledMachines } from "../support/oracle/run-cache";
import { type RunSettled, runFacts, settleRun, unsplitPartition } from "../support/oracle/run-facts";
import { skinSearchOf } from "../support/skin-candidates";

const ROCKSALT_CONFIG = fileURLToPath(new URL("../../../tests/fixtures/rocksalt/config.json", import.meta.url));

// The rocksalt fixture with its config JSON edited by `edit`, and the sidecar files it names.
async function rocksaltWith(
  edit: (raw: Record<string, unknown>) => void,
): Promise<{ loaded: Loaded; config: SceneConfig }> {
  const loaded = await loadFixture("rocksalt");
  const raw = JSON.parse(readFileSync(ROCKSALT_CONFIG, "utf-8")) as Record<string, unknown>;
  edit(raw);
  return { loaded, config: loadSceneConfig("config.json", JSON.stringify(raw)) };
}

const MGO6 = {
  name: "MgO6",
  center: "Mg",
  ligands: ["O"],
  min: 1.8,
  max: 2.4,
  min_coordination: 6,
  max_coordination: 6,
};

describe("the facts path (R11.3, §4)", () => {
  beforeAll(async () => {
    await initStructureReader();
  });

  it("compileFacts on structureFacts is the one-frame driver's document", async () => {
    const { loaded, config } = await rocksaltWith((raw) => {
      raw.polyhedra = [{ ...MGO6, material: "polyhedron" }];
      raw.highlight = { shell_of: [0] };
    });
    const inputs = { vectors: loadVectors(config, loaded.files), labels: loadLabels(config, loaded.files) };
    const direct = compileStructureFrame(loaded.structure, loaded.source, config, inputs);
    const facts = structureFacts(loaded.structure, loaded.source, config, inputs.labels);
    const staged = compileFacts(facts, {
      config,
      structure: loaded.structure,
      origin: loaded.structure.origin,
      vectors: inputs.vectors,
      warnings: [],
    });
    expect(staged).toEqual(direct);
  });

  it("a hull at the copy of a center is the center's hull, shifted by one lattice vector", async () => {
    const { loaded, config } = await rocksaltWith((raw) => {
      raw.polyhedra = [{ ...MGO6, image_centers: true, material: "polyhedron" }];
    });
    const facts = structureFacts(loaded.structure, loaded.source, config, loadLabels(config, loaded.files));
    const center = facts.byIndex.get(0);
    if (center === undefined) throw new Error("atom 0 has no site");
    const rule = config.polyhedra[0];
    const here = facts.hullAt(center, rule).spec;
    const copy = facts.hullAt(image(center, [1, 0, 0], facts.cell), rule).spec;
    expect(here?.ligands).toHaveLength(6);
    expect(copy?.faces).toEqual(here?.faces);
    copy?.ligands.forEach((ligand, i) => {
      const before = here?.ligands[i].position ?? [0, 0, 0];
      for (let axis = 0; axis < 3; axis++) {
        expect(ligand.position[axis] - before[axis]).toBeCloseTo(facts.cell[0][axis], 9);
      }
    });
  });
});

// ---- Runs: hand-built frames in a 10 Å cubic cell, a brute-force search injected as the pair search. ----

const LATTICE_ROWS: LatticeRows = [
  [10, 0, 0],
  [0, 10, 0],
  [0, 0, 10],
];
const LATTICE = flatLattice(LATTICE_ROWS);
const STUB_STRUCTURE = { atoms: [], pbc: [true, true, true], origin: [0, 0, 0], comment: "", madeUpCorner: null };

// Every pair within the cutoff, both orders, self pairs in both signs (the engine keeps each once). `far` gives the far atoms
// of each frame in the order the frames are searched.
function bruteSearch(farPerFrame: number[][] = []): PairSearch {
  let frame = 0;
  return {
    skin: skinSearchOf,
    pairs({ points, lattice }, cutoff): NeighborPairs {
      const n = points.length / 3;
      const i: number[] = [];
      const j: number[] = [];
      const S: number[] = [];
      const d: number[] = [];
      for (let a = 0; a < n; a++) {
        for (let b = 0; b < n; b++) {
          for (const sx of [-1, 0, 1]) {
            for (const sy of [-1, 0, 1]) {
              for (const sz of [-1, 0, 1]) {
                if (a === b && sx === 0 && sy === 0 && sz === 0) continue;
                const shift = [sx, sy, sz];
                const v = [0, 1, 2].map(
                  (axis) =>
                    points[3 * b + axis] -
                    points[3 * a + axis] +
                    shift.reduce((sum, step, row) => sum + step * lattice[3 * row + axis], 0),
                );
                const dist = Math.hypot(v[0], v[1], v[2]);
                if (dist >= cutoff) continue;
                i.push(a);
                j.push(b);
                S.push(sx, sy, sz);
                d.push(dist);
              }
            }
          }
        }
      }
      return { i: Int32Array.from(i), j: Int32Array.from(j), S: Int32Array.from(S), d: Float64Array.from(d) };
    },
    far() {
      const list = farPerFrame[frame] ?? [];
      frame += 1;
      return Int32Array.from(list);
    },
  };
}

// The atoms of a run's sites: the element and label of each (the frame-1 sites).
function siteTemplates(elements: string[]): Site[] {
  return elements.map((element, index) => ({
    index,
    element,
    label: element,
    fractional: [0, 0, 0],
    position: [0, 0, 0],
    shift: [0, 0, 0],
    copy: false,
  }));
}

// The placement context of a run of unit groups: each atom alone, no translation.
function contextOf(atomCount: number, frameCount: number): PlacementContext {
  return {
    kind: "run",
    atomCount,
    frameCount,
    wrapShift: new Int32Array(3 * atomCount),
    group: Int32Array.from({ length: atomCount }, (_, atom) => atom),
    offset: new Int32Array(3 * atomCount),
    groups: Array.from({ length: atomCount }, (_, atom) => ({ lowest: atom, infinite: false, residueOnly: false })),
    reference: null,
    centerTarget: null,
    translation: new Float64Array(3 * frameCount),
  };
}

// A run over frames of fractions (one array of [f0, f1, f2] per atom, per frame), its atoms alone in their groups.
function runOf(config: SceneConfig, elements: string[], frames: number[][][]): PreparedRun {
  return {
    config,
    structure: STUB_STRUCTURE as unknown as Structure,
    sites: siteTemplates(elements),
    periodic: [true, true, true],
    context: contextOf(elements.length, frames.length),
    frames: frames.map((atoms) => ({
      lattice: LATTICE,
      fractions: Float64Array.from(atoms.flat()),
      origin: [0, 0, 0],
    })),
    vectors: undefined,
    refs: checkRefs(config, [true, true, true], false),
  };
}

// The settled stages of a run over the frames: its machines under h and m, then the image runs and epochs (no fragments).
function settledOf(
  config: SceneConfig,
  elements: string[],
  frames: number[][][],
  search: PairSearch,
  options: { hysteresis: number; debounce: number },
): RunSettled {
  const prepared = runOf(config, elements, frames);
  const machines = settledMachines(
    config,
    prepared.sites,
    prepared.periodic,
    prepared.frames,
    search,
    { ...options, window: config.motion.window },
    createRunCache(0),
  );
  return settleRun(prepared, machines, {
    ...options,
    partition: unsplitPartition(prepared.context.group, frames.length),
    withHistory: true,
  });
}

// The octahedral Mg-O6 of the cubic cell (Mg at (1, 1, 1) Å, its six O at 2 Å along the axes; O at 0.9 is the image at -1).
const OCTAHEDRON = [
  [0.1, 0.1, 0.1],
  [0.3, 0.1, 0.1],
  [0.9, 0.1, 0.1],
  [0.1, 0.3, 0.1],
  [0.1, 0.9, 0.1],
  [0.1, 0.1, 0.3],
  [0.1, 0.1, 0.9],
];
const OCTAHEDRON_ELEMENTS = ["Mg", "O", "O", "O", "O", "O", "O"];
const MG_O = { a: "Mg", b: "O", match: "elements", min: 1.8, max: 2.4 };

describe("a run's frame k (R11, R12)", () => {
  it("holds a debounce-filled bond beyond reach in the graph on its gap frame (R11.1)", () => {
    // O is 2 Å from Mg on frames 0 and 2 and 4 Å on frame 1, beyond the search's reach: debounce m = 2 bridges the gap.
    const config = parseSceneConfig({ cells: { whole_molecules: false }, scheme: { atoms: "vesta" }, bonds: [MG_O] });
    const frames = [
      [
        [0, 0, 0],
        [0.2, 0, 0],
      ],
      [
        [0, 0, 0],
        [0.4, 0, 0],
      ],
      [
        [0, 0, 0],
        [0.2, 0, 0],
      ],
    ];
    const settled = settledOf(config, ["Mg", "O"], frames, bruteSearch(), { hysteresis: 0, debounce: 2 });
    expect(settled.machines.bonds.map((pair) => [pair.pair, pair.runs])).toEqual([
      ["0|1|0,0,0", [{ start: 0, end: 3 }]],
    ]);
    const distanceOf = (k: number) =>
      runFacts(k, settled)
        .graph.get(0)
        ?.find((neighbor) => neighbor.index === 1)?.distance;
    expect(distanceOf(0)).toBeCloseTo(2, 9);
    expect(distanceOf(1)).toBeCloseTo(4, 9);
    expect(distanceOf(2)).toBeCloseTo(2, 9);
    const gap = runFacts(1, settled);
    const mg = gap.byIndex.get(0);
    const o = gap.byIndex.get(1);
    if (mg === undefined || o === undefined) throw new Error("both atoms are drawn on frame 1");
    expect(gap.test(config.bonds[0], mg, o, [0, 0, 0], 4)).toBe(true);
  });

  it("drops the edges of a far atom, even where a machine bridges its gap (R12.1)", () => {
    // O is far on frame 1 only: the bond holds on frames 0 to 2 (debounce bridges frame 1), but frame 1's graph has no edge.
    const config = parseSceneConfig({ cells: { whole_molecules: false }, scheme: { atoms: "vesta" }, bonds: [MG_O] });
    const frames = [
      [
        [0, 0, 0],
        [0.2, 0, 0],
      ],
      [
        [0, 0, 0],
        [0.2, 0, 0],
      ],
      [
        [0, 0, 0],
        [0.2, 0, 0],
      ],
    ];
    const settled = settledOf(config, ["Mg", "O"], frames, bruteSearch([[], [1], []]), { hysteresis: 0, debounce: 2 });
    const neighborsOn = (k: number) =>
      runFacts(k, settled)
        .graph.get(0)
        ?.map((neighbor) => neighbor.index) ?? [];
    expect(neighborsOn(0)).toEqual([1]);
    expect(neighborsOn(1)).toEqual([]);
    expect(neighborsOn(2)).toEqual([1]);
    expect(runFacts(1, settled).byIndex.has(1)).toBe(false);
  });

  it("gives a hull at a copy of a center the center's hull, shifted by the lattice vector (R11.3)", () => {
    const config = parseSceneConfig({
      cells: { whole_molecules: false },
      scheme: { atoms: "vesta" },
      bonds: [MG_O],
      polyhedra: [{ ...MGO6, topology_mode: "topology_adaptive", material: "polyhedron" }],
    });
    const settled = settledOf(config, OCTAHEDRON_ELEMENTS, [OCTAHEDRON], bruteSearch(), { hysteresis: 0, debounce: 0 });
    const facts = runFacts(0, settled);
    const center = facts.byIndex.get(0);
    if (center === undefined) throw new Error("Mg is drawn");
    const rule = config.polyhedra[0];
    const here = facts.hullAt(center, rule).spec;
    const copy = facts.hullAt(image(center, [1, 0, 0], facts.cell), rule).spec;
    expect(here?.ligands).toHaveLength(6);
    expect(copy?.faces).toEqual(here?.faces);
    copy?.ligands.forEach((ligand, i) => {
      const before = here?.ligands[i].position ?? [0, 0, 0];
      for (let axis = 0; axis < 3; axis++) {
        expect(ligand.position[axis] - before[axis]).toBeCloseTo(LATTICE_ROWS[0][axis], 9);
      }
    });
  });
});
