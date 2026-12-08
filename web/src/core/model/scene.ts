// Scene schema v6 (docs/plans/phase-4-contract.md §6): the wire types and the validator, the one scene document the page reads.
import { type Vec3 } from "./ids";
import { type CellBox, type Material } from "./scene-shapes";
import { SCENE_SCHEMA_VERSION } from "./scene-version";

export type LineStyle = "solid" | "dashed" | "dotted";
export type TopologyKind = "hull" | "ring";
export type TopologyMode = "topology_locked" | "topology_adaptive";
export type ArrowMode = "arrow" | "line";
export type ArrowAnchor = "tail" | "tip";
export type Face = [number, number, number];

// The keys an object has (the validator's table): each required key must be present, each optional key may be absent.
export interface KeySpec {
  required: readonly string[];
  optional: readonly string[];
}

// Each list is in config order. A rule's entry is its name, or null for an unnamed polyhedron or cluster rule. A bond
// rule always has a name (an unnamed one is "a-b").
export interface Rules {
  bonds: string[];
  polyhedra: (string | null)[];
  clusters: (string | null)[];
}

// `ref` is what the user types ("5", "5+1_0_0"); empty for a computed point.
export interface Point {
  key: string;
  element: string;
  label?: string;
  position: Vec3;
  fractional: Vec3;
  ref: string;
}

export interface Topology {
  key: string;
  kind: TopologyKind;
  points: string[];
  faces: Face[];
}

export interface Atom {
  key: string;
  point: string;
  radius: number;
  material: string;
}

interface BondBase {
  key: string;
  entity: string;
  points: [string, string];
  rule: number;
  radius: number;
  line_style: LineStyle;
}
// One material for the whole bond, or one per endpoint (materials[0] belongs to points[0]).
export type Bond = BondBase & ({ material: string } | { materials: [string, string] });

export interface Polyhedron {
  key: string;
  entity: string;
  name: string;
  center: string;
  ligands: string[];
  rule: number;
  topology: string;
  mode: TopologyMode;
  material: string;
}

export interface Cluster {
  key: string;
  entity: string;
  members: string[];
  centroid: string;
  rule: number;
  topology: string;
  material: string;
}

export interface Arrow {
  key: string;
  entity: string;
  point: string;
  vector: Vec3;
  mode: ArrowMode;
  anchor: ArrowAnchor;
  radius: number;
  material: string;
}

export interface Scene {
  schema_version: number;
  cell: CellBox;
  origin: Vec3;
  display_box: CellBox;
  made_up_box: CellBox | null; // null when the file has a cell (R8)
  source_comment: string;
  rules: Rules;
  materials: Record<string, Material>;
  points: Point[];
  topologies: Topology[];
  atoms: Atom[];
  bonds: Bond[];
  polyhedra: Polyhedron[];
  clusters: Cluster[];
  arrows: Arrow[];
}

// ---- Keys and entities (§6.2). Each parser says whether a text has the shape; the validator needs no values from them.

const INT = /^\d+$/;
const IMAGE = /^\d+@-?\d+,-?\d+,-?\d+$/; // atom image: "<atom>@<n0>,<n1>,<n2>"
const SHIFT = /^-?\d+,-?\d+,-?\d+$/; // bond entity's image shift: "<S0>,<S1>,<S2>"

function isInt(text: string): boolean {
  return INT.test(text);
}

function isImage(text: string): boolean {
  return IMAGE.test(text);
}

// "<rule>|<member images>": a cluster's or a ring's instance key, and the entity of both.
function isClusterKey(text: string): boolean {
  const [rule, ...members] = text.split("|");
  return isInt(rule) && members.length > 0 && members.every(isImage);
}

// A computed point is "c:" plus its cluster's key; any other point is an atom image.
function isPointKey(text: string): boolean {
  return text.startsWith("c:") ? isClusterKey(text.slice(2)) : isImage(text);
}

// "<pointA>|<pointB>|<rule>"
function isBondKey(text: string): boolean {
  const parts = text.split("|");
  return parts.length === 3 && isImage(parts[0]) && isImage(parts[1]) && isInt(parts[2]);
}

// "<A>|<B>|<S0>,<S1>,<S2>|<rule>" with A and B atoms
function isBondEntity(text: string): boolean {
  const parts = text.split("|");
  return parts.length === 4 && isInt(parts[0]) && isInt(parts[1]) && SHIFT.test(parts[2]) && isInt(parts[3]);
}

// "<center point>|<rule>|<relative ligand images>|<oriented triangles>", with 0 | 0 for a structure.
function isPolyhedronKey(text: string): boolean {
  const [center, rule, epoch, hull, extra] = text.split("|");
  if (!isImage(center) || !isInt(rule) || hull === undefined || extra !== undefined) return false;
  return (isInt(epoch) && isInt(hull)) || (epoch.split(";").every(isImage) && hull.split(";").every(isFaceKey));
}

function isFaceKey(text: string): boolean {
  const corners = text.split(",");
  return corners.length === 3 && corners.every(isInt);
}

// "<center atom>|<rule>"
function isPolyhedronEntity(text: string): boolean {
  const parts = text.split("|");
  return parts.length === 2 && isInt(parts[0]) && isInt(parts[1]);
}

// "t:" plus the instance key of the polyhedron or cluster that owns the topology.
function isTopologyKey(text: string): boolean {
  if (!text.startsWith("t:")) return false;
  const owner = text.slice(2);
  return isPolyhedronKey(owner) || isClusterKey(owner);
}

// "<start point>|<group>"
function isArrowKey(text: string): boolean {
  const parts = text.split("|");
  return parts.length === 2 && isImage(parts[0]) && isInt(parts[1]);
}

// "<atom>|<group>"
function isArrowEntity(text: string): boolean {
  const parts = text.split("|");
  return parts.length === 2 && isInt(parts[0]) && isInt(parts[1]);
}

// ---- The validator. Stage one checks each object's keys; stage two runs only on a document of the right shape.

const TOP_KEYS: KeySpec = {
  required: [
    "schema_version",
    "cell",
    "origin",
    "display_box",
    "made_up_box",
    "source_comment",
    "rules",
    "materials",
    "points",
    "topologies",
    "atoms",
    "bonds",
    "polyhedra",
    "clusters",
    "arrows",
  ],
  optional: [],
};
const BOX_KEYS: KeySpec = { required: ["origin", "vectors"], optional: [] };
const RULE_KEYS: KeySpec = { required: ["bonds", "polyhedra", "clusters"], optional: [] };
const MATERIAL_KEYS: KeySpec = { required: ["type", "base_color", "roughness", "metallic", "alpha"], optional: [] };
const POINT_KEYS: KeySpec = { required: ["key", "element", "position", "fractional", "ref"], optional: ["label"] };
const TOPOLOGY_KEYS: KeySpec = { required: ["key", "kind", "points", "faces"], optional: [] };
const ATOM_KEYS: KeySpec = { required: ["key", "point", "radius", "material"], optional: [] };
const BOND_KEYS: KeySpec = {
  required: ["key", "entity", "points", "rule", "radius", "line_style"],
  optional: ["material", "materials"],
};
const POLYHEDRON_KEYS: KeySpec = {
  required: ["key", "entity", "name", "center", "ligands", "rule", "topology", "mode", "material"],
  optional: [],
};
const CLUSTER_KEYS: KeySpec = {
  required: ["key", "entity", "members", "centroid", "rule", "topology", "material"],
  optional: [],
};
const ARROW_KEYS: KeySpec = {
  required: ["key", "entity", "point", "vector", "mode", "anchor", "radius", "material"],
  optional: [],
};

// Unknown keys are errors, and a missing key too. Optional keys may be absent.
function checkKeys(value: object, path: string, spec: KeySpec): string[] {
  const allowed = new Set([...spec.required, ...spec.optional]);
  const errors = Object.keys(value)
    .filter((key) => !allowed.has(key))
    .map((key) => `${path}: unknown key "${key}"`);
  for (const key of spec.required) {
    if (!(key in value)) errors.push(`${path}: missing key "${key}"`);
  }
  return errors;
}

function checkEach(name: string, items: object[], spec: KeySpec): string[] {
  return items.flatMap((item, i) => checkKeys(item, `${name}[${i}]`, spec));
}

type Kind = "string" | "number" | "list" | "object";
const IS: Record<Kind, (value: unknown) => boolean> = {
  string: (value) => typeof value === "string",
  number: (value) => typeof value === "number",
  list: (value) => Array.isArray(value),
  object: (value) => typeof value === "object" && value !== null && !Array.isArray(value),
};

// The kind of each field the scene declares, checked before any key or value is read, so a wrong-typed field is named by its path.
const SCENE_TYPES: Record<string, Kind> = {
  schema_version: "number",
  cell: "object",
  origin: "list",
  display_box: "object",
  source_comment: "string",
  rules: "object",
  materials: "object",
  points: "list",
  topologies: "list",
  atoms: "list",
  bonds: "list",
  polyhedra: "list",
  clusters: "list",
  arrows: "list",
};
const RULE_TYPES: Record<string, Kind> = { bonds: "list", polyhedra: "list", clusters: "list" };
const ITEM_TYPES: Record<string, Record<string, Kind>> = {
  points: { key: "string", element: "string", label: "string", position: "list", fractional: "list" },
  topologies: { key: "string", kind: "string", points: "list", faces: "list" },
  atoms: { key: "string", point: "string", radius: "number", material: "string" },
  bonds: {
    key: "string",
    entity: "string",
    points: "list",
    rule: "number",
    radius: "number",
    line_style: "string",
    material: "string",
    materials: "list",
  },
  polyhedra: {
    key: "string",
    entity: "string",
    name: "string",
    center: "string",
    ligands: "list",
    rule: "number",
    topology: "string",
    mode: "string",
    material: "string",
  },
  clusters: {
    key: "string",
    entity: "string",
    members: "list",
    centroid: "string",
    rule: "number",
    topology: "string",
    material: "string",
  },
  arrows: {
    key: "string",
    entity: "string",
    point: "string",
    vector: "list",
    mode: "string",
    anchor: "string",
    radius: "number",
    material: "string",
  },
};

// What a field of this kind must be, in a message.
function wantText(kind: Kind): string {
  return kind === "object" ? "expected an object" : `expected a ${kind}`;
}

// The errors of the declared fields of one object that are present with the wrong kind.
function fieldErrors(value: object, path: string, kinds: Record<string, Kind>): string[] {
  return Object.entries(kinds)
    .filter(([key, kind]) => key in value && !IS[kind]((value as Record<string, unknown>)[key]))
    .map(([key, kind]) => `${path}.${key}: ${wantText(kind)}`);
}

function checkTypes(doc: Scene): string[] {
  const top = Object.entries(SCENE_TYPES)
    .filter(([key, kind]) => key in doc && !IS[kind]((doc as unknown as Record<string, unknown>)[key]))
    .map(([key, kind]) => `${key}: ${wantText(kind)}`);
  if (top.length > 0) return top;
  const errors: string[] = [];
  if (doc.made_up_box !== null && !IS.object(doc.made_up_box)) errors.push("made_up_box: expected an object");
  if (IS.object(doc.rules)) errors.push(...fieldErrors(doc.rules, "rules", RULE_TYPES));
  if (IS.object(doc.materials)) {
    for (const [id, material] of Object.entries(doc.materials)) {
      if (!IS.object(material)) errors.push(`materials.${id}: expected an object`);
    }
  }
  for (const [name, kinds] of Object.entries(ITEM_TYPES)) {
    (doc as unknown as Record<string, unknown[]>)[name].forEach((item, i) => {
      const path = `${name}[${i}]`;
      if (!IS.object(item)) errors.push(`${path}: expected an object`);
      else errors.push(...fieldErrors(item as object, path, kinds));
    });
  }
  return errors;
}

function checkShape(doc: Scene): string[] {
  const types = checkTypes(doc);
  if (types.length > 0) return types;
  const top = checkKeys(doc, "scene", TOP_KEYS);
  if (top.length > 0) return top;
  return [
    ...checkKeys(doc.cell, "cell", BOX_KEYS),
    ...checkKeys(doc.display_box, "display_box", BOX_KEYS),
    ...(doc.made_up_box === null ? [] : checkKeys(doc.made_up_box, "made_up_box", BOX_KEYS)),
    ...checkKeys(doc.rules, "rules", RULE_KEYS),
    ...Object.entries(doc.materials).flatMap(([id, m]) => checkKeys(m, `materials.${id}`, MATERIAL_KEYS)),
    ...checkEach("points", doc.points, POINT_KEYS),
    ...checkEach("topologies", doc.topologies, TOPOLOGY_KEYS),
    ...checkEach("atoms", doc.atoms, ATOM_KEYS),
    ...checkEach("bonds", doc.bonds, BOND_KEYS),
    ...checkEach("polyhedra", doc.polyhedra, POLYHEDRON_KEYS),
    ...checkEach("clusters", doc.clusters, CLUSTER_KEYS),
    ...checkEach("arrows", doc.arrows, ARROW_KEYS),
  ];
}

const COLLECTIONS = ["points", "topologies", "atoms", "bonds", "polyhedra", "clusters", "arrows"] as const;

function checkVersion(doc: Scene): string[] {
  if (doc.schema_version === SCENE_SCHEMA_VERSION) return [];
  return [`schema_version: ${doc.schema_version} is not ${SCENE_SCHEMA_VERSION}`];
}

// Instance keys are unique within each collection. Entity keys are not (copies and epochs share one).
function checkDuplicateKeys(doc: Scene): string[] {
  const errors: string[] = [];
  for (const name of COLLECTIONS) {
    const seen = new Set<string>();
    doc[name].forEach((item, i) => {
      if (seen.has(item.key)) errors.push(`${name}[${i}]: duplicate key "${item.key}"`);
      seen.add(item.key);
    });
  }
  return errors;
}

function checkKeyGrammar(doc: Scene): string[] {
  const errors: string[] = [];
  const check = (path: string, text: string, parses: (text: string) => boolean, what: string) => {
    if (!parses(text)) errors.push(`${path}: "${text}" is not a valid ${what}`);
  };
  doc.points.forEach((p, i) => {
    check(`points[${i}].key`, p.key, isPointKey, "point key");
  });
  doc.topologies.forEach((t, i) => {
    check(`topologies[${i}].key`, t.key, isTopologyKey, "topology key");
  });
  doc.atoms.forEach((a, i) => {
    check(`atoms[${i}].key`, a.key, isImage, "atom key");
  });
  doc.bonds.forEach((b, i) => {
    check(`bonds[${i}].key`, b.key, isBondKey, "bond key");
    check(`bonds[${i}].entity`, b.entity, isBondEntity, "bond entity");
  });
  doc.polyhedra.forEach((p, i) => {
    check(`polyhedra[${i}].key`, p.key, isPolyhedronKey, "polyhedron key");
    check(`polyhedra[${i}].entity`, p.entity, isPolyhedronEntity, "polyhedron entity");
  });
  doc.clusters.forEach((c, i) => {
    check(`clusters[${i}].key`, c.key, isClusterKey, "cluster key");
    check(`clusters[${i}].entity`, c.entity, isClusterKey, "cluster entity");
  });
  doc.arrows.forEach((a, i) => {
    check(`arrows[${i}].key`, a.key, isArrowKey, "arrow key");
    check(`arrows[${i}].entity`, a.entity, isArrowEntity, "arrow entity");
  });
  return errors;
}

// Every point, material, topology and rule reference names something in the document.
function checkReferences(doc: Scene): string[] {
  const points = new Set(doc.points.map((p) => p.key));
  const topologies = new Set(doc.topologies.map((t) => t.key));
  const materials = new Set(Object.keys(doc.materials));
  const errors: string[] = [];
  const resolve = (path: string, kind: string, id: string, known: Set<string>) => {
    if (!known.has(id)) errors.push(`${path}: unresolved ${kind} "${id}"`);
  };
  for (const [i, t] of doc.topologies.entries()) {
    for (const [j, p] of t.points.entries()) resolve(`topologies[${i}].points[${j}]`, "point", p, points);
  }
  for (const [i, a] of doc.atoms.entries()) {
    resolve(`atoms[${i}].point`, "point", a.point, points);
    resolve(`atoms[${i}].material`, "material", a.material, materials);
  }
  for (const [i, b] of doc.bonds.entries()) {
    for (const [j, p] of b.points.entries()) resolve(`bonds[${i}].points[${j}]`, "point", p, points);
    if ("material" in b) resolve(`bonds[${i}].material`, "material", b.material, materials);
    if ("materials" in b) {
      for (const [j, m] of b.materials.entries()) resolve(`bonds[${i}].materials[${j}]`, "material", m, materials);
    }
  }
  for (const [i, p] of doc.polyhedra.entries()) {
    resolve(`polyhedra[${i}].center`, "point", p.center, points);
    for (const [j, l] of p.ligands.entries()) resolve(`polyhedra[${i}].ligands[${j}]`, "point", l, points);
    resolve(`polyhedra[${i}].topology`, "topology", p.topology, topologies);
    resolve(`polyhedra[${i}].material`, "material", p.material, materials);
  }
  for (const [i, c] of doc.clusters.entries()) {
    for (const [j, m] of c.members.entries()) resolve(`clusters[${i}].members[${j}]`, "point", m, points);
    resolve(`clusters[${i}].centroid`, "point", c.centroid, points);
    resolve(`clusters[${i}].topology`, "topology", c.topology, topologies);
    resolve(`clusters[${i}].material`, "material", c.material, materials);
  }
  for (const [i, a] of doc.arrows.entries()) {
    resolve(`arrows[${i}].point`, "point", a.point, points);
    resolve(`arrows[${i}].material`, "material", a.material, materials);
  }
  return errors;
}

// A primitive's rule is an index into the list of its kind.
function checkRuleIndexes(doc: Scene): string[] {
  const errors: string[] = [];
  const inRange = (path: string, rule: number, count: number, kind: string) => {
    if (rule < 0 || rule >= count) errors.push(`${path}.rule: ${rule} is out of range (${count} ${kind} rules)`);
  };
  for (const [i, b] of doc.bonds.entries()) inRange(`bonds[${i}]`, b.rule, doc.rules.bonds.length, "bond");
  for (const [i, p] of doc.polyhedra.entries()) {
    inRange(`polyhedra[${i}]`, p.rule, doc.rules.polyhedra.length, "polyhedron");
  }
  for (const [i, c] of doc.clusters.entries()) inRange(`clusters[${i}]`, c.rule, doc.rules.clusters.length, "cluster");
  return errors;
}

// A face's three indices point at points of its own topology.
function checkFaces(doc: Scene): string[] {
  const errors: string[] = [];
  for (const [i, t] of doc.topologies.entries()) {
    for (const [j, face] of t.faces.entries()) {
      for (const index of face) {
        if (index < 0 || index >= t.points.length) {
          errors.push(`topologies[${i}].faces[${j}]: index ${index} is outside its ${t.points.length} points`);
        }
      }
    }
  }
  return errors;
}

// A topology's key is "t:" plus its owner's key, and the owner (a polyhedron or a cluster) must refer back to it. A key
// that does not parse is already reported by the grammar check, so it is not checked again here.
function checkTopologyOwners(doc: Scene): string[] {
  const errors: string[] = [];
  for (const [i, t] of doc.topologies.entries()) {
    if (!isTopologyKey(t.key)) continue;
    const owner = t.key.slice(2);
    const owns = (item: { key: string; topology: string }) => item.key === owner && item.topology === t.key;
    if (!doc.polyhedra.some(owns) && !doc.clusters.some(owns)) {
      errors.push(`topologies[${i}].key: "${t.key}" has no polyhedron or cluster that owns it`);
    }
  }
  return errors;
}

// A bond has one material for the whole bond, or two, one per endpoint: exactly one of the two keys.
function checkBondMaterials(doc: Scene): string[] {
  const errors: string[] = [];
  for (const [i, b] of doc.bonds.entries()) {
    const count = ["material", "materials"].filter((key) => key in b).length;
    if (count !== 1) errors.push(`bonds[${i}]: needs exactly one of "material" and "materials"`);
  }
  return errors;
}

// An atom's key is its point's key.
function checkAtomKeys(doc: Scene): string[] {
  const errors: string[] = [];
  for (const [i, a] of doc.atoms.entries()) {
    if (a.key !== a.point) errors.push(`atoms[${i}].key: "${a.key}" is not its point "${a.point}"`);
  }
  return errors;
}

// The enumerated fields take one of their values.
function checkEnums(doc: Scene): string[] {
  const errors: string[] = [];
  const oneOf = (path: string, value: string, allowed: readonly string[]) => {
    if (!allowed.includes(value)) errors.push(`${path}: "${value}" is not one of ${allowed.join(", ")}`);
  };
  for (const [i, t] of doc.topologies.entries()) oneOf(`topologies[${i}].kind`, t.kind, ["hull", "ring"]);
  for (const [i, b] of doc.bonds.entries()) {
    oneOf(`bonds[${i}].line_style`, b.line_style, ["solid", "dashed", "dotted"]);
  }
  for (const [i, p] of doc.polyhedra.entries()) {
    oneOf(`polyhedra[${i}].mode`, p.mode, ["topology_locked", "topology_adaptive"]);
  }
  for (const [i, a] of doc.arrows.entries()) {
    oneOf(`arrows[${i}].mode`, a.mode, ["arrow", "line"]);
    oneOf(`arrows[${i}].anchor`, a.anchor, ["tail", "tip"]);
  }
  return errors;
}

// The document's errors, one message each: an empty list means the document is valid.
export function validateScene(doc: Scene): string[] {
  const shape = checkShape(doc);
  if (shape.length > 0) return shape;
  return [
    ...checkVersion(doc),
    ...checkDuplicateKeys(doc),
    ...checkKeyGrammar(doc),
    ...checkReferences(doc),
    ...checkTopologyOwners(doc),
    ...checkRuleIndexes(doc),
    ...checkFaces(doc),
    ...checkBondMaterials(doc),
    ...checkAtomKeys(doc),
    ...checkEnums(doc),
  ];
}
