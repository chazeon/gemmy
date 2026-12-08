// The model of a story's trajectory tab, as the page builds it for a file with the real compiler (test/tab/trajectory-tabs.test.ts,
// test/shell/tab-close.test.ts). The run's own routing is tested with a run driver in test/tab/trajectory-load.test.ts. Test-only.

import { signal } from "@preact/signals-core";
import { type SceneConfig } from "@/build/config/config";
import { MapFileSource } from "@/build/config/files";
import { type StructureModel } from "../../src/app/tab/structure-model";
import { loadLabels, loadVectors } from "../../src/build/compile/pipeline";
import { compileStructureFrame } from "../../src/build/engine/assemble-frame";
import { neighborSource } from "../../src/read/structure/neighbors";
import { loadSceneConfig } from "./compile-fixture";
import { type storyRead } from "./story-read";

export type Compiled = Awaited<ReturnType<typeof storyRead>>;

// A story's config as the page holds it: not kept centered (storyRead's frame 1 is uncentered too).
function configOf(text: string): SceneConfig {
  const config = loadSceneConfig("config.json", text);
  return { ...config, motion: { ...config.motion, keep_centered: false } };
}

// The model the page builds for the story's file, with the real compiler.
export function modelOf(first: Compiled, configText: string): StructureModel {
  const { structure } = first.trajectory;
  const files = new MapFileSource({});
  const config = configOf(configText);
  const source = neighborSource(structure, first.config.cell.periodic);
  const inputs = { vectors: loadVectors(config, files), labels: loadLabels(config, files) };
  return {
    fileName: "traj.xyz",
    structure,
    neighbors: source,
    files,
    config: signal(config),
    types: undefined,
    compiler: {
      compileStructure: (parts) =>
        compileStructureFrame(parts.structure, parts.source, parts.config, inputs, parts.warnings),
      runFiles: (named, from) => ({ labels: loadLabels(named, from), vectors: loadVectors(named, from) }),
      neighborSource,
    },
    trajectory: true,
    compiled: compileStructureFrame(structure, source, config, inputs),
  } as unknown as StructureModel;
}
