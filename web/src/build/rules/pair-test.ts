// The pair test: whether a rule's distance window admits a pair of points (the seam of phase-4 contract §5.2). The rule
// book's bond, polyhedron-link and cluster-edge searches take one, so the run can substitute its own answer per frame.
// The static compile passes windowTest, which is today's window check.

import { type BondRule, type ClusterRule, type PolyhedronRule } from "@/build/config/config";
import { type Shift } from "./lattice";
import { type Site, withinWindow } from "./sites";

export type PairRule = BondRule | PolyhedronRule | ClusterRule;

// Whether the rule admits the pair a and b: the actual images, `shift` the edge's shift (the second image's shift minus the
// first's, the neighbor list's S), and `distance` the graph's distance for the edge.
export type PairTest = (rule: PairRule, a: Site, b: Site, shift: Shift, distance: number) => boolean;

// The window test: the distance lies within the rule's min_distance and max_distance, bounds included.
export const windowTest: PairTest = (rule, _a, _b, _shift, distance) =>
  withinWindow(rule.min_distance, rule.max_distance, distance);
