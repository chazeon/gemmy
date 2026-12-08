// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// Polyhedra, by rule index. A rule's index is its place in the file's list: the geometry rules (with a window) first, then
// the style rules (without), as the file writes them (config-export.ts), so a style rule's index follows the geometry rules'.

import { type Color } from "@/core/model/ids";
import { type Edited } from "@/core/model/session";
import { type PolyhedronRule, type SceneConfig } from "./config";
import { addRule, type DistanceWindow, type DraftRow, editRule, removeRule } from "./config-edit-draft";

export function setPolyhedronVisible(config: SceneConfig, index: number, visible: boolean): Edited<SceneConfig> {
  return editRule(config, { list: "polyhedra", index }, { visible });
}

// The rule's own color; null removes it, so the rule follows the scheme again.
export function setPolyhedronColor(config: SceneConfig, index: number, color: Color | null): Edited<SceneConfig> {
  return editRule(config, { list: "polyhedra", index }, { color: color === null ? null : [...color] });
}

export function setPolyhedronCenter(config: SceneConfig, index: number, center: string): Edited<SceneConfig> {
  return editRule(config, { list: "polyhedra", index }, { center });
}

export function setPolyhedronWindow(config: SceneConfig, index: number, window: DistanceWindow): Edited<SceneConfig> {
  return editRule(config, { list: "polyhedra", index }, { min: window.min, max: window.max });
}

// Whether the polyhedron also builds around the boundary copies of its center (the cell faces then have no stray ligand).
export function setPolyhedronImageCenters(
  config: SceneConfig,
  index: number,
  imageCenters: boolean,
): Edited<SceneConfig> {
  return editRule(config, { list: "polyhedra", index }, { image_centers: imageCenters });
}

// The ligand names: the schema sorts them, drops repeats, and refuses an empty set.
export function setPolyhedronLigands(config: SceneConfig, index: number, ligands: string[]): Edited<SceneConfig> {
  return editRule(config, { list: "polyhedra", index }, { ligands: [...ligands] });
}

// A new polyhedron builds around the boundary copies of its center too (image_centers), so a center on a cell face keeps its
// whole polyhedron.
export interface PolyhedronRuleDraft {
  readonly center: string;
  readonly ligands: string[];
  readonly window: DistanceWindow;
  readonly match: PolyhedronRule["match"];
}

export function addPolyhedronRule(config: SceneConfig, rule: PolyhedronRuleDraft): Edited<SceneConfig> {
  return addRule(config, "polyhedra", newPolyhedronRow(rule));
}

// Whether the bonds between the polyhedron's center and its ligands, and the center atom, are hidden while it draws.
export function setPolyhedronHideCoveredBonds(config: SceneConfig, index: number, hide: boolean): Edited<SceneConfig> {
  return editRule(config, { list: "polyhedra", index }, { hide_covered_bonds: hide });
}

// A new style rule: no window, so it draws nothing and styles the polyhedra the geometry rules draw around this center. Its
// ligands are optional: with none, it styles every hull of the center.
export function addPolyhedronStyleRule(
  config: SceneConfig,
  center: string,
  ligands: string[],
  match: PolyhedronRule["match"],
): Edited<SceneConfig> {
  return addRule(config, "polyhedra", { center, ...(ligands.length > 0 ? { ligands: [...ligands] } : {}), match });
}

export function setPolyhedronMaterial(config: SceneConfig, index: number, material: string): Edited<SceneConfig> {
  return editRule(config, { list: "polyhedra", index }, { material });
}

export function removePolyhedronRule(config: SceneConfig, index: number): Edited<SceneConfig> {
  return removeRule(config, { list: "polyhedra", index });
}

// A polyhedron rule as the Add row writes it: the schema fills the rest, and image_centers is on.
function newPolyhedronRow({ center, ligands, window, match }: PolyhedronRuleDraft): DraftRow {
  return { center, ligands: [...ligands], match, min: window.min, max: window.max, image_centers: true };
}
