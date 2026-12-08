// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// Clusters (rings and molecules), by rule index.

import { type Color } from "@/core/model/ids";
import { type Edited } from "@/core/model/session";
import { type ClusterRule, type SceneConfig } from "./config";
import {
  addRule,
  changeRow,
  type DistanceWindow,
  type DraftRow,
  editDraft,
  editRule,
  removeRule,
} from "./config-edit-draft";

export function setClusterVisible(config: SceneConfig, index: number, visible: boolean): Edited<SceneConfig> {
  return editRule(config, { list: "clusters", index }, { visible });
}

// The rule's own color; null removes it, so the rule follows the scheme again.
export function setClusterColor(config: SceneConfig, index: number, color: Color | null): Edited<SceneConfig> {
  return editRule(config, { list: "clusters", index }, { color: color === null ? null : [...color] });
}

export function setClusterWindow(config: SceneConfig, index: number, window: DistanceWindow): Edited<SceneConfig> {
  return editRule(config, { list: "clusters", index }, { min: window.min, max: window.max });
}

// The member-count bounds of a cluster rule: minSize, and maxSize (null is no limit).
export interface SizeWindow {
  readonly minSize: number;
  readonly maxSize: number | null;
}

// The member counts, min_size then max_size. A max of null is no limit (a molecule's only); the schema refuses a smaller max
// than min, and a null max for a ring, with its own message.
export function setClusterSizes(config: SceneConfig, index: number, sizes: SizeWindow): Edited<SceneConfig> {
  return editRule(config, { list: "clusters", index }, { min_size: sizes.minSize, max_size: sizes.maxSize });
}

export function setClusterAtoms(config: SceneConfig, index: number, atoms: string[]): Edited<SceneConfig> {
  return editRule(config, { list: "clusters", index }, { atoms: [...atoms] });
}

// A new kind re-resolves the member counts: the kind's fields are dropped, so the schema fills the new kind's defaults. A
// molecule's max_size is null (no limit), and a ring's cannot be, so changing a molecule to a ring gives it 7. Keeping the
// old counts would apply a molecule's limits to a ring (or the reverse). A change to the kind a rule already has keeps
// its counts.
export function setClusterKind(config: SceneConfig, index: number, kind: ClusterRule["kind"]): SceneConfig {
  return editDraft(config, (draft) => ({
    ...draft,
    clusters: changeRow(draft.clusters, { list: "clusters", index }, (row) => withKind(row, kind)),
  }));
}

// The member counts are left to the schema, which fills the kind's defaults (CLUSTER_SIZES).
export interface ClusterRuleDraft {
  readonly kind: ClusterRule["kind"];
  readonly atoms: string[];
  readonly window: DistanceWindow;
  readonly match: ClusterRule["match"];
}

export function addClusterRule(config: SceneConfig, rule: ClusterRuleDraft): Edited<SceneConfig> {
  const { kind, atoms, window, match } = rule;
  return addRule(config, "clusters", { kind, atoms: [...atoms], match, min: window.min, max: window.max });
}

export function removeClusterRule(config: SceneConfig, index: number): Edited<SceneConfig> {
  return removeRule(config, { list: "clusters", index });
}

// The fields a kind's defaults fill in: the member counts, and flat (a ring's only; the schema refuses it on a molecule).
const KIND_FIELDS: readonly string[] = ["min_size", "max_size", "flat"];

// The rule with a new kind. Its kind fields are dropped when the kind changes, so the schema fills that kind's defaults.
function withKind(row: DraftRow, kind: ClusterRule["kind"]): DraftRow {
  if (row.kind === kind) return { ...row, kind };
  const kept = Object.fromEntries(Object.entries(row).filter(([key]) => !KIND_FIELDS.includes(key)));
  return { ...kept, kind };
}
