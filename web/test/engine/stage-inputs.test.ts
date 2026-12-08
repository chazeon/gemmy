import { expect, it } from "vitest";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { changedStages, type Stage, stageDigests } from "@/build/engine/restart-reach";
import { drawingConfig } from "@/build/motion/drawing-config";
import { CheckpointCache } from "@/view/draw-data/checkpoint-cache";
import { driftSource } from "../support/run-drift";

const config = parseSceneConfig({
  motion: { keep_centered: false, hysteresis: 0.1, debounce: 3, window: 7 },
  cell: { whole_molecules: false },
  bonds: [
    { a: "H", b: "H", min: 0, max: 2 },
    { a: "H", b: "H", color: [1, 0, 0] },
  ],
  polyhedra: [{ center: "H", ligands: ["H"], min: 0, max: 3 }, { center: "H" }],
  clusters: [{ kind: "ring", atoms: ["H"], min: 0, max: 2 }],
});
const { structure } = driftSource([0], config);
const keys = (config: SceneConfig) => stageDigests({ config, structure, labels: {}, vectors: undefined });
const tail = ["assembly", "anchors", "look"] satisfies Stage[];
const imaging = ["images", "placement"] satisfies Stage[];
const machines = ["bonds", "links", "clusters"] satisfies Stage[];

it.each<{ name: string; edit: (config: SceneConfig) => void; stages: Stage[] }>([
  {
    name: "polyhedron minimum",
    edit: (c) => {
      c.polyhedra[0].min_distance = 1;
    },
    stages: ["links", "epochs", ...tail],
  },
  {
    name: "polyhedron maximum that changes the far cutoff",
    edit: (c) => {
      c.polyhedra[0].max_distance = 4;
    },
    stages: ["sites", "search", ...machines, "groups", "partition", ...imaging, "epochs", ...tail],
  },
  {
    name: "bond cutoff",
    edit: (c) => {
      c.bonds[0].max_distance = 4;
    },
    stages: ["sites", "search", ...machines, "groups", "partition", ...imaging, "epochs", ...tail],
  },
  {
    name: "bond style color",
    edit: (c) => {
      c.bond_styles[0].color = [0, 1, 0, 1];
    },
    stages: ["look"],
  },
  {
    name: "hull style visible",
    edit: (c) => {
      c.polyhedron_styles[0].visible = false;
    },
    stages: tail,
  },
  {
    name: "hull style coverage",
    edit: (c) => {
      c.polyhedron_styles[0].hide_covered_bonds = true;
    },
    stages: tail,
  },
  {
    name: "hull coverage",
    edit: (c) => {
      c.polyhedra[0].hide_covered_bonds = true;
    },
    stages: tail,
  },
  {
    name: "hysteresis below the search floor",
    edit: (c) => {
      c.motion.hysteresis = 0.15;
    },
    stages: [...machines, "epochs", ...tail],
  },
  {
    name: "hysteresis above the search floor",
    edit: (c) => {
      c.motion.hysteresis = 0.3;
    },
    stages: ["search", ...machines, ...imaging, "epochs", ...tail],
  },
  {
    name: "Keep centered",
    edit: (c) => {
      c.motion.keep_centered = true;
    },
    stages: ["partition", "centering", ...imaging, ...tail],
  },
  {
    name: "detection",
    edit: (c) => {
      c.detection.tolerance += 0.1;
    },
    stages: [],
  },
])("runs the affected stages for $name", ({ edit, stages }) => {
  const next = structuredClone(config);
  edit(next);
  expect(changedStages(keys(config), keys(next))).toEqual(stages);
});

it("leaves bond, placement and ring stages valid when one of two hull rules widens below the shared reach", () => {
  const before = structuredClone(config);
  before.polyhedra.push({ ...before.polyhedra[0], max_distance: 4 });
  const after = structuredClone(before);
  after.polyhedra[0].max_distance += 0.3;
  expect(changedStages(keys(before), keys(after))).toEqual(["search", "links", "epochs", ...tail]);
});

it("uses the drawing inputs for the geometry kept by the page", () => {
  const next = structuredClone(config);
  next.polyhedron_styles[0].visible = false;
  next.polyhedra[0].hide_covered_bonds = true;
  expect(changedStages(keys(drawingConfig(config)), keys(drawingConfig(next)))).toEqual([]);
});

it("uses ordered rules, normalized config and the resolved sidecars", () => {
  const next = structuredClone(config);
  next.labels.elements = { second: "He", first: "H" };
  const reversed = structuredClone(next);
  reversed.labels.elements = { first: "H", second: "He" };
  expect(keys(next)).toEqual(keys(reversed));

  next.bonds.push({ ...next.bonds[0], min_distance: 0.5 });
  const reordered = { ...next, bonds: [...next.bonds].reverse() };
  expect(changedStages(keys(next), keys(reordered))).toContain("bonds");

  const source = { config, structure, labels: {}, vectors: undefined };
  expect(changedStages(keys(config), stageDigests({ ...source, labels: { 0: "renamed" } }))).toContain("search");
});

it("evicts older block checkpoints and frees bytes when a block is removed", () => {
  const cache = new CheckpointCache<number>(16);
  cache.put(1, Float64Array.of(1));
  cache.put(2, Float64Array.of(2));
  expect(cache.get(1)).toEqual(Float64Array.of(1));
  cache.put(3, Float64Array.of(3));
  expect(cache.get(2)).toBeUndefined();
  expect(cache.get(1)).toEqual(Float64Array.of(1));
  expect(cache.bytes).toBe(16);
  cache.drop(1);
  expect(cache.bytes).toBe(8);
});
