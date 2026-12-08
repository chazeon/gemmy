// The Elements and Labels tabs the Atoms, Bonds and Shapes sections share. The sections have them when some element has more
// than one label (a protein, a GROMACS file); the tab last chosen is kept per browser (app/react/style-panel/atoms-tab.ts).

import { type AtomsTab } from "@/app/react/style-panel/atoms-tab";
import { type PairDistances } from "@/app/react/style-panel/style-panel-model";
import { type RuleMatch } from "@/build/config/config";
import { elementPairKey } from "@/build/detect/pair-distances";
import { elementGroups, type LabelEntry } from "./elements-nodes";
import { type PaneNode } from "./pane-model";

const TABS: readonly { value: AtomsTab; title: string }[] = [
  { value: "elements", title: "Elements" },
  { value: "labels", title: "Labels" },
];

// The rules one tab holds: the Elements tab the rules that match elements, the Labels tab the rules that match labels.
export function matchOfTab(tab: AtomsTab): RuleMatch {
  return tab;
}

// What a section needs to draw the two tabs of its rules. `elements` is what an Elements-tab rule can name: the elements of the
// structure, the distances between element pairs, and the element of a label.
export interface RuleTabs {
  tab: AtomsTab;
  onTab(tab: AtomsTab): void;
  elements: { names: string[]; distances: PairDistances; of(label: string): string };
}

// The tabs of a structure's rules, or null when every label is its own element (a POSCAR, a CIF): the sections are then flat.
// `labels` are sorted by element, then label; `distances` are keyed by label pairs.
export function ruleTabsOf(
  labels: readonly LabelEntry[],
  distances: PairDistances,
  tab: AtomsTab,
  onTab: (tab: AtomsTab) => void,
): RuleTabs | null {
  const groups = elementGroups(labels);
  if (groups.every((group) => group.labels.length === 1)) return null;
  const elementOf = new Map(labels.map((entry) => [entry.label, entry.element]));
  const of = (label: string) => elementOf.get(label) ?? label;
  return {
    tab,
    onTab,
    elements: { names: groups.map((group) => group.element), distances: mergedByElement(distances, of), of },
  };
}

// The distances of a flat list (no tabs), which keeps its labels' pairs and adds the element pairs the labels stand for: an
// element rule of the config (`match = "elements"`) still reads its pair when a label is renamed (C_surface for C).
export function withElementPairs(distances: PairDistances, labels: readonly LabelEntry[]): PairDistances {
  const elementOf = new Map(labels.map((entry) => [entry.label, entry.element]));
  const merged = mergedByElement(distances, (label) => elementOf.get(label) ?? label);
  return new Map([...merged, ...distances]);
}

// The distances of each element pair: those of all the label pairs of the two elements, sorted.
function mergedByElement(distances: PairDistances, elementOf: (label: string) => string): PairDistances {
  const merged = new Map<string, number[]>();
  for (const [key, values] of distances) {
    const [first, second] = JSON.parse(key) as [string, string];
    const target = elementPairKey(elementOf(first), elementOf(second));
    const list = merged.get(target) ?? [];
    for (const value of values) list.push(value);
    merged.set(target, list);
  }
  for (const list of merged.values()) list.sort((x, y) => x - y);
  return merged;
}

// The tabs node: the Elements page then the Labels page, the tab shown, and the commit of a click on a tab.
export function tabsNode(tab: AtomsTab, onTab: (tab: AtomsTab) => void, pages: Record<AtomsTab, PaneNode[]>): PaneNode {
  return {
    kind: "tabs",
    pages: TABS.map(({ value, title }) => ({ title, children: pages[value] })),
    selected: TABS.findIndex((entry) => entry.value === tab),
    commit: (index) => onTab(TABS[index].value),
  };
}

// The names a rule of this match can name, and the distances between them: the elements for an element rule (when there are
// tabs), the labels otherwise.
export function scopeFor(
  match: RuleMatch,
  tabs: RuleTabs | null,
  labels: { names: readonly string[]; distances: PairDistances },
): { names: readonly string[]; distances: PairDistances; match: RuleMatch } {
  if (tabs !== null && match === "elements") return { ...tabs.elements, match };
  return { ...labels, match: "labels" };
}

// The scope of a new rule: that of the tab on show (the labels when there are no tabs).
export function scopeOf(
  tabs: RuleTabs | null,
  labels: { names: readonly string[]; distances: PairDistances },
): ReturnType<typeof scopeFor> {
  return scopeFor(tabs === null ? "labels" : matchOfTab(tabs.tab), tabs, labels);
}
