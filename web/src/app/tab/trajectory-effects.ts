// What a tab's graph takes from the page (build/derived/effects.ts): the compiler. A compile or a neighbor source the tab already
// holds (the ones its scene was compiled from, which the tab's last compile or the structure's first compile made) is handed back
// as it is: the graph asks for the same compile once, at its first read.
import { type SceneConfig, withPbc } from "@/build/config/config";
import { type TrajectoryEffects } from "@/build/derived/effects";
import { staticConfig } from "@/build/derived/nodes";
import { sameValue } from "@/core/lib/same-value";
import { type Bool3 } from "@/core/model/ids";
import { type StructureModel } from "./structure-model";

// The tab's effects for its model. `compiled` is the config the model's scene was last compiled from.
export function pageEffects(model: StructureModel, compiled: SceneConfig): TrajectoryEffects {
  const { detection: _, ...config } = compiled;
  const resolved = withPbc(config as SceneConfig, model.structure);
  let shape = staticConfig(resolved);
  let periodic: Bool3 = resolved.cell.periodic;
  return {
    neighborSource(structure, wanted) {
      if (sameValue(wanted, periodic)) return model.neighbors;
      periodic = wanted;
      model.neighbors = model.compiler.neighborSource(structure, wanted);
      return model.neighbors;
    },
    compileStructure(parts) {
      if (parts.source === model.neighbors && sameValue(parts.config, shape)) return model.compiled;
      const scene = model.compiler.compileStructure(parts);
      shape = parts.config;
      model.compiled = scene;
      return scene;
    },
    runFiles: (config, files) => model.compiler.runFiles(config, files),
  };
}
