// The Bonds section: the color scheme row, the Detect group, the Add row, and one folder per bond rule (a geometry rule, or a
// style rule without a window, which is titled by its pair and "style").

import {
  type Apply,
  BOND_RADIUS_RANGE,
  chosenName,
  firstShellWindow,
  type PairDistances,
  pairDistances,
  RADIUS_STEP,
  type Span,
} from "@/app/react/style-panel/style-panel-model";
import {
  BOND_WHITE,
  type BondRule,
  type BondStyle,
  type BondStyleRule,
  type RuleMatch,
  type SceneConfig,
} from "@/build/config/config";
import {
  addBondRule,
  addBondStyleRule,
  removeBondRule,
  setBondColor,
  setBondMaterial,
  setBondRadius,
  setBondStyle,
  setBondVisible,
  setBondWindow,
} from "@/build/config/config-edit-bonds";
import { replaceBondRules, setDetectionMetalPairs, setDetectionTolerance } from "@/build/config/config-edit-detection";
import { setRuleExcept } from "@/build/config/config-edit-except";
import { setSchemeBonds } from "@/build/config/config-edit-scheme";
import { materialColor } from "@/build/rules/material-table";
import { type Coloring, shapeColorOf } from "@/build/rules/style-resolve";
import { LABEL_ORDER, pairName } from "@/core/lib/pair-name";
import { type Color } from "@/core/model/ids";
import { type BondDraft } from "@/core/model/session";
import {
  choiceValue,
  colorRow,
  distanceRange,
  exceptNamesOf,
  exceptRow,
  materialRow,
  namesChoices,
  numberRange,
  rgbaOf,
  schemeRow,
  windowSummary,
} from "./node-helpers";
import { type Choice, type PaneNode, type Swatch } from "./pane-model";
import { matchOfTab, type RuleTabs, scopeFor, scopeOf, tabsNode } from "./rule-tabs";
import { revealStyle } from "./style-reveal";
import { bondFoldKey } from "./style-target";

export interface BondsInput {
  config: SceneConfig;
  // The colors the rules follow (the scheme table and each label's element): the rule dot shows them.
  coloring: Coloring;
  names: readonly string[];
  distances: PairDistances;
  apply: Apply;
  // The pair the Add row picks, or null while the row is shut.
  draft: BondDraft | null;
  onDraft(next: BondDraft | null): void;
  // Runs the detection on the structure with the config's detection settings (the page supplies the structure).
  detect(): BondRule[];
  // The Elements and Labels tabs, or null when every label is its own element (the list is then flat).
  tabs: RuleTabs | null;
}

// The detection's tolerance: a fraction of the covalent-radius sum (BOND_TOLERANCE is the default).
const TOLERANCE_RANGE: Span = [0, 0.5];
const TOLERANCE_STEP = 0.01;

const BOND_STYLES: Choice<BondStyle>[] = [
  { text: "Solid", value: "solid" },
  { text: "Dashed", value: "dashed" },
  { text: "Dotted", value: "dotted" },
];

// How bonds are colored: each in its atoms' colors, two halves meeting at the midpoint, in the bond material's gray, or white.
export const BOND_SCHEMES: Choice<SceneConfig["scheme"]["bonds"]>[] = [
  { text: "By atoms", value: "atoms" },
  { text: "Gray", value: "gray" },
  { text: "White", value: "white" },
];

// The Bonds section's color scheme row; the scheme table is per tab, as the Atoms section's.
function schemeNode(config: SceneConfig, apply: Apply): PaneNode {
  return schemeRow(config.scheme.bonds, BOND_SCHEMES, apply, (choice) => setSchemeBonds(config, choice));
}

// With tabs, the Elements page holds the rules that match elements and the Labels page those that match labels; without, one
// list of every rule. A page is the Detect group, then the rules, then the Add row while it is open (on the tab on show).
export function bondsNodes(input: BondsInput): PaneNode[] {
  const { tabs } = input;
  if (tabs === null) return page(input, null);
  return [tabsNode(tabs.tab, tabs.onTab, { elements: page(input, "elements"), labels: page(input, "labels") })];
}

// The rules of the config in one numbering: the geometry rules, then the style rules, as the file lists them, so an index
// names a rule to the config edits (config-edit-bonds.ts).
function ruleAt(config: SceneConfig, index: number): BondRule | BondStyleRule {
  return index < config.bonds.length ? config.bonds[index] : config.bond_styles[index - config.bonds.length];
}

function isStyleRule(config: SceneConfig, index: number): boolean {
  return index >= config.bonds.length;
}

function page(input: BondsInput, match: RuleMatch | null): PaneNode[] {
  const { config } = input;
  // The rules in natural order of their pair names (C1–C2 … C9–C10); each keeps its index in the config.
  const total = config.bonds.length + config.bond_styles.length;
  const order = Array.from({ length: total }, (_, index) => index).filter(
    (index) => match === null || ruleAt(config, index).match === match,
  );
  const named = (index: number) => pairName(ruleAt(config, index).a, ruleAt(config, index).b);
  // Rules of one pair keep their config order: the newest is the last of its pair.
  order.sort((x, y) => LABEL_ORDER.compare(named(x), named(y)) || x - y);
  // A pair with several geometry rules on this page is told apart by its windows; a single rule keeps the bare pair name.
  const several = (index: number) =>
    order.filter((other) => !isStyleRule(config, other) && named(other) === named(index)).length > 1;
  const rules = order.map((index) => bondNode(input, index, several(index)));
  const shown = input.tabs === null || match === matchOfTab(input.tabs.tab);
  const add = input.draft === null || !shown ? [] : [addBondNode(input, input.draft)];
  return [schemeNode(config, input.apply), detectNode(input), ...rules, ...add];
}

// Detect from radii: the detection's two settings, which are the config's [detection] table, and the button that runs it again.
// A press replaces the bonds list with what the detection finds, as one edit.
function detectNode({ config, detect, apply }: BondsInput): PaneNode {
  return {
    kind: "folder",
    title: "Detect from radii",
    expanded: true,
    children: [
      {
        kind: "number",
        label: "Tolerance",
        value: config.detection.tolerance,
        ...numberRange(TOLERANCE_RANGE, TOLERANCE_STEP),
        commit: (tolerance) => apply(() => setDetectionTolerance(config, tolerance)),
      },
      {
        kind: "checkbox",
        label: "Metal pairs",
        value: config.detection.metal_pairs,
        commit: (metalPairs) => apply(() => setDetectionMetalPairs(config, metalPairs)),
      },
      { kind: "button", title: "Re-detect", commit: () => apply(() => replaceBondRules(config, detect())) },
    ],
  };
}

// The dot of a bond rule shows what is drawn: its own color; else, by atoms, the colors of its two ends (the dot split down
// the middle); else the material's gray, or white.
function bondSwatch(coloring: Coloring, rule: BondRule | BondStyleRule, followed: Color): Swatch {
  const dim = !rule.visible;
  if (rule.color !== null) return { rgba: rgbaOf(rule.color), dim };
  if (coloring.config.scheme.bonds === "gray") return { rgba: rgbaOf(followed), dim };
  if (coloring.config.scheme.bonds === "white") return { rgba: rgbaOf(BOND_WHITE), dim };
  const end = (name: string) => shapeColorOf(coloring.config, coloring.table, name, rule.match, coloring.elementOf);
  return { rgba: rgbaOf(end(rule.a)), dim, second: rgbaOf(end(rule.b)) };
}

function bondNode(input: BondsInput, index: number, titledByWindow: boolean): PaneNode {
  const { config, apply } = input;
  const rule = ruleAt(config, index);
  const style = isStyleRule(config, index);
  // What the rule shows while it follows the scheme: its material's gray (by atoms, the color is two, one per half).
  const followed = materialColor(config, rule.material);
  const common: PaneNode[] = [
    {
      kind: "number",
      label: "Radius",
      value: rule.radius,
      ...numberRange(BOND_RADIUS_RANGE, RADIUS_STEP),
      commit: (radius) => apply(() => setBondRadius(config, index, radius)),
    },
    colorRow(rule.color, followed, (next) => apply(() => setBondColor(config, index, next))),
  ];
  const look: PaneNode[] = [
    {
      kind: "list",
      label: "Style",
      value: rule.style,
      options: BOND_STYLES,
      commit: (next) => apply(() => setBondStyle(config, index, choiceValue(BOND_STYLES, next))),
    },
  ];
  const remove: PaneNode = {
    kind: "button",
    title: "Remove",
    commit: () => apply(() => removeBondRule(config, index)),
  };
  const { distances } = scopeFor(rule.match, input.tabs, input);
  const geometry = style
    ? []
    : [
        {
          kind: "interval" as const,
          label: "Window",
          value: [rule.min_distance, rule.max_distance] as Span,
          ...distanceRange(pairDistances(distances, rule.a, rule.b)),
          commit: ([min, max]: Span) => apply(() => setBondWindow(config, index, { min, max })),
        },
        exceptRow(rule.except, exceptNamesOf(input.names, input.coloring), (names) =>
          apply(() => setRuleExcept(config, { list: "bonds", index }, names)),
        ),
      ];
  const windowText = style ? "" : windowSummary(rule.min_distance as number, rule.max_distance as number);
  const pair = pairName(rule.a, rule.b);
  return {
    kind: "folder",
    title: style ? `${pair} · style` : titledByWindow ? `${pair} ${windowText}` : pair,
    foldKey: bondFoldKey(index),
    summary: windowText,
    swatch: bondSwatch(input.coloring, rule, followed),
    visible: { value: rule.visible, commit: (visible) => apply(() => setBondVisible(config, index, visible)) },
    expanded: false,
    children: [
      ...geometry,
      ...common,
      materialRow(config, rule.material, (next) => apply(() => setBondMaterial(config, index, next))),
      ...look,
      remove,
    ],
  };
}

function addBondNode(
  { config, apply, onDraft, tabs, names: labelNames, distances: labelDistances }: BondsInput,
  picks: BondDraft,
): PaneNode {
  // A new rule takes the tab's kind: element symbols on the Elements tab, labels otherwise.
  const { names, distances, match } = scopeOf(tabs, { names: labelNames, distances: labelDistances });
  const first = chosenName(picks[0], names);
  const second = chosenName(picks[1], names);
  return {
    kind: "folder",
    title: "New bond",
    draft: true,
    expanded: true,
    children: [
      {
        kind: "list",
        label: "First atom",
        value: first,
        options: namesChoices(names),
        commit: (next) => onDraft([next, second]),
      },
      {
        kind: "list",
        label: "Second atom",
        value: second,
        options: namesChoices(names),
        commit: (next) => onDraft([first, next]),
      },
      {
        kind: "button",
        title: "Add bond",
        commit: () => {
          const [min, max] = firstShellWindow(pairDistances(distances, first, second));
          // A saved draft closes, and its rule's folder is shown where the draft was (style-reveal.ts).
          const window = { min, max };
          if (apply(() => addBondRule(config, { a: first, b: second, window, match }))) {
            onDraft(null);
            // The new rule is the last of the geometry rules, which come before the style rules.
            revealStyle({ section: "bonds", key: bondFoldKey(config.bonds.length) }, true);
          }
        },
      },
      {
        kind: "button",
        title: "Add style rule",
        commit: () => {
          if (apply(() => addBondStyleRule(config, first, second, match))) {
            onDraft(null);
            // The new rule is the last of the style rules, which are the last of the config.
            revealStyle({ section: "bonds", key: bondFoldKey(config.bonds.length + config.bond_styles.length) }, true);
          }
        },
      },
    ],
  };
}
