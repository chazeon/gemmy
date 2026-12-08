// The paint of a record from its style facts (phase-4 contract §5.1, R27.3, R28.2): the resolved payload fields (radius, line
// style, material) that a paint edit changes, through the rule book's own resolvers (rules/rule-styles.ts, rules/style-resolve.ts).
// The keyed assembler calls these when it emits a record and the styling pass calls them again over the settled run, so one
// code path gives both, and a restyled run equals a fresh compile under the new config.

import { defaultMaterialStyle, type MaterialStyle, type SceneConfig } from "@/build/config/config";
import { styledBond, styledPolyhedron } from "@/build/rules/rule-styles";
import { Coloring, type SchemeTable, styleOf } from "@/build/rules/style-resolve";
import { type Color } from "@/core/model/ids";
import { type Bond } from "@/core/model/scene";
import { type Material } from "@/core/model/scene-shapes";
import { type ArrowFacts, type AtomFacts, type BondFacts, type ClusterFacts, type HullFacts } from "./style-facts";

// Mirrored in src/gemmy/compile/pipeline.py and build/compile/pipeline.ts (DISPLACEMENT_RADIUS, DISPLACEMENT_COLOR,
// ARROW_MATERIAL): change them together.
export const DISPLACEMENT_RADIUS = 0.022;
const DISPLACEMENT_COLOR: Color = [0.15, 0.18, 0.22, 1.0];
const ARROW_MATERIAL = "bond";

// A material's id is its base name and its definition's values, in a fixed order (R13.1): two ids are equal exactly when the
// definitions are, so no table state enters an id. Numbers are written as String(n), the shortest round-trip form.
export function materialId(name: string, material: Material): string {
  const values = [material.type, ...material.base_color, material.roughness, material.metallic, material.alpha];
  return `${name}|${values.map(String).join(",")}`;
}

// The materials of the engine's documents. A material is resolved where a record uses it, so a document lists only the
// materials its records use (R13.2). The static compile's MaterialTable keeps its own ids.
export class DefinedMaterials {
  readonly materials = new Map<string, Material>();

  constructor(private readonly config: Readonly<Record<string, MaterialStyle>>) {}

  // The material of a base name in a color: the base's type, roughness and metallic, and the color's alpha.
  resolve(name: string, color: Color): string {
    const base = Object.hasOwn(this.config, name) ? this.config[name] : defaultMaterialStyle();
    const material: Material = {
      type: base.type,
      base_color: color,
      roughness: base.roughness,
      metallic: base.metallic,
      alpha: color[3],
    };
    const id = materialId(name, material);
    this.materials.set(id, material);
    return id;
  }

  // The base material in its own color (a bond drawn in the material's gray).
  base(name: string): string {
    const base = Object.hasOwn(this.config, name) ? this.config[name] : defaultMaterialStyle();
    return this.resolve(name, base.base_color);
  }
}

// What the resolvers read: the config's colors for the run's scheme (the coloring), and the materials they define.
export interface PaintContext {
  coloring: Coloring;
  materials: DefinedMaterials;
}

// A context for a config and the scheme table of the run's structure kind. The coloring's label-to-element lookup is empty: a
// fact carries the lookup's answer.
export function paintContextOf(config: SceneConfig, table: SchemeTable): PaintContext {
  return { coloring: new Coloring(config, table, new Map()), materials: new DefinedMaterials(config.materials) };
}

export function paintAtom(facts: AtomFacts, ctx: PaintContext): { radius: number; material: string } {
  const { config, table } = ctx.coloring;
  const style = styleOf(config, facts.end.label, facts.end.element, table);
  return { radius: style.radius, material: ctx.materials.resolve(style.material, style.color) };
}

// The bond's radius, line style and material or two materials (the second only when the halves differ): the rule's own look,
// then the style rules that name its two ends, then the scheme's colors.
export function paintBond(
  facts: BondFacts,
  ctx: PaintContext,
): Pick<Bond, "radius" | "line_style"> & ({ material: string } | { materials: [string, string] }) {
  const { config } = ctx.coloring;
  const [first, second] = facts.ends;
  const rule = styledBond(config.bonds[facts.rule], config.bond_styles, first, second);
  const { material, bMaterial } = ctx.coloring.bond(ctx.materials, rule, first, second);
  const look = { radius: rule.radius, line_style: rule.style };
  return bMaterial === null ? { ...look, material } : { ...look, materials: [material, bMaterial] };
}

// A solid's color: its rule's own, else its fallback label's resolved color, the element being the frame's lookup (R29.3).
function solidMaterial(
  rule: { color: Color | null; material: string },
  name: string,
  fallback: string,
  ghost: boolean,
  ctx: PaintContext,
): string {
  const { config, table } = ctx.coloring;
  const color = rule.color ?? styleOf(config, name, fallback, table).color;
  return ctx.materials.resolve(rule.material, ghost ? ctx.coloring.ghosted(color) : color);
}

// The hull's material: the rule as the style rules that name its center and ligands leave it, its center's color for a rule
// with none, and a ghost's lightening when a highlight leaves this center out.
export function paintHull(facts: HullFacts, ctx: PaintContext): { material: string } {
  const { config } = ctx.coloring;
  const rule = styledPolyhedron(config.polyhedra[facts.rule], config.polyhedron_styles, facts.center, facts.ligands);
  return { material: solidMaterial(rule, facts.center.label, facts.fallback, facts.ghost, ctx) };
}

// The cluster's material: its rule's own color, else its first atom name's, read as the fallback element says (R30.1).
export function paintCluster(facts: ClusterFacts, ctx: PaintContext): { material: string } {
  const rule = ctx.coloring.config.clusters[facts.rule];
  return { material: solidMaterial(rule, rule.atoms[0], facts.fallback, facts.ghost, ctx) };
}

// Arrows are all in the displacement material; their facts say whose they are, which the material does not read.
export function paintArrow(_facts: ArrowFacts, ctx: PaintContext): { material: string } {
  return { material: ctx.materials.resolve(ARROW_MATERIAL, DISPLACEMENT_COLOR) };
}
