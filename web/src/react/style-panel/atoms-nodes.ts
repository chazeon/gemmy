// The Atoms section: the color scheme row, the Reset colors button, then one folder per label (its eye, its element, its color and its radius). The
// folder's header shows the label, its element as a short tag and its atom count. When some element has more than one label
// the section has two tabs, Elements (elements-nodes.ts) and Labels (this list), and the choice is kept per browser.
import { COLOR_SCHEME_OPTIONS, type ColorSchemeChoice } from "../../compile/color-schemes";
import type { SceneConfig } from "../../compile/config";
import {
  clearLabelField,
  setElementColor,
  setElementRadius,
  setElementVisible,
} from "../../compile/config-edit-elements";
import { type SchemeTable, styleOf, styleOfElement } from "../../compile/style-resolve";
import { clearColors } from "../../compile/config-edit-scheme";
import { setLabelElement } from "../../compile/config-edit-labels";
import { CHEMICAL_SYMBOLS, DUMMY_ELEMENT } from "../../structure/elements";
import type { AtomsTab } from "../../ui/atoms-tab";
import { ATOM_RADIUS_RANGE, type Apply, RADIUS_STEP } from "../../ui/style-panel-model";
import type { Choice, PaneNode } from "./pane-model";
import { colorRow, numberRange, rgbaOf, schemeRow } from "./node-helpers";
import { elementGroups, elementNodes } from "./elements-nodes";
import { tabsNode } from "./rule-tabs";

// The element an atom has no element for is shown as "?" (the picker's choice for it, and the header's tag).
const UNKNOWN_TEXT = "?";
const elementText = (element: string): string => (element === DUMMY_ELEMENT ? UNKNOWN_TEXT : element);

// The element picker's choices: the unknown element ("?"), then every element in atomic-number order.
const ELEMENT_CHOICES: Choice<string>[] = CHEMICAL_SYMBOLS.map((symbol) => ({
  text: elementText(symbol),
  value: symbol,
}));

// The header's text after the label: its element tag and its atom count, locale-grouped ("C · 62").
function atomSummary(element: string, count: number): string {
  return `${elementText(element)} · ${count.toLocaleString()}`;
}

// The Atoms section's colors: the scheme the config names, the table of the scheme the structure takes, and the change of
// scheme, which returns the config with its `scheme` table changed and nothing else. `elementOf` and `countOf` are a label's
// element (the config's labels.elements over the file's) and its atoms.
export interface AtomColors {
  scheme: ColorSchemeChoice;
  table: SchemeTable;
  change(next: ColorSchemeChoice): SceneConfig;
  elementOf(name: string): string;
  countOf(name: string): number;
}

// A label of the structure: its element and its atoms. The list is sorted by element, then label.
export interface LabelEntry {
  label: string;
  element: string;
  count: number;
}

// The Labels list shows a filter box above this many labels.
const FILTER_FROM = 20;

export interface AtomsInput {
  config: SceneConfig;
  labels: readonly LabelEntry[];
  apply: Apply;
  colors: AtomColors;
  filter: string;
  onFilter(text: string): void;
  tab: AtomsTab;
  onTab(tab: AtomsTab): void;
}

// The whole section's nodes: with no element of more than one label, the scheme row, the reset button and the labels;
// otherwise the tabs, each page opening with the scheme row and the button.
export function atomsNodes(input: AtomsInput): PaneNode[] {
  const { config, labels, apply, colors } = input;
  const top = [schemeNode(apply, colors), resetColorsNode(config, apply)];
  const names = labels.map((entry) => entry.label);
  const list = [
    ...(labels.length > FILTER_FROM
      ? [{ kind: "text" as const, label: "Filter", value: input.filter, live: true, commit: input.onFilter }]
      : []),
    ...labelNodes(config, names, apply, colors, input.filter),
  ];
  const groups = elementGroups(labels);
  if (groups.every((group) => group.labels.length === 1)) return [...top, ...list];
  return [
    tabsNode(input.tab, input.onTab, {
      elements: [...top, ...elementNodes(config, groups, apply, colors, elementText)],
      labels: [...top, ...list],
    }),
  ];
}

// The color scheme row: Auto, then every registered scheme (compile/color-schemes.ts), in the registry's order.
export function schemeNode(apply: Apply, colors: AtomColors): PaneNode {
  return schemeRow(colors.scheme, COLOR_SCHEME_OPTIONS, apply, (choice) => colors.change(choice));
}

// Reset colors to scheme: every color the reader set leaves the elements, the labels and the shape rules, in one edit.
function resetColorsNode(config: SceneConfig, apply: Apply): PaneNode {
  return { kind: "button", title: "Reset colors to scheme", commit: () => apply(() => clearColors(config)) };
}

// A folder per label, in the order given; the ones the filter text does not match are hidden.
function labelNodes(
  config: SceneConfig,
  names: readonly string[],
  apply: Apply,
  colors: AtomColors,
  filter: string,
): PaneNode[] {
  const wanted = filter.trim().toLowerCase();
  return names.map((name): PaneNode => {
    const element = colors.elementOf(name);
    const style = styleOf(config, name, element, colors.table);
    // What the label takes when it sets nothing of its own: its element's style. A reset returns to it.
    const inherited = styleOfElement(config, element, colors.table);
    const own = Object.hasOwn(config.elements, name) ? config.elements[name] : null;
    return {
      kind: "folder",
      title: name,
      foldKey: `labels:${name}`,
      summary: atomSummary(element, colors.countOf(name)),
      swatch: { rgba: rgbaOf(style.color), dim: !style.visible },
      visible: { value: style.visible, commit: (visible) => apply(() => setElementVisible(config, name, visible)) },
      hidden: !name.toLowerCase().includes(wanted),
      expanded: false,
      children: [
        {
          kind: "list",
          label: "Element",
          value: element,
          options: ELEMENT_CHOICES,
          commit: (next) => apply(() => setLabelElement(config, name, next)),
        },
        colorRow(own?.color ?? null, inherited.color, (next) =>
          apply(() => (next === null ? clearLabelField(config, name, "color") : setElementColor(config, name, next))),
        ),
        {
          kind: "number",
          label: "Radius",
          value: style.radius,
          ...numberRange(ATOM_RADIUS_RANGE, RADIUS_STEP),
          default: inherited.radius,
          commit: (radius) =>
            apply(() =>
              radius === inherited.radius
                ? clearLabelField(config, name, "radius")
                : setElementRadius(config, name, radius),
            ),
        },
      ],
    };
  });
}
