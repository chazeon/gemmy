// The default shapes of a structure opened without a config, by the owner's rule: "rings for a molecule, polyhedra for a
// crystal". The kind is read from the file's periodicity (its pbc), so a crystal's polyhedra and a molecule's rings are the
// only detected shapes. Detection at load and the Detect button both go through here, so they follow the same rule.

import { type ClusterRule, type PolyhedronRule } from "@/build/config/config";
import { structureKindOf } from "@/build/schemes/structure-kind";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import { defaultRingRules } from "./default-rings";
import { defaultPolyhedronRules } from "./default-shapes";

// The detected shapes of one kind: the polyhedra of a crystal, or the rings of a molecule, and none of the other.
export interface DefaultShapes {
  polyhedra: PolyhedronRule[];
  rings: ClusterRule[];
}

// The default shapes of a structure (see structureKindOf).
export function defaultShapesOf(structure: Structure, source: NeighborSource): DefaultShapes {
  if (structureKindOf(structure) === "crystal") {
    return { polyhedra: defaultPolyhedronRules(structure, source), rings: [] };
  }
  return { polyhedra: [], rings: defaultRingRules(structure, source) };
}
