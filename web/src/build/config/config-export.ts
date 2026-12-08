// Writing a config back out: TOML and JSON text of a SceneConfig, the data both are made of (configToData), and the JSON
// writer. Export writes the names the file is read with, so configToData output validates in Python. Unset keys are
// dropped, since TOML has no null and every null default is None in Python too.
import { stringify as stringifyToml } from "smol-toml";
import { type ParsedConfig } from "./config";
import { ConfigError, isObject } from "./config-errors";
import { DEFAULTS } from "./config-resolve";

export function configToToml(config: ParsedConfig): string {
  return stringifyToml(configToData(config));
}

// JSON has no Infinity or NaN, and the page's own reader (JSON.parse) refuses them, so a config with one is not
// exported as JSON: the error names the key, and TOML, which keeps inf and nan, is the export for it.
export function configToJson(config: ParsedConfig): string {
  const data = configToData(config);
  const found = firstNonFinite(data, []);
  if (found !== null) {
    const [key, value] = found;
    throw new ConfigError(
      `${key}: ${writeJson(value, "")} cannot be written as JSON (JSON has no Infinity or NaN). ` +
        "Export the config as TOML instead, which keeps inf and nan.",
    );
  }
  return jsonText(data);
}

// The config as the file Python reads (scene_config_from_dict validates it back to the same model). Two defaults are not
// written: `match = "labels"` on a rule, and an empty `element_styles` table (TOML would still write its header). The `scheme`
// table is written with the keys that differ from the defaults (atoms "auto", bonds "atoms"), and not at all when none does. The
// edits (config-edit-draft.ts) read all of these back with their defaults. The `input` table is written only with a key the
// user set (its `convention` left out is null), so an unset input writes no `input` table. A parsed config that leaves a
// key out (parseConfigPresence) writes only what it sets; a resolved one has every key, so it writes them all.
export function configToData(config: WrittenConfig): Record<string, unknown> {
  const {
    cell,
    bonds,
    polyhedra,
    clusters,
    element_styles: elementStyles,
    scheme,
    input,
    detection,
    bond_styles: bondStyles,
    polyhedron_styles: polyhedronStyles,
    ...rest
  } = config;
  const schemeFields = Object.entries(scheme ?? {}).filter(([key, value]) => value !== SCHEME_DEFAULTS[key]);
  const detectionFields = Object.entries(detection ?? {}).filter(
    ([key, value]) => value !== (DEFAULTS.detection as Record<string, unknown>)[key],
  );
  const inputFields = dropUnset(input ?? {}) as Record<string, unknown>;
  return {
    ...(dropUnset(rest) as Record<string, unknown>),
    ...(Object.keys(inputFields).length > 0 ? { input: inputFields } : {}),
    ...(detectionFields.length > 0 ? { detection: Object.fromEntries(detectionFields) } : {}),
    ...(schemeFields.length > 0 ? { scheme: Object.fromEntries(schemeFields) } : {}),
    ...(Object.keys(elementStyles ?? {}).length > 0 ? { element_styles: dropUnset(elementStyles) } : {}),
    ...(cell === undefined ? {} : { cells: cellData(cell) }),
    ...(bonds === undefined ? {} : { bonds: ruleList(bonds, bondStyles).map(ruleData) }),
    ...(polyhedra === undefined ? {} : { polyhedra: ruleList(polyhedra, polyhedronStyles).map(ruleData) }),
    ...(clusters === undefined ? {} : { clusters: clusters.map(ruleData) }),
  };
}

// The scheme table's defaults: a key at its default is not written.
const SCHEME_DEFAULTS: Readonly<Record<string, unknown>> = DEFAULTS.scheme;

// The cell table as the file writes it: the limits only when they differ from the defaults' (a resolved config has them).
function cellData(cell: object): Record<string, unknown> {
  const { cartesian_limits: limits, ...rest } = cell as { cartesian_limits?: unknown };
  const isDefault = limits == null || JSON.stringify(limits) === JSON.stringify(DEFAULTS.cells.limits);
  return renameKeys(dropUnset(isDefault ? rest : { ...rest, cartesian_limits: limits }) as Record<string, unknown>, {
    cartesian_limits: "limits",
  });
}

// A config as it is written: a parsed one, or a resolved one, whose window-less rules are in the style lists.
type WrittenConfig = ParsedConfig & { bond_styles?: readonly object[]; polyhedron_styles?: readonly object[] };

// The rules of one family as the file writes them: one list, the geometry rules (both bounds) first, then the style rules
// (no window), each in its own order.
function ruleList(geometry: readonly object[], styles: readonly object[] | undefined): object[] {
  const all = [...geometry, ...(styles ?? [])];
  const hasWindow = (rule: object) => {
    const low = (rule as { min_distance?: unknown }).min_distance;
    return low !== undefined && low !== null;
  };
  return [...all.filter(hasWindow), ...all.filter((rule) => !hasWindow(rule))];
}

// A rule as the file writes it: unset keys dropped, the distance keys under their file names, and no default `match`.
function ruleData(rule: object): Record<string, unknown> {
  const { match, hide_covered_bonds: hide, ...rest } = rule as { match?: string; hide_covered_bonds?: boolean };
  const named = renameKeys(dropUnset(rest) as Record<string, unknown>, DISTANCE_NAMES);
  const withHide =
    hide === undefined || hide === DEFAULTS.polyhedron.hide_covered_bonds
      ? named
      : { ...named, hide_covered_bonds: hide };
  return match === "labels" || match === undefined ? withHide : { ...withHide, match };
}

// JSON.stringify(value, null, 2) with one difference: a non-finite number is written as Infinity, -Infinity or NaN.
// JSON.stringify would write null, which Python would then refuse for a float. Python's json reads these tokens, but
// configToJson refuses to write them for a user. Only the test bridge (web/test/entries/config.ts) writes them.
export function jsonText(value: unknown): string {
  return `${writeJson(value, "")}\n`;
}

// Export names, at the positions where a field has an alias and nowhere else: the rule keys (min_distance, max_distance)
// and the cell's cartesian_limits, and the scene's cell (written as `cells`). A key of the same name anywhere else (an
// element called "cell", a material called "min_distance") keeps its name.
const DISTANCE_NAMES: Readonly<Record<string, string>> = { min_distance: "min", max_distance: "max" };

// The key path (as the export names it) and value of the first non-finite number in the data, or null.
function firstNonFinite(value: unknown, path: string[]): [string, number] | null {
  if (typeof value === "number") return Number.isFinite(value) ? null : [path.join("."), value];
  const children: [string, unknown][] = Array.isArray(value)
    ? value.map((item, index) => [String(index), item])
    : isObject(value)
      ? Object.entries(value)
      : [];
  for (const [key, item] of children) {
    const found = firstNonFinite(item, [...path, key]);
    if (found !== null) return found;
  }
  return null;
}

// Drops the unset keys (null and undefined) at any depth. Keys are not renamed.
function dropUnset(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropUnset);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== null && item !== undefined)
      .map(([key, item]) => [key, dropUnset(item)]),
  );
}

// Renames the keys in `names` at this one level.
function renameKeys(value: Record<string, unknown>, names: Readonly<Record<string, string>>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [Object.hasOwn(names, key) ? names[key] : key, item]),
  );
}

function writeJson(value: unknown, indent: string): string {
  if (typeof value === "number" && !Number.isFinite(value)) {
    if (Number.isNaN(value)) return "NaN";
    return value > 0 ? "Infinity" : "-Infinity";
  }
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map((item) => inner + writeJson(item, inner)).join(",\n")}\n${indent}]`;
  }
  if (isObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return "{}";
    const lines = entries.map(([key, item]) => `${inner}${JSON.stringify(key)}: ${writeJson(item, inner)}`);
    return `{\n${lines.join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value) ?? "null";
}
