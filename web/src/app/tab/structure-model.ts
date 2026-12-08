// A structure tab's model: what the page keeps of a structure it has read, so that its config can change and the scene is
// compiled again from it. The compile runs in the compiler (compile.js); this module only holds the pieces and
// the signal that says which model the stage shows. `activeModel` is set when a tab is shown (app/tab/tab-runtime.ts).
import { type Signal, signal } from "@preact/signals-core";
import { type SceneConfig } from "@/build/config/config";
import { type FileSource } from "@/build/config/files";
import { type Scene } from "@/core/model/scene";
import { type TypeMap } from "@/core/model/trajectory";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import { type Compiler } from "@/view/scene/compiler";

export interface StructureModel {
  fileName: string;
  structure: Structure;
  neighbors: NeighborSource;
  files: FileSource;
  config: Signal<SceneConfig>;
  // The LAMMPS type map the structure was read with, when it had one.
  types: TypeMap | undefined;
  compiler: Compiler;
  // True when the file is a trajectory, whose frame 1 this model compiles as its head: the run replaces the head once it is read.
  trajectory: boolean;
  // The model's last good compile: the structure's document at N = 1. A recompile that worked replaces it
  // (app/tab/trajectory-effects.ts), and the tab's graph starts from it.
  compiled: Scene;
}

// The parts of a model before its first compile: the compile reads these, and the model is made with its result.
export type ModelParts = Omit<StructureModel, "compiled">;

// The model the stage shows (null for a scene, the start screen, or a tab not yet loaded).
export const activeModel = signal<StructureModel | null>(null);

// True while a changed config is waiting to reach the graph or its compile runs: the panel and the stage show it as busy. A
// large cell can make the compile take a while, so this is the signal that says the page has not frozen.
export const compiling = signal(false);

// The document of the model for its config: the structure compiled at N = 1 (build/compiler/entry.ts). `neighbors` and `config`
// default to the model's; a recompile passes the new ones, which it publishes with the model only once the compile has worked.
export function compileModel(
  model: ModelParts,
  warnings?: string[],
  neighbors: NeighborSource = model.neighbors,
  config: SceneConfig = model.config.peek(),
): Scene {
  const { structure, files } = model;
  return model.compiler.compileStructure({ structure, source: neighbors, config, files, warnings });
}
