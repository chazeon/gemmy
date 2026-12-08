import { type AtomsTab } from "@/app/react/style-panel/atoms-tab";
import { type StylePick } from "@/app/tab/style-pick";
import { type SceneConfig } from "@/build/config/config";
import { clusterFoldKey, polyhedronFoldKey } from "./shape-titles";

// The key of a bond rule's folder: its index in the config, so rules of one pair never share a fold or a reveal.
export function bondFoldKey(index: number): string {
  return `bond:${index}`;
}

// `tab` is the tab of the section's Elements and Labels pair that holds the folder: a label's folder and the label rules are on
// the Labels tab, the element rules on the Elements tab. A section with no tabs has the folder in its one list.
export interface StyleTarget {
  section: "atoms" | "bonds" | "shapes";
  key: string;
  tab: AtomsTab;
}

export function styleTargetOf(selection: StylePick, config: SceneConfig): StyleTarget | null {
  if (selection.kind === "atom") return { section: "atoms", key: `labels:${selection.label}`, tab: "labels" };
  const { rule } = selection;
  if (rule === null) return null;
  if (selection.kind === "bond") return { section: "bonds", key: bondFoldKey(rule), tab: config.bonds[rule].match };
  if (selection.kind === "cluster")
    return { section: "shapes", key: clusterFoldKey(rule), tab: config.clusters[rule].match };
  return { section: "shapes", key: polyhedronFoldKey(rule), tab: config.polyhedra[rule].match };
}
