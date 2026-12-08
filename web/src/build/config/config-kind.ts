// What a compile config says about a structure's kind (structure-kind.ts has the kind itself): whether molecules are kept whole
// and a trajectory kept centered, and the element table of its scheme. Apart from structure-kind.ts, which config.ts reads.

import { type ElementEntry, elementTableOf } from "@/build/schemes/color-schemes";
import { schemeOf, structureKindOf } from "@/build/schemes/structure-kind";
import { type Structure } from "@/read/structure/structure";
import { type SceneConfig } from "./config";

// Whether a config keeps molecules whole for a structure: cells.whole_molecules when the config sets it, else on for a molecule
// and off for a crystal (Python: resolved_whole_molecules).
export function wholeMoleculesOf(config: SceneConfig, structure: Structure): boolean {
  return config.cell.whole_molecules ?? structureKindOf(structure) === "molecule";
}

// Whether a config keeps a trajectory's main molecule centered: motion.keep_centered when the config sets it, else on for a
// molecule and off for a crystal.
export function keepCenteredOf(config: SceneConfig, structure: Structure): boolean {
  return config.motion.keep_centered ?? structureKindOf(structure) === "molecule";
}

// The table of the scheme a config gives a structure: what the resolver (style-resolve.ts styleOf) reads under the config's styles.
export function schemeTableOf(structure: Structure, config: SceneConfig): Readonly<Record<string, ElementEntry>> {
  return elementTableOf(schemeOf(config.scheme.atoms, structure));
}
