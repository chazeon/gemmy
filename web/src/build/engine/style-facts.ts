// The style facts of a run's records (phase-4 contract §5.1, R27.3, R28.2, R29.3, R30.1): what the style resolver reads of a
// record before it resolves, kept beside the record so a paint edit re-resolves without a search, a machine or a topology
// pass. A fact is the base rule's index in its config list (before the style cascade), the element and label of each
// participant, and the highlight's ghost state. The fallback element is the one the resolver's fallback color reads on the
// frame, from the lookup over that frame's present atoms (a label's element, frame-local, R29.3): a hull's from its center's
// label and a cluster's from its rule's first atom name (R30.1), which need not be a member. Cascade visibility and coverage are
// not facts: they decide whether a record exists, so they stay in the assembly (§5.1) and a paint edit never changes them.

import { type Named } from "@/build/rules/sites";
import { type Scene } from "@/core/model/scene";

// The two names a style rule matches an atom by.
export type End = Named;

export interface AtomFacts {
  end: End;
}

// A bond's two ends in the record's canonical order (materials[0] belongs to points[0]).
export interface BondFacts {
  rule: number;
  ends: [End, End];
}

export interface HullFacts {
  rule: number;
  center: End;
  ligands: End[];
  fallback: string;
  ghost: boolean;
}

// A cluster's or ring's members in the record's canonical order.
export interface ClusterFacts {
  rule: number;
  members: End[];
  fallback: string;
  ghost: boolean;
}

export interface ArrowFacts {
  end: End;
}

// The facts of one frame's records, by record key.
export interface FrameStyleFacts {
  atoms: Map<string, AtomFacts>;
  bonds: Map<string, BondFacts>;
  polyhedra: Map<string, HullFacts>;
  clusters: Map<string, ClusterFacts>;
  arrows: Map<string, ArrowFacts>;
}

// A frame's document with the facts its records were resolved from.
export interface FrameDraft {
  doc: Scene;
  facts: FrameStyleFacts;
}

// The ends are shared: every record that names an element and a label holds the one object, so a run's facts cost a pointer each.
const ENDS = new Map<string, Map<string, End>>();

export function endOf(site: Named): End {
  let labels = ENDS.get(site.element);
  if (labels === undefined) {
    labels = new Map();
    ENDS.set(site.element, labels);
  }
  let end = labels.get(site.label);
  if (end === undefined) {
    end = { element: site.element, label: site.label };
    labels.set(site.label, end);
  }
  return end;
}
