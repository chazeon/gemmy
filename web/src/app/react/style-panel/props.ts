// What every section of the style panel takes: the config it shows, the names and distances it offers, and the two
// callbacks an edit reports to. The panel keeps no state of its own (docs/archive/stage6-panel.md, section 3).

import { type PairDistances } from "@/app/react/style-panel/style-panel-model";
import { type SceneConfig } from "@/build/config/config";
import { type Edited } from "@/core/model/session";

export interface SectionProps {
  config: SceneConfig;
  // The axes the cell repeats along: the config's periodic, or the file's pbc when the config leaves it out (resolvedPeriodic).
  periodic: [boolean, boolean, boolean];
  // True when the structure's cell was made up around its atoms (the file has none): the Cell section says so.
  madeUp: boolean;
  // What the config's whole_molecules and keep_centered come to for this structure: the config's choice, or the structure
  // kind's default when it leaves the choice out (structure-kind.ts).
  whole: boolean;
  centered: boolean;
  // presentNames(structure): the labels and elements a rule can name.
  names: string[];
  // pairDistances(...): the sorted distances of each element pair, keyed by elementPairKey (A <= B).
  distances: PairDistances;
  // True when the distances are sampled: the structure is too dense to read them all (app/tab/structure-load.ts partial).
  partial: boolean;
  onChange(next: Edited<SceneConfig>): void;
  onError(message: string): void;
}
