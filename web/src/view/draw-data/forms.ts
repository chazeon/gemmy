// The matrices of the drawn instances: each kind of instance's 4x4 matrix, as a function of the scene's point positions.
// Every writer writes into an array in place and allocates nothing: the scratch below is reused by every call.
// instanceGroups (view/draw-data/instancing.ts) and the motion frame (view/draw-data/motion-frame.ts) both write
// through writeForm, so the frame at rest is what is drawn first.
import { Matrix4, Quaternion, Vector3 } from "three";
import { ARROW } from "@/core/config";
import { COORDS } from "@/core/geom/axes";
import { dashFractions, dotShare } from "@/core/geom/dashes";
import { clamp } from "@/core/geom/numbers";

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

// How an instance's matrix follows its points (writeForm). The pieces of a bond (dashes, dots) are fixed in number at
// rest: `count` is how many the bond has on the frame written (withCount), and `index` which one this is. A cylinder or a dash is drawn on its `stretch` of the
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

// The numbers in one instance's matrix: a column-major 4x4 matrix, as writeForm writes it.
export const MATRIX_SIZE = 16;
// The matrix is four columns of four numbers; the translation is the last column.
const COLUMN_SIZE = 4;
const TRANSLATION = 3 * COLUMN_SIZE;
const MIDPOINT = 0.5; // a cylinder is centered at the midpoint of its ends
const UP = new Vector3(0, 1, 0); // the unit cylinder and cone point along +y
// Arrow proportions, the rules of geom.arrow_parts on the Blender side.
const HEAD_MIN_RADII = 3; // the head is at least three arrow radii long
const HEAD_MAX_SHARE = 0.8; // and at most 80% of the arrow
const SHAFT_MIN_SHARE = 0.2; // the shaft keeps at least 20% of the arrow
const HEAD_CENTER_SHARE = 0.5; // the head's center is half its own length past the end of the shaft

// Scratch space for the writers, reused by every call so that writing a frame allocates nothing. Each buffer holds one
// vector or point at a time; the writers are synchronous, so no two of them are in use at once.
const scratch = {
  endStart: new Float64Array(COORDS),
  endEnd: new Float64Array(COORDS),
  pieceStart: new Float64Array(COORDS),
  pieceEnd: new Float64Array(COORDS),
  center: new Float64Array(COORDS),
  direction: new Float64Array(COORDS),
  turn: new Quaternion(),
  scale: new Vector3(),
  centerVector: new Vector3(),
  directionVector: new Vector3(),
  matrix: new Matrix4(),
  matrixElements: new Array<number>(MATRIX_SIZE).fill(0),
  arrow: newArrowParts(),
};

// The parts of an arrow at the current positions: its ends, unit direction, where the shaft ends and the head's center.
export interface ArrowParts {
  tail: Float64Array;
  tip: Float64Array;
  dir: Float64Array;
  shaftEnd: Float64Array;
  headCenter: Float64Array;
  length: number;
  headLength: number;
}

// A fresh set of arrow parts, for a caller that keeps its own (the walk decides which arrow pieces exist at rest).
function newArrowParts(): ArrowParts {
  return {
    tail: new Float64Array(COORDS),
    tip: new Float64Array(COORDS),
    dir: new Float64Array(COORDS),
    shaftEnd: new Float64Array(COORDS),
    headCenter: new Float64Array(COORDS),
    length: 0,
    headLength: 0,
  };
}

// The divisor that makes a vector of this length unit: a zero vector keeps a zero direction, as vunit does.
function unitLength(length: number): number {
  return length || 1;
}

// Writes the coordinates of an end into out: its point's position moved by its offset.
function endInto(out: Float64Array, end: End, positions: ArrayLike<number>): void {
  const base = end.point * COORDS;
  for (let axis = 0; axis < COORDS; axis++) out[axis] = positions[base + axis] + end.offset[axis];
}

// The distance between two points.
export function distance(p: ArrayLike<number>, q: ArrayLike<number>): number {
  return Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
}

// The form with its bond's count on the frame: a dash or a dot takes the count its bond has there, which spreads its pieces.
export function withCount(form: Form, count: number): Form {
  if (form.kind !== "dash" && form.kind !== "dot") return form;
  return { ...form, count };
}

// The head's length for an arrow of this length and radius: a fifth of the arrow, but at least three radii and at most
// 80% of the arrow.
function headLengthFor(length: number, radius: number): number {
  return clamp(length * ARROW.headLengthRatio, radius * HEAD_MIN_RADII, length * HEAD_MAX_SHARE);
}

// The parts of the arrow from tail to tip at the given positions, written into out.
function arrowPartsInto(tail: End, tip: End, radius: number, positions: ArrayLike<number>, out: ArrowParts): void {
  endInto(out.tail, tail, positions);
  endInto(out.tip, tip, positions);
  for (let axis = 0; axis < COORDS; axis++) out.dir[axis] = out.tip[axis] - out.tail[axis];
  const length = Math.hypot(out.dir[0], out.dir[1], out.dir[2]);
  const unit = unitLength(length);
  out.length = length;
  out.headLength = headLengthFor(length, radius);
  const shaftLength = Math.max(length - out.headLength, length * SHAFT_MIN_SHARE);
  for (let axis = 0; axis < COORDS; axis++) {
    out.dir[axis] /= unit;
    out.shaftEnd[axis] = out.tail[axis] + out.dir[axis] * shaftLength;
    out.headCenter[axis] = out.shaftEnd[axis] + out.dir[axis] * out.headLength * HEAD_CENTER_SHARE;
  }
}

// The ends of dash `index` of a dashed bond at the given positions: the spread of `count` dashes over the bond, as
// dashFractions in core/geom/dashes.ts gives the spread, with the count kept from rest.
function dashEndsInto(
  form: Extract<Form, { kind: "dash" }>,
  positions: ArrayLike<number>,
  start: Float64Array,
  end: Float64Array,
): void {
  endInto(scratch.endStart, form.a, positions);
  endInto(scratch.endEnd, form.b, positions);
  const length = distance(scratch.endStart, scratch.endEnd);
  const { dashFraction, periodFraction } = dashFractions(length, form.dash, form.gap, form.count);
  // The dash, cut to the stretch of the bond it is drawn on: a dash outside the stretch has no length.
  const first = Math.max(form.index * periodFraction, form.stretch.from);
  const last = Math.max(first, Math.min(form.index * periodFraction + dashFraction, form.stretch.to));
  for (let axis = 0; axis < COORDS; axis++) {
    const step = scratch.endEnd[axis] - scratch.endStart[axis];
    start[axis] = scratch.endStart[axis] + step * first;
    end[axis] = scratch.endStart[axis] + step * last;
  }
}

// The center of dot `index` of a dotted bond: one dot in the middle of each of `count` equal slots along the bond.
function dotCenterInto(form: Extract<Form, { kind: "dot" }>, positions: ArrayLike<number>, out: Float64Array): void {
  endInto(scratch.endStart, form.a, positions);
  endInto(scratch.endEnd, form.b, positions);
  const t = dotShare(form.index, form.count);
  for (let axis = 0; axis < COORDS; axis++) {
    out[axis] = scratch.endStart[axis] + (scratch.endEnd[axis] - scratch.endStart[axis]) * t;
  }
}

// ---- matrices ----
// One writer per kind of form: it writes the matrix of an instance of that form at `at` in `out`.
type Writer<F extends Form> = (form: F, positions: ArrayLike<number>, out: number[] | Float32Array, at: number) => void;

const WRITERS: { [K in Form["kind"]]: Writer<Extract<Form, { kind: K }>> } = {
  sphere: (form, positions, out, at) => {
    endInto(scratch.center, form.center, positions);
    writeSphere(out, at, scratch.center, form.radius);
  },
  dot: (form, positions, out, at) => {
    dotCenterInto(form, positions, scratch.center);
    writeSphere(out, at, scratch.center, form.radius);
  },
  dash: (form, positions, out, at) => {
    dashEndsInto(form, positions, scratch.pieceStart, scratch.pieceEnd);
    writeCylinder(out, at, scratch.pieceStart, scratch.pieceEnd, form.radius);
  },
  cylinder: (form, positions, out, at) => {
    endInto(scratch.endStart, form.a, positions);
    endInto(scratch.endEnd, form.b, positions);
    // The stretch of the bond the cylinder is drawn on (the whole bond, or one of its two halves).
    for (let axis = 0; axis < COORDS; axis++) {
      const from = scratch.endStart[axis];
      const step = scratch.endEnd[axis] - from;
      scratch.pieceStart[axis] = from + step * form.stretch.from;
      scratch.pieceEnd[axis] = from + step * form.stretch.to;
    }
    writeCylinder(out, at, scratch.pieceStart, scratch.pieceEnd, form.radius);
  },
  arrow: (form, positions, out, at) => {
    const parts = scratch.arrow;
    arrowPartsInto(form.tail, form.tip, form.radius, positions, parts);
    if (form.part === "shaft") {
      writeCylinder(out, at, parts.tail, parts.shaftEnd, form.radius);
    } else {
      writeAlong(out, at, parts.headCenter, parts.dir, form.radius * ARROW.headRadiusRatio, parts.headLength);
    }
  },
};

// Writes one instance's matrix at `at` in `out`, from the positions (COORDS numbers per scene point, in scene.points
// order). Allocation-free: it only uses the scratch above and three's scratch objects. The cast widens the writer's
// parameter to every form: a writer is picked by its form's own kind, so it only ever receives a form of that kind.
export function writeForm(form: Form, positions: ArrayLike<number>, out: number[] | Float32Array, at: number): void {
  const write = WRITERS[form.kind] as Writer<Form>;
  write(form, positions, out, at);
}

// A sphere of radius r centered on c: r on the three diagonal entries, and the center in the translation column.
function writeSphere(out: number[] | Float32Array, at: number, center: ArrayLike<number>, radius: number): void {
  for (let i = 0; i < MATRIX_SIZE; i++) out[at + i] = 0;
  for (let axis = 0; axis < COORDS; axis++) {
    out[at + axis * (COLUMN_SIZE + 1)] = radius;
    out[at + TRANSLATION + axis] = center[axis];
  }
  out[at + TRANSLATION + COORDS] = 1;
}

// A cylinder from start to end, centered on the midpoint. Its length is the distance between the ends, which is zero when
// they meet: the instance then draws nothing.
function writeCylinder(
  out: number[] | Float32Array,
  at: number,
  start: ArrayLike<number>,
  end: ArrayLike<number>,
  radius: number,
): void {
  for (let axis = 0; axis < COORDS; axis++) {
    scratch.center[axis] = start[axis] + (end[axis] - start[axis]) * MIDPOINT;
    scratch.direction[axis] = end[axis] - start[axis];
  }
  const length = Math.hypot(scratch.direction[0], scratch.direction[1], scratch.direction[2]);
  const unit = unitLength(length);
  for (let axis = 0; axis < COORDS; axis++) scratch.direction[axis] /= unit;
  writeAlong(out, at, scratch.center, scratch.direction, radius, length);
}

// The unit cylinder or cone placed along the unit vector dir: `length` long, `radius` across, centered on `center`.
function writeAlong(
  out: number[] | Float32Array,
  at: number,
  center: ArrayLike<number>,
  dir: ArrayLike<number>,
  radius: number,
  length: number,
): void {
  scratch.turn.setFromUnitVectors(UP, scratch.directionVector.set(dir[0], dir[1], dir[2]));
  scratch.matrix.compose(
    scratch.centerVector.set(center[0], center[1], center[2]),
    scratch.turn,
    scratch.scale.set(radius, length, radius),
  );
  scratch.matrix.toArray(scratch.matrixElements);
  for (let i = 0; i < MATRIX_SIZE; i++) out[at + i] = scratch.matrixElements[i];
}
