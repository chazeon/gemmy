// The image runs of a streaming compile (phase-4 contract R26): imageRunsOf one frame at a time. Without debounce an image is on
// a frame when its start test passes, or its hold test passes and it was on the frame before (window.ts rawRuns), so the only
// thing a frame needs of the frames before it is which (unit, shift) images were on. A unit with no candidates on a frame (a
// far atom) loses its images, as a gap in a track does, and an image is never drawn after a gap without its start test.

import { candidatesOf, membersByGroup, type RunFrame, unitPlan } from "@/build/engine/run-images";
import { type FrameCell } from "@/build/engine/transform";
import { type FragmentPartition, type PlacementContext } from "@/build/engine/types";
import { type CartesianLimits, edgeBand, type Window } from "@/build/engine/window";
import { type Vec3 } from "@/core/model/ids";
import { type Accumulated, cutImage, type ImageRuns, imagesOf, unitsOn } from "./run-images";

// What the stream reads of the run: the images' placement context (frame 1's, with the unsplit partition of one frame), the
// window, the Cartesian limits, eps, and the largest visible rule's max distance (the band's reach, h = 0).
export interface ImageStreamInput {
  context: PlacementContext;
  wholeMolecules: boolean;
  window: Window;
  limits: CartesianLimits;
  eps: number;
  maxDistance: number;
}

// The image state of a run being streamed: per unit, the shifts of its images that were on the frame before.
export class ImageStream {
  private on = new Map<number, Set<string>>();
  private readonly byGroup: number[][];
  private readonly plan: ReturnType<typeof unitPlan>;

  constructor(
    private readonly input: ImageStreamInput,
    private readonly partition: FragmentPartition,
  ) {
    this.byGroup = membersByGroup(input.context.group, input.context.groups.length);
    this.plan = unitPlan(input.context, input.wholeMolecules, this.byGroup);
  }

  // The next frame's images, as the image runs of a one-frame run (frame 0): `frame` with its far mask and t(k).
  step(frame: RunFrame, far: Uint8Array, translation: Vec3): ImageRuns[][] {
    const { context, window, limits, eps, maxDistance } = this.input;
    const cell: FrameCell = { lattice: frame.lattice, translation };
    const band = edgeBand(frame.lattice, eps, 0, maxDistance);
    const images: Map<string, Accumulated>[] = Array.from({ length: context.atomCount }, () => new Map());
    const next = new Map<number, Set<string>>();
    for (const unit of unitsOn(0, this.plan, this.byGroup, this.partition)) {
      const found = candidatesOf(unit, frame, far, context, cell, { window, eps, band });
      if (found === null) continue;
      const before = this.on.get(unit.key);
      const now = new Set<string>();
      for (const test of found.tests) {
        const key = test.shift.join(",");
        if (!test.starts && !(before?.has(key) && test.holds)) continue;
        now.add(key);
        const at = { k: 0, frame, far, cell };
        cutImage(images, at, { ...unit, position: found.position }, test.shift, { context, window, limits });
      }
      next.set(unit.key, now);
    }
    this.on = next;
    return imagesOf(images);
  }
}
