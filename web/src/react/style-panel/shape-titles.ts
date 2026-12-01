// The shapes' names as the panel writes them: folder titles, the names a text control holds, and the cluster kinds.
import type { ClusterRule, PolyhedronRule } from "../../compile/config";
import { ConfigError } from "../../compile/config-errors";
import type { Choice } from "./pane-model";

export const NAMES_SEPARATOR = ", ";

export const CLUSTER_KINDS: Choice<ClusterRule["kind"]>[] = [
  { text: "Molecule", value: "molecule" },
  { text: "Ring", value: "ring" },
];

// The folder title of a polyhedron rule: its center and ligands ("Fe (O)"), as the style target finds it (style-target.ts).
export function polyhedronFolderTitle(rule: PolyhedronRule): string {
  return polyhedronTitle(rule.center, rule.ligands);
}

export function polyhedronTitle(center: string, ligands: readonly string[]): string {
  return `${center} (${ligands.join(NAMES_SEPARATOR)})`;
}

// The folder title of a cluster rule: its atoms and member counts, as a ring's name reads ("C, N 6-ring", "C, N 5–6-ring"). A
// molecule's title takes the same pattern with its kind word, and "4+" for a molecule with no upper limit ("C, H 4+-molecule").
export function shapeTitle(rule: Pick<ClusterRule, "atoms" | "kind" | "min_size" | "max_size">): string {
  return `${rule.atoms.join(NAMES_SEPARATOR)} ${sizesText(rule.min_size, rule.max_size)}-${rule.kind}`;
}

function sizesText(low: number, high: number | null): string {
  if (high === null) return `${low}+`;
  return low === high ? `${low}` : `${low}–${high}`;
}

// The names a text control holds ("O, F"), each one an atom of the structure. An unknown name is refused, so the edit
// reports it instead of making a rule that matches nothing.
export function namesFromText(text: string, names: readonly string[]): string[] {
  const picked = text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const unknown = picked.find((name) => !names.includes(name));
  if (unknown !== undefined) throw new ConfigError(`"${unknown}" is not an atom of this structure.`);
  return picked;
}

// The keys of the shape folders: the rule's index in its list, so two rules with one title never share a fold or a reveal.
export function polyhedronFoldKey(index: number): string {
  return `polyhedron:${index}`;
}

export function clusterFoldKey(index: number): string {
  return `cluster:${index}`;
}
