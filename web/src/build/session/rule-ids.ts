// The session rule ids of a tab (phase 4 contract R19.1, R20.2, R32). A rule's id is minted when the rule is made, and stays with
// the rule through the edits that keep it: an edit's RuleChange (config-edit-draft.ts) says which slot a rule was added to,
// removed from, or moved between, and the lists follow it. The geometry lists (RuleIds) are the document's rules lists, in
// config order; the style lists (StyleIds) hold the rules with no window. An id reads as its kind and a number ("bond-3"), so
// it has no "|". The ids live in the history beside each revision's config, never in the config file.
import { type RuleChange, type RuleIds, type RuleKind, type RuleSlotList, type StyleIds } from "@/core/model/session";

// Both sets of a revision's ids.
export interface IdSets {
  readonly ids: RuleIds;
  readonly styleIds: StyleIds;
}

const NAMES: Record<RuleSlotList, string> = {
  bonds: "bond",
  bondStyles: "bond",
  polyhedra: "polyhedron",
  polyhedronStyles: "polyhedron",
  clusters: "cluster",
};

export const NO_IDS: IdSets = {
  ids: { bonds: [], polyhedra: [], clusters: [] },
  styleIds: { bondStyles: [], polyhedronStyles: [] },
};

// The id sets after `changes`, with the number the next id takes. An added rule takes the next number; a removed rule's id goes;
// a moved rule keeps its id in its new slot.
export function applyRuleChanges(
  sets: IdSets,
  changes: readonly RuleChange[],
  nextId: number,
): IdSets & { nextId: number } {
  const lists: Record<RuleSlotList, string[]> = {
    bonds: [...sets.ids.bonds],
    polyhedra: [...sets.ids.polyhedra],
    clusters: [...sets.ids.clusters],
    bondStyles: [...sets.styleIds.bondStyles],
    polyhedronStyles: [...sets.styleIds.polyhedronStyles],
  };
  let next = nextId;
  for (const change of changes) {
    if (change.kind === "add") {
      lists[change.at.list].splice(change.at.index, 0, `${NAMES[change.at.list]}-${next}`);
      next += 1;
    } else if (change.kind === "remove") {
      lists[change.at.list].splice(change.at.index, 1);
    } else {
      const [id] = lists[change.from.list].splice(change.from.index, 1);
      lists[change.to.list].splice(change.to.index, 0, id!);
    }
  }
  return {
    ids: { bonds: lists.bonds, polyhedra: lists.polyhedra, clusters: lists.clusters },
    styleIds: { bondStyles: lists.bondStyles, polyhedronStyles: lists.polyhedronStyles },
    nextId: next,
  };
}

// The config index of a session rule in the document's rules list of one revision, or null when the revision has no rule of that
// id (the rule was deleted, so the id names no row there). The index is the geometry list's index: config.bonds, config.polyhedra
// or config.clusters, the index the document's `rules` lists and the v5 pick use.
export function ruleIndexOf(ids: RuleIds, kind: RuleKind, id: string): number | null {
  const index = ids[kind].indexOf(id);
  return index < 0 ? null : index;
}
