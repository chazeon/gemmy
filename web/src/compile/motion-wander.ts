// Periodic images of shown atoms that wander into the display box (docs/plans/motion.md §10.7j). A shown atom keeps its
// place and moves with its trajectory, so it can leave the box while its periodic image comes in from the other side.
// This file adds that image as a point, alive on the frames it is inside the box, so the bonds and polyhedra that form
// with it are drawn like any other point's (motion-images.ts finds them by atom and image). Pure: the input scene is not
// changed; the new points and atoms are appended after the frame-0 ones.
import { COORDS } from "../geom/axes";
import type { ResolvedConfig, SceneConfig } from "./config";
import { debounceRuns, type Interval } from "./connectivity";
import { AXES, BOX_AXES } from "./lattice";
import type { Molecules } from "./molecules";
import type { MoleculeScan } from "./motion-molecules";
import { imageKey, type PointImages } from "./motion-images";
import { extendRuns, normalizeRuns } from "./motion-runs";
import { parseSiteRef } from "./selection";
import type { Steps } from "./slice";
import { addShifts, type Shift } from "./sites";
import type { FrameArrays } from "../trajectory/coordinator";
import type { AtomPrimitive, Point, Scene, Vec3 } from "../types";

export interface WanderImages {
  scene: Scene; // the frame-0 scene with the new points and atoms appended
  added: Set<number>; // the indices (in scene.points) of the new points
  runs: Map<number, Interval[]>; // per point index that has a wandering image: its alive runs, normalized
}

// A display-box span along one axis, in trajectory fractions, with the inclusive tolerance already taken off the low edge
// and added to the high one (boxSpan): a fraction is inside when lo <= fraction <= hi. The scan tests every atom on every
// frame, so the edges are made once here.
interface BoxSpan {
  lo: number;
  hi: number;
}

// A whole-cell shift that puts an atom inside the box, and the frames it does.
interface WanderShift {
  shift: Shift;
  frames: number[];
}

// A point to add: the shown point it copies, its atom, the image it sits at, and the whole-cell shift from its source
// (the image is the source's image plus the shift).
interface Newcomer {
  source: Point;
  atom: AtomPrimitive;
  image: Shift;
  shift: Shift;
}

// The points to add, in index order from `base`, and the index of each by atom and image.
class Newcomers {
  readonly points: Newcomer[] = [];
  private readonly base: number;
  private readonly indexByImage = new Map<string, number>();

  constructor(base: number) {
    this.base = base;
  }

  // The index of the point at this atom and image: the newcomer already added there, or `fresh`, added now.
  indexOf(atom: number, image: Shift, fresh: Newcomer): number {
    const key = imageKey(atom, image);
    const known = this.indexByImage.get(key);
    if (known !== undefined) return known;
    const index = this.base + this.points.length;
    this.indexByImage.set(key, index);
    this.points.push(fresh);
    return index;
  }
}

// A wandering image the scan found: the shown point it copies (its index in scene.points), its atom, the whole-cell shift
// that brings the image inside the box, and the image's debounced runs.
export interface WanderHit {
  readonly point: number;
  readonly atom: number;
  readonly shift: Shift;
  readonly runs: Interval[];
}

// The inputs the scan reads, as a key: the points, the shown atoms' points, the cell, the molecules and the motion settings. A
// style edit (a radius, a color, a material) leaves them as they were, so the scan of the last one is reused for it.
export function wanderKey(scene: Scene, config: ResolvedConfig, molecules: Molecules | null): string {
  const atomPoints = scene.primitives.atoms.map((atom) => atom.point_id);
  return JSON.stringify([scene.points, atomPoints, config.cell, molecules?.groups ?? null, config.motion]);
}

// The scan: every shown point whose atom is inside the box on frame 0, and each whole-cell shift that puts its periodic
// image inside the box, with the runs the image is alive on. It visits every atom and frame, so it is the cost of the
// wandering images; `images` is the frame-0 scene's PointImages.
export function* scanWanderSteps(
  scene: Scene,
  images: PointImages,
  frames: readonly FrameArrays[],
  config: ResolvedConfig,
): Steps<WanderHit[]> {
  const spans = AXES.map((_name, axis) => boxSpan(config, axis));
  const pointsOfAtoms = new Set(scene.primitives.atoms.map((atom) => atom.point_id));
  const scanned: ScanPoint[] = [];
  scene.points.forEach((point, k) => {
    if (images.atom[k] < 0 || !images.inBox[k] || !pointsOfAtoms.has(point.id)) return;
    scanned.push({ point: k, atom: images.atom[k], start: images.startOf(k), group: images.groupOf(k) });
  });
  const shiftsOf = yield* wanderingShiftsOf(scanned, frames, spans, config.cell.periodic, images.scan);
  const hits: WanderHit[] = [];
  scanned.forEach(({ point: k, atom }, p) => {
    for (const { shift, frames: onFrames } of shiftsOf[p]) {
      const kept = debounceRuns(framesToRuns(onFrames), config.motion.debounce, frames.length);
      if (kept.length === 0) continue;
      hits.push({ point: k, atom, shift, runs: kept });
    }
  });
  return hits;
}

// A point the scan visits: its index in scene.points, its atom, the fraction it is tested by on frame 0 (its own, or its
// molecule's center, PointImages.startOf), and its molecule's index (-1 for none).
interface ScanPoint {
  point: number;
  atom: number;
  start: Vec3;
  group: number;
}

// Adds the periodic images that wander into the box (the scan's hits, scanWanderSteps), for the shown atoms that are inside
// it on frame 0. `images` is the frame-0 scene's PointImages. A wandering image that the scene already shows is reused: its
// point gets the runs.
export function addWanderImages(
  scene: Scene,
  images: PointImages,
  hits: readonly WanderHit[],
  frames: readonly FrameArrays[],
): WanderImages {
  const atomOf = new Map(scene.primitives.atoms.map((atom) => [atom.point_id, atom] as const));
  const base = scene.points.length;
  const runs = new Map<number, Interval[]>();
  const newcomers = new Newcomers(base);

  for (const hit of hits) {
    const source = scene.points[hit.point];
    const atomPrimitive = atomOf.get(source.id);
    if (atomPrimitive === undefined) continue;
    const image = addShifts(images.image[hit.point], hit.shift);
    const fresh = { source, atom: atomPrimitive, image, shift: hit.shift };
    const index = images.find(hit.atom, image) ?? newcomers.indexOf(hit.atom, image, fresh);
    runs.set(index, [...(runs.get(index) ?? []), ...hit.runs]);
  }

  const newPoints = newcomers.points.map((newcomer, n) => pointOf(newcomer, base + n, frames[0].lattice));
  const newAtoms = newcomers.points.map((newcomer, n) => ({
    ...newcomer.atom,
    id: `atom_${scene.primitives.atoms.length + n}_${newcomer.atom.element}`,
    point_id: newPoints[n].id,
  }));
  return {
    scene: {
      ...scene,
      points: [...scene.points, ...newPoints],
      primitives: { ...scene.primitives, atoms: [...scene.primitives.atoms, ...newAtoms] },
    },
    added: new Set(newPoints.map((_point, n) => base + n)),
    runs: new Map([...runs].map(([index, pointRuns]) => [index, normalizeRuns(pointRuns)])),
  };
}

// The box along one axis, in fractions of the cell, with the inclusive tolerance taken off the low edge and added to the
// high one.
function boxSpan(config: SceneConfig, axis: number): BoxSpan {
  const [lo, hi] = config.cell.box[BOX_AXES[axis]] ?? [0, 1];
  return { lo: lo - config.cell.eps, hi: hi + config.cell.eps };
}

// What scanFrame reads on every frame: the points as numbers (the offset of each atom's coordinates in a frame, and its
// fraction on frame 0, COORDS numbers per point), frame 0's fractions, the edges of each axis (edgesOf), the periodicity,
// and the shifts found so far, one list per point.
interface ScanState {
  offsets: Int32Array;
  groups: Int32Array;
  means: Float64Array;
  molecules: MoleculeScan;
  starts: Float64Array;
  zero: ArrayLike<number>;
  edges: Float64Array;
  periodic: readonly boolean[];
  found: WanderShift[][];
}

// The whole-cell shifts (not the zero shift) that put each scanned point's image inside the box, with the frames each one
// does, one list per point in `points` order. The frames are the outer loop: each frame's array is read in order, once,
// and every point is read on it. Walking the points on each frame instead would touch a different frame array per step,
// which is the cost the scan is for. Within a frame a point's shifts are found in the same order whichever way the scan walks, so each
// point's list is in the order its shifts are first seen.
function* wanderingShiftsOf(
  points: readonly ScanPoint[],
  frames: readonly FrameArrays[],
  spans: BoxSpan[],
  periodic: readonly boolean[],
  molecules: MoleculeScan,
): Steps<WanderShift[][]> {
  const scan: ScanState = {
    offsets: Int32Array.from(points, (point) => point.atom * COORDS),
    groups: Int32Array.from(points, (point) => point.group),
    means: molecules.scratch(),
    molecules,
    starts: Float64Array.from(points.flatMap((point) => point.start)),
    zero: frames[0].fractional,
    edges: edgesOf(spans, periodic),
    periodic,
    found: points.map(() => []),
  };
  for (let k = 0; k < frames.length; k++) {
    scanFrame(scan, frames[k].fractional, k);
    yield;
  }
  return scan.found;
}

// The per-axis numbers scanFrame reads, four per axis: the span's low and high edges, then the window its zero-only test
// needs. The window is (-1, 1) on a periodic axis, where ceil and floor are 0, and unbounded on a non-periodic one, where
// the inside test alone decides.
function edgesOf(spans: BoxSpan[], periodic: readonly boolean[]): Float64Array {
  const edges = new Float64Array(4 * COORDS);
  for (let axis = 0; axis < COORDS; axis++) {
    const at = 4 * axis;
    edges[at] = spans[axis].lo;
    edges[at + 1] = spans[axis].hi;
    edges[at + 2] = periodic[axis] ? -1 : -Infinity;
    edges[at + 3] = periodic[axis] ? 1 : Infinity;
  }
  return edges;
}

// The shifts of frame k: every point's fraction on the frame is tested, and the points with a shift to find go through the
// range loop. It is a function of its own because the scan's hot loop ran about twice as slow inside the longer scan.
// Nearly every point has only the zero shift on every axis, so the first test skips it: the zero shift is the only one on
// an axis when lo - fraction and hi - fraction are inside the window (the periodic axis's ceil and floor are both 0 there,
// see shiftFirst). A skip never drops a shift, since the window is closed on the side the zero shift needs.
function scanFrame(scan: ScanState, current: ArrayLike<number>, k: number): void {
  const { offsets, groups, means, starts, zero, edges, periodic, found } = scan;
  scan.molecules.displacementsInto(current, zero, means);
  const loX = edges[0],
    hiX = edges[1],
    minX = edges[2],
    maxX = edges[3];
  const loY = edges[4],
    hiY = edges[5],
    minY = edges[6],
    maxY = edges[7];
  const loZ = edges[8],
    hiZ = edges[9],
    minZ = edges[10],
    maxZ = edges[11];
  for (let p = 0; p < offsets.length; p++) {
    const at = offsets[p];
    const s = p * COORDS;
    // The atom's fraction on frame k in trajectory fractions: its fraction on frame 0 plus its displacement since frame 0.
    const g = 3 * groups[p];
    const fx = starts[s] + (groups[p] < 0 ? current[at] - zero[at] : means[g]);
    const fy = starts[s + 1] + (groups[p] < 0 ? current[at + 1] - zero[at + 1] : means[g + 1]);
    const fz = starts[s + 2] + (groups[p] < 0 ? current[at + 2] - zero[at + 2] : means[g + 2]);
    const ax = loX - fx,
      bx = hiX - fx,
      ay = loY - fy,
      by = hiY - fy,
      az = loZ - fz,
      bz = hiZ - fz;
    if (
      ax <= 0 &&
      ax > minX &&
      bx >= 0 &&
      bx < maxX &&
      ay <= 0 &&
      ay > minY &&
      by >= 0 &&
      by < maxY &&
      az <= 0 &&
      az > minZ &&
      bz >= 0 &&
      bz < maxZ
    ) {
      continue;
    }
    // Of the rest, a frame with an empty range on some axis has no shift at all and is skipped too.
    const x0 = shiftFirst(fx, loX, periodic[0]),
      x1 = shiftLast(fx, loX, hiX, periodic[0]);
    const y0 = shiftFirst(fy, loY, periodic[1]),
      y1 = shiftLast(fy, loY, hiY, periodic[1]);
    const z0 = shiftFirst(fz, loZ, periodic[2]),
      z1 = shiftLast(fz, loZ, hiZ, periodic[2]);
    if (x0 > x1 || y0 > y1 || z0 > z1) continue;
    // Every shift in the ranges, one whole number per axis, in order (x slowest).
    for (let a = x0; a <= x1; a++) {
      for (let b = y0; b <= y1; b++) {
        for (let c = z0; c <= z1; c++) {
          if (a === 0 && b === 0 && c === 0) continue;
          shiftEntry(found[p], a, b, c).frames.push(k);
        }
      }
    }
  }
}

// The entry of a shift in `found`, added at the end when the shift is new, so `found` lists the shifts in the order each
// was first seen. An atom has only a few shifts, so a scan of the list is cheaper than a string key on every frame.
function shiftEntry(found: WanderShift[], a: number, b: number, c: number): WanderShift {
  for (const entry of found) {
    if (entry.shift[0] === a && entry.shift[1] === b && entry.shift[2] === c) return entry;
  }
  const entry: WanderShift = { shift: [a, b, c], frames: [] };
  found.push(entry);
  return entry;
}

// The whole-cell shifts along one axis that put a fraction inside its span [lo, hi] (the span's edges with the tolerance on
// each side): the range from shiftFirst to shiftLast, empty when the last is below the first. On a periodic axis that is
// ceil(lo - fraction) to floor(hi - fraction). A non-periodic axis takes no shift, so its range is {0} when the fraction is
// inside the span and empty otherwise. Its first is 0 on either, so shiftFirst takes no high edge.
function shiftFirst(fraction: number, lo: number, periodic: boolean): number {
  return periodic ? Math.ceil(lo - fraction) : 0;
}

function shiftLast(fraction: number, lo: number, hi: number, periodic: boolean): number {
  if (!periodic) return lo - fraction <= 0 && hi - fraction >= 0 ? 0 : -1;
  return Math.floor(hi - fraction);
}

// A position moved by a whole-cell shift: each row of the lattice, times its count of cells.
function shiftedPosition(position: Vec3, shift: Shift, lattice: FrameArrays["lattice"]): Vec3 {
  return AXES.map((_name, axis) => shift.reduce((sum, n, row) => sum + n * lattice[row][axis], position[axis])) as Vec3;
}

// The frames of one shift as runs, end exclusive, in frame order (before debounce).
function framesToRuns(frames: readonly number[]): Interval[] {
  const runs: Interval[] = [];
  for (const k of frames) extendRuns(runs, k, k + 1);
  return runs;
}

// The point of a newcomer, with id `p<index>`: its position and fraction moved by its whole-cell shift, and its reference.
// The reference keeps the source's unit-cell atom index and takes the image as its shift.
function pointOf(newcomer: Newcomer, index: number, lattice: FrameArrays["lattice"]): Point {
  const { source, shift, image } = newcomer;
  const [atomIndex] = parseSiteRef(source.ref as string);
  const fractional = (source.fractional as Vec3).map((f, axis) => f + shift[axis]) as Vec3;
  const position = shiftedPosition(source.position as Vec3, shift, lattice);
  return {
    id: `p${index}`,
    element: source.element,
    label: source.label,
    position,
    fractional,
    ref: `${atomIndex}+${image.join("_")}`,
  };
}
