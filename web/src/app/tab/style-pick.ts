// What the pick is styled by: the dock's reveal reads it (app/react/style-panel/style-target.ts). A rule is found by its session id,
// which the live selection carries (build/selection/live.ts), in the ids of the revision the panel shows now (phase-4 contract
// R19.1, R32): the drawn frame may be of an older revision, and an earlier rule may have been deleted since, so the id is looked up
// where the rows are. A scene opened as a file has no session behind it, so a pick of it finds no row.

import { committedDocument } from "@/app/stage/committed";
import { selection, selectionFound } from "@/app/stage/picking";
import { shownRuleIds } from "@/app/tab/tab-runtime";
import { ruleOf } from "@/build/selection/locate";
import { ruleIndexOf } from "@/build/session/rule-ids";

// What the pick is styled by, for the dock's reveal (app/react/style-panel/style-target.ts): an atom's label, or the index in the
// shown config of the rule that drew a bond, polyhedron or cluster (null when the shown revision has no such rule).
export type StylePick =
  | { kind: "atom"; label: string }
  | { kind: "bond" | "polyhedron" | "cluster"; rule: number | null };

const RULE_KIND = { bonds: "bond", polyhedra: "polyhedron", clusters: "cluster" } as const;

export function pickedStyle(): StylePick | null {
  const picked = selection.peek();
  if (picked === null) return null;
  if (picked.collection === "atoms") {
    const found = selectionFound();
    const sampled = committedDocument();
    if (found === null || sampled === null) return null;
    const { points, atoms } = sampled.document;
    const point = points.find(
      (candidate) => candidate.key === atoms.find((atom) => atom.key === found.instance)!.point,
    )!;
    return { kind: "atom", label: point.label ?? point.element };
  }
  const ids = shownRuleIds();
  const id = ruleOf(picked.collection, picked.entity);
  return { kind: RULE_KIND[picked.collection], rule: ids === null ? null : ruleIndexOf(ids, picked.collection, id) };
}
