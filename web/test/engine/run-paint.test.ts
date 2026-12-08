// The paint pass (phase-4 contract §5.1, R27.3, R28.2, R29.3, R30.1): a paint edit resolves the settled records' look again from
// their style facts and does no search, machine, grouping, image, epoch or assembly work, and the restyled run equals a fresh
// compileRun under the new config. The facts split a record's segments where they change, and the join puts the segments back
// where the resolved payload is the same; a cluster's fallback color reads the element of its rule's first atom name on the frame.
import { describe, expect, it, vi } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { draftFacts } from "@/build/engine/assemble-frame";
import { placementGroups } from "@/build/engine/groups";
import { type RunOptions } from "@/build/engine/run";
import { type RunScene } from "@/build/engine/run-types";
import { compileRun, type RunSource } from "../support/oracle/compile-run";
import { createRunCache } from "../support/oracle/run-cache";
import { epochsOf } from "../support/oracle/run-epochs";
import { imageRunsOf } from "../support/oracle/run-images";
import { machinesFrom } from "../support/oracle/run-machines";
import { countingSearch, driftConfig, driftSource, farRuleSearch } from "../support/run-drift";
import { runSourceOf } from "../support/run-frames";

vi.mock("../support/oracle/run-machines", async (original) => {
  const module = await original<typeof import("../support/oracle/run-machines")>();
  return { ...module, machinesFrom: vi.fn(module.machinesFrom) };
});
vi.mock("@/build/engine/groups", async (original) => {
  const module = await original<typeof import("@/build/engine/groups")>();
  return { ...module, placementGroups: vi.fn(module.placementGroups) };
});
vi.mock("../support/oracle/run-images", async (original) => {
  const module = await original<typeof import("../support/oracle/run-images")>();
  return { ...module, imageRunsOf: vi.fn(module.imageRunsOf) };
});
vi.mock("../support/oracle/run-epochs", async (original) => {
  const module = await original<typeof import("../support/oracle/run-epochs")>();
  return { ...module, epochsOf: vi.fn(module.epochsOf) };
});
vi.mock("@/build/engine/assemble-frame", async (original) => {
  const module = await original<typeof import("@/build/engine/assemble-frame")>();
  return { ...module, draftFacts: vi.fn(module.draftFacts) };
});

const FRAMES = [0, 1, 2, 3, 4, 5, 6, 7];
const RUN: RunOptions = { hysteresis: 0.2, debounce: 2, history: true };

// Every stage a paint edit must leave alone, counted by how often it ran: the machines, the frame-1 groups, the image runs, the
// epochs and the per-frame assembly.
const stageRuns = () =>
  [machinesFrom, placementGroups, imageRunsOf, epochsOf, draftFacts].map((stage) => vi.mocked(stage).mock.calls.length);

// The edits a paint edit may be: each changes only fields of the paint class (build/session/edit-class.ts).
const PAINTS: [string, Record<string, unknown>][] = [
  ["an element's color", { elements: { Fe: { color: [0.9, 0.1, 0.1] } } }],
  ["an element's radius", { elements: { O: { radius: 0.9 } } }],
  [
    "a bond's color and line style",
    { bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.9, color: [0.1, 0.9, 0.1], style: "dashed" }] },
  ],
  ["the bonds' scheme", { scheme: { bonds: "white" } }],
  ["the atoms' scheme", { scheme: { atoms: "jmol" } }],
  ["a material", { materials: { polyhedron: { roughness: 0.9, alpha: 0.5 } } }],
  [
    "a polyhedron's color",
    {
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
          color: [0.9, 0.5, 0.1],
        },
      ],
    },
  ],
];

describe("a paint edit", () => {
  for (const [name, patch] of PAINTS) {
    it(`for ${name} runs the styling pass only and equals a fresh compile`, () => {
      const cache = createRunCache(0);
      const search = countingSearch();
      const base = compileRun(driftSource(FRAMES, driftConfig(), search), RUN, cache);
      const searched = search.searches();
      const before = stageRuns();

      const edited = driftSource(FRAMES, driftConfig(patch), search);
      const restyled = compileRun(edited, RUN, cache, "paint");

      expect(search.searches()).toBe(searched);
      expect(stageRuns()).toEqual(before);
      expect(restyled).not.toEqual(base);
      expect(restyled).toEqual(compileRun(driftSource(FRAMES, driftConfig(patch)), RUN));
    });
  }

  it("keeps the record keys, their order and their frame runs, and changes only the look", () => {
    const cache = createRunCache(0);
    const base = compileRun(driftSource(FRAMES), RUN, cache);
    const restyled = compileRun(
      driftSource(FRAMES, driftConfig({ elements: { O: { color: [0.9, 0.1, 0.1] } } })),
      RUN,
      cache,
      "paint",
    );
    const shape = (run: RunScene) => ({
      points: run.points,
      topologies: run.topologies,
      atoms: run.atoms.map((atom) => [atom.key, atom.segments.map((segment) => segment.run)]),
      bonds: run.bonds.map((bond) => [bond.key, bond.segments.map((segment) => segment.run)]),
      polyhedra: run.polyhedra.map((record) => [record.key, record.segments.map((segment) => segment.run)]),
    });
    expect(shape(restyled)).toEqual(shape(base));
    expect(restyled.atoms).not.toEqual(base.atoms);
  });

  it("is repeatable: a second paint edit starts from the facts, not from the first edit's look", () => {
    const cache = createRunCache(0);
    compileRun(driftSource(FRAMES), RUN, cache);
    compileRun(driftSource(FRAMES, driftConfig({ scheme: { bonds: "white" } })), RUN, cache, "paint");
    const back = compileRun(driftSource(FRAMES), RUN, cache, "paint");
    expect(back).toEqual(compileRun(driftSource(FRAMES), RUN));
  });
});

// Frame k of a molecule of three C2 atoms in a bent chain (a molecule cluster by label), a C1 atom 5 A away that is not a member,
// and an O. The C1 has a neighbor (the O, 2.5 A away, in the C1-O bond's window) on frames 0, 1 and 4, and none on frames 2 and 3,
// where the O moves away: the C1 is far there, so it is not among the present atoms and the lookup of its label fails.
function frameAt(k: number): [number, number, number][] {
  const away = k === 2 || k === 3;
  return [
    [0.2, 0.2, 0.2],
    [0.32, 0.2, 0.2],
    [0.38, 0.3, 0.2],
    [0.2, 0.7, 0.2],
    away ? [0.7, 0.2, 0.7] : [0.2, 0.95, 0.2],
  ];
}

// The cluster's rule names C1 first (the atoms are sorted), though no C1 atom is a member.
function clusterSource(patch: Record<string, unknown> = {}): RunSource {
  const config = parseSceneConfig({
    cells: { whole_molecules: false },
    motion: { keep_centered: false },
    bonds: [{ a: "C1", b: "O", match: "labels", min: 0, max: 3.0 }],
    clusters: [
      { kind: "molecule", atoms: ["C1", "C2"], match: "labels", min: 0.5, max: 1.6, min_size: 3, max_size: null },
    ],
    ...patch,
  });
  const source = runSourceOf(config, ["C", "C", "C", "C", "O"], [0, 1, 2, 3, 4].map(frameAt), farRuleSearch());
  const labels = ["C2", "C2", "C2", "C1", "O"];
  return {
    ...source,
    structure: {
      ...source.structure,
      atoms: source.structure.atoms.map((atom, i) => ({ ...atom, styleKey: labels[i] })),
    },
  };
}

const materialsOf = (run: RunScene) =>
  run.clusters[0].segments.map((segment) => [segment.run, segment.payload.material]);

describe("a cluster's fallback color (R30.1)", () => {
  it("changes on exactly the frames the rule's first atom is far, though it is not a member", () => {
    const run = compileRun(clusterSource(), RUN);
    expect(run.clusters).toHaveLength(1);
    const [early, far, late] = run.clusters[0].segments;
    expect(run.clusters[0].segments).toHaveLength(3);
    expect([early.run, far.run, late.run]).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
      { start: 4, end: 5 },
    ]);
    expect(early.payload.material).toBe(late.payload.material);
    expect(far.payload.material).not.toBe(early.payload.material);
  });

  it("is restyled from the fact: an element's color moves the frames that read the element, not the far ones", () => {
    const cache = createRunCache(0);
    const base = compileRun(clusterSource(), RUN, cache);
    const patch = { element_styles: { C: { color: [0.9, 0.1, 0.1] } } };
    const restyled = compileRun(clusterSource(patch), RUN, cache, "paint");
    expect(restyled).toEqual(compileRun(clusterSource(patch), RUN));
    const [early, far] = base.clusters[0].segments;
    const [newEarly, newFar] = restyled.clusters[0].segments;
    expect(newEarly.payload.material).not.toBe(early.payload.material);
    expect(newFar.payload.material).toBe(far.payload.material);
  });

  it("splits the facts' segments where the fallback changes, and joins them where the look is the same", () => {
    // The label C1 has its own color, so the fallback element no longer matters: one resolved segment from five frames.
    const own = { elements: { C1: { color: [0.2, 0.3, 0.9] } } };
    const cache = createRunCache(0);
    const run = compileRun(clusterSource(own), RUN, cache);
    expect(materialsOf(run)).toHaveLength(1);
    expect(cache.unstyled?.clusters[0].segments.map((segment) => segment.run)).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
      { start: 4, end: 5 },
    ]);
    expect(cache.unstyled?.clusters[0].segments.map((segment) => segment.facts.fallback)).toEqual(["C", "C1", "C"]);
    // Dropping that color is a paint edit: the facts are there, so the far frames split off again with no other work.
    const without = compileRun(clusterSource(), RUN, cache, "paint");
    expect(without.clusters[0].segments).toHaveLength(3);
    expect(without).toEqual(compileRun(clusterSource(), RUN));
  });
});
