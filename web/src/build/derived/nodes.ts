// Derive the static frame and the inputs a trajectory reads from the tab's config and source.
import { type VectorMap } from "@/build/compile/displacements";
import { type LabelMap } from "@/build/compile/labels";
import { parseSceneConfig, type ResolvedConfig, type SceneConfig, withPbc } from "@/build/config/config";
import { DEFAULTS } from "@/build/config/config-resolve";
import { type Graph } from "@/core/graph/port";
import { held, input, node } from "@/core/graph/spec";
import { type Scene } from "@/core/model/scene";
import { type RuleIds } from "@/core/model/session";
import { type StructureInput, type TrajectoryEffects } from "./effects";

// A big value as a key part: a function is compared by identity, and the same value always gets the same function (a key made
// twice from the same parents must be equal). Docs/design/graph.md rule 1 asks for revisions here; the core has none for nodes.
const thunks = new WeakMap<object, () => unknown>();
function by<T extends object>(value: T): () => T {
  let thunk = thunks.get(value);
  if (thunk === undefined) {
    thunk = () => value;
    thunks.set(value, thunk);
  }
  return thunk as () => T;
}
const sameObject = <T>(a: T, b: T) => a === b;

// The frame 1 compile with the warnings it raised (the message line tells them).
export interface Framed {
  readonly scene: Scene;
  readonly warnings: readonly string[];
}

// What the run reads of a tab: its resolved config, the label and displacement files the config names, and the ids its rules have
// in the tab's config history (R32). The ids are not part of the run's compile: they come back on the publication, so that the
// rule indices of a sample map to the rules of the revision that made it (R38.3).
export interface RunInputs {
  readonly config: SceneConfig;
  readonly labels: LabelMap;
  readonly vectors: VectorMap | undefined;
  readonly ids: RuleIds;
}

const NO_IDS: RuleIds = { bonds: [], polyhedra: [], clusters: [] };

export function staticConfig(config: SceneConfig): SceneConfig {
  return { ...config, motion: { ...DEFAULTS.motion, keep_centered: config.motion.keep_centered } };
}

export function trajectoryNodes(effects: TrajectoryEffects, initial: StructureInput) {
  const authored = input<SceneConfig>("authored", parseSceneConfig({}));
  const structure = input<StructureInput>("structure", initial, sameObject);
  const ids = input<RuleIds>("ids", NO_IDS);
  const config = node({
    name: "config",
    parents: [authored, structure] as const,
    key: ([c, s]) => ({ config: c, structure: by(s) }),
    run: ({ config, structure }): ResolvedConfig => withPbc(config, structure().structure),
  });
  const neighbors = node({
    name: "neighbors",
    parents: [structure, config] as const,
    key: ([s, c]) => ({ structure: by(s), periodic: c.cell.periodic }),
    run: ({ structure: s, periodic }) => effects.neighborSource(s().structure, periodic),
    equal: sameObject,
  });

  // The static frame uses placement choices without trajectory holds.
  const firstFrame = node({
    name: "firstFrame",
    parents: [structure, neighbors, config] as const,
    key: ([s, nb, c]) => ({ structure: by(s), neighbors: by(nb), config: staticConfig(c) }),
    run: ({ structure: s, neighbors: nb, config: c }): Framed => {
      const { structure: atoms, files } = s();
      const warnings: string[] = [];
      const scene = effects.compileStructure({
        structure: atoms,
        source: nb(),
        config: c as SceneConfig,
        files,
        warnings,
      });
      return { scene, warnings };
    },
    equal: sameObject,
  });

  // Only normalization choices force a new read of the file.
  const readKey = node({
    name: "readKey",
    parents: [config] as const,
    key: ([c]) => ({ periodic: c.cell.periodic, convention: c.input.convention }),
    run: (key) => key,
  });

  // The motion worker sequences edits itself. The graph hands it inputs, not frame results.
  const runInputs = node({
    name: "runInputs",
    parents: [config, ids, structure] as const,
    key: ([c, i, s]) => ({ config: c, ids: i, structure: by(s) }),
    run: ({ config: c, ids: i, structure: s }): RunInputs => ({ config: c, ...effects.runFiles(c, s().files), ids: i }),
    equal: sameObject,
  });

  return {
    structure,
    ids,
    config,
    readKey,
    neighbors,
    firstFrame,
    runInputs,
    // Repaint the opening frame with the inputs of its own geometry revision.
    compileOpening(graph: Graph, config: SceneConfig): Scene {
      const { structure: atoms, files } = held(graph.read(structure))!;
      const source = held(graph.read(neighbors))!;
      return effects.compileStructure({ structure: atoms, source, config: staticConfig(config), files, warnings: [] });
    },
    // Detection settings control the Detect action, not any compile node.
    setConfig(graph: Graph, { detection: _, ...edited }: SceneConfig, ruleIds: RuleIds): void {
      graph.batch(() => {
        graph.set(authored, edited as SceneConfig);
        graph.set(ids, ruleIds);
      });
    },
  };
}

// A tab's graph: the engine that runs the nodes, and the nodes (the page reads and sets them through the port).
export type TrajectoryNodes = ReturnType<typeof trajectoryNodes>;
export interface TabGraph {
  readonly engine: Graph;
  readonly nodes: TrajectoryNodes;
}
