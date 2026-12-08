// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// Detection: its two settings (the config's [detection] table), and the Detect buttons, which replace a kind's list with
// what detection finds (at file open, build/detect/detected-lists.ts uses the same detection to fill the lists a config
// leaves out). A replaced list is plain rules from then on: nothing remembers they were detected.
import { type Edited, type RuleChange, type RuleKind } from "@/core/model/session";
import { type BondRule, type ClusterRule, type PolyhedronRule, type SceneConfig } from "./config";
import { type DraftRow, editDraft, editWithChanges } from "./config-edit-draft";
import { configToData } from "./config-export";

export function setDetectionTolerance(config: SceneConfig, tolerance: number): SceneConfig {
  return editDraft(config, (draft) => ({ ...draft, detection: { ...(draft.detection as DraftRow), tolerance } }));
}

export function setDetectionMetalPairs(config: SceneConfig, metalPairs: boolean): SceneConfig {
  return editDraft(config, (draft) => ({
    ...draft,
    detection: { ...(draft.detection as DraftRow), metal_pairs: metalPairs },
  }));
}

// The bonds list's geometry rules replaced by the detected rules; its style rules stay (detection writes no style).
export function replaceBondRules(config: SceneConfig, detected: BondRule[]): Edited<SceneConfig> {
  const written = configToData({ ...config, bonds: detected }).bonds as DraftRow[];
  return editWithChanges(config, (draft) => ({
    draft: { ...draft, bonds: written },
    changes: replaceWindowRules("bonds", config.bonds.length, detected.length),
  }));
}

// The polyhedra list's geometry rules replaced by the detected polyhedra (its style rules stay), and the rings by the detected rings: a
// molecule cluster of the clusters list stays, since detection finds no molecules.
export function replaceShapeRules(
  config: SceneConfig,
  polyhedra: PolyhedronRule[],
  rings: ClusterRule[],
): Edited<SceneConfig> {
  const molecules = config.clusters.filter((rule: ClusterRule) => rule.kind !== "ring");
  const written = configToData({ ...config, polyhedra, clusters: [...molecules, ...rings] });
  return editWithChanges(config, (draft) => ({
    draft: {
      ...draft,
      polyhedra: written.polyhedra as DraftRow[],
      clusters: written.clusters as DraftRow[],
    },
    changes: [
      ...replaceWindowRules("polyhedra", config.polyhedra.length, polyhedra.length),
      ...replaceRingRules(config.clusters, molecules.length, rings.length),
    ],
  }));
}

// The changes of replacing a list's geometry rules (its first `removed` rows, the window rules) with `added` rules. The style
// rules stay where they are.
function replaceWindowRules(list: RuleKind, removed: number, added: number): RuleChange[] {
  return [
    ...Array.from({ length: removed }, (): RuleChange => ({ kind: "remove", at: { list, index: 0 } })),
    ...Array.from({ length: added }, (_, index): RuleChange => ({ kind: "add", at: { list, index } })),
  ];
}

// The changes of replacing the rings of the clusters list, which keeps its molecules and writes them first. The rings are
// removed from the last one back, so each index still names its row; the new rings then follow the molecules.
function replaceRingRules(clusters: readonly ClusterRule[], molecules: number, added: number): RuleChange[] {
  const rings = clusters.flatMap((rule, index) => (rule.kind === "ring" ? [index] : []));
  return [
    ...rings.reverse().map((index): RuleChange => ({ kind: "remove", at: { list: "clusters", index } })),
    ...Array.from(
      { length: added },
      (_, k): RuleChange => ({ kind: "add", at: { list: "clusters", index: molecules + k } }),
    ),
  ];
}
