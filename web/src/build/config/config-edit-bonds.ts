// Part of the config edits: the shared machinery is in config-edit-draft.ts, read it first.
//
// Bonds, by rule index. A rule's index is its place in the file's list: the geometry rules (with a window) first, then the
// style rules (without), as the file writes them (config-export.ts), so a style rule's index follows the geometry rules'.

import { type Color } from "@/core/model/ids";
import { type Edited } from "@/core/model/session";
import { type BondRule, type SceneConfig } from "./config";
import { addRule, type DistanceWindow, editRule, removeRule, requireRadius, ruleFieldPath } from "./config-edit-draft";

export function setBondWindow(config: SceneConfig, index: number, window: DistanceWindow): Edited<SceneConfig> {
  return editRule(config, { list: "bonds", index }, { min: window.min, max: window.max });
}

export function setBondVisible(config: SceneConfig, index: number, visible: boolean): Edited<SceneConfig> {
  return editRule(config, { list: "bonds", index }, { visible });
}

// The rule's own color; null removes it, so the rule follows the scheme again.
export function setBondColor(config: SceneConfig, index: number, color: Color | null): Edited<SceneConfig> {
  return editRule(config, { list: "bonds", index }, { color: color === null ? null : [...color] });
}

export function setBondRadius(config: SceneConfig, index: number, radius: number): Edited<SceneConfig> {
  requireRadius(radius, ruleFieldPath("bonds", index, "radius"));
  return editRule(config, { list: "bonds", index }, { radius });
}

export function setBondStyle(config: SceneConfig, index: number, style: BondRule["style"]): Edited<SceneConfig> {
  return editRule(config, { list: "bonds", index }, { style });
}

// A new bond rule: its names are labels, or elements (match "elements": every label pair of those elements).
export interface BondRuleDraft {
  readonly a: string;
  readonly b: string;
  readonly window: DistanceWindow;
  readonly match: BondRule["match"];
}

export function addBondRule(config: SceneConfig, rule: BondRuleDraft): Edited<SceneConfig> {
  const { a, b, window, match } = rule;
  return addRule(config, "bonds", { a, b, match, min: window.min, max: window.max });
}

// A new style rule: no window, so it draws nothing and styles the bonds the geometry rules draw on this pair.
export function addBondStyleRule(
  config: SceneConfig,
  a: string,
  b: string,
  match: BondRule["match"],
): Edited<SceneConfig> {
  return addRule(config, "bonds", { a, b, match });
}

export function setBondMaterial(config: SceneConfig, index: number, material: string): Edited<SceneConfig> {
  return editRule(config, { list: "bonds", index }, { material });
}

export function removeBondRule(config: SceneConfig, index: number): Edited<SceneConfig> {
  return removeRule(config, { list: "bonds", index });
}
