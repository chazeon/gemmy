// Test-only (the interval engine's oracle tests): a whole run cut to its first `frames` frames, which is what a stream that has
// published its frames through `frames` must equal (phase-4 contract R50, the oracle). A segment that runs past the cut ends at
// it, a segment that starts at or after it and a record left with no segment are dropped. The warnings and the materials are
// limited to the prefix. Materials come from the clipped records. The stream's warnings give the emitted warning count.
import { type RunSegment } from "@/build/engine/run-types";
import { COLLECTIONS, type RunLike } from "./run-oracle-diff";

export function clipRun<T extends RunLike>(run: T, frames: number, like: RunLike): T {
  const clipped: Record<string, unknown> = {
    ...run,
    frameCount: frames,
    lattice: run.lattice.slice(0, 9 * frames),
    origin: run.origin.slice(0, 3 * frames),
    translation: run.translation.slice(0, 3 * frames),
    warnings: run.warnings.slice(0, like.warnings.length),
  };
  const used = new Set<string>();
  for (const name of COLLECTIONS) {
    const records = run[name]
      .map((record) => ({ ...record, segments: clipSegments(record.segments, frames) }))
      .filter((record) => record.segments.length > 0);
    clipped[name] = records;
    for (const { segments } of records) {
      for (const { payload } of segments) {
        const { material, materials } = payload as { material?: string; materials?: string[] };
        if (material !== undefined) used.add(material);
        if (materials !== undefined) for (const id of materials) used.add(id);
      }
    }
  }
  clipped.materials = Object.fromEntries([...used].map((id) => [id, run.materials[id]]));
  return clipped as unknown as T;
}

function clipSegments(segments: readonly RunSegment<unknown>[], frames: number): RunSegment<unknown>[] {
  return segments
    .filter((segment) => segment.run.start < frames)
    .map((segment) =>
      (segment.run.end ?? Number.POSITIVE_INFINITY) > frames
        ? { ...segment, run: { ...segment.run, end: frames } }
        : segment,
    );
}

// A run as the page reads it at its frame count: each open segment (end null) ends at the count, so it compares with a settled run.
export function closeOpen<T extends RunLike>(run: T): T {
  const closed: Record<string, unknown> = { ...run };
  for (const name of COLLECTIONS) {
    closed[name] = run[name].map((record) => ({
      ...record,
      segments: record.segments.map((segment) =>
        segment.run.end === null ? { ...segment, run: { ...segment.run, end: run.frameCount } } : segment,
      ),
    }));
  }
  return closed as unknown as T;
}
