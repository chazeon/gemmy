// Keep centered for a run (phase-4 contract, §3 "Keep centered" and "Dissociation"): each frame k is moved as a whole by
// t(k), so that the center of the reference group sits at the target. The reference is the finite group of two or more atoms
// with the most members (ties: the one whose lowest atom is lower), whether or not whole molecules are placed; an infinite
// group and a lone atom never count, and with no such group the reference is every atom (R7). Its center is the mean of
// p + o over its members. The target is the window's midpoint on each cut axis and 0.5 on each uncut open axis.
//
// Everything here is pure: the placement groups, the window and the frames are given. A structure is never centered.

import { type SceneConfig } from "@/build/config/config";
import { keepCenteredOf } from "@/build/config/config-kind";
import { COORDS } from "@/core/geom/axes";
import { type Vec3 } from "@/core/model/ids";
import { type Structure } from "@/read/structure/structure";
import { type PlacementGroups } from "./groups";
import { type FragmentPartition, type SourceKind } from "./types";

// The reference group's id (null when the reference is every atom) and its members in ascending file index order.
export interface ReferenceGroup {
  readonly group: number | null;
  readonly members: Int32Array;
}

// The run's centering: the target per axis (fractions) and t(k) for every frame, flat (3·frameCount).
export interface RunCentering {
  readonly target: Vec3;
  readonly translation: Float64Array;
}

// Window bounds per axis as fractions [low, high], or null on an uncut open axis.
export type WindowBounds = ReadonlyArray<readonly [number, number] | null>;

// Whether keep centered applies: a run only (a structure is never centered, even when motion.keep_centered is true), and then
// keepCenteredOf's rule: motion.keep_centered when set, else on for a molecule and off for a crystal.
export function keepsCentered(kind: SourceKind, config: SceneConfig, structure: Structure): boolean {
  return kind === "run" && keepCenteredOf(config, structure);
}

// A group can be the reference when it is finite and has two or more atoms (R7).
function countsAsReference(placement: Pick<PlacementGroups, "groups">, sizes: Int32Array, group: number): boolean {
  return !placement.groups[group].infinite && sizes[group] >= 2;
}

// The reference group: the group with the most members among those that count (ties to the lowest atom). With none, every atom.
export function referenceGroup(placement: Pick<PlacementGroups, "group" | "groups">): ReferenceGroup {
  const sizes = new Int32Array(placement.groups.length);
  for (const group of placement.group) sizes[group] += 1;
  let best: number | null = null;
  for (let candidate = 0; candidate < placement.groups.length; candidate++) {
    if (!countsAsReference(placement, sizes, candidate)) continue;
    const current = best;
    if (
      current === null ||
      sizes[candidate] > sizes[current] ||
      (sizes[candidate] === sizes[current] && placement.groups[candidate].lowest < placement.groups[current].lowest)
    ) {
      best = candidate;
    }
  }
  if (best === null) {
    return { group: null, members: Int32Array.from({ length: placement.group.length }, (_, atom) => atom) };
  }
  const members = [...placement.group.keys()].filter((atom) => placement.group[atom] === best);
  return { group: best, members: Int32Array.from(members) };
}

// The target per axis: the midpoint of the window on a cut axis, 0.5 on an uncut open axis.
export function centerTarget(bounds: WindowBounds): Vec3 {
  return bounds.map((range) => (range === null ? 0.5 : (range[0] + range[1]) / 2)) as Vec3;
}

// The members that form the reference on frame k, the far ones left out (R13.3). With a fragment partition, the reference is
// the fragment holding the reference's lowest atom (its first member): the partition's ids are per member, in ascending order,
// so the members whose id equals the first member's id are that fragment. When the molecule is one fragment, that is the
// whole molecule.
function referenceAt(
  reference: ReferenceGroup,
  partition: FragmentPartition | null,
  frame: number,
  far: Uint8Array,
): Int32Array {
  const members =
    reference.group === null || partition === null ? reference.members : fragmentOf(reference, partition, frame);
  return members.filter((atom) => far[atom] === 0);
}

// The members in the fragment that holds the reference's lowest atom on frame k.
function fragmentOf(reference: ReferenceGroup, partition: FragmentPartition, frame: number): Int32Array {
  const fragmentIds = partition[frame].get(reference.group as number);
  if (fragmentIds === undefined) throw new Error(`no fragment ids for group ${reference.group} on frame ${frame}`);
  const holder = fragmentIds[0];
  return Int32Array.from(reference.members.filter((_, position) => fragmentIds[position] === holder));
}

// The mean of p + o over the members, in fractions. positions and offset are flat, atom-major (3·N).
function referenceCenter(positions: Float64Array, offset: Int32Array, members: Int32Array): Vec3 {
  const center: Vec3 = [0, 0, 0];
  for (const atom of members) {
    for (let axis = 0; axis < COORDS; axis++) {
      center[axis] += (positions[atom * COORDS + axis] + offset[atom * COORDS + axis]) / members.length;
    }
  }
  return center;
}

interface CenterFrame {
  reference: ReferenceGroup;
  target: Vec3;
  offset: Int32Array;
  partition: FragmentPartition | null;
  frame: number;
  positions: Float64Array;
  far: Uint8Array;
}

function shiftToCenter(input: CenterFrame, members: Int32Array): Vec3 {
  if (members.length === 0) return [0, 0, 0];
  const center = referenceCenter(input.positions, input.offset, members);
  return [input.target[0] - center[0], input.target[1] - center[1], input.target[2] - center[2]];
}

// The nominal reference refreshes the decision. After it expires, center on all drawable
// atoms (R7), with no translation when there are no drawable atoms at all.
export class CenterHistory {
  private lastFrame = -Infinity;
  private translation: Vec3 = [0, 0, 0];

  constructor(private readonly window: number) {}

  step(k: number, input: CenterFrame): Vec3 {
    const members = referenceAt(input.reference, input.partition, input.frame, input.far);
    if (members.length > 0) {
      this.lastFrame = k;
      this.translation = shiftToCenter(input, members);
    }
    if (this.window === Infinity || k - this.lastFrame < this.window) return this.translation;
    return shiftToCenter(
      input,
      Int32Array.from(input.far.keys()).filter((atom) => input.far[atom] === 0),
    );
  }
}

// The run's centering, or null when keep centered does not apply. frames holds each frame's fractional positions (3·N each),
// far each frame's far atoms (1 when far). partition is the debounced fragment partition, or null when the run has none.
export function centerRun(input: {
  kind: SourceKind;
  config: SceneConfig;
  structure: Structure;
  placement: PlacementGroups;
  bounds: WindowBounds;
  frames: ReadonlyArray<Float64Array>;
  far: ReadonlyArray<Uint8Array>;
  partition: FragmentPartition | null;
  centeringWindow?: number;
}): RunCentering | null {
  if (!keepsCentered(input.kind, input.config, input.structure)) return null;
  const reference = referenceGroup(input.placement);
  const target = centerTarget(input.bounds);
  const translation = new Float64Array(COORDS * input.frames.length);
  const history = new CenterHistory(input.centeringWindow ?? input.config.motion.window);
  input.frames.forEach((positions, frame) => {
    const shift = history.step(frame, {
      reference,
      target,
      offset: input.placement.offset,
      partition: input.partition,
      frame,
      positions,
      far: input.far[frame],
    });
    translation.set(shift, frame * COORDS);
  });
  return { target, translation };
}
