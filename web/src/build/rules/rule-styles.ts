// Style rules: the look a drawn bond or hull takes from the rules without a window (docs/design/cascade.md, "Style
// cascade"; compile/rule_styles.py is the same rule).
//
// Each field of a drawn bond or hull comes from its geometry rule when the rule sets it, else from the style rules that
// match it, else from the field's fallback (the assembler's). A rule sets a field when its value is not the default's: the
// resolved config keeps no record of which keys the file wrote. Among the style rules that match, a label rule comes before
// an element rule, and for equal level the later rule wins.

import {
  type BondRule,
  type BondStyleRule,
  type PolyhedronRule,
  type PolyhedronStyleRule,
} from "@/build/config/config";
import { DEFAULTS } from "@/build/config/config-resolve";
import { bondMatches } from "./bonds";
import { namesHull, type PolyhedronSpec } from "./polyhedra";
import { type Named } from "./sites";

const BOND_FIELDS = ["radius", "color", "material", "style", "visible"] as const;
const POLYHEDRON_FIELDS = ["color", "material", "visible", "hide_covered_bonds"] as const;

// The style rules strongest first: label rules before element rules, and later before earlier within a level.
function inCascadeOrder<Style extends { match: string }>(styles: Style[]): Style[] {
  return [...styles].reverse().sort((a, b) => Number(a.match !== "labels") - Number(b.match !== "labels"));
}

// The rule with each field it leaves at the default taken from the first matching style rule that sets it.
function styled<Rule extends { match: string }, Field extends keyof Rule & string>(
  rule: Rule,
  matching: Pick<Rule, Field | "match">[],
  fields: readonly Field[],
  defaults: Record<string, unknown>,
): Rule {
  const ordered = inCascadeOrder(matching);
  const update: Partial<Rule> = {};
  for (const name of fields) {
    if (rule[name] !== defaults[name]) continue;
    const style = ordered.find((candidate) => candidate[name] !== defaults[name]);
    if (style !== undefined) update[name] = style[name];
  }
  return { ...rule, ...update };
}

// The look of the bond that `rule` draws between a and b: the rule's own fields, then the bond style rules that name the pair.
export function styledBond(rule: BondRule, styles: BondStyleRule[], a: Named, b: Named): BondRule {
  const matching = styles.filter((style) => bondMatches(style, a, b));
  return styled(rule, matching, BOND_FIELDS, DEFAULTS.bond);
}

// The look of the hull that `rule` draws around a center: the rule's own fields, then the polyhedron style rules that name
// its center and one of its ligands.
export function styledPolyhedron(
  rule: PolyhedronRule,
  styles: PolyhedronStyleRule[],
  center: Named,
  ligands: Named[],
): PolyhedronRule {
  const matching = styles.filter((style) => namesHull(style, center, ligands));
  return styled(rule, matching, POLYHEDRON_FIELDS, DEFAULTS.polyhedron);
}

// The hulls in their styled look, without the ones a style rule hides (`visible = false`).
export function styledHulls(specs: PolyhedronSpec[], styles: PolyhedronStyleRule[]): PolyhedronSpec[] {
  return specs
    .map((spec) => ({ ...spec, rule: styledPolyhedron(spec.rule, styles, spec.center, spec.ligands) }))
    .filter((spec) => spec.rule.visible);
}
