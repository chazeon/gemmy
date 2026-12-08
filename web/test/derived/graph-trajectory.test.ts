import { beforeAll, describe, expect, it } from "vitest";
import { type SceneConfig } from "@/build/config/config";
import { setDetectionTolerance } from "@/build/config/config-edit-detection";
import { MapFileSource } from "@/build/config/files";
import { type TrajectoryEffects } from "@/build/derived/effects";
import { trajectoryNodes } from "@/build/derived/nodes";
import { type Graph } from "@/core/graph/port";
import { SignalsEngine } from "@/core/graph/signals-engine";
import { type NodeRef } from "@/core/graph/spec";
import { type Scene } from "@/core/model/scene";
import { initStructureReader } from "@/read/structure/fastatoms";
import { neighborSource } from "@/read/structure/neighbors";
import { ReferenceEngine } from "../support/reference-engine";
import { storyRead } from "../support/story-read";
import { extxyzFractional } from "../support/trajectory-text";

const CUBE = [
  [10.0, 0.0, 0.0],
  [0.0, 10.0, 0.0],
  [0.0, 0.0, 10.0],
];
const ALL = [true, true, true];
const FRAMES: [string, number[]][][] = [
  [
    ["Fe", [0.1, 0.5, 0.5]],
    ["O", [0.25, 0.5, 0.5]],
  ],
  [
    ["Fe", [0.1, 0.5, 0.5]],
    ["O", [0.27, 0.5, 0.5]],
  ],
];
const TEXT = FRAMES.map((atoms) => extxyzFractional(CUBE, ALL, atoms)).join("");
const IDS = { bonds: ["bond-1"], polyhedra: ["polyhedron-1"], clusters: [] };
const MORE_IDS = { bonds: ["bond-1", "bond-2"], polyhedra: ["polyhedron-1"], clusters: [] };

function configText(
  options: { radius?: number; max?: number; hysteresis?: number; imageCenters?: boolean; periodic?: boolean[] } = {},
): string {
  const bond = { a: "Fe", b: "O", min: 0.0, max: options.max ?? 2.0, radius: options.radius ?? 0.1, material: "bond" };
  const polyhedron = {
    center: "Fe",
    ligands: ["O"],
    min: 0.0,
    max: 2.0,
    material: "polyhedron",
    image_centers: options.imageCenters ?? false,
  };
  return JSON.stringify({
    cell: { periodic: options.periodic ?? ALL },
    bonds: [bond],
    polyhedra: [polyhedron],
    motion: { hysteresis: options.hysteresis ?? 0.05, debounce: 3 },
  });
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface Rig {
  graph: Graph;
  flush(): Promise<void>;
}

const engines: Record<string, () => Rig> = {
  signals: () => ({ graph: new SignalsEngine(), flush: tick }),
  reference: () => {
    const queue: (() => void)[] = [];
    return {
      graph: new ReferenceEngine((task) => queue.push(task)),
      flush: async () => {
        do {
          for (const task of queue.splice(0)) task();
          await tick();
        } while (queue.length > 0);
      },
    };
  },
};

// A config as the stories compile it: not kept centered (storyRead's frame 1 is uncentered too).
const uncentered = (config: SceneConfig): SceneConfig => ({
  ...config,
  motion: { ...config.motion, keep_centered: false },
});

function ready<T>(graph: Graph, ref: NodeRef<T>): T {
  const result = graph.read(ref);
  if (result.status !== "ready") throw new Error(`not ready: ${JSON.stringify(result).slice(0, 300)}`);
  return result.value;
}

beforeAll(async () => {
  await initStructureReader();
});

async function story(engine: string) {
  const { graph, flush } = engines[engine]();
  const first = await storyRead("traj.xyz", TEXT, "config.json", configText());
  const counts = { compiles: 0, files: 0 };
  const effects: TrajectoryEffects = {
    compileStructure: () => {
      counts.compiles += 1;
      return {} as Scene;
    },
    neighborSource,
    runFiles: () => {
      counts.files += 1;
      return { labels: {}, vectors: undefined };
    },
  };
  const nodes = trajectoryNodes(effects, {
    structure: first.trajectory.structure,
    files: new MapFileSource({}),
    trajectory: true,
  });
  nodes.setConfig(graph, uncentered(first.config), IDS);
  ready(graph, nodes.firstFrame);
  ready(graph, nodes.runInputs);
  const edit = async (text: string, ids = IDS) => {
    const edited = await storyRead("traj.xyz", TEXT, "config.json", text);
    nodes.setConfig(graph, uncentered(edited.config), ids);
    await flush();
    return edited;
  };
  return { graph, flush, nodes, first, edit, counts };
}

describe.each(Object.keys(engines))("the trajectory nodes: %s engine", (engine) => {
  it("moves the run's inputs for a paint, a tuning and a topology edit, each with the config it made", async () => {
    const s = await story(engine);
    const inputs = [ready(s.graph, s.nodes.runInputs)];
    for (const text of [configText({ radius: 0.2 }), configText({ hysteresis: 0.1 }), configText({ max: 2.5 })]) {
      await s.edit(text);
      inputs.push(ready(s.graph, s.nodes.runInputs));
    }
    expect(new Set(inputs).size).toBe(4);
    expect(inputs.map((one) => one.config.bonds[0].radius)).toEqual([0.1, 0.2, 0.1, 0.1]);
    expect(inputs[2].config.motion.hysteresis).toBe(0.1);
    expect(inputs[3].config.bonds[0].max_distance).toBe(2.5);
    expect(s.counts.files).toBe(4);
  });

  it("moves the run's inputs for a change of the rule ids alone, with the same config", async () => {
    const s = await story(engine);
    const before = ready(s.graph, s.nodes.runInputs);
    s.nodes.setConfig(s.graph, uncentered(s.first.config), MORE_IDS);
    await s.flush();
    const after = ready(s.graph, s.nodes.runInputs);
    expect(after).not.toBe(before);
    expect(after.config).toBe(before.config);
    expect(after.ids).toEqual(MORE_IDS);
  });

  it("runs the frame 1 compile again for a topology or paint edit, not for a tuning edit", async () => {
    const s = await story(engine);
    const frame = ready(s.graph, s.nodes.firstFrame);
    const compiles = s.counts.compiles;
    await s.edit(configText({ hysteresis: 0.1 }));
    expect(s.counts.compiles).toBe(compiles);
    expect(ready(s.graph, s.nodes.firstFrame)).toBe(frame);
    await s.edit(configText({ hysteresis: 0.1, max: 2.5 }));
    ready(s.graph, s.nodes.firstFrame);
    expect(s.counts.compiles).toBe(compiles + 1);
  });

  it("changes the read's key for what the frames are read with only", async () => {
    const s = await story(engine);
    const key = ready(s.graph, s.nodes.readKey);
    for (const text of [
      configText({ radius: 0.2 }),
      configText({ hysteresis: 0.1 }),
      configText({ max: 2.5 }),
      configText({ imageCenters: true }),
    ]) {
      await s.edit(text);
      expect(ready(s.graph, s.nodes.readKey)).toEqual(key);
    }
    await s.edit(configText({ periodic: [true, true, false] }));
    expect(ready(s.graph, s.nodes.readKey)).not.toEqual(key);
  });

  it("a detection tolerance edit runs nothing and changes no result", async () => {
    const s = await story(engine);
    const frame = ready(s.graph, s.nodes.firstFrame);
    const inputs = ready(s.graph, s.nodes.runInputs);
    const { compiles, files } = s.counts;
    s.nodes.setConfig(s.graph, uncentered(setDetectionTolerance(s.first.config, 0.3)), IDS);
    await s.flush();
    expect(s.counts).toEqual({ compiles, files });
    expect(ready(s.graph, s.nodes.firstFrame)).toBe(frame);
    expect(ready(s.graph, s.nodes.runInputs)).toBe(inputs);
  });
});
