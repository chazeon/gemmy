// What the trajectory nodes take from outside (docs/design/graph.md, rule 3): the structure compiler comes in through this object,
// never by import, so a test (or a remote engine) gives its own. The motion worker is not here: the run is the page's session
// and the worker's driver (app/tab/trajectory-load.ts, build/motion/run-driver.ts), and the graph only says what an edit gives it.

import { type VectorMap } from "@/build/compile/displacements";
import { type LabelMap } from "@/build/compile/labels";
import { type SceneConfig } from "@/build/config/config";
import { type FileSource } from "@/build/config/files";
import { type Bool3 } from "@/core/model/ids";
import { type Scene } from "@/core/model/scene";
import { type NeighborSource, type Structure } from "@/read/structure/structure";

// The structure a trajectory tab's nodes compile (what the page's StructureModel holds apart from its config).
export interface StructureInput {
  readonly structure: Structure;
  readonly files: FileSource;
  // True when the file is a trajectory: Keep centered moves frame 1 too, and the window's outside atoms are found.
  readonly trajectory: boolean;
}

// The label and displacement files a config names, read from the structure's sidecar files for the run.
export interface RunFiles {
  readonly labels: LabelMap;
  readonly vectors: VectorMap | undefined;
}

// What one structure compile takes (the compiler's compileStructure).
export interface StructureCompile {
  structure: Structure;
  source: NeighborSource;
  config: SceneConfig;
  files: FileSource;
  warnings: string[];
}

export interface TrajectoryEffects {
  // The structure's document (the head a trajectory shows before its run opens); the compiler's compileStructure.
  compileStructure(parts: StructureCompile): Scene;
  neighborSource(structure: Structure, periodic: Bool3): NeighborSource;
  // The label and displacement files `config` names (the compiler reads them: the page does not parse them).
  runFiles(config: SceneConfig, files: FileSource): RunFiles;
}
