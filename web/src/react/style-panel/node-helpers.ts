// Helpers the section node builders share: color and number conversions, slider ranges, choices, folder summaries, and the
// two ownership steps every automatic set follows (an edit ends the automatic status, a re-detect replaces the set).
import type { Color, SceneConfig } from "../../compile/config";
import { type Histogram, distanceHistogram } from "../../compile/pair-distances";
import { ConfigError } from "../../compile/config-errors";
import { type Apply, DISTANCE_STEP, distanceDomain, type Span } from "../../ui/style-panel-model";
import type { Choice, PaneNode, Rgba } from "./pane-model";

// The bars of a window's histogram: enough to show the shells of the distances, few enough to read on the strip.
const WINDOW_HISTOGRAM_BINS = 40;

export function fixed(value: number): string {
  return String(Number(value.toFixed(2)));
}

// A folder's summary is its value only: a hidden item shows the crossed-out eye, the one indicator of visibility.
export function windowSummary(min: number, max: number): string {
  return `${fixed(min)}–${fixed(max)} Å`;
}

// The control's commit for an item the detection may own: the edit runs through apply, then the item (its key in `owned`)
// is no longer automatic, because the user changed it.
export function endingAutomatic(apply: Apply, owned: Set<string>, key: string): (edit: () => SceneConfig) => void {
  return (edit) =>
    apply(() => {
      const next = edit();
      owned.delete(key);
      return next;
    });
}

// The owned set becomes these keys: what the detection owns after a re-detect, or nothing after a clear.
export function replaceOwnership(owned: Set<string>, keys: Iterable<string>): void {
  owned.clear();
  for (const key of keys) owned.add(key);
}

// Drops the defaults of the rules whose keys are these: the rules left the config, so nothing resets to what they were given.
export function forgetDefaults(defaults: Map<string, unknown>, keys: readonly string[]): void {
  for (const key of keys) defaults.delete(key);
}

export function rgbaOf(color: Color): Rgba {
  const [r, g, b, a] = color;
  return { r, g, b, a };
}

// Whether two colors are the same, to float noise.
export function sameColor(x: Color, y: Color): boolean {
  return x.every((channel, index) => Math.abs(channel - y[index]) < 1e-9);
}

// Whether two colors a rule may set are the same: both unset, or both set to one color.
export function sameOwnColor(x: Color | null, y: Color | null): boolean {
  return x === null || y === null ? x === y : sameColor(x, y);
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
