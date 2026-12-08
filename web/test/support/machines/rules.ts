// The machines of the pair rules (phase-4 contract §5): bond rules, and cluster and ring rules, each on its own window.
// Every (pair, rule) has its own machine, so a pair two rules hold is a link of each. A rule's min_distance and max_distance
// are its min and max here.

import { type Run } from "@/build/engine/types";
import { type PairKey } from "./distances";

export interface RuleWindow {
  // The rule's index in its config list (bonds, polyhedra, clusters): the id its runs carry.
  rule: number;
  min: number;
  max: number;
}

// The runs of one (pair, rule). Only a pair and rule with at least one run has an entry.
export interface PairRuns {
  pair: PairKey;
  rule: number;
  runs: Run[];
}
