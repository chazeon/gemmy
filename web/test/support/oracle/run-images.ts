import { candidatesOf, membersByGroup, type RunFrame, type UnitOnFrame, unitPlan } from "@/build/engine/run-images";
import { type FrameCell, fromAxes } from "@/build/engine/transform";
import { type FragmentPartition, type PlacementContext, type Run } from "@/build/engine/types";
import { type CartesianLimits, edgeBand, imageWithinLimits, type ShiftTest, type Window } from "@/build/engine/window";
import { type Vec3 } from "@/core/model/ids";
import { imageRuns } from "./image-runs";

export interface ImageRunsInput {
  context: PlacementContext;
  // The fragment partition of each frame (run-fragments.ts): per group, its members' fragment ids in ascending order.
  partition: FragmentPartition;
  frames: readonly RunFrame[];
  // far[k][a] is 1 when atom a is far on frame k, else 0.
  far: readonly Uint8Array[];
  // cells.whole_molecules: finite groups of two or more atoms are placed by their centers.
  wholeMolecules: boolean;
  window: Window;
  limits: CartesianLimits;
  eps: number;
  hysteresis: number;
  // The largest visible geometry rule's max_distance (§1.4).
  maxDistance: number;
  // The debounce m, in frames.
  debounce: number;
  holdWindow: number;
}

// One image of an atom: its full shift n, the half-open frames it is drawn on, and the frames of those where it is a copy.
export interface ImageRuns {
  n: Vec3;
  runs: Run[];
  copies: Run[];
}

// A unit over the run: per frame, its members, its position f (null on a frame it has no candidates) and its candidates.
interface Track {
  centered: boolean;
  members: number[][];
  position: (Vec3 | null)[];
  tests: ShiftTest[][];
}

// The images of one atom, keyed by n, with the frames each is drawn and copied on.
export interface Accumulated {
  n: Vec3;
  frames: number[];
  copies: number[];
}

// The units of frame k: each atom placed alone, then each fragment of each centered group, by its partition label.
export function unitsOn(
  k: number,
  plan: ReturnType<typeof unitPlan>,
  byGroup: number[][],
  partition: FragmentPartition,
) {
  const units: UnitOnFrame[] = plan.alone.map((atom) => ({ key: atom, members: [atom], centered: false }));
  for (const g of plan.centered) {
    const labels = partition[k].get(g) as Int32Array;
    const parts = new Map<number, number[]>();
    const members = byGroup[g];
    for (let i = 0; i < members.length; i++) {
      const part = parts.get(labels[i]) ?? [];
      part.push(members[i]);
      parts.set(labels[i], part);
    }
    for (const [key, members] of parts) units.push({ key, members, centered: true });
  }
  return units;
}

function newTrack(centered: boolean, frameCount: number): Track {
  return {
    centered,
    members: Array.from({ length: frameCount }, () => []),
    position: Array.from({ length: frameCount }, () => null),
    tests: Array.from({ length: frameCount }, () => []),
  };
}

// The shift that wraps a position into the cell on the periodic axes (0 on open axes): -floor(f), without snapping (R11.6).
function wrapOf(position: Vec3, window: Window): Vec3 {
  return fromAxes((axis) => (window.kinds[axis] === "periodic" ? -Math.floor(position[axis]) : 0));
}

function sameShift(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function lexOrder(a: Vec3, b: Vec3): number {
  for (let axis = 0; axis < 3; axis++) {
    if (a[axis] !== b[axis]) return a[axis] - b[axis];
  }
  return 0;
}

// Sorted frame numbers as half-open runs, adjacent frames joined.
function toRuns(frames: number[]): Run[] {
  const sorted = [...new Set(frames)].sort((a, b) => a - b);
  const runs: Run[] = [];
  for (const frame of sorted) {
    const last = runs[runs.length - 1];
    if (last && last.end === frame) last.end = frame + 1;
    else runs.push({ start: frame, end: frame + 1 });
  }
  return runs;
}

// Adds frame k to the image of atom with shift n (keyed by n in the atom's map).
function accumulate(images: Map<string, Accumulated>, n: Vec3, k: number, copy: boolean): void {
  const key = n.join(",");
  const entry = images.get(key) ?? { n, frames: [], copies: [] };
  entry.frames.push(k);
  if (copy) entry.copies.push(k);
  images.set(key, entry);
}

// Every atom's images over the run (§2, §3): the candidates per unit and frame, the debounce per unit, then the per-frame
// cut per member. Tracks are built frame by frame; a unit's key is its atom or its fragment's lowest atom.
export function imageRunsOf(input: ImageRunsInput): ImageRuns[][] {
  const { context, partition, frames, far, window, limits, eps, hysteresis, maxDistance, debounce, holdWindow } = input;
  const frameCount = frames.length;
  const byGroup = membersByGroup(context.group, context.groups.length);
  const plan = unitPlan(context, input.wholeMolecules, byGroup);
  const tracks = new Map<number, Track>();
  frames.forEach((frame, k) => {
    const translation = fromAxes((axis) => context.translation[3 * k + axis]);
    const cell: FrameCell = { lattice: frame.lattice, translation };
    const band = edgeBand(frame.lattice, eps, hysteresis, maxDistance);
    for (const unit of unitsOn(k, plan, byGroup, partition)) {
      const found = candidatesOf(unit, frame, far[k], context, cell, { window, eps, band });
      if (found === null) continue;
      const track = tracks.get(unit.key) ?? newTrack(unit.centered, frameCount);
      track.members[k] = unit.members;
      track.position[k] = found.position;
      track.tests[k] = found.tests;
      tracks.set(unit.key, track);
    }
  });

  const images: Map<string, Accumulated>[] = Array.from({ length: context.atomCount }, () => new Map());
  for (const track of tracks.values()) {
    const noPosition = track.position.map((position) => position === null);
    for (const run of imageRuns(track.tests, { debounce, window: holdWindow }, noPosition)) {
      for (let k = run.start; k < run.end; k++) {
        const unit = { centered: track.centered, members: track.members[k], position: track.position[k] as Vec3 };
        const translation = fromAxes((axis) => context.translation[3 * k + axis]);
        const at = { k, frame: frames[k], far: far[k], cell: { lattice: frames[k].lattice, translation } };
        cutImage(images, at, unit, run.shift, { context, window, limits });
      }
    }
  }

  return imagesOf(images);
}

// The image of a unit with shift `shift` on one frame, cut per member: a member is skipped on its far frames and where its
// image (p + n + t) · L lies outside the Cartesian limits; the rest are added to the atom's images on frame k. A member of a
// fragment has the shift o + n of its center's image; the image is a copy when its shift is not the wrap of the unit's position.
export function cutImage(
  images: Map<string, Accumulated>[],
  at: { k: number; frame: RunFrame; far: Uint8Array; cell: FrameCell },
  unit: { centered: boolean; members: number[]; position: Vec3 },
  shift: Vec3,
  scene: { context: PlacementContext; window: Window; limits: CartesianLimits },
): void {
  const { context, window, limits } = scene;
  const copy = !sameShift(shift, wrapOf(unit.position, window));
  for (const atom of unit.members) {
    if (at.far[atom] === 1) continue;
    const n: Vec3 = unit.centered ? fromAxes((axis) => context.offset[3 * atom + axis] + shift[axis]) : shift;
    const fraction = fromAxes((axis) => at.frame.fractions[3 * atom + axis]);
    if (!imageWithinLimits(fraction, n, at.cell, limits)) continue;
    accumulate(images[atom], n, at.k, copy);
  }
}

// Every atom's images from what the cuts accumulated: in lexicographic order of n, with their frames as runs.
export function imagesOf(images: Map<string, Accumulated>[]): ImageRuns[][] {
  return images.map((byShift) =>
    [...byShift.values()]
      .sort((a, b) => lexOrder(a.n, b.n))
      .map((entry) => ({ n: entry.n, runs: toRuns(entry.frames), copies: toRuns(entry.copies) }))
      .filter((image) => image.runs.length > 0),
  );
}
