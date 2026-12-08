// The drawn pieces of a keyed record's payload: each piece is one instance (a sphere, a cylinder or a cone) with its variant key,
// its group (shape and material) and its form, whose ends are point indices (the layout's point table). A payload's variant
// is what the slot is for: its radius, line style, material, arrow anchor and vector, so a slot's form changes only through the
// count its gate gives a bond's dash or dot on each frame.
import { type RunArrow, type RunAtom, type RunBond } from "@/build/engine/run-types";
import { DASH, DOT } from "@/core/config";
import { dashCount, dotCount, dotShare } from "@/core/geom/dashes";
import { type Vec3 } from "@/core/model/ids";
import { type End, type Form, type Stretch } from "./forms";

export type InstanceShape = "sphere" | "cylinder" | "cone";

// A reserved piece of a bond: a dash or a dot. Its bond's count is fixed for each record segment, from the length on the segment's
// first frame (countOf), and the piece is drawn when that count is past its index and `takes` it (a dot's material is the one its
// share takes; a dash always is).
export interface PieceGate {
  readonly index: number;
  readonly ends: [number, number]; // the layout's point indices of the bond's two ends
  countOf(length: number): number;
  takes(count: number): boolean;
}

export interface Piece {
  readonly variant: string;
  readonly shape: InstanceShape;
  readonly material: string;
  readonly form: Form;
  readonly gate?: PieceGate;
}

export type AtomPayload = RunAtom["segments"][number]["payload"];
export type BondPayload = RunBond["segments"][number]["payload"];
export type ArrowPayload = RunArrow["segments"][number]["payload"];

const NO_OFFSET: number[] = [0, 0, 0];
const WHOLE: Stretch = { from: 0, to: 1 };
const FIRST_HALF: Stretch = { from: 0, to: 0.5 };
const SECOND_HALF: Stretch = { from: 0.5, to: 1 };

function endAt(point: number, offset: readonly number[]): End {
  return { point, offset };
}

// An atom's sphere, centered on its point.
export function atomPieces(atom: AtomPayload, point: number): Piece[] {
  return [
    {
      variant: `atom|${atom.radius}|${atom.material}`,
      shape: "sphere",
      material: atom.material,
      form: { kind: "sphere", center: endAt(point, NO_OFFSET), radius: atom.radius },
    },
  ];
}

// The shortest reach that reserves `count` pieces for a bond of this radius and line style: the length at which its dashes or dots
// number `count`. A solid bond reserves no counted pieces, so its reach is zero.
export function reachOfCount({ radius, line_style }: { radius: number; line_style: string }, count: number): number {
  if (count === 0 || line_style === "solid") return 0;
  if (line_style === "dotted") return count * Math.max(DOT.spacing * radius, DOT.spacingMin);
  const dash = Math.max(DASH.length * radius, DASH.min);
  const gap = (dash * DASH.gap) / DASH.length;
  return count * dash + (count - 1) * gap;
}

// The reserved pieces of a bond, by its line style. A solid bond is one cylinder per half. A dashed bond reserves, for the largest
// count its reach allows, a dash per index and half; a dotted bond a dot per index, and per half when it has two materials. Each
// piece's gate decides on each frame whether its index is drawn at the count the bond has there (R35.2).
export function bondPieces(bond: BondPayload, points: [number, number], reach: number): Piece[] {
  const halves =
    "material" in bond
      ? [{ material: bond.material, stretch: WHOLE }]
      : [
          { material: bond.materials[0], stretch: FIRST_HALF },
          { material: bond.materials[1], stretch: SECOND_HALF },
        ];
  const a = endAt(points[0], NO_OFFSET);
  const b = endAt(points[1], NO_OFFSET);
  const spec = { radius: bond.radius, halves, a, b, reach };
  if (bond.line_style === "dashed") return dashPieces(spec);
  if (bond.line_style === "dotted") return dotPieces(spec);
  return halves.map((half, index) => ({
    variant: JSON.stringify(["bond", bond.radius, bond.line_style, index, half.material]),
    shape: "cylinder",
    material: half.material,
    form: { kind: "cylinder", a, b, radius: bond.radius, stretch: half.stretch },
  }));
}

interface Half {
  material: string;
  stretch: Stretch;
}

// What a bond's reserved pieces are made from: its radius, its halves, its ends and the reach its count is reserved for.
interface BondSpec {
  radius: number;
  halves: Half[];
  a: End;
  b: End;
  reach: number;
}

// The dashes of a dashed bond: each index of the reserved count, once per half (a dash is cut to the half it lies in).
function dashPieces({ radius, halves, a, b, reach }: BondSpec): Piece[] {
  const dash = Math.max(DASH.length * radius, DASH.min);
  const gap = (dash * DASH.gap) / DASH.length;
  const countOf = (length: number) => dashCount(length, dash, gap);
  const reserved = dashCount(reach, dash, gap);
  const pieces: Piece[] = [];
  for (let index = 0; index < reserved; index++) {
    halves.forEach((half, h) => {
      pieces.push({
        variant: JSON.stringify(["dash", radius, index, h, half.material]),
        shape: "cylinder",
        material: half.material,
        form: { kind: "dash", a, b, dash, gap, count: reserved, index, radius, stretch: half.stretch },
        gate: { index, ends: [a.point, b.point], countOf, takes: () => true },
      });
    });
  }
  return pieces;
}

// The dots of a dotted bond: each index of the reserved count. A dot is the second material's when its share of the count is at
// least a half (v5's rule), so a two-material bond's dot is drawn in one of its two halves' slots only.
function dotPieces({ radius, halves, a, b, reach }: BondSpec): Piece[] {
  const spacing = Math.max(DOT.spacing * radius, DOT.spacingMin);
  const countOf = (length: number) => dotCount(length, spacing);
  const reserved = dotCount(reach, spacing);
  const pieces: Piece[] = [];
  for (let index = 0; index < reserved; index++) {
    halves.forEach((half, h) => {
      const takes = (count: number) => halves.length === 1 || dotShare(index, count) >= 0.5 === (h === 1);
      pieces.push({
        variant: JSON.stringify(["dot", radius, index, h, half.material]),
        shape: "sphere",
        material: half.material,
        form: { kind: "dot", a, b, count: reserved, index, radius: DOT.radius * radius },
        gate: { index, ends: [a.point, b.point], countOf, takes },
      });
    });
  }
  return pieces;
}

// An arrow's pieces: a shaft and a head when it is an arrow, one cylinder when it is a line. The atom is the arrow's tail, or
// its tip when the anchor is the tip; the other end sits one vector away (the v5 placements' rule).
export function arrowPieces(arrow: ArrowPayload, point: number): Piece[] {
  const atomIsTip = arrow.anchor === "tip";
  const reversed: Vec3 = [-arrow.vector[0], -arrow.vector[1], -arrow.vector[2]];
  const tail = endAt(point, atomIsTip ? reversed : NO_OFFSET);
  const tip = endAt(point, atomIsTip ? NO_OFFSET : arrow.vector);
  const shared = JSON.stringify(["arrow", arrow.radius, arrow.anchor, arrow.vector, arrow.mode]);
  if (arrow.mode === "line") {
    return [
      {
        variant: `${shared}|line`,
        shape: "cylinder",
        material: arrow.material,
        form: { kind: "cylinder", a: tail, b: tip, radius: arrow.radius, stretch: WHOLE },
      },
    ];
  }
  return [
    {
      variant: `${shared}|shaft`,
      shape: "cylinder",
      material: arrow.material,
      form: { kind: "arrow", part: "shaft", tail, tip, radius: arrow.radius },
    },
    {
      variant: `${shared}|head`,
      shape: "cone",
      material: arrow.material,
      form: { kind: "arrow", part: "head", tail, tip, radius: arrow.radius },
    },
  ];
}
