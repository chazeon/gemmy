// The compile config, the user's config file as zod/mini schemas: the models, their JSON aliases (min, max, cells,
// limits), RGB coercion, defaults and validators. Field names are the config's keys in snake_case. Input takes the
// aliases, and error paths name the key the user wrote. Unset optional keys are null here. Errors live in
// config-errors.ts; writing a config back out lives in config-export.ts. The `types` schema is in config-types.ts.
import * as z from "zod/mini";
import { readData } from "./datafile";
import { ALIASES, ConfigError, configError, isObject } from "./config-errors";
import { elementSymbol } from "../structure/elements";
import { elementSymbolText, lammpsTypes } from "./config-types";
import { SCHEMES } from "./schemes/registry";
import { schemeOfPbc } from "./structure-kind";

export type Color = [number, number, number, number];
export type BondStyle = "solid" | "dashed" | "dotted";
export type Axis = "a" | "b" | "c"; // a cell vector (the box)
export type CartesianAxis = "x" | "y" | "z"; // the limits
export type Range = [number, number];
export type AxisRanges = Partial<Record<Axis, Range>>;
export type CartesianLimits = Partial<Record<CartesianAxis, Range>>;
// An atom reference: a unit-cell atom index, or "5+1_0_0" for an image (selection.parse_site_ref).
export type AtomRef = number | string;

const BOX_AXES: readonly string[] = ["a", "b", "c"];
const LIMIT_AXES: readonly string[] = ["x", "y", "z"];

// Defaults that more than one schema uses.
const DEFAULT_GRAY: Color = [0.8, 0.8, 0.8, 1];
const DEFAULT_BOND_COLOR: Color = [0.85, 0.85, 0.85, 1]; // config.py writes the same value (BOND_COLOR)
// The color of a bond in the "white" scheme (a rule with its own color keeps it). config.py writes the same values.
export const BOND_WHITE: Color = [1, 1, 1, 1];
const DEFAULT_POLYHEDRON_COLOR: Color = [0.2, 0.6, 1.0, 1];
const POLYHEDRON_MATERIAL = "polyhedron";
// Tolerance, in fractional units, for wrapping and for the inclusive display box.
const DEFAULT_EPS = 1e-4;
// The most members a ring may have: a bigger ring is a macrocycle, better drawn as a molecule.
const MAX_RING_SIZE = 12;

// RGB gets alpha 1.0.
function coerceColor(value: unknown): unknown {
  return Array.isArray(value) && value.length === 3 ? [...value, 1] : value;
}

// A float: any JS number, Infinity and NaN included (zod's number() refuses both). The bounds are checks on it, so NaN
// fails them.
const float = z.custom<number>((value) => typeof value === "number", { error: "Input should be a valid number" });
// A finite float. An infinite box or limit would make the image loop of lattice.ts run forever, so infinity and NaN are
// refused.
const finite = z.custom<number>((value) => typeof value === "number" && Number.isFinite(value), {
  error: "Input should be a finite number",
});
// A distance of a rule: finite and not negative.
const distance = finite.check(z.gte(0, { error: "Input should be greater than or equal to 0" }));
// A radius of an element or a bond: not negative. Zero is allowed.
const radius = float.check(z.gte(0, { error: "Input should be greater than or equal to 0" }));
const unit = float.check(z.gte(0), z.lte(1));
const range = z.tuple([finite, finite]);
const rgb = z.pipe(z.transform(coerceColor), z.tuple([float, float, float, float]));
const ref = z.union([z.int(), z.string()]);
const refOrList = z.union([ref, z.array(ref)]);

// Axis ranges (cell.box, cell.cartesian_limits). The box also needs low <= high; the limits do not.
function axisRanges(field: "box" | "limits", checkOrder: boolean) {
  const axes = field === "box" ? BOX_AXES : LIMIT_AXES;
  return z.record(z.string(), range).check((ctx) => {
    const value = ctx.value;
    const bad = Object.keys(value)
      .filter((axis) => !axes.includes(axis))
      .sort();
    if (bad.length > 0) {
      ctx.issues.push({
        code: "custom",
        message: `${field} axes must be ${axes.slice(0, 2).join(", ")} or ${axes[2]}; got ${JSON.stringify(bad)}.`,
        input: value,
      });
    }
    if (checkOrder && Object.values(value).some(([low, high]) => low > high)) {
      ctx.issues.push({
        code: "custom",
        message: "box ranges must be [low, high] with low <= high.",
        input: value,
      });
    }
  });
}

// A set of names (a cluster's atoms, a polyhedron's ligands): sorted, duplicates dropped, and at least one left.
const nameSet = z
  .pipe(
    z.array(z.string()),
    z.transform((names) => [...new Set(names)].sort()),
  )
  .check((ctx) => {
    if (ctx.value.length === 0) {
      ctx.issues.push({
        code: "custom",
        message: "Set should have at least 1 item after validation, not 0",
        input: ctx.value,
      });
    }
  });

// A rule's distance window, inclusive on both ends: min <= max, reported at max_distance .
interface DistanceWindow {
  min_distance: number;
  max_distance: number;
}
function checkWindow<T extends DistanceWindow>(ctx: z.core.ParsePayload<T>): void {
  if (ctx.value.min_distance > ctx.value.max_distance) {
    ctx.issues.push({ code: "custom", message: "min must be <= max.", input: ctx.value, path: ["max_distance"] });
  }
}

// The input with each listed field under its field name. A field whose aliases the input gives once is renamed to its
// field name; when it gives two, it is left alone, so the name that is not the field's is an unexpected key, as
// the schema reports it.
function renameAliases(raw: unknown, fields: readonly string[]): unknown {
  if (!isObject(raw)) return raw;
  let out: Record<string, unknown> = raw;
  for (const field of fields) {
    const given = ALIASES[field].filter((name) => Object.hasOwn(raw, name));
    if (given.length !== 1) continue;
    const { [given[0]]: value, ...rest } = out;
    out = { ...rest, [field]: value };
  }
  return out;
}

function acceptAliases<T extends z.ZodMiniType>(schema: T, fields: readonly string[]) {
  return z.pipe(
    z.transform((raw: unknown) => renameAliases(raw, fields)),
    schema,
  );
}

const materialStyle = z.strictObject({
  type: z._default(z.string(), "principled"),
  base_color: z._default(rgb, DEFAULT_GRAY),
  roughness: z._default(float, 0.4),
  metallic: z._default(float, 0),
  alpha: z._default(float, 1),
});

// The fields a style entry sets: a label's own entry (`elements`) or an element's (`element_styles`). A field it leaves out is
// null: the next layer gives it (style-resolve.ts styleFor).
const elementStyle = z.strictObject({
  visible: z._default(z.nullable(z.boolean()), null),
  representation: z._default(z.nullable(z.string()), null),
  radius: z._default(z.nullable(radius), null),
  color: z._default(z.nullable(rgb), null),
  material: z._default(z.nullable(z.string()), null),
});

// The `element_styles` table: each key an element symbol as written, checked before the record is built (as the `types` keys are).
const elementStyles = z.pipe(
  z.unknown().check((ctx) => {
    if (typeof ctx.value !== "object" || ctx.value === null) return;
    for (const key of Object.keys(ctx.value)) {
      if (elementSymbol(key) !== key) {
        ctx.issues.push({
          code: "custom" as const,
          message: "the key is an element symbol as written, such as `H` or `Ca`",
          input: key,
          path: [key],
        });
      }
    }
  }),
  z.record(z.string(), elementStyle),
);

// What a rule's names are: species labels (exact), or element symbols (every label of the element). For one pair a
// matching label rule wins over a matching element rule; within a kind the first rule wins. Python: RuleMatch.
const ruleMatch = z._default(z.enum(["labels", "elements"]), "labels");

const bondRule = acceptAliases(
  z
    .strictObject({
      a: z.string(),
      b: z.string(),
      match: ruleMatch,
      min_distance: distance,
      max_distance: distance,
      radius: z._default(radius, 0.08),
      // Left out (null), the bond follows the scheme: two halves in its atoms' colors, or the material's gray.
      color: z._default(z.nullable(rgb), null),
      material: z._default(z.string(), "bond"),
      visible: z._default(z.boolean(), true),
      // dashed or dotted, e.g. for hydrogen bonds
      style: z._default(z.enum(["solid", "dashed", "dotted"]), "solid"),
      // none: add no atom for this bond. ends: also show an end outside the box (one hop). polyhedra: ends, plus
      // complete this bond for atoms pulled in as polyhedron ligands (one more hop).
      complete: z._default(z.enum(["none", "ends", "polyhedra"]), "ends"),
    })
    .check(checkWindow),
  ["min_distance", "max_distance"],
);

const polyhedronRule = acceptAliases(
  z
    .strictObject({
      center: z.string(),
      // A set of names, stored sorted and unique.
      ligands: nameSet,
      match: ruleMatch,
      min_distance: distance,
      max_distance: distance,
      min_coordination: z._default(z.int(), 4),
      max_coordination: z._default(z.nullable(z.int()), null),
      visible: z._default(z.boolean(), true),
      // Left out (null), the polyhedron takes the resolved color of its center label.
      color: z._default(z.nullable(rgb), null),
      material: z._default(z.string(), POLYHEDRON_MATERIAL),
      name: z._default(z.nullable(z.string()), null),
      // In a trajectory a polyhedron keeps its faces while its ligand set holds; a changed set gives a new polyhedron, with
      // faces from the hull at that run's start (motion-polyhedra.ts). Both modes behave the same: only per_frame_topology
      // differs ({"0": id} for locked, null for adaptive).
      topology_mode: z._default(
        z.pipe(
          z.transform((value: unknown) => String(value).toLowerCase()),
          z.enum(["topology_locked", "topology_adaptive"], {
            error: "topology_mode must be topology_locked or topology_adaptive.",
          }),
        ),
        "topology_locked",
      ),
      // Also build this polyhedron for centers that are boundary images (e.g. the 8 corner copies).
      image_centers: z._default(z.boolean(), false),
    })
    .check(checkWindow),
  ["min_distance", "max_distance"],
);

// The member counts of a cluster kind, used when its rule leaves them out. max_size null: no limit.
interface SizeWindow {
  min_size: number;
  max_size: number | null;
}

// The size window of each cluster kind.
const CLUSTER_SIZES: Readonly<Record<string, SizeWindow>> = {
  molecule: { min_size: 4, max_size: null },
  ring: { min_size: 5, max_size: 7 },
};

// The kind's sizes for each size key the rule leaves out. It runs before the fields are read.
function clusterSizeDefaults(raw: unknown): unknown {
  if (!isObject(raw) || typeof raw.kind !== "string" || !Object.hasOwn(CLUSTER_SIZES, raw.kind)) return raw;
  const { min_size, max_size } = CLUSTER_SIZES[raw.kind];
  return { min_size, max_size, ...raw };
}

// A cluster's sizes: min_size at least 3, and max_size from min_size up. A ring's max_size is a
// number up to MAX_RING_SIZE, so null (no limit) is refused for it.
function checkSizes<T extends { kind: string; min_size: number; max_size: number | null }>(
  ctx: z.core.ParsePayload<T>,
): void {
  const { kind, min_size: low, max_size: high } = ctx.value;
  if (kind === "ring" && (high === null || high > MAX_RING_SIZE)) {
    ctx.issues.push({
      code: "custom",
      message:
        `a ring's max_size is a number from 3 to ${MAX_RING_SIZE}: null (no upper limit) and bigger rings are refused, ` +
        "since a macrocycle is better drawn as a molecule.",
      input: ctx.value,
      path: ["max_size"],
    });
  }
  if (high !== null && low > high) {
    ctx.issues.push({ code: "custom", message: "min_size must be <= max_size.", input: ctx.value, path: ["max_size"] });
  }
}

const clusterSize = z.int().check(z.gte(3, { error: "Input should be greater than or equal to 3" }));

// A ring only: flat keeps a ring only when every atom lies within RING_FLAT_TOLERANCE of its plane (compile/clusters.ts).
function checkFlat<T extends { kind: string; flat: boolean }>(ctx: z.core.ParsePayload<T>): void {
  if (ctx.value.flat && ctx.value.kind !== "ring") {
    ctx.issues.push({ code: "custom", message: "flat applies to a ring only.", input: ctx.value, path: ["flat"] });
  }
}

const clusterRule = acceptAliases(
  z.pipe(
    z.transform(clusterSizeDefaults),
    z
      .strictObject({
        kind: z.enum(["molecule", "ring"]),
        // A set: sorted, duplicates dropped, and at least one left.
        atoms: nameSet,
        match: ruleMatch,
        min_distance: distance,
        max_distance: distance,
        min_size: clusterSize,
        max_size: z.nullable(clusterSize),
        flat: z._default(z.boolean(), false),
        visible: z._default(z.boolean(), true),
        // Left out (null), the cluster takes the resolved color of its first atom label.
        color: z._default(z.nullable(rgb), null),
        material: z._default(z.string(), POLYHEDRON_MATERIAL),
        name: z._default(z.nullable(z.string()), null),
      })
      .check(checkWindow, checkSizes, checkFlat),
  ),
  ["min_distance", "max_distance"],
);

// The axes the cell repeats along: cell.periodic when the config sets it, else the structure file's pbc. The one rule the
// compile and the panel both use (Python: resolved_periodic).
// A config whose cell has its periodic flags resolved against a structure's pbc (withPbc). The motion code reads the flags of
// the scene it bakes, so it takes this type, and the one place that resolves them is withPbc.
export type ResolvedCell = CellConfig & { periodic: [boolean, boolean, boolean] };
// The scheme of a resolved config is a scheme id, never "auto": Auto is decided by the file's pbc (schemeOfPbc).
export type ResolvedConfig = SceneConfig & { cell: ResolvedCell };

// The cell a config's neighbor source is built from, as a key: the periodic flags it resolves to against the
// structure's pbc. An inherited triple and the same triple written out give the same key, so they share a source.
export function cellKey(config: SceneConfig, pbc: readonly boolean[]): string {
  return JSON.stringify(resolvedPeriodic(config.cell, pbc));
}

// The config with its periodic flags resolved against `pbc` (resolvedPeriodic).
export function withPbc(config: SceneConfig, pbc: readonly boolean[]): ResolvedConfig {
  const periodic = resolvedPeriodic(config.cell, pbc);
  return {
    ...config,
    cell: { ...config.cell, periodic },
    scheme: { ...config.scheme, atoms: schemeOfPbc(config.scheme.atoms, pbc) },
  };
}

export function resolvedPeriodic(
  cell: { periodic?: readonly boolean[] | null },
  pbc: readonly boolean[],
): [boolean, boolean, boolean] {
  const periodic = cell.periodic ?? pbc;
  return [periodic[0], periodic[1], periodic[2]];
}

const cellConfig = acceptAliases(
  z.strictObject({
    // Left out (or null), the structure file's pbc decides (resolvedPeriodic). Python's CellConfig.periodic is the same.
    periodic: z._default(z.nullable(z.tuple([z.boolean(), z.boolean(), z.boolean()])), null),
    cartesian_limits: z._default(z.nullable(axisRanges("limits", false)), null),
    // A fractional tolerance: finite, and below half a cell.
    eps: z._default(
      finite.check(
        z.gte(0, { error: "Input should be greater than or equal to 0" }),
        z.lt(0.5, { error: "Input should be less than 0.5" }),
      ),
      DEFAULT_EPS,
    ),
    // The window: a range in fractions of the unit cell per axis, which may go below 0 or past 1 on a periodic axis;
    // an axis left out is [0, 1].
    box: z._default(axisRanges("box", true), {}),
    // Place each molecule by its center, so it shows whole on the side its center is on (compile/molecules.ts).
    whole_molecules: z._default(z.boolean(), false),
  }),
  ["cartesian_limits"],
);

const displacementConfig = z.strictObject({
  enabled: z._default(z.boolean(), false),
  style: z._default(z.string(), "arrow"),
  scale: z._default(float, 1),
  // An empty string means no file.
  data_file: z._default(
    z.pipe(
      z.transform((value: unknown) => value || null),
      z.nullable(z.string()),
    ),
    null,
  ),
  // Draw arrows on hidden atoms too, e.g. O hidden behind polyhedron corners.
  include_hidden: z._default(z.boolean(), false),
  // Only the corners of these polyhedra; default: highlight.shell_of.
  shell_of: z._default(z.nullable(refOrList), null),
  inward: z._default(z.enum(["outside", "inside"]), "outside"),
});

const labelsConfig = z.strictObject({
  file: z._default(z.nullable(z.string()), null),
  labeler: z._default(z.nullable(z.string()), null),
  // label -> element symbol: a label with an entry takes that element (compile/labels.ts applyLabelElements).
  elements: z._default(z.record(z.string(), elementSymbolText), {}),
});

const selectConfig = z.strictObject({
  labels: z._default(z.array(z.string()), []),
  indices: z._default(z.array(z.int()), []),
  shell_of: z._default(z.nullable(ref), null),
});

const highlightConfig = z.strictObject({
  shell_of: z._default(z.nullable(refOrList), null),
  ghost_opacity: z._default(unit, 0.35),
  ghost_saturation: z._default(unit, 0.3),
  ghost_value: z._default(unit, 0.95),
});

// How bonds and polyhedra form and break in a trajectory (docs/plans/motion.md §4): a bond forms below its rule's max
// distance and breaks only above max × (1 + hysteresis); a form or a break that reverses within `debounce` frames is
// ignored. An atom that diffuses across the box edge follows the window rule: its periodic image is drawn while inside
// the box, and the atom is not drawn outside it unless a bond or polyhedron holds it.
const nonNegativeInt = z.int().check(z.gte(0, { error: "Input should be greater than or equal to 0" }));
const motionConfig = z.strictObject({
  hysteresis: z._default(unit, 0.05),
  debounce: z._default(nonNegativeInt, 3),
});

// The color schemes: what the atoms take their color and radius from ("auto": VESTA for a crystal, Jmol for a molecule,
// or a scheme id), and how bonds are colored ("atoms": two halves in the end atoms' colors, "gray", or "white"). Python: SchemeConfig.
const schemeIds: readonly string[] = SCHEMES.map((scheme) => scheme.id);
const schemeAtoms = z.custom<string>(
  (value) => value === "auto" || (typeof value === "string" && schemeIds.includes(value)),
  {
    error: `scheme.atoms must be auto or one of ${[...schemeIds].sort().join(", ")}.`,
  },
);
const schemeConfig = z.strictObject({
  atoms: z._default(schemeAtoms, "auto"),
  bonds: z._default(z.enum(["atoms", "gray", "white"]), "atoms"),
});

const sceneConfig = acceptAliases(
  z.strictObject({
    // The structure file, relative to the config file. A structure given to the page or the CLI overrides it.
    structure: z._default(z.nullable(z.string()), null),
    // LAMMPS type number -> species label, for LAMMPS data and dump files (structure/fastatoms.ts readStructure).
    types: z._default(lammpsTypes, {}),
    elements: z._default(z.record(z.string(), elementStyle), {}),
    element_styles: z._default(elementStyles, {}),
    scheme: z.prefault(schemeConfig, {}),
    materials: z._default(z.record(z.string(), materialStyle), {}),
    cell: z.prefault(cellConfig, {}),
    bonds: z._default(z.array(bondRule), []),
    polyhedra: z._default(z.array(polyhedronRule), []),
    clusters: z._default(z.array(clusterRule), []),
    displacements: z.prefault(displacementConfig, {}),
    labels: z.prefault(labelsConfig, {}),
    select: z.prefault(selectConfig, {}),
    highlight: z.prefault(highlightConfig, {}),
    motion: z.prefault(motionConfig, {}),
  }),
  ["cell"],
);

export type MaterialStyle = z.output<typeof materialStyle>;
export type ElementStyle = z.output<typeof elementStyle>;
// The style an atom is drawn with: every field has a value (style-resolve.ts styleFor).
export type ResolvedStyle = { [K in keyof ElementStyle]-?: NonNullable<ElementStyle[K]> };
export type RuleMatch = z.output<typeof ruleMatch>;
export type SchemeConfig = z.output<typeof schemeConfig>;
export type BondRule = z.output<typeof bondRule>;
export type PolyhedronRule = z.output<typeof polyhedronRule>;
export type ClusterRule = z.output<typeof clusterRule>;
export type CellConfig = Omit<z.output<typeof cellConfig>, "box" | "cartesian_limits"> & {
  box: AxisRanges;
  cartesian_limits: CartesianLimits | null;
};
export type DisplacementConfig = z.output<typeof displacementConfig>;
export type LabelsConfig = z.output<typeof labelsConfig>;
export type SelectConfig = z.output<typeof selectConfig>;
export type HighlightConfig = z.output<typeof highlightConfig>;
export type MotionConfig = z.output<typeof motionConfig>;
export type SceneConfig = Omit<z.output<typeof sceneConfig>, "cell" | "materials"> & {
  cell: CellConfig;
  materials: Record<string, MaterialStyle>;
};

// The default materials. The page and the compile merge these under the user's materials (a user material of the same
// name replaces the whole entry, it does not merge into it).
export const DEFAULT_MATERIALS: Readonly<Record<string, MaterialStyle>> = Object.fromEntries(
  Object.entries({
    matte: { roughness: 0.6 },
    bond: { base_color: DEFAULT_BOND_COLOR },
    polyhedron: { base_color: DEFAULT_POLYHEDRON_COLOR, roughness: 0.2, alpha: 1 },
    metal: { roughness: 0.15, metallic: 0.9 },
    glass: { roughness: 0.05, alpha: 0.2 },
  } as Record<string, Partial<MaterialStyle>>).map(([name, style]) => [name, z.parse(materialStyle, style)]),
);

// The key of the element styles' fallback entry: the style of an element with no entry of its own.
export const DEFAULT_ELEMENT_KEY = "default";

// The built-in style, under every entry.
export function defaultElementStyle(): ResolvedStyle {
  return { visible: true, representation: "sphere", radius: 0.35, color: [...DEFAULT_GRAY], material: "matte" };
}

export function defaultMaterialStyle(): MaterialStyle {
  return z.parse(materialStyle, {});
}

// A built-in material (DEFAULT_MATERIALS) that leaves its base_color out takes its own built-in color, not the generic
// gray. config.py does the same in its materials validator.
function withBuiltinColors(raw: unknown): unknown {
  if (!isObject(raw) || !isObject(raw.materials)) return raw;
  const materials = Object.fromEntries(
    Object.entries(raw.materials).map(([name, style]) =>
      isObject(style) && !("base_color" in style) && Object.hasOwn(DEFAULT_MATERIALS, name)
        ? [name, { ...style, base_color: DEFAULT_MATERIALS[name].base_color }]
        : [name, style],
    ),
  );
  return { ...raw, materials };
}

// Validates a config, then merges the default materials under the user's. The materials keep their order: the defaults,
// then the user's names in file order. Known gap: a JS object keeps integer-like keys first, and the parsed file has
// already lost the order, so a material named "1" lands before the others. Names that are not integers keep their order
// (test_ts_config pins it). An ordered JSON parser would be needed for the rest; none is built.
export function parseSceneConfig(raw: unknown): SceneConfig {
  const parsed = z.safeParse(sceneConfig, withBuiltinColors(raw));
  if (!parsed.success) throw configError(parsed.error, raw);
  return {
    ...parsed.data,
    materials: { ...structuredClone(DEFAULT_MATERIALS), ...parsed.data.materials },
  };
}

// A JSON or TOML file, by its name, that holds an object, validated as a config.
export function loadSceneConfig(name: string, text: string): SceneConfig {
  const raw = readData(name, text);
  if (!isObject(raw)) {
    throw new ConfigError(`config file ${name} must contain an object (a JSON object or a TOML table).`);
  }
  return parseSceneConfig(raw);
}

// Whether a selection restricts the atoms shown: a label, an index or a shell.
export function selectIsActive(select: SelectConfig): boolean {
  return select.labels.length > 0 || select.indices.length > 0 || select.shell_of !== null;
}

// The refs a `shell_of` value names: none is no refs, a list is its items, one value is a list of one.
function asRefs(value: AtomRef | AtomRef[] | null): AtomRef[] {
  if (value === null) return [];
  return Array.isArray(value) ? [...value] : [value];
}

// The atom refs a displacement's `shell_of` names.
export function displacementRefs(displacements: DisplacementConfig): AtomRef[] {
  return asRefs(displacements.shell_of);
}

// The atom refs a highlight's `shell_of` names.
export function highlightRefs(highlight: HighlightConfig): AtomRef[] {
  return asRefs(highlight.shell_of);
}
