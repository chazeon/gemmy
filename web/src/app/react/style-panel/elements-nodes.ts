// The Atoms section's Elements tab: one folder per element, for the style every label of the element takes unless the label
// sets its own (config.element_styles). Its header shows the element's swatch, its labels and atoms, and an eye that shows or
// hides all its labels; the folder holds Color and Radius. A field some label sets for itself reads "mixed".

import { type Apply, ATOM_RADIUS_RANGE, RADIUS_STEP } from "@/app/react/style-panel/style-panel-model";
import { type SceneConfig } from "@/build/config/config";
import {
  clearElementStyleField,
  setElementStyleColor,
  setElementStyleRadius,
} from "@/build/config/config-edit-element-styles";
import { setLabelsVisible } from "@/build/config/config-edit-elements";
import { type SchemeTable, styleBelowElement, styleOfElement } from "@/build/rules/style-resolve";
import { type ColorSchemeChoice } from "@/build/schemes/color-schemes";
import { colorRow, numberRange, rgbaOf, sameColor } from "./node-helpers";
import { type PaneNode } from "./pane-model";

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

// The labels of one element: their names, and the atoms they hold.
export interface ElementGroup {
  element: string;
  labels: string[];
  atoms: number;
}

// The labels (already sorted by element, then label) grouped by element, in that order.
export function elementGroups(labels: readonly LabelEntry[]): ElementGroup[] {
  const groups = new Map<string, ElementGroup>();
  for (const { label, element, count } of labels) {
    const group = groups.get(element) ?? { element, labels: [], atoms: 0 };
    group.labels.push(label);
    group.atoms += count;
    groups.set(element, group);
  }
  return [...groups.values()];
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
}

export function elementNodes(
  config: SceneConfig,
  groups: readonly ElementGroup[],
  apply: Apply,
  colors: AtomColors,
  elementText: (element: string) => string,
): PaneNode[] {
  return groups.map((group): PaneNode => {
    const style = styleOfElement(config, group.element, colors.table);
    // What the element takes when `element_styles` sets nothing: the scheme's style. A reset returns to it.
    const below = styleBelowElement(config, group.element, colors.table);
    const elementOwn = Object.hasOwn(config.element_styles, group.element)
      ? config.element_styles[group.element]
      : null;
    const own = group.labels.flatMap((label) =>
      Object.hasOwn(config.elements, label) ? [config.elements[label]] : [],
    );
    const mixedColor = own.some((entry) => entry.color !== null && !sameColor(entry.color, style.color));
    const mixedRadius = own.some((entry) => entry.radius !== null && entry.radius !== style.radius);
    const shown = group.labels.map(
      (label) => !(Object.hasOwn(config.elements, label) && config.elements[label].visible === false),
    );
    const anyShown = shown.some(Boolean);
    return {
      kind: "folder",
      title: elementText(group.element),
      foldKey: `elements:${elementText(group.element)}`,
      summary: `${plural(group.labels.length, "label")} · ${group.atoms.toLocaleString()}`,
      swatch: { rgba: rgbaOf(style.color), dim: !anyShown },
      visible: { value: anyShown, commit: (next) => apply(() => setLabelsVisible(config, group.labels, next)) },
      expanded: false,
      children: [
        colorRow(
          elementOwn?.color ?? null,
          below.color,
          (next) =>
            apply(() =>
              next === null
                ? clearElementStyleField(config, group.element, "color")
                : setElementStyleColor(config, group.element, next),
            ),
          mixedColor,
        ),
        {
          kind: "number",
          label: "Radius",
          value: style.radius,
          ...numberRange(ATOM_RADIUS_RANGE, RADIUS_STEP),
          default: below.radius,
          mixed: mixedRadius,
          commit: (radius) =>
            apply(() =>
              radius === below.radius
                ? clearElementStyleField(config, group.element, "radius")
                : setElementStyleRadius(config, group.element, radius),
            ),
        },
      ],
    };
  });
}
