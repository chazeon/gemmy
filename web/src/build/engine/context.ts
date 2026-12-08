// The placement context of one source (phase-4 contract §1.2, §3): what the window, grouping and centering read about the
// source, built once from frame 1 and, for a run, its frames. wrapShift is -floor(snap(f₁ + t₁)) per periodic axis, 0 on open
// axes: refs resolve through it (§1.2). t₁ is the frame-1 translation computed on frame 1's snapped positions, so the run's
// own t(k), computed from unsnapped positions, never feeds it.

import { type SceneConfig } from "@/build/config/config";
import { snapCoordinate } from "@/build/rules/lattice";
import { type Vec3 } from "@/core/model/ids";
import { type Structure } from "@/read/structure/structure";
import { centerRun, keepsCentered, referenceGroup, type WindowBounds } from "./centering";
import { type PlacementGroups } from "./groups";
import { type FragmentPartition, type PlacementContext, type SourceKind } from "./types";

export interface PlacementInput {
  kind: SourceKind;
  config: SceneConfig;
  // Frame 1 as read: its atoms' fractions are frame 1's positions.
  structure: Structure;
  // The resolved periodic axes.
  periodic: [boolean, boolean, boolean];
  // Frame 1's membership groups (groups.ts), computed by the caller from frame 1's neighbor pairs.
  placement: PlacementGroups;
  // The window's bounds per axis, the keep-centered target's source (null on an uncut open axis).
  bounds: WindowBounds;
  // A run's frames as read, frame 1 first, each flat and atom-major (3·N). Empty for a structure.
  frames: ReadonlyArray<Float64Array>;
  // Each frame's far atoms (1 when far), the reference's members the centering leaves out (R13.3). Empty for a structure.
  far: ReadonlyArray<Uint8Array>;
  // The debounced fragment partition of a run, or null when it has none (and for a structure).
  partition: FragmentPartition | null;
  centeringWindow?: number;
}

// The shift that names an image from a ref's shift: n = refShift + wrapShift (§1.2).
export function nFromRef(refShift: Vec3, wrapShift: Vec3): Vec3 {
  return [refShift[0] + wrapShift[0], refShift[1] + wrapShift[1], refShift[2] + wrapShift[2]];
}

// The ref's shift that names an image's shift n: refShift = n - wrapShift (§1.2).
export function refFromN(n: Vec3, wrapShift: Vec3): Vec3 {
  return [n[0] - wrapShift[0], n[1] - wrapShift[1], n[2] - wrapShift[2]];
}

// The frame-1 translation t₁ on frame 1's snapped positions (§1.2), 0 for a structure and for a run that is not centered.
function snappedTranslation(input: PlacementInput, eps: number): Vec3 {
  if (!keepsCentered(input.kind, input.config, input.structure)) return [0, 0, 0];
  const snapped = Float64Array.from(
    input.structure.atoms.flatMap((atom) => atom.fractional),
    (f, i) => (input.periodic[i % 3] ? snapCoordinate(f, eps) : f),
  );
  const centering = centerRun({
    kind: input.kind,
    config: input.config,
    structure: input.structure,
    placement: input.placement,
    bounds: input.bounds,
    frames: [snapped],
    far: input.far.slice(0, 1),
    // Frame 1's reference is the fragment of frame 1 (the partition's first entry).
    partition: input.partition?.slice(0, 1) ?? null,
    centeringWindow: input.centeringWindow,
  });
  return centering === null
    ? [0, 0, 0]
    : [centering.translation[0], centering.translation[1], centering.translation[2]];
}

export function placementContext(input: PlacementInput): PlacementContext {
  const { kind, config, structure, periodic, placement, frames } = input;
  const eps = config.cell.eps;
  const atomCount = structure.atoms.length;
  const t1 = snappedTranslation(input, eps);

  const wrapShift = new Int32Array(3 * atomCount);
  structure.atoms.forEach((atom, a) => {
    for (let axis = 0; axis < 3; axis++) {
      const shifted = atom.fractional[axis] + t1[axis];
      wrapShift[3 * a + axis] = periodic[axis] ? -Math.floor(snapCoordinate(shifted, eps)) : 0;
    }
  });

  const centering = centerRun(input);
  const translation = centering?.translation ?? new Float64Array(kind === "structure" ? 0 : 3 * frames.length);
  return {
    kind,
    atomCount,
    frameCount: kind === "structure" ? 1 : frames.length,
    wrapShift,
    group: placement.group,
    offset: placement.offset,
    groups: placement.groups,
    reference: referenceGroup(placement).group,
    centerTarget: centering?.target ?? null,
    translation,
  };
}
