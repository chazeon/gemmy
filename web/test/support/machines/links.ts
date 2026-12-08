// The link machines of the polyhedra (phase-4 contract §5): one machine per (center image, ligand image, polyhedron rule),
// on the rule's ligand window. A directed rule (its center takes the ligand) and the reciprocal rule of the other atom
// (its center is the ligand, and it takes the center) are separate links even on one atom pair: they differ in their
// center, their ligand or their rule. Each link is keyed by its direction, never canonicalized: the machine key is
// "<center>|<ligand>|<S>#<rule>" (directedKey, then the rule), and the distance is the pair's, read in either direction.

import { type AtomImage, type Run } from "@/build/engine/types";

// The runs of one link. Only a link with at least one run has an entry.
export interface LinkRuns {
  key: string;
  center: AtomImage;
  ligand: AtomImage;
  rule: number;
  runs: Run[];
}
