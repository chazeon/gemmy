// Point positions at a play head time (docs/plans/motion.md §2 and §6): the pure math that turns a trajectory into
// Cartesian positions. No DOM, no three.js, no fastatoms: the compile side runs in node as well as in the page.
import { COORDS } from "../geom/axes";
import { cartesianInto } from "../geom/lattice";
import { clamp } from "../geom/numbers";
import type { FrameArrays } from "../trajectory/coordinator";
import type { Vec3 } from "../types";

// A shown point as motion sees it: the trajectory atom it follows, and its fractional coordinates on frame 0 in the
// trajectory's cell (its image shift included, e.g. atom 5 shifted by +1 along a has fractional[0] one larger).
export interface MotionPoint {
  atom: number;
  fractional: Vec3;
}

// A cluster's centroid: a computed point (no atom), at the mean of the scene points in `members`. A ring's faces index
// its centroid, so the centroid moves with its members: scenePositions recomputes it from them at every time.
export interface MotionCentroid {
  point: number;
  members: Int32Array;
}

// Which scene points move, and how (compile/motion-points.ts makes it, render/motion-frame.ts reads it). points[k] drives
// the scene point at index scenePoint[k] of scene.points, and pointPositions writes them in that order. A scene point
// that is not listed keeps its frame-0 position, unless it is a centroid, which is the mean of its members.
export interface MotionMap {
  points: MotionPoint[];
  scenePoint: Int32Array;
  centroids: MotionCentroid[];
}

// Scratch space for pointPositions and cellAt, allocated once so the hot loop allocates nothing per point or per tick. The
// cell holds the lattice rows lerped between frames k and k + 1; the fraction holds one point's fractional coordinates; the
// head is the play head's frame and share, written by playheadInto.
const cellScratch = new Float64Array(COORDS * COORDS);
const fractionScratch = new Float64Array(COORDS);
const headScratch: Playhead = { k: 0, alpha: 0 };

// The index of the last frame of a run. A run with no frames is treated as one frame, so it still has a frame 0.
export function lastFrame(frameCount: number): number {
  return Math.max(frameCount - 1, 0);
}

// The play head time clamped to the run, [0, lastFrame]. Infinite times clamp like any other time outside the run; NaN
// has no place in the run, so it is an error.
function clampTime(t: number, frameCount: number): number {
  if (Number.isNaN(t)) throw new Error("motion: play head time is NaN");
  return clamp(t, 0, lastFrame(frameCount));
}

// The frame the play head is on (k), and the share alpha of the way to the next one. At the last frame there is no next
// frame, so alpha is 0 and the head rests on it.
export interface Playhead {
  k: number;
  alpha: number;
}

// Writes the play head's frame and share into `out`, so a tick that asks every frame allocates nothing.
export function playheadInto(out: Playhead, t: number, frameCount: number): void {
  const time = clampTime(t, frameCount);
  const last = lastFrame(frameCount);
  const k = Math.floor(time);
  if (k >= last) {
    out.k = last;
    out.alpha = 0;
    return;
  }
  out.k = k;
  out.alpha = time - k;
}

// The play head as a share of the run (t / lastFrame, so 0 at the first frame and 1 at the last). A run of one frame has
// no span to share, so its share is 0: the slider sits at the only frame.
export function shareOf(t: number, frameCount: number): number {
  const last = lastFrame(frameCount);
  if (last === 0) return 0;
  return clampTime(t, frameCount) / last;
}

// The inverse of shareOf: the play head time at a share of the run, the share clamped to [0, 1].
export function timeAtShare(share: number, frameCount: number): number {
  const last = lastFrame(frameCount);
  if (last === 0) return 0;
  if (Number.isNaN(share)) throw new Error("motion: share is NaN");
  return clamp(share, 0, 1) * last;
}

// Positions of every point at time t, written into out (COORDS floats per point, Cartesian in Å). Allocation-free per
// point and per call. For each point: fractional_k = point.fractional + (frame_k.fractional[atom] - frame 0's), so a
// point moves with its atom by the atom's unwrapped displacement. The fractional coordinates and the lattice rows are
// each lerped by alpha between frames k and k + 1, and the lerped fraction is then multiplied by the lerped lattice.
// The trajectory has at least one frame, every frame has frame 0's atoms (reader contract R16), every point follows one
// of them (motionMap checks that once, when it builds the map), and out holds COORDS numbers per point.
export function pointPositions(
  points: readonly MotionPoint[],
  frames: readonly FrameArrays[],
  t: number,
  out: Float32Array,
): void {
  playheadInto(headScratch, t, frames.length);
  const { k, alpha } = headScratch;
  const frameK = frames[k];
  // At the last frame alpha is 0, so the "next" frame only needs to exist; it is the last frame again.
  const frameNext = frames[Math.min(k + 1, lastFrame(frames.length))];
  // The cell depends only on k and alpha, not on the point, so it is lerped once per call.
  lerpCell(frameK.lattice, frameNext.lattice, alpha, cellScratch);
  for (let i = 0; i < points.length; i++) {
    fractionInto(points[i], frames[0], frameK, frameNext, alpha);
    cartesianInto(fractionScratch, 0, cellScratch, out, i * COORDS);
  }
}

// The cell at play head t, lerped as the positions are, into out: the frame's own lattice at that time, row-major, its
// rows Cartesian. A point's fraction in this cell is its position over it, the fraction the static view shows.
export function cellAt(frames: readonly FrameArrays[], t: number, out: Float64Array): void {
  playheadInto(headScratch, t, frames.length);
  const { k, alpha } = headScratch;
  lerpCell(frames[k].lattice, frames[Math.min(k + 1, lastFrame(frames.length))].lattice, alpha, out);
}

// The lattice lerped by alpha from one frame's rows to the next's, into out.
function lerpCell(from: FrameArrays["lattice"], to: FrameArrays["lattice"], alpha: number, out: Float64Array): void {
  for (let row = 0; row < COORDS; row++) {
    for (let column = 0; column < COORDS; column++) {
      const onK = from[row][column];
      out[row * COORDS + column] = onK + (to[row][column] - onK) * alpha;
    }
  }
}

// The point's fraction at the play head, into fractionScratch: its own fraction plus its atom's displacement from frame 0.
// The displacement on frame k and on frame k + 1 are lerped by alpha. The point's own fraction is added once.
function fractionInto(
  point: MotionPoint,
  frameZero: FrameArrays,
  frameK: FrameArrays,
  frameNext: FrameArrays,
  alpha: number,
): void {
  const atomOffset = point.atom * COORDS;
  for (let axis = 0; axis < COORDS; axis++) {
    const zero = frameZero.fractional[atomOffset + axis];
    const displacementOnFrameK = frameK.fractional[atomOffset + axis] - zero;
    const displacementOnNext = frameNext.fractional[atomOffset + axis] - zero;
    fractionScratch[axis] =
      point.fractional[axis] + displacementOnFrameK + (displacementOnNext - displacementOnFrameK) * alpha;
  }
}
