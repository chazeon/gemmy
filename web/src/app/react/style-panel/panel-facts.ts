// What the style panel offers a model: the names a rule can use, and the distances of each element pair, read from the unit
// cell with the periodic flags the config resolves to (resolvedPeriodic). Kept per model and per flags, so a Periodic edit
// reads the distances again and an edit of anything else reads nothing.

import { type StructureModel } from "@/app/tab/structure-model";
import { resolvedPeriodic, type SceneConfig } from "@/build/config/config";
import { pairDistances, presentNames } from "@/build/detect/pair-distances";
import { type Structure } from "@/read/structure/structure";
import { type PairDistances } from "./style-panel-model";

// The pair distances the panel reads reach this far (Å): past the longest distance a bond or polyhedron window offers.
export const PANEL_DISTANCE_CUTOFF = 4;

export interface PanelFacts {
  names: string[];
  distances: PairDistances;
  // True when the pair-distance read used a shorter cutoff or hit the pair budget (build/detect/pair-distances.ts).
  partial: boolean;
}

// The model's structure with the labels the compile gives its atoms: the file's, renamed by the config's labels.file. The panel
// offers these labels (the folders of Atoms, the names and pairs of the rules), not the file's own. Kept per model and per
// label file.
const labeledOf = new WeakMap<StructureModel, { file: string; structure: Structure }>();

export function labeledStructureOf(model: StructureModel, config: SceneConfig): Structure {
  const file = config.labels.file ?? "";
  if (file === "") return model.structure;
  const known = labeledOf.get(model);
  if (known !== undefined && known.file === file) return known.structure;
  const structure = model.compiler.labeledStructure(model.structure, config, model.files);
  labeledOf.set(model, { file, structure });
  return structure;
}

// The facts a model's panel was read with, by the periodic flags and label file they were read for.
const factsOf = new WeakMap<StructureModel, { flags: string; facts: PanelFacts }>();

// What the panel offers a model: one neighbor query over the unit cell, read again only when the resolved flags change.
export function panelFacts(model: StructureModel): PanelFacts {
  const config = model.config.peek();
  const flags = resolvedPeriodic(config.cell, model.structure.pbc);
  const key = `${flags.join(",")}|${config.labels.file ?? ""}`;
  const known = factsOf.get(model);
  if (known !== undefined && known.flags === key) return known.facts;
  const structure = labeledStructureOf(model, config);
  const unitCell = model.compiler.neighborSource(structure, flags);
  const read = pairDistances(unitCell, PANEL_DISTANCE_CUTOFF);
  const facts = { names: presentNames(structure), distances: read.distances, partial: read.partial };
  factsOf.set(model, { flags: key, facts });
  return facts;
}
