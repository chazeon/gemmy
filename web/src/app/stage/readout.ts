// The geometry readout: the text for the selected atom, bond, polyhedron or cluster (distances, the distortion, the fractional and
// Cartesian positions), as data the React info card draws (src/app/react/selection-card.tsx). It is made from the document of the
// frame on the canvas (phase-4 contract §6.4), so it shows what is drawn; an entity the frame does not draw reads "not drawn" and
// keeps the name it last had. The Center buttons are in readout-center.ts: they draw the camera, and this file stays free of the
// page so the node tests can run it.
import { signal } from "@preact/signals-core";
import { type BondEnd } from "@/build/rules/style-resolve";
import { type SelectableCollection } from "@/build/selection/live";
import { pairName } from "@/core/lib/pair-name";
import { type Vec3 } from "@/core/model/ids";
import { type Point, type Scene } from "@/core/model/scene";

const ANGSTROM_DIGITS = 3;
const FRACTIONAL_DIGITS = 4;
const DELTA_SCALE = 1e4; // the distortion is shown in units of 10^-4
const SUBSCRIPT_DIGITS = "₀₁₂₃₄₅₆₇₈₉";

// One end of a bond as the readout shows it: the style's label and element, and its reference (null when the point has none).
export type ReadoutBondEnd = BondEnd & { ref: string | null };

export type Readout =
  | { kind: "none" }
  // The selected entity is not drawn on this frame: the card keeps its name and says so.
  | { kind: "absent"; name: string }
  | {
      kind: "bond";
      name: string; // the title, the two labels with an en dash: "Si–O bond"
      length: string;
      ends: [ReadoutBondEnd, ReadoutBondEnd];
    }
  | {
      kind: "polyhedron";
      name: string;
      center: string;
      bonds: string;
      mean: string;
      delta: string;
    }
  | {
      kind: "atom";
      label: string;
      ref: string | null;
      fractional: string | null;
      cartesian: string;
      host: string | null; // the label of the polyhedron center this atom is a corner of
      neighbors: string | null;
    };

// What the card shows now; the card re-renders when it changes (src/app/react/use-signal.ts).
export const readout = signal<Readout>({ kind: "none" });

// The heading of a readout: the bond's or polyhedron's name, or the atom's label.
export function readoutTitle(data: Readout): string {
  if (data.kind === "none") return "Nothing selected";
  if (data.kind === "absent") return data.name;
  if (data.kind === "polyhedron" || data.kind === "bond") return data.name;
  return `${data.label} atom`;
}

// The notes the readout shows under its rows (the details card).
export const CELL_NOTE = "Fractional coordinates are in the unit cell.";
export const DISTORTION_NOTE = `Δ is the bond-length distortion, the mean of ((d − d̄)/d̄)². ${CELL_NOTE}`;
export const ABSENT_NOTE = "Not drawn on this frame. It is selected, and shows again where it is drawn.";

// What a selection is called when no frame has drawn it yet.
const KIND_NAMES: Record<SelectableCollection, string> = {
  atoms: "Atom",
  bonds: "Bond",
  polyhedra: "Polyhedron",
  clusters: "Cluster",
};

// The distance between two points, in the scene's units (angstroms).
export function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// A number written with fixed digits, as the readout shows it.
function formatDigits(x: number, digits = ANGSTROM_DIGITS): string {
  return x.toFixed(digits);
}
function average(xs: number[]): number {
  return xs.reduce((sum, x) => sum + x, 0) / xs.length;
}
// Digits as subscripts, so a polyhedron named "Si6" reads Si₆.
function subscripts(s: string): string {
  return s.replace(/\d+/g, (m) => [...m].map((c) => SUBSCRIPT_DIGITS[Number(c)]).join(""));
}
// Equal distances written once with a count: "2 × 1.970, 2.011".
function grouped(values: number[]): string {
  const counts = new Map<string, number>();
  for (const x of values) counts.set(formatDigits(x), (counts.get(formatDigits(x)) || 0) + 1);
  return [...counts]
    .sort((p, q) => Number(p[0]) - Number(q[0]))
    .map(([x, n]) => (n > 1 ? `${n} × ${x}` : x))
    .join(", ");
}

// The points of a document by key, and a point's own name: the label a species carries, else its element.
export type ReadoutScene = Pick<Scene, "points" | "atoms" | "bonds" | "polyhedra" | "clusters" | "rules">;

type Points = ReadonlyMap<string, Point>;
const labelOf = (point: Point): string => point.label ?? point.element;
// A computed point has no reference.
const refOf = (point: Point): string | null => (point.ref === "" ? null : point.ref);

function shapeReadout({
  name,
  center,
  members,
  middle,
}: {
  name: string;
  center: string;
  members: readonly Point[];
  middle: Vec3;
}): Readout {
  const bonds = members.map((member) => dist(middle, member.position));
  const mean = average(bonds);
  const distortion = average(bonds.map((x) => ((x - mean) / mean) ** 2));
  return {
    kind: "polyhedron",
    name: subscripts(name),
    center,
    bonds: grouped(bonds),
    mean: formatDigits(mean),
    delta: (distortion * DELTA_SCALE).toFixed(2),
  };
}

// The center's row: its label with its fractional position.
function centerText(name: string, center: Point): string {
  const fractional = center.fractional.map((x) => formatDigits(x, FRACTIONAL_DIGITS)).join(", ");
  return `${name} at (${fractional})`;
}

function polyhedronReadout(doc: ReadoutScene, points: Points, instance: string): Readout {
  const poly = doc.polyhedra.find((record) => record.key === instance)!;
  const center = points.get(poly.center)!;
  const members = poly.ligands.map((key) => points.get(key)!);
  return shapeReadout({
    name: poly.name,
    center: centerText(labelOf(center), center),
    members,
    middle: center.position,
  });
}

// Label counts in sorted label order, e.g. C60: what a cluster is called when its rule has no name.
function formula(members: Point[]): string {
  const counts = new Map<string, number>();
  for (const member of members) counts.set(labelOf(member), (counts.get(labelOf(member)) ?? 0) + 1);
  return [...counts.keys()]
    .sort()
    .map((label) => `${label}${counts.get(label)}`)
    .join("");
}

// A cluster's center is its centroid, which is no atom: its members' distances to it are the measurements.
function clusterReadout(doc: ReadoutScene, points: Points, instance: string): Readout {
  const cluster = doc.clusters.find((record) => record.key === instance)!;
  const members = cluster.members.map((key) => points.get(key)!);
  const name = doc.rules.clusters[cluster.rule] ?? formula(members);
  const centroid = points.get(cluster.centroid)!;
  return shapeReadout({ name, center: centerText("centroid", centroid), members, middle: centroid.position });
}

function bondReadout(doc: ReadoutScene, points: Points, instance: string): Readout {
  const bond = doc.bonds.find((record) => record.key === instance)!;
  const [a, b] = bond.points.map((key) => points.get(key)!);
  const end = (point: Point): ReadoutBondEnd => ({
    label: labelOf(point),
    element: point.element,
    ref: refOf(point),
  });
  return {
    kind: "bond",
    name: `${pairName(labelOf(a), labelOf(b))} bond`,
    length: formatDigits(dist(a.position, b.position)),
    ends: [end(a), end(b)],
  };
}

function atomReadout(doc: ReadoutScene, points: Points, instance: string): Readout {
  const atom = doc.atoms.find((record) => record.key === instance)!;
  const point = points.get(atom.point)!;
  const hosts = doc.polyhedra
    .filter((poly) => poly.ligands.includes(atom.point))
    .map((poly) => points.get(poly.center)!);
  const neighbors = hosts.map((host) => dist(point.position, host.position));
  return {
    kind: "atom",
    label: labelOf(point),
    ref: refOf(point),
    fractional: point.fractional.map((x) => formatDigits(x, FRACTIONAL_DIGITS)).join(", "),
    cartesian: point.position.map((x) => formatDigits(x)).join(", "),
    host: hosts.length ? labelOf(hosts[0]) : null,
    neighbors: hosts.length ? grouped(neighbors) : null,
  };
}

// The readout of one instance of a document.
export function readoutOf(doc: ReadoutScene, at: { collection: SelectableCollection; instance: string }): Readout {
  const points: Points = new Map(doc.points.map((point) => [point.key, point]));
  switch (at.collection) {
    case "atoms":
      return atomReadout(doc, points, at.instance);
    case "bonds":
      return bondReadout(doc, points, at.instance);
    case "polyhedra":
      return polyhedronReadout(doc, points, at.instance);
    case "clusters":
      return clusterReadout(doc, points, at.instance);
  }
}

// The name an entity keeps while it is not drawn: what its card was titled when it last was, else the kind of thing it is.
let lastName: { entity: string; name: string } | null = null;

// What a selection reads on the frame on show: its readout when the frame draws it, "not drawn" when it does not, and the empty
// state for no selection. `target` is the selection's live entity and collection, with where the frame has it (null: not drawn).
export function describe(
  target: { collection: SelectableCollection; entity: string; found: { instance: string } | null } | null,
  doc: ReadoutScene | null,
): void {
  if (target === null) {
    readout.value = { kind: "none" };
    return;
  }
  if (target.found === null || doc === null) {
    const name = lastName?.entity === target.entity ? lastName.name : KIND_NAMES[target.collection];
    readout.value = { kind: "absent", name };
    return;
  }
  readout.value = readoutOf(doc, { collection: target.collection, instance: target.found.instance });
  lastName = { entity: target.entity, name: readoutTitle(readout.value) };
}
