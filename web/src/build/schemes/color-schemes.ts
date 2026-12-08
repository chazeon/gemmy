// The element color schemes the page offers. The schemes are the registry's (build/schemes/registry.ts: one JSON file
// each, listed there in dropdown order); the radii every scheme shares are src/gemmy/element_radii.json (scripts/gen_element_styles.py).
// The config's `scheme` table says which scheme a structure takes; the resolver (style-resolve.ts styleOf) reads its table, so the
// config holds only the choice. The page's own choice (app/tab/color-scheme.ts) only seeds the table of a structure opened alone.

import { SCHEMES, type SchemeFile } from "@/build/schemes/registry";
import { type Color } from "@/core/model/ids";
import elementStyleFile from "../../../../src/gemmy/element_radii.json";

// A scheme is named by its id (its file's "id"). The table of ids is the registry; no code outside it names a scheme.
export type ColorScheme = string;

// The choices the page offers: Auto, which gives each structure the scheme of its kind (structure-kind.ts), or one scheme
// for every structure. Auto is the default.
export type ColorSchemeChoice = "auto" | ColorScheme;
export const DEFAULT_COLOR_SCHEME_CHOICE: ColorSchemeChoice = "auto";

// The options the dropdown lists, in order: Auto, then every registered scheme by its name.
export const COLOR_SCHEME_OPTIONS: readonly { value: ColorSchemeChoice; text: string }[] = [
  { value: "auto", text: "Auto" },
  ...SCHEMES.map((scheme) => ({ value: scheme.id, text: scheme.name })),
];

// An element's default style under a scheme: its color and its sphere radius (the config's element fields, before the
// schema fills the rest). The table is keyed by element; the config's element styles are keyed by label.
export interface ElementEntry {
  color: Color;
  radius: number;
}

const radii: Record<string, number> = elementStyleFile.radii;

// A file's color, "#rrggbb", as the config's color: four channels in 0-1, opaque.
function colorOf(hex: string): Color {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (match === null) throw new Error(`color ${hex} is not #rrggbb`);
  const [red, green, blue] = match.slice(1).map((pair) => Number.parseInt(pair, 16) / 255);
  return [red, green, blue, 1];
}

function tableOf(scheme: SchemeFile): Record<string, ElementEntry> {
  return Object.fromEntries(
    Object.entries(scheme.colors).map(([symbol, hex]) => {
      if (!Object.hasOwn(radii, symbol))
        throw new Error(`color scheme ${scheme.id} has ${symbol}, which has no radius`);
      return [symbol, { color: colorOf(hex), radius: radii[symbol] }];
    }),
  );
}

const tables = new Map<ColorScheme, Record<string, ElementEntry>>();
for (const scheme of SCHEMES) {
  if (scheme.id === DEFAULT_COLOR_SCHEME_CHOICE || tables.has(scheme.id)) {
    throw new Error(`color scheme id ${scheme.id} is used twice, or is the Auto choice`);
  }
  tables.set(scheme.id, tableOf(scheme));
}

// The style each element has under a scheme, keyed by symbol (the table has every element it colors).
export function elementTableOf(scheme: ColorScheme): Record<string, ElementEntry> {
  const table = tables.get(scheme);
  if (table === undefined) throw new Error(`no color scheme ${scheme}`);
  return table;
}

// Whether a value names a choice: Auto, or a registered scheme's id. A stored value that names neither is not a choice.
export function isColorSchemeChoice(value: unknown): value is ColorSchemeChoice {
  return COLOR_SCHEME_OPTIONS.some((option) => option.value === value);
}
