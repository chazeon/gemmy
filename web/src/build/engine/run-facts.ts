import { type VectorMap } from "@/build/compile/displacements";
import { type CheckedRefs } from "@/build/compile/selection";
import { type SceneConfig } from "@/build/config/config";
import { type Site } from "@/build/rules/sites";
import { type Vec3 } from "@/core/model/ids";
import { type Structure } from "@/read/structure/structure";
import { type Periodic } from "./frame-facts";
import { type RunFrame } from "./run-images";
import { type PlacementContext } from "./types";

// One frame of the run as the stages read it: its lattice and unwrapped fractions (RunFrame) and its origin.
export interface FrameSource extends RunFrame {
  origin: Vec3;
}

// What the stages read of a run, prepared from its source (run.ts): the config, frame 1's structure, the sites (the element
// and label of each atom: their positions come from the frames), the periodic axes, the placement context (groups, offsets,
// the reference, t(k)), the frames, the displacement vectors and the config's refs, checked once before any search.
export interface PreparedRun {
  config: SceneConfig;
  structure: Structure;
  sites: Site[];
  periodic: Periodic;
  context: PlacementContext;
  frames: readonly FrameSource[];
  vectors: VectorMap | undefined;
  refs: CheckedRefs;
}

// Each bond rule's reach, in rules.bonds order: its max_distance grown by the hysteresis h, the hold distance a held bond is
// drawn at (R35.2). A history-free run has h = 0.
export function bondReachOf(config: SceneConfig, hysteresis: number): number[] {
  return config.bonds.map((rule) => rule.max_distance * (1 + hysteresis));
}

// The largest visible geometry rule's max_distance (§1.4): the image band's reach.
export function maxDistanceOf(config: SceneConfig): number {
  return Math.max(
    0,
    ...[...config.bonds, ...config.polyhedra, ...config.clusters].flatMap((rule) =>
      rule.visible ? [rule.max_distance] : [],
    ),
  );
}
