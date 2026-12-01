// The style item a picked object uses: the section that styles it, and the folder's key (its title). An atom is styled by
// its label's folder in Atoms; a bond by the first rule of its label pair whose window covers its length; a polyhedron by
// the rule of its center's label. Pure: the dock reads the readout and the config and nothing else.
import type { BondRule, SceneConfig } from "../../compile/config";
import { pairOf } from "../../compile/config-edit-bonds";
import type { AtomsTab } from "../../ui/atoms-tab";
import type { Readout } from "../../ui/readout";
import { bondFoldKey } from "./bonds-nodes";
import { polyhedronFolderTitle } from "./shape-titles";

// `tab` is the tab of the section's Elements and Labels pair that holds the folder: a label's folder and the label rules are on
// the Labels tab, the element rules on the Elements tab. A section with no tabs has the folder in its one list.
export interface StyleTarget {
  section: "atoms" | "bonds" | "shapes";
  key: string;
  tab: AtomsTab;
}

export function styleTargetOf(selection: Readout, config: SceneConfig): StyleTarget | null {
  switch (selection.kind) {
    case "atom":
      return { section: "atoms", key: selection.label, tab: "labels" };
    case "bond":
      return bondTarget(selection, config);
    case "polyhedron":
      return polyhedronTarget(selection, config);
    case "none":
      return null;
  }
}

function bondTarget(selection: Extract<Readout, { kind: "bond" }>, config: SceneConfig): StyleTarget | null {
  const [first, second] = selection.ends;
  const length = Number(selection.length);
  const labels = pairOf({ a: first.label, b: second.label });
  const elements = pairOf({ a: first.element, b: second.element });
  // A label rule that names the pair is its own; otherwise an element rule that names its elements.
  const rule =
    config.bonds.find(
      (candidate) => candidate.match === "labels" && pairOf(candidate) === labels && coversLength(candidate, length),
    ) ??
    config.bonds.find(
      (candidate) =>
        candidate.match === "elements" && pairOf(candidate) === elements && coversLength(candidate, length),
    );
  return rule === undefined
    ? null
    : { section: "bonds", key: bondFoldKey(config.bonds.indexOf(rule)), tab: rule.match };
}

// A rule covers a length when the length lies in its window.
function coversLength(rule: Pick<BondRule, "min_distance" | "max_distance">, length: number): boolean {
  return rule.min_distance <= length && length <= rule.max_distance;
}

function polyhedronTarget(
  selection: Extract<Readout, { kind: "polyhedron" }>,
  config: SceneConfig,
): StyleTarget | null {
  const center = centerLabelOf(selection);
  const rule =
    config.polyhedra.find((candidate) => candidate.match === "labels" && candidate.center === center) ??
    config.polyhedra.find(
      (candidate) => candidate.match === "elements" && candidate.center === selection.centerElement,
    );
  if (rule === undefined) return null;
  return { section: "shapes", key: polyhedronFolderTitle(rule), tab: rule.match };
}

// The label of a polyhedron's center. The readout writes the center as "Si at (0.1, 0.2, 0.3)" (ui/readout.ts,
// centerText), so the label is the text before " at (". A computed center reads "centroid", which names no label and finds no rule.
function centerLabelOf(selection: Extract<Readout, { kind: "polyhedron" }>): string {
  return selection.center.split(" at (")[0];
}
