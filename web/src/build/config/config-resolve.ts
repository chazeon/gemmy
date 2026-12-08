// Resolving a parsed config: what the config sets, then the defaults for every key it leaves out. The defaults are one file,
// src/gemmy/defaults.json, which config.py reads too. A section or a rule is filled key by key: a key the config sets
// (null included) replaces the default whole, so a record such as `cells.limits` is not merged with the default one.
import { cloneJson } from "@/core/lib/clone-json";
import defaults from "../../../../src/gemmy/defaults.json";

export const DEFAULTS = defaults;

// A parsed type with its optional keys filled: the keys are present, and a nullable one keeps its null.
export type Resolved<T> = T extends readonly unknown[]
  ? { [K in keyof T]: Resolved<T[K]> }
  : T extends object
    ? { [K in keyof T]-?: Resolved<Exclude<T[K], undefined>> }
    : T;

type Plain = Record<string, unknown>;
const BUILTIN_MATERIALS: Readonly<Record<string, { base_color?: number[] } & Plain>> = DEFAULTS.materials;

// The defaults, then the keys the given object sets.
function filled<D extends object>(base: D, given: object | undefined): D {
  const set = Object.entries(given ?? {}).filter(([, value]) => value !== undefined);
  return { ...cloneJson(base), ...Object.fromEntries(set) };
}

// A rule with its defaults: the keys the rule itself must have (a, b, min, max; center, ligands) come first, then the
// defaults' keys in their order, each taking the rule's value when it sets one. This is the order a config is written in.
function ruleFilled<D extends object>(base: D, given: Plain): Plain {
  const own = Object.fromEntries(Object.entries(given).filter(([key]) => !Object.hasOwn(base, key)));
  return { ...own, ...filled(base, given) };
}

// A built-in material's entry, or the generic one: a user material replaces the entry whole, except that a built-in
// material which leaves its base_color out keeps its own color, not the generic gray.
function materialFilled(name: string, given: Plain): Plain {
  const builtin = BUILTIN_MATERIALS[name];
  return filled(
    builtin === undefined
      ? DEFAULTS.material
      : { ...DEFAULTS.material, base_color: builtin.base_color ?? DEFAULTS.material.base_color },
    given,
  );
}

// The built-in materials, then the user's names in file order. Known gap: a JS object keeps integer-like keys first, and
// the parsed file has already lost the order, so a material named "1" lands before the others (test_ts_config pins it).
function materialsOf(given: Record<string, Plain> | undefined): Record<string, Plain> {
  const own = Object.entries(given ?? {}).map(([name, style]) => [name, materialFilled(name, style)] as const);
  const builtin = Object.entries(BUILTIN_MATERIALS).map(
    ([name, style]) => [name, materialFilled(name, style)] as const,
  );
  return { ...Object.fromEntries(builtin), ...Object.fromEntries(own) };
}

// The parsed config as this file reads it: sections and rules are plain objects (config.ts types them exactly).
interface Parsed {
  elements?: Record<string, Plain>;
  element_styles?: Record<string, Plain>;
  materials?: Record<string, Plain>;
  cell?: Plain;
  bonds?: Plain[];
  polyhedra?: Plain[];
  clusters?: Plain[];
  scheme?: Plain;
  displacements?: Plain;
  labels?: Plain;
  select?: Plain;
  highlight?: Plain;
  motion?: Plain;
  input?: Plain;
  detection?: Plain;
}

// A rule with a window (both bounds, as the schema checks) is a geometry rule; one without is a style rule. A style rule's
// window is null (the defaults), so the split reads the resolved rule.
function splitByWindow(rules: Plain[]): { geometry: Plain[]; styles: Plain[] } {
  return {
    geometry: rules.filter((rule) => rule.min_distance !== null),
    styles: rules.filter((rule) => rule.min_distance === null),
  };
}

// The config with every key a parsed one leaves out filled from the defaults. config.ts gives it the type of a resolved config.
export function resolveConfig(parsed: Parsed): Plain {
  const d = DEFAULTS;
  const { limits, ...cellDefaults } = d.cells; // the file's name for the limits; the config's field is cartesian_limits
  const { hysteresis, debounce, window, keep_centered } = d.motion;
  const bonds = splitByWindow((parsed.bonds ?? []).map((rule) => ruleFilled(d.bond, rule)));
  const polyhedra = splitByWindow((parsed.polyhedra ?? []).map((rule) => ruleFilled(d.polyhedron, rule)));
  const resolved = {
    ...filled(d.scene, parsed),
    elements: Object.fromEntries(
      Object.entries(parsed.elements ?? {}).map(([k, v]) => [k, filled(d.element_entry, v)]),
    ),
    element_styles: Object.fromEntries(
      Object.entries(parsed.element_styles ?? {}).map(([k, v]) => [k, filled(d.element_entry, v)]),
    ),
    scheme: filled(d.scheme, parsed.scheme),
    materials: materialsOf(parsed.materials),
    cell: filled({ ...cellDefaults, cartesian_limits: limits }, parsed.cell),
    bonds: bonds.geometry,
    bond_styles: bonds.styles,
    polyhedra: polyhedra.geometry,
    polyhedron_styles: polyhedra.styles,
    clusters: (parsed.clusters ?? []).map((rule) => ruleFilled(d.cluster, rule)),
    displacements: filled(d.displacements, parsed.displacements),
    labels: filled(d.labels, parsed.labels),
    select: filled(d.select, parsed.select),
    highlight: filled(d.highlight, parsed.highlight),
    motion: filled({ hysteresis, debounce, window, keep_centered }, parsed.motion),
    input: filled(d.input, parsed.input),
    detection: filled(d.detection, parsed.detection),
  };
  return resolved;
}
