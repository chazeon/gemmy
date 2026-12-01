// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// Polyhedra, by rule index, and the automatic polyhedra. The bonds and centers a polyhedron covers are here too, since they
// are keyed by the polyhedron's center.
import type { Color, PolyhedronRule, SceneConfig } from "./config";
import { type Draft, type Row, addRule, editDraft, editRule, removeRule } from "./config-edit-draft";
import {
  automaticRowsOf,
  keysOwnedAfter,
  placedRows,
  replaceOwnedRows,
  rowsByKey,
  withoutRows,
} from "./config-edit-ownership";

export function setPolyhedronVisible(config: SceneConfig, index: number, visible: boolean): SceneConfig {
  return editRule(config, "polyhedra", index, { visible });
}

// The rule's own color; null removes it, so the rule follows the scheme again.
export function setPolyhedronColor(config: SceneConfig, index: number, color: Color | null): SceneConfig {
  return editRule(config, "polyhedra", index, { color: color === null ? null : [...color] });
}

export function setPolyhedronCenter(config: SceneConfig, index: number, center: string): SceneConfig {
  return editRule(config, "polyhedra", index, { center });
}

export function setPolyhedronWindow(config: SceneConfig, index: number, min: number, max: number): SceneConfig {
  return editRule(config, "polyhedra", index, { min, max });
}

// Whether the polyhedron also builds around the boundary copies of its center (the cell faces then have no stray ligand).
export function setPolyhedronImageCenters(config: SceneConfig, index: number, imageCenters: boolean): SceneConfig {
  return editRule(config, "polyhedra", index, { image_centers: imageCenters });
}

// The ligand names: the schema sorts them, drops repeats, and refuses an empty set.
export function setPolyhedronLigands(config: SceneConfig, index: number, ligands: string[]): SceneConfig {
  return editRule(config, "polyhedra", index, { ligands: [...ligands] });
}

// A new polyhedron builds around the boundary copies of its center too (image_centers), so a center on a cell face keeps its
// whole polyhedron.
export function addPolyhedronRule(
  config: SceneConfig,
  center: string,
  ligands: string[],
  min: number,
  max: number,
  match: PolyhedronRule["match"],
): SceneConfig {
  return addRule(config, "polyhedra", newPolyhedronRow(center, ligands, min, max, match));
}

// Adds a polyhedron and hides the bond rules that join its center to one of its ligands: the polyhedron draws those bonds
// as its edges. The bond rules stay, hidden, so Show brings them back.
export function addPolyhedronReplacingBonds(
  config: SceneConfig,
  center: string,
  ligands: string[],
  min: number,
  max: number,
  match: PolyhedronRule["match"],
): SceneConfig {
  return editDraft(config, (draft) => {
    const polyhedron = newPolyhedronRow(center, ligands, min, max, match);
    return {
      ...draft,
      bonds: hideBondsCoveredBy(draft.bonds, [polyhedron]),
      polyhedra: [...draft.polyhedra, polyhedron],
    };
  });
}

// The config with the bonds its polyhedra cover hidden. The defaults of a structure use it (compiler/entry.ts). `emitted`
// are the centers whose polyhedra the compile draws: a center whose ligands are collinear draws none, so its bonds stay.
export function hideBondsCoveredByPolyhedra(config: SceneConfig, emitted: readonly string[]): SceneConfig {
  return editDraft(config, (draft) => ({
    ...draft,
    bonds: hideBondsCoveredBy(draft.bonds, drawnBy(draft.polyhedra, emitted)),
  }));
}

// The config with the center atoms of its emitted polyhedra hidden (see hideBondsCoveredByPolyhedra for `emitted`).
export function hideCentersOfPolyhedra(config: SceneConfig, emitted: readonly string[]): SceneConfig {
  return editDraft(config, (draft) => ({ ...draft, ...hideCenters(draft, drawnBy(draft.polyhedra, emitted)) }));
}

export function removePolyhedronRule(config: SceneConfig, index: number): SceneConfig {
  return removeRule(config, "polyhedra", index);
}

// The polyhedron rows whose center is one the compile draws a polyhedron for. `emitted` holds the labels and the elements of
// the drawn centers: a label rule's center is one of the labels, an element rule's one of the elements.
function drawnBy(polyhedra: Row[], emitted: readonly string[]): Row[] {
  return polyhedra.filter((polyhedron) => emitted.includes(centerOf(polyhedron)));
}

// ---- Automatic polyhedra: the rules detection owns, one per center label ----------------------------------------------
// Detection makes one polyhedron per center element, so the page keeps the centers it owns (ui/structure-model.ts), as the
// bonds keep their pairs. A center whose rule the user edits leaves the set, and the user's rule is then left alone.

// The center element of a polyhedron row (a config rule or a file row).
function centerOf(rule: Row | PolyhedronRule): string {
  return String(rule.center);
}

// The centers detection would place that no user polyhedron already holds.
export function detectedPolyhedraOwnership(
  config: SceneConfig,
  owned: readonly string[],
  detected: PolyhedronRule[],
): string[] {
  return keysOwnedAfter(config.polyhedra, centerOf, owned, detected.map(centerOf));
}

// Re-detection of the automatic polyhedra (see replaceOwnedRows): an owned center's polyhedron is replaced in place. The bonds
// the old polyhedra covered come back where no visible polyhedron still covers them, then the bonds and center atoms of each
// placed polyhedron that a compile draws are hidden, as addPolyhedronReplacingBonds hides them. `emitted` are those centers
// (detectShapes): a center whose ligands are collinear has a rule that draws nothing, so its atoms and bonds stay shown.
export function replaceAutomaticPolyhedra(
  config: SceneConfig,
  owned: readonly string[],
  detected: PolyhedronRule[],
  emitted: readonly string[],
): SceneConfig {
  const rows = rowsByKey(detected, centerOf, polyhedronFileRow);
  return editDraft(config, (draft) => {
    const released = automaticRowsOf(draft.polyhedra, centerOf, owned);
    const polyhedra = replaceOwnedRows(draft.polyhedra, centerOf, owned, rows);
    const shown = showBondsUncoveredAfter(draft.bonds, released, polyhedra);
    const placed = drawnBy(placedRows(draft.polyhedra, centerOf, owned, rows), emitted);
    const centers = showCentersUncoveredAfter(draft, released, polyhedra);
    return {
      ...draft,
      polyhedra,
      bonds: hideBondsCoveredBy(shown, placed),
      ...hideCenters({ ...draft, ...centers }, placed),
    };
  });
}

// Clear automatic: removes the automatic polyhedron of each owned center; the user's polyhedra stay. The bonds the removed
// polyhedra covered are shown again, unless a visible polyhedron still covers them.
export function clearAutomaticPolyhedra(config: SceneConfig, owned: readonly string[]): SceneConfig {
  return editDraft(config, (draft) => {
    const released = automaticRowsOf(draft.polyhedra, centerOf, owned);
    const polyhedra = withoutRows(draft.polyhedra, released);
    return {
      ...draft,
      polyhedra,
      bonds: showBondsUncoveredAfter(draft.bonds, released, polyhedra),
      ...showCentersUncoveredAfter(draft, released, polyhedra),
    };
  });
}

// ---- The center atoms a polyhedron hides ------------------------------------------------------------------------------
// An automatic polyhedron stands for its center's atoms, so its center element is hidden (the element's visibility, as
// "Show center atom" sets it). Detection hides it (the defaults and Re-detect). Clearing, or re-detecting, shows it back
// only where no visible polyhedron still has that center. Hiding a polyhedron with its eye does not show its center.

// The style tables a center's visibility is written to: a label rule's center is a label (`elements`), an element rule's an
// element (`element_styles`, which every label of the element follows).
type CenterStyles = Pick<Draft, "elements" | "element_styles">;

function tableOf(polyhedron: Row): keyof CenterStyles {
  return matchOf(polyhedron) === "elements" ? "element_styles" : "elements";
}

// The style tables with the center of each polyhedron in `polyhedra` hidden.
function hideCenters(draft: Draft, polyhedra: Row[]): CenterStyles {
  const tables: CenterStyles = { elements: { ...draft.elements }, element_styles: { ...draft.element_styles } };
  for (const polyhedron of polyhedra) {
    const table = tables[tableOf(polyhedron)];
    const key = centerOf(polyhedron);
    table[key] = { ...(Object.hasOwn(table, key) ? table[key] : {}), visible: false };
  }
  return tables;
}

// The style tables with the centers of the released polyhedra shown again, unless a visible polyhedron in `remaining`
// still has the center.
function showCentersUncoveredAfter(draft: Draft, released: Row[], remaining: Row[]): CenterStyles {
  const visibleCenters = new Set(
    remaining.filter((polyhedron) => polyhedron.visible !== false).map((polyhedron) => centerKeyOf(polyhedron)),
  );
  const tables: CenterStyles = { elements: { ...draft.elements }, element_styles: { ...draft.element_styles } };
  for (const polyhedron of released) {
    const table = tables[tableOf(polyhedron)];
    const key = centerOf(polyhedron);
    if (!visibleCenters.has(centerKeyOf(polyhedron)) && Object.hasOwn(table, key) && table[key].visible === false) {
      table[key] = { ...table[key], visible: true };
    }
  }
  return tables;
}

// What a rule's names are (a row of the draft holds it, a detected row may leave it out).
function matchOf(row: Row): string {
  return row.match === "elements" ? "elements" : "labels";
}

// A center with what it is named by, so a label and an element of the same spelling are two centers.
function centerKeyOf(polyhedron: Row): string {
  return `${matchOf(polyhedron)}:${centerOf(polyhedron)}`;
}

// ---- The bonds a polyhedron draws -------------------------------------------------------------------------------------
// A polyhedron draws the bonds that join its center to a ligand as its edges, so those bonds are hidden while it is drawn.
// Hiding happens when a polyhedron rule is added or detected. Showing back happens only when automatic polyhedra are
// cleared (or re-detected), and only for bonds no visible polyhedron still covers. Hiding a polyhedron with its eye does
// not show its bonds, and a bond no polyhedron covers is never touched here, so a bond the user hid stays hidden.

// Whether a polyhedron covers a bond: the bond rule names, as the polyhedron does, its center and one of its ligands.
function coversBond(polyhedron: Row, bond: Row): boolean {
  return (
    matchOf(bond) === matchOf(polyhedron) && joinsCenter(bond, centerOf(polyhedron), polyhedron.ligands as string[])
  );
}

// The bonds with those that one of `polyhedra` covers hidden.
function hideBondsCoveredBy(bonds: Row[], polyhedra: Row[]): Row[] {
  return bonds.map((bond) =>
    polyhedra.some((polyhedron) => coversBond(polyhedron, bond)) ? { ...bond, visible: false } : bond,
  );
}

// The bonds that the released polyhedra covered become visible, unless a visible polyhedron in `remaining` still covers them.
function showBondsUncoveredAfter(bonds: Row[], released: Row[], remaining: Row[]): Row[] {
  const visibleNow = remaining.filter((polyhedron) => polyhedron.visible !== false);
  return bonds.map((bond) => {
    const wasCovered = released.some((polyhedron) => coversBond(polyhedron, bond));
    const stillCovered = visibleNow.some((polyhedron) => coversBond(polyhedron, bond));
    return wasCovered && !stillCovered ? { ...bond, visible: true } : bond;
  });
}

// Whether a bond rule joins the center to one of the ligands, in either order.
function joinsCenter(row: Row, center: string, ligands: string[]): boolean {
  return ligands.some((ligand) => (row.a === center && row.b === ligand) || (row.b === center && row.a === ligand));
}

// A detected polyhedron as the config file writes it (its center, ligands and window; the schema fills the rest).
function polyhedronFileRow(rule: PolyhedronRule): Row {
  return {
    center: rule.center,
    ligands: [...rule.ligands],
    match: rule.match,
    min: rule.min_distance,
    max: rule.max_distance,
    image_centers: true,
  };
}

// A polyhedron rule as the Add row writes it: the schema fills the rest, and image_centers is on.
function newPolyhedronRow(
  center: string,
  ligands: string[],
  min: number,
  max: number,
  match: PolyhedronRule["match"],
): Row {
  return { center, ligands: [...ligands], match, min, max, image_centers: true };
}
