// Helpers the section node builders share: color and number conversions, slider ranges, choices and folder summaries.

import { type Apply, DISTANCE_STEP, distanceDomain, type Span } from "@/app/react/style-panel/style-panel-model";
import { type SceneConfig } from "@/build/config/config";
import { ConfigError } from "@/build/config/config-errors";
import { distanceHistogram, type Histogram } from "@/build/detect/pair-distances";
import { type Coloring } from "@/build/rules/style-resolve";
import { type Color } from "@/core/model/ids";
import { type Choice, type PaneNode, type Rgba } from "./pane-model";
import { NAMES_SEPARATOR, namesFromText } from "./shape-titles";

// The bars of a window's histogram: enough to show the shells of the distances, few enough to read on the strip.
const WINDOW_HISTOGRAM_BINS = 40;

export function fixed(value: number): string {
  return String(Number(value.toFixed(2)));
}

// A folder's summary is its value only: a hidden item shows the crossed-out eye, the one indicator of visibility.
export function windowSummary(min: number, max: number): string {
  return `${fixed(min)}–${fixed(max)} Å`;
}

export function rgbaOf(color: Color): Rgba {
  const [r, g, b, a] = color;
  return { r, g, b, a };
}

// Whether two colors are the same, to float noise.
export function sameColor(x: Color, y: Color): boolean {
  return x.every((channel, index) => Math.abs(channel - y[index]) < 1e-9);
}

export function colorOf(rgba: Rgba): Color {
  return [rgba.r, rgba.g, rgba.b, rgba.a];
}

// A Color row for a field that may follow: `own` is the color the entry or rule sets (null: it follows), and `followed` the
// color it takes then. The reset dot returns to `followed`, and a color picked equal to it is no choice: both commit null,
// which removes the field. `mixed` is as in the color node.
export function colorRow(
  own: Color | null,
  followed: Color,
  commit: (next: Color | null) => void,
  mixed?: boolean,
): PaneNode {
  return {
    kind: "color",
    label: "Color",
    alpha: true,
    value: rgbaOf(own ?? followed),
    default: rgbaOf(followed),
    mixed,
    commit: (rgba) => {
      const color = colorOf(rgba);
      commit(sameColor(color, followed) ? null : color);
    },
  };
}

export function numberRange(span: Span, step: number): { min: number; max: number; step: number } {
  return { min: span[0], max: span[1], step };
}

// The window's slider: from zero to past the pair's farthest distance, in the step the distances are shown in, with the
// histogram of the distances the window is picked from.
export function distanceRange(distances: readonly number[]): {
  min: number;
  max: number;
  step: number;
  histogram: Histogram;
} {
  const [min, max] = distanceDomain(distances);
  return { min, max, step: DISTANCE_STEP, histogram: distanceHistogram(distances, WINDOW_HISTOGRAM_BINS) };
}

// A color scheme row: the choices, and the edit the chosen one makes (run through apply, as every commit is).
export function schemeRow<T extends string>(
  value: T,
  choices: readonly Choice<T>[],
  apply: Apply,
  edit: (choice: T) => SceneConfig,
): PaneNode {
  return {
    kind: "list",
    label: "Color scheme",
    value,
    options: choices,
    commit: (next) => apply(() => edit(choiceValue(choices, next))),
  };
}

export function namesChoices(names: readonly string[]): Choice<string>[] {
  return names.map((name) => ({ text: name, value: name }));
}

// The option a list's value names; a value the list does not offer is refused (the list only offers its own options).
export function choiceValue<T extends string>(choices: readonly Choice<T>[], value: string): T {
  const found = choices.find((choice) => choice.value === value);
  if (found === undefined) throw new ConfigError(`"${value}" is not one of the choices.`);
  return found.value;
}

// The names an Except row accepts: the structure's labels and elements, whatever the rule's own match (the config's `except`
// takes either), and the names of the section's own scope.
export function exceptNamesOf(names: readonly string[], coloring: Coloring): string[] {
  return [...new Set([...names, ...coloring.elementOf.keys(), ...coloring.elementOf.values()])];
}

// The Except row of a geometry rule: the atoms it leaves out, as a list of names. An empty list leaves nothing out.
export function exceptRow(
  except: readonly string[] | null,
  allowed: readonly string[],
  commit: (names: string[]) => void,
): PaneNode {
  return {
    kind: "text",
    label: "Except",
    value: (except ?? []).join(NAMES_SEPARATOR),
    commit: (text) => commit(namesFromText(text, allowed)),
  };
}

// A Material row: the config's materials, the rule's material chosen.
export function materialRow(config: SceneConfig, material: string, commit: (next: string) => void): PaneNode {
  return {
    kind: "list",
    label: "Material",
    value: material,
    options: namesChoices(Object.keys(config.materials)),
    commit,
  };
}
