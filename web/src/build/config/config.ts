// The compile config, the user's config file as zod/mini schemas: the models, their JSON aliases (min, max, cells,
// limits), RGB coercion, defaults and validators. Field names are the config's keys in snake_case. Input takes the
// aliases, and error paths name the key the user wrote. Unset optional keys are null here. Errors live in
// config-errors.ts; writing a config back out lives in config-export.ts. The `types` schema is in config-types.ts.

import * as z from "zod/mini";
import { SCHEMES } from "@/build/schemes/registry";
import { schemeOf } from "@/build/schemes/structure-kind";
import { cloneJson } from "@/core/lib/clone-json";
import { type InputConvention } from "@/core/model/config";
import { elementSymbol } from "@/core/model/elements";
import { type Color, type Range } from "@/core/model/ids";
import { type Structure } from "@/read/structure/structure";
import { ALIASES, ConfigError, configError, isObject } from "./config-errors";
import { DEFAULTS, type Resolved, resolveConfig } from "./config-resolve";
import { elementSymbolText, lammpsTypes } from "./config-types";
import { readData } from "./datafile";

export type BondStyle = "solid" | "dashed" | "dotted";
export type Axis = "a" | "b" | "c"; // a cell vector (the box)
export type CartesianAxis = "x" | "y" | "z"; // the limits
export type AxisRanges = Partial<Record<Axis, Range>>;
export type CartesianLimits = Partial<Record<CartesianAxis, Range>>;
// An atom reference: a unit-cell atom index, or "5+1_0_0" for an image (selection.parse_site_ref).
export type AtomRef = number | string;

const BOX_AXES: readonly string[] = ["a", "b", "c"];
const LIMIT_AXES: readonly string[] = ["x", "y", "z"];

// The color of a bond in the "white" scheme (a rule with its own color keeps it).
export const BOND_WHITE: Color = DEFAULTS.bond_white as Color;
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

// A bond or polyhedron rule's window is optional as a pair: both bounds make a geometry rule, neither a style rule
// (docs/design/cascade.md, "Geometry rules" and "Style cascade"). One bound alone is an error at the rule.
function checkPairWindow(ctx: z.core.ParsePayload<Partial<DistanceWindow>>): void {
  const { min_distance: low, max_distance: high } = ctx.value;
  if (low === undefined && high === undefined) return;
  if (low === undefined || high === undefined) {
    ctx.issues.push({
      code: "custom",
      message: "min and max are both needed for a geometry rule; a rule with neither is a style rule.",
      input: ctx.value,
    });
    return;
  }
  if (low > high)
    ctx.issues.push({ code: "custom", message: "min must be <= max.", input: ctx.value, path: ["max_distance"] });
}

// A polyhedron geometry rule (both bounds) names its ligands; a style rule may leave them out.
function checkGeometryLigands(ctx: z.core.ParsePayload<{ min_distance?: number; ligands?: string[] }>): void {
  if (ctx.value.min_distance !== undefined && ctx.value.ligands === undefined) {
    ctx.issues.push({ code: "custom", message: "ligands are needed for a geometry rule.", input: ctx.value });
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
  type: z.optional(z.string()),
  base_color: z.optional(rgb),
  roughness: z.optional(float),
  metallic: z.optional(float),
  alpha: z.optional(float),
});

// The fields a style entry sets: a label's own entry (`elements`) or an element's (`element_styles`). A field it leaves out is
// null: the next layer gives it (style-resolve.ts styleFor).
const elementStyle = z.strictObject({
  visible: z.optional(z.nullable(z.boolean())),
  representation: z.optional(z.nullable(z.string())),
  radius: z.optional(z.nullable(radius)),
  color: z.optional(z.nullable(rgb)),
  material: z.optional(z.nullable(z.string())),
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
const ruleMatch = z.optional(z.enum(["labels", "elements"]));

const bondRule = acceptAliases(
  z
    .strictObject({
      a: z.string(),
      b: z.string(),
      match: ruleMatch,
      // Both bounds make a geometry rule; neither makes a style rule (checkPairWindow).
      min_distance: z.optional(distance),
      max_distance: z.optional(distance),
      // Labels or element symbols the rule leaves out (CSS's :not). Names are read as the rule's match reads them.
      except: z.optional(z.nullable(nameSet)),
      radius: z.optional(radius),
      // Left out (null), the bond follows the scheme: two halves in its atoms' colors, or the material's gray.
      color: z.optional(z.nullable(rgb)),
      material: z.optional(z.string()),
      visible: z.optional(z.boolean()),
      // dashed or dotted, e.g. for hydrogen bonds
      style: z.optional(z.enum(["solid", "dashed", "dotted"])),
      // none: add no atom for this bond. ends: also show an end outside the box (one hop). polyhedra: ends, plus
      // complete this bond for atoms pulled in as polyhedron ligands (one more hop).
      complete: z.optional(z.enum(["none", "ends", "polyhedra"])),
    })
    .check(checkPairWindow),
  ["min_distance", "max_distance"],
);

const polyhedronRule = acceptAliases(
  z
    .strictObject({
      center: z.string(),
      // A set of names, stored sorted and unique.
      // A style rule may leave the ligands out: it then styles every hull of its center.
      ligands: z.optional(nameSet),
      match: ruleMatch,
      // Both bounds make a geometry rule; neither makes a style rule (checkPairWindow).
      min_distance: z.optional(distance),
      max_distance: z.optional(distance),
      except: z.optional(z.nullable(nameSet)),
      min_coordination: z.optional(z.int()),
      max_coordination: z.optional(z.nullable(z.int())),
      visible: z.optional(z.boolean()),
      // Left out (null), the polyhedron takes the resolved color of its center label.
      color: z.optional(z.nullable(rgb)),
      material: z.optional(z.string()),
      name: z.optional(z.nullable(z.string())),
      // In a trajectory a polyhedron keeps its faces while its ligand set holds; a changed set gives a new polyhedron, with
      // faces from the hull at that run's start (motion-polyhedra.ts). Both modes behave the same: only per_frame_topology
      // differs ({"0": id} for locked, null for adaptive).
      topology_mode: z.optional(
        z.pipe(
          z.transform((value: unknown) => String(value).toLowerCase()),
          z.enum(["topology_locked", "topology_adaptive"], {
            error: "topology_mode must be topology_locked or topology_adaptive.",
          }),
        ),
      ),
      // Also build this polyhedron for centers that are boundary images (e.g. the 8 corner copies).
      image_centers: z.optional(z.boolean()),
      // Hide the bonds between this polyhedron's center and its ligands, and the center itself, since the polyhedron
      // draws them. A key of the rule: nothing is written into the bonds' own `visible`.
      hide_covered_bonds: z.optional(z.boolean()),
    })
    .check(checkPairWindow)
    .check(checkGeometryLigands),
  ["min_distance", "max_distance"],
);

// The kind's sizes (defaults.json `cluster_sizes`) for each size key the rule leaves out. It runs before the fields are
// read, so the size checks see the sizes the cluster will have; a cluster's sizes are always present after the parse.
function clusterSizeDefaults(raw: unknown): unknown {
  if (!isObject(raw) || typeof raw.kind !== "string" || !Object.hasOwn(DEFAULTS.cluster_sizes, raw.kind)) return raw;
  const { min_size, max_size } = DEFAULTS.cluster_sizes[raw.kind as keyof typeof DEFAULTS.cluster_sizes];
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

// A ring only: flat keeps a ring only when every atom lies within RING_FLAT_TOLERANCE of its plane (build/compile/clusters.ts).
function checkFlat<T extends { kind: string; flat?: boolean }>(ctx: z.core.ParsePayload<T>): void {
  if (ctx.value.flat === true && ctx.value.kind !== "ring") {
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
        // Labels or element symbols the cluster leaves out. Names are read as the rule's match reads them.
        except: z.optional(z.nullable(nameSet)),
        min_distance: distance,
        max_distance: distance,
        min_size: clusterSize,
        max_size: z.nullable(clusterSize),
        flat: z.optional(z.boolean()),
        visible: z.optional(z.boolean()),
        // Left out (null), the cluster takes the resolved color of its first atom label.
        color: z.optional(z.nullable(rgb)),
        material: z.optional(z.string()),
        name: z.optional(z.nullable(z.string())),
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
// The scheme of a resolved config is a scheme id, never "auto": Auto is decided by the file's kind (schemeOf).
export type ResolvedConfig = SceneConfig & { cell: ResolvedCell };

// The config with its periodic flags resolved against the structure's pbc (resolvedPeriodic) and its Auto scheme against its kind.
export function withPbc(config: SceneConfig, structure: Structure): ResolvedConfig {
  const periodic = resolvedPeriodic(config.cell, structure.pbc);
  return {
    ...config,
    cell: { ...config.cell, periodic },
    scheme: { ...config.scheme, atoms: schemeOf(config.scheme.atoms, structure) },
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
    periodic: z.optional(z.nullable(z.tuple([z.boolean(), z.boolean(), z.boolean()]))),
    cartesian_limits: z.optional(z.nullable(axisRanges("limits", false))),
    // A fractional tolerance: finite, and below half a cell.
    eps: z.optional(
      finite.check(
        z.gte(0, { error: "Input should be greater than or equal to 0" }),
        z.lt(0.5, { error: "Input should be less than 0.5" }),
      ),
    ),
    // The window: a range in fractions of the unit cell per axis, which may go below 0 or past 1 on a periodic axis;
    // an axis left out is [0, 1].
    box: z.optional(axisRanges("box", true)),
    // Place each molecule by its center, so it shows whole on the side its center is on (engine/groups.ts). Left out
    // (null), the structure's kind decides: on for a molecule, off for a crystal (structure-kind.ts wholeMoleculesOf).
    whole_molecules: z.optional(z.nullable(z.boolean())),
  }),
  ["cartesian_limits"],
);

const displacementConfig = z.strictObject({
  enabled: z.optional(z.boolean()),
  style: z.optional(z.string()),
  scale: z.optional(float),
  // An empty string means no file.
  data_file: z.optional(
    z.pipe(
      z.transform((value: unknown) => value || null),
      z.nullable(z.string()),
    ),
  ),
  // Draw arrows on hidden atoms too, e.g. O hidden behind polyhedron corners.
  include_hidden: z.optional(z.boolean()),
  // Only the corners of these polyhedra; default: highlight.shell_of.
  shell_of: z.optional(z.nullable(refOrList)),
  inward: z.optional(z.enum(["outside", "inside"])),
});

const labelsConfig = z.strictObject({
  file: z.optional(z.nullable(z.string())),
  labeler: z.optional(z.nullable(z.string())),
  // label -> element symbol: a label with an entry takes that element (build/compile/labels.ts applyLabelElements).
  elements: z.optional(z.record(z.string(), elementSymbolText)),
});

const selectConfig = z.strictObject({
  labels: z.optional(z.array(z.string())),
  indices: z.optional(z.array(z.int())),
  shell_of: z.optional(z.nullable(ref)),
});

const highlightConfig = z.strictObject({
  shell_of: z.optional(z.nullable(refOrList)),
  ghost_opacity: z.optional(unit),
  ghost_saturation: z.optional(unit),
  ghost_value: z.optional(unit),
});

// How bonds and polyhedra form and break in a trajectory: a distance in the hold band inherits the last
// decision within `window` frames. Debounce smooths the resulting runs. An atom that diffuses across the box edge follows the window rule: its periodic image is drawn while inside
// the box, and the atom is not drawn outside it unless a bond or polyhedron holds it.
const nonNegativeInt = z.int().check(z.gte(0, { error: "Input should be greater than or equal to 0" }));
const motionConfig = z.strictObject({
  hysteresis: z.optional(unit),
  debounce: z.optional(nonNegativeInt),
  window: z.optional(z.int().check(z.gte(1, { error: "Input should be greater than or equal to 1" }))),
  // Each frame is moved so that the main molecule's center of mass sits at the display box's center (engine/centering.ts).
  // Left out (null): on for a molecule, off for a crystal (structure-kind.ts keepCenteredOf).
  keep_centered: z.optional(z.nullable(z.boolean())),
});

// How a structure's positions are read (R30): "unwrapped" takes an extended XYZ's positions as exact; "wrapped" or null lets the format decide.
// Python: InputConfig.
const INPUT_CONVENTIONS = ["wrapped", "unwrapped"] as const satisfies readonly InputConvention[];
const inputConfig = z.strictObject({
  convention: z.optional(z.nullable(z.enum(INPUT_CONVENTIONS))),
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
  atoms: z.optional(schemeAtoms),
  bonds: z.optional(z.enum(["atoms", "gray", "white"])),
});

// How bonds are detected from a structure's covalent radii: the window's tolerance (a fraction of the radius sum) and whether
// metal-metal pairs get a window. The page's Detect action reads them. Python: DetectionConfig.
const detectionConfig = z.strictObject({
  tolerance: z.optional(
    finite.check(
      z.gte(0, { error: "Input should be greater than or equal to 0" }),
      z.lte(0.5, { error: "Input should be less than or equal to 0.5" }),
    ),
  ),
  metal_pairs: z.optional(z.boolean()),
});

const sceneConfig = acceptAliases(
  z.strictObject({
    // The structure file, relative to the config file. A structure given to the page or the CLI overrides it.
    structure: z.optional(z.nullable(z.string())),
    // LAMMPS type number -> species label, for LAMMPS data and dump files (the head read, read/structure/head.ts).
    types: z.optional(lammpsTypes),
    elements: z.optional(z.record(z.string(), elementStyle)),
    element_styles: z.optional(elementStyles),
    scheme: z.optional(schemeConfig),
    materials: z.optional(z.record(z.string(), materialStyle)),
    cell: z.optional(cellConfig),
    bonds: z.optional(z.array(bondRule)),
    polyhedra: z.optional(z.array(polyhedronRule)),
    clusters: z.optional(z.array(clusterRule)),
    displacements: z.optional(displacementConfig),
    labels: z.optional(labelsConfig),
    select: z.optional(selectConfig),
    highlight: z.optional(highlightConfig),
    motion: z.optional(motionConfig),
    input: z.optional(inputConfig),
    detection: z.optional(detectionConfig),
  }),
  ["cell"],
);

// What a parse gives: the keys the config sets, and nothing else. An absent key is undefined, an explicit null stays null
// (so a nested field can say "set to nothing"). resolveConfig fills the rest from defaults.json.
export type ParsedConfig = z.output<typeof sceneConfig>;
export type MaterialStyle = Resolved<z.output<typeof materialStyle>>;
export type ElementStyle = Resolved<z.output<typeof elementStyle>>;
// The style an atom is drawn with: every field has a value (style-resolve.ts styleFor).
export type ResolvedStyle = { [K in keyof ElementStyle]-?: NonNullable<ElementStyle[K]> };
export type RuleMatch = NonNullable<z.output<typeof ruleMatch>>;
export type BondRule = Resolved<z.output<typeof bondRule>>;
export type PolyhedronRule = Resolved<z.output<typeof polyhedronRule>>;
// A style rule: a bond or polyhedron rule with no window (both bounds null). It styles the geometry rules' matches
// (docs/design/cascade.md, "Style cascade"); it draws nothing, so it has no window.
export type BondStyleRule = Omit<BondRule, "min_distance" | "max_distance"> & {
  min_distance: null;
  max_distance: null;
};
export type PolyhedronStyleRule = Omit<PolyhedronRule, "min_distance" | "max_distance" | "ligands"> & {
  min_distance: null;
  max_distance: null;
  ligands?: string[];
};
export type ClusterRule = Resolved<z.output<typeof clusterRule>>;
export type CellConfig = Omit<Resolved<z.output<typeof cellConfig>>, "box" | "cartesian_limits"> & {
  box: AxisRanges;
  cartesian_limits: CartesianLimits | null;
};
export type SelectConfig = Resolved<z.output<typeof selectConfig>>;
// The resolved config: `bonds` and `polyhedra` hold the geometry rules (both bounds), the window-less rules are in the
// style lists. The compile reads the geometry lists only.
export type SceneConfig = Omit<Resolved<ParsedConfig>, "cell" | "materials" | "bonds" | "polyhedra"> & {
  cell: CellConfig;
  materials: Record<string, MaterialStyle>;
  bonds: BondRule[];
  bond_styles: BondStyleRule[];
  polyhedra: PolyhedronRule[];
  polyhedron_styles: PolyhedronStyleRule[];
};

// The key of the element styles' fallback entry: the style of an element with no entry of its own.
export const DEFAULT_ELEMENT_KEY = "default";

// The built-in style, under every entry.
export function defaultElementStyle(): ResolvedStyle {
  return cloneJson(DEFAULTS.element_style) as ResolvedStyle;
}

export function defaultMaterialStyle(): MaterialStyle {
  return cloneJson(DEFAULTS.material) as MaterialStyle;
}

// Validates a config and keeps what it sets: absent keys stay absent, nulls stay null. Errors name the key the user wrote.
export function parseConfigPresence(raw: unknown): ParsedConfig {
  const parsed = z.safeParse(sceneConfig, raw);
  if (!parsed.success) throw configError(parsed.error, raw);
  return parsed.data;
}

// Validates a config and resolves it: what the config sets, and the defaults for the rest (resolveConfig).
export function parseSceneConfig(raw: unknown): SceneConfig {
  return resolveConfig(parseConfigPresence(raw)) as SceneConfig;
}

// The rule lists detection fills when a config leaves them out (build/detect/detected-lists.ts).
export const DETECTED_LISTS = ["bonds", "polyhedra", "clusters"] as const;
export type DetectedList = (typeof DETECTED_LISTS)[number];

// A config file, read: the resolved config, and the detected lists the file leaves out (an explicit empty list is the
// author's choice, not an absent one).
export interface ConfigFile {
  config: SceneConfig;
  absent: DetectedList[];
}

// A JSON or TOML file, by its name, that holds an object, validated as a config.
export function loadConfigFile(name: string, text: string): ConfigFile {
  const raw = readData(name, text);
  if (!isObject(raw)) {
    throw new ConfigError(`config file ${name} must contain an object (a JSON object or a TOML table).`);
  }
  const parsed = parseConfigPresence(raw);
  return {
    config: resolveConfig(parsed) as SceneConfig,
    absent: DETECTED_LISTS.filter((list) => parsed[list] === undefined),
  };
}

// Whether a selection restricts the atoms shown: a label, an index or a shell.
export function selectIsActive(select: SelectConfig): boolean {
  return select.labels.length > 0 || select.indices.length > 0 || select.shell_of !== null;
}
