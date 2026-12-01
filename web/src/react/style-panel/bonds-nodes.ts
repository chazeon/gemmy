// The Bonds section: the color scheme row, the Detect group, the Add row, and one folder per bond rule.
import {
  BOND_WHITE,
  type BondRule,
  type BondStyle,
  type Color,
  type RuleMatch,
  type SceneConfig,
} from "../../compile/config";
import {
  addBondRule,
  clearAutomaticBonds,
  detectedOwnership,
  pairOf,
  removeBondRule,
  replaceAutomaticBonds,
  setBondColor,
  setBondRadius,
  setBondStyle,
  setBondVisible,
  setBondWindow,
} from "../../compile/config-edit-bonds";
import { setSchemeBonds } from "../../compile/config-edit-scheme";
import type { DetectionOptions } from "../../compile/default-rules";
import { materialColor } from "../../compile/material-table";
import { type Coloring, shapeColorOf } from "../../compile/style-resolve";
import { type DetectedValues, bondDefaultKey } from "../../ui/structure-model";
import {
  BOND_RADIUS_RANGE,
  type Apply,
  type PairDistances,
  RADIUS_STEP,
  type Span,
  chosenName,
  firstShellWindow,
  pairDistances,
  LABEL_ORDER,
  pairName,
} from "../../ui/style-panel-model";
import type { Choice, PaneNode, Swatch } from "./pane-model";
import {
  choiceValue,
  colorRow,
  distanceRange,
  endingAutomatic,
  forgetDefaults,
  namesChoices,
  numberRange,
  replaceOwnership,
  rgbaOf,
  sameOwnColor,
  schemeRow,
  windowSummary,
} from "./node-helpers";
import { revealStyle } from "./style-reveal";
import { type RuleTabs, matchOfTab, scopeFor, scopeOf, tabsNode } from "./rule-tabs";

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
  // The identities of the rules detection made (ui/structure-config.ts). The panel edits this set as the rules change.
  automatic: Set<string>;
  // What detection gave each rule it made (ui/structure-model.ts): the defaults the reset dots return to.
  detected: Map<string, DetectedValues>;
  // The detection settings the Detect group shows, and what its controls commit.
  detection: DetectionOptions;
  onDetection(next: DetectionOptions): void;
  // Runs the detection with these settings on the structure (the page supplies the structure).
  detect(options: DetectionOptions): BondRule[];
  // The Elements and Labels tabs, or null when every label is its own element (the list is then flat).
  tabs: RuleTabs | null;
}

// The Add row's picks for a new bond: its two names.
export type BondDraft = [string, string];

// The detection's tolerance: a fraction of the covalent-radius sum (BOND_TOLERANCE is the default).
const TOLERANCE_RANGE: Span = [0, 0.5];
const TOLERANCE_STEP = 0.01;

const BOND_STYLES: Choice<BondStyle>[] = [
  { text: "Solid", value: "solid" },
  { text: "Dashed", value: "dashed" },
  { text: "Dotted", value: "dotted" },
];

// How bonds are colored: each in its atoms' colors, two halves meeting at the midpoint, in the bond material's gray, or white.
const BOND_SCHEMES: Choice<SceneConfig["scheme"]["bonds"]>[] = [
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

function page(input: BondsInput, match: RuleMatch | null): PaneNode[] {
  // The rules in natural order of their pair names (C1–C2 … C9–C10); each keeps its index in the config.
  const order = input.config.bonds.flatMap((rule, index) => (match === null || rule.match === match ? [index] : []));
  const named = (index: number) => pairName(input.config.bonds[index].a, input.config.bonds[index].b);
  // Rules of one pair keep their config order: the newest is the last of its pair.
  order.sort((x, y) => LABEL_ORDER.compare(named(x), named(y)) || x - y);
  // A pair with several rules on this page is told apart by its windows; a single rule keeps the bare pair name.
  const several = (index: number) => order.filter((other) => named(other) === named(index)).length > 1;
  const rules = order.map((index) => bondNode(input, index, several(index)));
  const shown = input.tabs === null || match === matchOfTab(input.tabs.tab);
  const add = input.draft === null || !shown ? [] : [addBondNode(input, input.draft)];
  return [schemeNode(input.config, input.apply), detectNode(input), ...rules, ...add];
}

// The label rules that draw a pair the element rule names: its exceptions. A field they set differently from the rule reads
// "mixed" on the rule's folder.
function exceptionsOf(rule: BondRule, input: BondsInput): BondRule[] {
  const { tabs, config } = input;
  if (tabs === null || rule.match !== "elements") return [];
  const key = JSON.stringify([rule.a, rule.b].sort());
  return config.bonds.filter(
    (other) =>
      other.match === "labels" && JSON.stringify([tabs.elements.of(other.a), tabs.elements.of(other.b)].sort()) === key,
  );
}

// Detect from radii: the settings, then the two actions. Re-detect replaces only the automatic rules; Clear removes them.
function detectNode({ config, automatic, detected, detection, onDetection, detect, apply }: BondsInput): PaneNode {
  return {
    kind: "folder",
    title: "Detect from radii",
    expanded: true,
    children: [
      {
        kind: "number",
        label: "Tolerance",
        value: detection.tolerance,
        ...numberRange(TOLERANCE_RANGE, TOLERANCE_STEP),
        commit: (tolerance) => onDetection({ ...detection, tolerance }),
      },
      {
        kind: "checkbox",
        label: "Metal pairs",
        value: detection.metalPairs,
        commit: (metalPairs) => onDetection({ ...detection, metalPairs }),
      },
      {
        kind: "button",
        title: "Re-detect",
        commit: () => apply(() => redetect(config, automatic, detected, detect(detection))),
      },
      {
        kind: "button",
        title: "Clear automatic",
        commit: () =>
          apply(() => {
            const next = clearAutomaticBonds(config, [...automatic]);
            forgetDefaults(detected, [...automatic].map(bondDefaultKey));
            replaceOwnership(automatic, []);
            return next;
          }),
      },
    ],
  };
}

// Re-detect: the owned pairs are re-detected (their rules replaced in place), and the set becomes the pairs the detection now
// owns (a pair a user rule holds stays the user's).
function redetect(
  config: SceneConfig,
  automatic: Set<string>,
  defaults: Map<string, DetectedValues>,
  detected: BondRule[],
): SceneConfig {
  const owned = [...automatic];
  const next = replaceAutomaticBonds(config, owned, detected);
  const kept = detectedOwnership(config, owned, detected);
  forgetDefaults(defaults, owned.map(bondDefaultKey));
  for (const rule of detected) {
    if (kept.includes(pairOf(rule))) defaults.set(bondDefaultKey(pairOf(rule)), { radius: rule.radius });
  }
  replaceOwnership(automatic, kept);
  return next;
}

// The dot of a bond rule shows what is drawn: its own color; else, by atoms, the colors of its two ends (the dot split down
// the middle); else the material's gray, or white.
function bondSwatch(coloring: Coloring, rule: BondRule, followed: Color): Swatch {
  const dim = !rule.visible;
  if (rule.color !== null) return { rgba: rgbaOf(rule.color), dim };
  if (coloring.config.scheme.bonds === "gray") return { rgba: rgbaOf(followed), dim };
  if (coloring.config.scheme.bonds === "white") return { rgba: rgbaOf(BOND_WHITE), dim };
  const end = (name: string) => shapeColorOf(coloring.config, coloring.table, name, rule.match, coloring.elementOf);
  return { rgba: rgbaOf(end(rule.a)), dim, second: rgbaOf(end(rule.b)) };
}

// The key of a bond rule's folder: its index in the config, so rules of one pair never share a fold or a reveal.
export function bondFoldKey(index: number): string {
  return `bond:${index}`;
}

function bondNode(input: BondsInput, index: number, titledByWindow: boolean): PaneNode {
  const { config, apply, automatic, detected } = input;
  const rule = config.bonds[index];
  const { distances } = scopeFor(rule.match, input.tabs, input);
  const exceptions = exceptionsOf(rule, input);
  const differs = (same: (other: BondRule) => boolean) => exceptions.some((other) => !same(other));
  // Any edit of the automatic rule ends its automatic status: the rule is the user's from then on. Its default stays
  // (detected). The automatic rule of a pair is the first rule of it; a later rule of the pair is the user's, and an edit of
  // it leaves the pair owned.
  const key = pairOf(rule);
  const isFirstOfPair = config.bonds.findIndex((other) => pairOf(other) === key) === index;
  const change = isFirstOfPair ? endingAutomatic(apply, automatic, key) : apply;
  const isAutomatic = isFirstOfPair && automatic.has(key);
  const fallback = detected.get(bondDefaultKey(key));
  // What the rule shows while it follows the scheme: its material's gray (by atoms, the color is two, one per half).
  const followed = materialColor(config, rule.material);
  return {
    kind: "folder",
    title: titledByWindow
      ? `${pairName(rule.a, rule.b)} ${windowSummary(rule.min_distance, rule.max_distance)}`
      : pairName(rule.a, rule.b),
    foldKey: bondFoldKey(index),
    summary: windowSummary(rule.min_distance, rule.max_distance),
    origin: isAutomatic ? "automatic" : "manual",
    swatch: bondSwatch(input.coloring, rule, followed),
    visible: { value: rule.visible, commit: (visible) => change(() => setBondVisible(config, index, visible)) },
    expanded: false,
    children: [
      {
        kind: "interval",
        label: "Window",
        value: [rule.min_distance, rule.max_distance],
        ...distanceRange(pairDistances(distances, rule.a, rule.b)),
        mixed: differs((o) => o.min_distance === rule.min_distance && o.max_distance === rule.max_distance),
        commit: ([min, max]) => change(() => setBondWindow(config, index, min, max)),
      },
      {
        kind: "number",
        label: "Radius",
        value: rule.radius,
        ...numberRange(BOND_RADIUS_RANGE, RADIUS_STEP),
        default: fallback?.radius,
        mixed: differs((o) => o.radius === rule.radius),
        commit: (radius) => change(() => setBondRadius(config, index, radius)),
      },
      colorRow(
        rule.color,
        followed,
        (next) => change(() => setBondColor(config, index, next)),
        differs((o) => sameOwnColor(o.color, rule.color)),
      ),
      {
        kind: "list",
        label: "Style",
        value: rule.style,
        options: BOND_STYLES,
        commit: (next) => change(() => setBondStyle(config, index, choiceValue(BOND_STYLES, next))),
      },
      {
        kind: "button",
        title: "Remove",
        commit: () =>
          change(() => {
            if (isFirstOfPair) detected.delete(bondDefaultKey(key));
            return removeBondRule(config, index);
          }),
      },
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
          if (apply(() => addBondRule(config, first, second, min, max, match))) {
            onDraft(null);
            // The new rule is the last in the config.
            revealStyle({ section: "bonds", key: bondFoldKey(config.bonds.length) }, true);
          }
        },
      },
    ],
  };
}
