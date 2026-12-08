// R58 test double. Read today's whole run, then clip every history to
// the requested range. The checkout's worker does not emit these batches.

import { type RunScene, type RunSegment } from "@/build/engine/run-types";
import { columnsOfRun } from "@/build/motion/column-delta";
import { type RunRange, type RunTags } from "@/build/motion/run-protocol";

type Keyed = { key: string; segments: RunSegment<unknown>[] };

export function rangeOf(run: RunScene, tags: RunTags, { from, to }: { from: number; to: number }): RunRange {
  const clip = <R extends Keyed>(records: readonly R[]): R[] =>
    records.flatMap(({ segments, ...record }) => {
      const clipped = segments.flatMap(({ run: span, payload }) => {
        const start = Math.max(from, span.start);
        const end = Math.min(to, span.end ?? run.frameCount);
        return start < end ? [{ run: { ...span, start, end }, payload }] : [];
      });
      return clipped.length > 0 ? [{ ...record, segments: clipped }] : [];
    }) as R[];

  const delta = columnsOfRun({
    ...run,
    frameCount: to,
    lattice: run.lattice.subarray(9 * from, 9 * to),
    origin: run.origin.subarray(3 * from, 3 * to),
    translation: run.translation.subarray(3 * from, 3 * to),
    points: clip(run.points),
    topologies: clip(run.topologies),
    atoms: clip(run.atoms),
    bonds: clip(run.bonds),
    polyhedra: clip(run.polyhedra),
    clusters: clip(run.clusters),
    arrows: clip(run.arrows),
  });
  return {
    kind: "run-range",
    from,
    to,
    publisher: from,
    header: { ...run, kind: "molecule" },
    delta,
    tags: { ...tags, frames: to },
  };
}
