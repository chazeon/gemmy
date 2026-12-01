// The walk over a scene that makes its instances: one Placement per drawn instance, with the points it follows and how (its
// Form), and the group it is drawn in. The walk decides which pieces exist (a bond, its dashes and dots, an arrow) at the
// rest positions, so the instance count never changes while the points move. The matrices are written by the writers in
// render/forms.ts.
import { pointIndexOf } from "../compile/point-index";
import { ARROW, DASH, DOT, EPS } from "../config";
import { COORDS } from "../geom/axes";
import { dashCount, dotCount, dotShare } from "../geom/dashes";
import type { AtomPrimitive, BondPrimitive, DisplacementPrimitive, Scene, Vec3 } from "../types";
import { type ArrowParts, arrowPartsInto, dashEndsInto, distance, lengthBetween, newArrowParts } from "./forms";
import type { InstanceGroup } from "./instancing";

// A displacement drawn as a line (mode "line") is a cylinder this share of the arrow radius.
const LINE_RADIUS_SHARE = 0.7;
// The offset of an end that sits exactly at its point.
const NO_OFFSET: Vec3 = [0, 0, 0];
// Scratch space for the walk, reused by every call: the arrow pieces at the rest positions, and the ends of a dash.
const arrowAtRest: ArrowParts = newArrowParts();
const pieceStart = new Float64Array(COORDS);
const pieceEnd = new Float64Array(COORDS);

// ---- placements ----
// A scene point an instance follows, moved by a fixed offset. A bond's ends and an atom's center have no offset. An
// arrow's tail or tip is its start atom moved back or forward by the displacement's vector, so its offset is the vector.
export interface End {
  point: number; // the index of the point in scene.points
  offset: readonly number[];
}

// The part of a bond a piece is drawn on, as shares of the way from a to b: the whole bond is [0, 1], the half at a [0, MIDDLE]
// and the half at b [MIDDLE, 1]. A bond colored by its atoms is drawn as the two halves, each in its own material.
export interface Stretch {
  from: number;
  to: number;
}
const WHOLE: Stretch = { from: 0, to: 1 };
const FIRST_HALF: Stretch = { from: 0, to: 0.5 };
const SECOND_HALF: Stretch = { from: 0.5, to: 1 };

// How an instance's matrix follows its points (writeForm). The pieces of a bond (dashes, dots) are fixed in number at
// rest: `count` is how many the bond had, and `index` which one this is. A cylinder or a dash is drawn on its `stretch` of the
// bond only.
export type Form =
  | { kind: "sphere"; center: End; radius: number }
  | { kind: "cylinder"; a: End; b: End; radius: number; stretch: Stretch }
  | {
      kind: "dash";
      a: End;
      b: End;
      dash: number;
      gap: number;
      count: number;
      index: number;
      radius: number;
      stretch: Stretch;
    }
  | { kind: "dot"; a: End; b: End; count: number; index: number; radius: number }
  | { kind: "arrow"; part: "shaft" | "head"; tail: End; tip: End; radius: number };

// One instance: its group (the shape, material and outline it is drawn with), the atom or bond it stands for, how its
// matrix follows its points, and where it sits in its group's buffer (set by layoutGroups).
export interface Placement {
  shape: InstanceGroup["shape"];
  material: string | null;
  outlined: boolean;
  ref: AtomPrimitive | null;
  bond: BondPrimitive | undefined;
  form: Form;
  points: number[]; // the scene points this instance follows, the same ones in every frame
  group: number;
  slot: number;
}

// The layout of one group: its shape and material, and how many instances it holds.
export interface GroupLayout {
  shape: InstanceGroup["shape"];
  material: string | null;
  outlined: boolean;
  arrow: boolean; // a displacement arrow's part (not a bond): its own group, so Bonds can hide the bonds alone
  count: number;
}

// The coordinates of every scene point (COORDS numbers per point, scene.points order), read as doubles: the placement
// walk decides the pieces on them, and the motion frame starts from them. Each caller asks for its own copy.
export function restingPositions(data: Scene): Float64Array {
  return Float64Array.from(data.points.flatMap((point) => point.position));
}

// Points of a form, as the placement lists them.
function pointsOf(form: Form): number[] {
  if (form.kind === "sphere") return [form.center.point];
  if (form.kind === "arrow") return [form.tail.point, form.tip.point];
  return [form.a.point, form.b.point];
}

// What a placement is for, beyond its form: the atom it stands for (`ref`) or the bond it comes from (`bond`).
interface PlaceOptions {
  ref?: AtomPrimitive;
  bond?: BondPrimitive;
}

function place(
  shape: InstanceGroup["shape"],
  material: string | null,
  outlined: boolean,
  form: Form,
  options: PlaceOptions = {},
): Placement {
  return {
    shape,
    material,
    outlined,
    ref: options.ref ?? null,
    bond: options.bond,
    form,
    points: pointsOf(form),
    group: -1,
    slot: -1,
  };
}

// The placements of a scene in draw order: atoms, then bonds, then displacements. Which pieces exist is decided at the
// scene's own (rest) positions: a bond shorter than EPS draws nothing, and its pieces stay as they were however the points
// move on. The geometry of each piece is written by the caller at the positions it is drawn at.
export function placementsOf(data: Scene): Placement[] {
  const walk = new PlacementWalk(pointIndexOf(data), restingPositions(data));
  for (const atom of data.primitives.atoms) walk.addAtom(atom);
  for (const bond of data.primitives.bonds) walk.addBond(bond);
  for (const displacement of data.primitives.displacements) walk.addDisplacement(displacement);
  return walk.placed;
}

// The walk's state: the placements so far, the index of each point by id, and the rest positions the walk decides on.
class PlacementWalk {
  readonly placed: Placement[] = [];
  private readonly indexOf: Map<string, number>;
  private readonly rest: Float64Array;

  constructor(indexOf: Map<string, number>, rest: Float64Array) {
    this.indexOf = indexOf;
    this.rest = rest;
  }

  // An end at a point, with no offset.
  private endAt(id: string): End {
    return { point: this.indexOf.get(id)!, offset: NO_OFFSET };
  }

  addAtom(atom: AtomPrimitive): void {
    const center = this.endAt(atom.point_id);
    const form: Form = { kind: "sphere", center, radius: atom.radius };
    this.placed.push(place("sphere", atom.material_id, true, form, { ref: atom }));
  }

  // A bond: a cylinder, its dashes, or its dots. Every instance carries the bond, so a pick can find it from any piece. A bond
  // colored by its atoms (`b_material_id`) is drawn as two halves meeting at its midpoint: the half at a in `material_id` and
  // the half at b in `b_material_id`; each dash is cut at the midpoint, and each dot is in the half its center is in.
  addBond(bond: BondPrimitive): void {
    const a = this.endAt(bond.a_point_id);
    const b = this.endAt(bond.b_point_id);
    const style = bond.style ?? "solid";
    if (style === "dashed") this.addDashes(a, b, bond);
    else if (style === "dotted") this.addDots(a, b, bond);
    else if (lengthBetween(a, b, this.rest) > EPS) {
      for (const half of halvesOf(bond)) {
        const form: Form = { kind: "cylinder", a, b, radius: bond.radius, stretch: half.stretch };
        this.placed.push(place("cylinder", materialOf(bond, half), true, form, { bond }));
      }
    }
  }

  // A dashed bond: cylinders of a dash length in bond radii (with a floor), each followed by a gap. The number of dashes
  // is fixed by the bond's length at rest.
  private addDashes(a: End, b: End, bond: BondPrimitive): void {
    const dash = Math.max(DASH.length * bond.radius, DASH.min);
    const gap = (dash * DASH.gap) / DASH.length;
    const count = dashCount(lengthBetween(a, b, this.rest), dash, gap);
    for (let index = 0; index < count; index++) {
      for (const half of halvesOf(bond)) {
        const form: Form = { kind: "dash", a, b, dash, gap, count, index, radius: bond.radius, stretch: half.stretch };
        dashEndsInto(form, this.rest, pieceStart, pieceEnd);
        if (distance(pieceStart, pieceEnd) > EPS) {
          this.placed.push(place("cylinder", materialOf(bond, half), false, form, { bond }));
        }
      }
    }
  }

  // A dotted bond: spheres along the bond, spaced in bond radii (with a floor). The number of dots is fixed at rest.
  private addDots(a: End, b: End, bond: BondPrimitive): void {
    const spacing = Math.max(DOT.spacing * bond.radius, DOT.spacingMin);
    const count = dotCount(lengthBetween(a, b, this.rest), spacing);
    for (let index = 0; index < count; index++) {
      const form: Form = { kind: "dot", a, b, count, index, radius: DOT.radius * bond.radius };
      const material = bond.b_material_id && dotShare(index, count) >= 0.5 ? bond.b_material_id : bond.material_id;
      this.placed.push(place("dot", material, false, form, { bond }));
    }
  }

  // A displacement from its start atom. With anchor "tip" the atom is the arrow's tip; with "tail" it is the tail. The
  // scene's per-displacement radius is not used: the viewer takes Blender's default ArrowStyle radius (ARROW.radius).
  addDisplacement(d: DisplacementPrimitive): void {
    const start = this.indexOf.get(d.start_point_id)!;
    const atomIsTip = d.anchor === "tip";
    const tail: End = { point: start, offset: atomIsTip ? (d.vector.map((x) => -x) as Vec3) : NO_OFFSET };
    const tip: End = { point: start, offset: atomIsTip ? NO_OFFSET : d.vector };
    if (drawsAsArrow(d)) {
      this.addArrow(tail, tip, ARROW.radius);
    } else if (lengthBetween(tail, tip, this.rest) > EPS) {
      const radius = ARROW.radius * LINE_RADIUS_SHARE;
      this.placed.push(place("cylinder", null, true, { kind: "cylinder", a: tail, b: tip, radius, stretch: WHOLE }));
    }
  }

  // An arrow from tail to tip: a shaft cylinder and a cone head, the head's length as in geom.arrow_parts. The viewer
  // outlines arrows, which Blender draws without one.
  private addArrow(tail: End, tip: End, radius: number): void {
    if (lengthBetween(tail, tip, this.rest) <= EPS) return;
    arrowPartsInto(tail, tip, radius, this.rest, arrowAtRest);
    const shaftLength = distance(arrowAtRest.tail, arrowAtRest.shaftEnd);
    if (shaftLength > EPS) {
      this.placed.push(place("cylinder", null, true, { kind: "arrow", part: "shaft", tail, tip, radius }));
    }
    this.placed.push(place("cone", null, true, { kind: "arrow", part: "head", tail, tip, radius }));
  }
}

// The pieces a bond is drawn in: the whole of it in its material, or (a bond colored by its atoms) the half at a in
// `material_id` and the half at b in `b_material_id`. The lists are fixed, so the walk makes none per bond.
interface Half {
  stretch: Stretch;
  atB: boolean;
}
const WHOLE_BOND: readonly Half[] = [{ stretch: WHOLE, atB: false }];
const TWO_HALVES: readonly Half[] = [
  { stretch: FIRST_HALF, atB: false },
  { stretch: SECOND_HALF, atB: true },
];

function halvesOf(bond: BondPrimitive): readonly Half[] {
  return bond.b_material_id ? TWO_HALVES : WHOLE_BOND;
}

// The material of a piece of a bond: the half at b takes `b_material_id`.
function materialOf(bond: BondPrimitive, half: Half): string {
  return half.atB && bond.b_material_id ? bond.b_material_id : bond.material_id;
}

// Whether a displacement is drawn as an arrow (mode "arrow", the default) rather than a line.
function drawsAsArrow(d: DisplacementPrimitive): boolean {
  return (d.mode ?? "arrow").toLowerCase() === "arrow";
}

// Gives each placement its group and its slot in the group, in draw order, and returns the groups. Groups are listed in
// the order they first appear, as the instance groups are.
export function layoutGroups(placed: Placement[]): GroupLayout[] {
  const groups: GroupLayout[] = [];
  const byKey = new Map<string, number>();
  for (const p of placed) {
    // A non-atom with no bond is an arrow's part (the arrow heads and shafts): a group of its own, apart from the bonds.
    const arrow = p.shape !== "sphere" && p.bond === undefined;
    const key = `${p.shape}|${p.material}|${p.outlined}|${arrow}`;
    let group = byKey.get(key);
    if (group === undefined) {
      group = groups.length;
      byKey.set(key, group);
      groups.push({ shape: p.shape, material: p.material, outlined: p.outlined, arrow, count: 0 });
    }
    p.group = group;
    p.slot = groups[group].count;
    groups[group].count += 1;
  }
  return groups;
}
