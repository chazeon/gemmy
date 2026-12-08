// Element and label style resolution, the colors a compile gives what has none of its own, and the sites that may be
// drawn (compile/materials.py). The material table is material-table.ts; the color math is color-math.ts.

import {
  BOND_WHITE,
  type BondRule,
  type ClusterRule,
  DEFAULT_ELEMENT_KEY,
  defaultElementStyle,
  type ElementStyle,
  type PolyhedronRule,
  type ResolvedStyle,
  type RuleMatch,
  type SceneConfig,
} from "@/build/config/config";
import { ghostColor } from "@/build/schemes/color-math";
import { type ElementEntry } from "@/build/schemes/color-schemes";
import { type Color } from "@/core/model/ids";
import { type MaterialTable } from "./material-table";
import { type Site } from "./sites";

// The element table of the scheme the structure takes (color-schemes.ts elementTableOf): what the scheme gives each element.
export type SchemeTable = Readonly<Record<string, ElementEntry>>;

// resolve_style: the style of an atom with this label and element, field by field: the label's own entry (`elements`), else
// the element's (`element_styles`), else the scheme's table (color and radius), else the "default" entry, else the built-in
// style.
export function styleOf(config: SceneConfig, label: string, element: string, table: SchemeTable): ResolvedStyle {
  return resolved(labelLayers(config, label, element, table));
}

// The layers of a label, first to last: its own entry, then its element's layers (elementLayers).
function labelLayers(config: SceneConfig, label: string, element: string, table: SchemeTable): (ElementStyle | null)[] {
  return [entryOf(config.elements, label), ...elementLayers(config, element, table)];
}

// The layers of an element, first to last: its `element_styles` entry, the scheme's, then "default".
function elementLayers(config: SceneConfig, element: string, table: SchemeTable): (ElementStyle | null)[] {
  return [entryOf(config.element_styles, element), schemeEntry(table, element), defaultEntry(config)];
}

// styleOf for a site.
export function styleFor(config: SceneConfig, site: Site, table: SchemeTable): ResolvedStyle {
  return styleOf(config, site.label, site.element, table);
}

// The style an element gives its labels that set nothing of their own: its `element_styles` entry, else the scheme's, else
// "default", else the built-in style.
export function styleOfElement(config: SceneConfig, element: string, table: SchemeTable): ResolvedStyle {
  return resolved(elementLayers(config, element, table));
}

// What an element's style falls back to when `element_styles` sets nothing: the scheme's, else "default", else built-in.
// A reset of the element's style returns to it.
export function styleBelowElement(config: SceneConfig, element: string, table: SchemeTable): ResolvedStyle {
  return resolved([schemeEntry(table, element), defaultEntry(config)]);
}

function entryOf(table: Readonly<Record<string, ElementStyle>>, key: string): ElementStyle | null {
  return Object.hasOwn(table, key) ? table[key] : null;
}

function defaultEntry(config: SceneConfig): ElementStyle | null {
  return entryOf(config.elements, DEFAULT_ELEMENT_KEY);
}

// The scheme's style of an element as a layer: its color and radius, nothing else.
function schemeEntry(table: SchemeTable, element: string): ElementStyle | null {
  if (!Object.hasOwn(table, element)) return null;
  const { color, radius } = table[element];
  return { visible: null, representation: null, radius, color, material: null };
}

// Each field from the first layer that sets it, else the built-in style's.
function resolved(layers: readonly (ElementStyle | null)[]): ResolvedStyle {
  const style: Record<string, unknown> = defaultElementStyle();
  for (const name of Object.keys(style)) {
    const layer = layers.find((entry) => entry !== null && entry[name as keyof ElementStyle] !== null);
    if (layer !== undefined && layer !== null) style[name] = layer[name as keyof ElementStyle];
  }
  return style as ResolvedStyle;
}

// shape_color: the color of a polyhedron or cluster rule that sets none: the resolved color of its center label (a cluster:
// its first atom). `name` is a label, or an element symbol with match "elements"; `elementOf` gives each label of the
// structure its element.
export function shapeColorOf(
  config: SceneConfig,
  table: SchemeTable,
  name: string,
  match: RuleMatch,
  elementOf: ReadonlyMap<string, string>,
): Color {
  const element = match === "elements" ? name : (elementOf.get(name) ?? name);
  return styleOf(config, name, element, table).color;
}

// The colors a compile gives what has none of its own: the config, the scheme table of the structure and each label's
// element. The scene assembler (pipeline.ts) and the motion code that adds bonds and polyhedra share it.
export class Coloring {
  constructor(
    readonly config: SceneConfig,
    readonly table: SchemeTable,
    readonly elementOf: ReadonlyMap<string, string>,
  ) {}

  // The color of a polyhedron or a cluster: the rule's own, else its center label's (its first atom's).
  solid(rule: PolyhedronRule | ClusterRule): Color {
    if (rule.color !== null) return rule.color;
    const name = "center" in rule ? rule.center : rule.atoms[0];
    return shapeColorOf(this.config, this.table, name, rule.match, this.elementOf);
  }

  // The color of a polyhedron or cluster that a highlight leaves out: its own, lightened, at the highlight's opacity.
  ghosted(color: Color): Color {
    const highlight = this.config.highlight;
    return ghostColor(color, highlight.ghost_opacity, highlight.ghost_saturation, highlight.ghost_value);
  }

  // The color of the polyhedron around one center atom: the rule's own, else the center atom's label's (a rule that
  // matches by element covers labels of different colors).
  polyhedron(rule: PolyhedronRule, centerLabel: string): Color {
    if (rule.color !== null) return rule.color;
    return shapeColorOf(this.config, this.table, centerLabel, "labels", this.elementOf);
  }

  // bond_materials: the material of a bond's half at a and, when the halves differ, of its half at b. A rule with its own
  // color is one piece in that color. Else the scheme decides: "gray" is the material as it is, "white" is white, "atoms"
  // is each half in the resolved color of the atom at its end.
  bond(
    materials: Pick<MaterialTable, "resolve" | "base">,
    rule: BondRule,
    a: BondEnd,
    b: BondEnd,
  ): { material: string; bMaterial: string | null } {
    if (rule.color !== null) return { material: materials.resolve(rule.material, rule.color), bMaterial: null };
    if (this.config.scheme.bonds === "gray") return { material: materials.base(rule.material), bMaterial: null };
    if (this.config.scheme.bonds === "white")
      return { material: materials.resolve(rule.material, BOND_WHITE), bMaterial: null };
    const material = materials.resolve(rule.material, styleOf(this.config, a.label, a.element, this.table).color);
    const other = materials.resolve(rule.material, styleOf(this.config, b.label, b.element, this.table).color);
    return { material, bMaterial: other === material ? null : other };
  }
}

// The label and element of one end of a bond.
export interface BondEnd {
  label: string;
  element: string;
}

export function isHidden(style: ResolvedStyle): boolean {
  return !style.visible || style.representation === "hidden";
}

// visible_sites: the sites that may get a sphere or an arrow.
export function visibleSites(config: SceneConfig, sites: Site[], table: SchemeTable): Site[] {
  return sites.filter((site) => !isHidden(styleFor(config, site, table)));
}
