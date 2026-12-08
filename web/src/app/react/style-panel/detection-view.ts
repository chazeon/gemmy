// The structure and neighbor source that detection (Re-detect, the color scheme's shapes) reads: the model's, with each
// atom's label given by the config's labels.file and each label's element by its labels.elements, as the compile gives them. With no entry the model's own are used.

import { type StructureModel } from "@/app/tab/structure-model";
import { resolvedPeriodic, type SceneConfig } from "@/build/config/config";
import { withLabelElements } from "@/read/structure/label-elements";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import { labeledStructureOf } from "./panel-facts";

export interface DetectionView {
  structure: Structure;
  neighbors: NeighborSource;
}

export function detectionView(model: StructureModel, config: SceneConfig): DetectionView {
  const labeled = labeledStructureOf(model, config);
  if (labeled === model.structure && Object.keys(config.labels.elements).length === 0)
    return { structure: model.structure, neighbors: model.neighbors };
  const structure = withLabelElements(labeled, config.labels.elements);
  const periodic = resolvedPeriodic(config.cell, structure.pbc);
  return { structure, neighbors: model.compiler.neighborSource(structure, periodic) };
}
