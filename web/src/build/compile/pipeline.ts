// The labels and displacement vectors a compile reads from the config's files: the label overrides (labels.file) and the
// vectors (displacements.data_file). The compile (engine/assemble-frame.ts) and the compiler bundle (build/compiler/entry.ts)
// read them here.

import { type SceneConfig } from "@/build/config/config";
import { type FileSource, requireFile } from "@/build/config/files";
import { type Structure } from "@/read/structure/structure";
import { DisplacementFileError, loadDisplacementFile, type VectorMap } from "./displacements";
import { labelerUnsupported, loadLabelFile } from "./labels";

// The structure with the labels its config's label file gives (labels.file): each atom named there takes the label as its
// style key, as the compile gives it to the atom's site. The style panel offers these labels, so a renamed atom has its own
// folder and pairs. A config with no label file gives the structure itself.
export function labeledStructure(structure: Structure, config: SceneConfig, files: FileSource): Structure {
  const labels = loadLabels(config, files);
  return {
    ...structure,
    atoms: structure.atoms.map((atom, index) =>
      Object.hasOwn(labels, index) ? { ...atom, styleKey: labels[index] } : atom,
    ),
  };
}

// The displacement vectors the config's data file names, or undefined when displacements are off.
export function loadVectors(config: SceneConfig, files: FileSource): VectorMap | undefined {
  if (!config.displacements.enabled) return undefined;
  const dataFile = config.displacements.data_file;
  if (!dataFile) throw new DisplacementFileError("displacements are enabled but displacements.data_file is not set");
  return loadDisplacementFile(dataFile, requireFile(files, dataFile, "displacement file"));
}

// Label overrides from the label file. A labeler is an error in the browser.
export function loadLabels(config: SceneConfig, files: FileSource): Record<number, string> {
  const labels: Record<number, string> = {};
  if (config.labels.file) {
    Object.assign(labels, loadLabelFile(config.labels.file, requireFile(files, config.labels.file, "label file")));
  }
  if (config.labels.labeler) labelerUnsupported(config.labels.labeler);
  return labels;
}
