// Detection pushes its rules into a config's empty lists: the bonds from the covalent radii, the polyhedra of a crystal and
// the rings of a molecule (default-kind.ts). The detected rules are ordinary rules of the config from then on. The page does
// this once, as a file opens (build/compiler/entry.ts), for each list the config leaves out; the Detect buttons replace a list
// later (config-edit-detection.ts).

import { type DetectedList, type SceneConfig } from "@/build/config/config";
import { type DetectionOptions } from "@/read/structure/bond-windows";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import { defaultShapesOf } from "./default-kind";
import { defaultBondRules } from "./default-rules";

// The detection settings a config holds: its [detection] table.
export function detectionOptionsOf(config: SceneConfig): DetectionOptions {
  return { tolerance: config.detection.tolerance, metalPairs: config.detection.metal_pairs };
}

// The config with each of `lists` filled by what detection finds in the structure (`source` is its unit cell's neighbors). A
// list not named is left as it is.
export function withDetectedLists(
  config: SceneConfig,
  structure: Structure,
  source: NeighborSource,
  lists: readonly DetectedList[],
): SceneConfig {
  const shapes = lists.includes("polyhedra") || lists.includes("clusters") ? defaultShapesOf(structure, source) : null;
  return {
    ...config,
    ...(lists.includes("bonds") ? { bonds: defaultBondRules(structure, source, detectionOptionsOf(config)) } : {}),
    ...(shapes !== null && lists.includes("polyhedra") ? { polyhedra: shapes.polyhedra } : {}),
    ...(shapes !== null && lists.includes("clusters") ? { clusters: shapes.rings } : {}),
  };
}
