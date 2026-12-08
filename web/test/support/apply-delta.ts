import { type RunScene, type RunSegment } from "@/build/engine/run-types";
import { type RecordDelta, type RunDelta } from "./run-delta";
import { writesOf } from "./segment-writes";

// The records with a delta's writes applied: the untouched records are shared with the input, a touched one is made again, and a
// new one is appended.
function withWrites<R extends { key: string; segments: RunSegment<unknown>[] }>(
  records: readonly R[],
  deltas: readonly RecordDelta<R>[],
): R[] {
  if (deltas.length === 0) return records as R[];
  const out = [...records];
  const at = new Map(records.map((record, index) => [record.key, index]));
  for (const { record, isNew, writes } of deltas) {
    const index = at.get((record as { key: string }).key);
    const segments = isNew || index === undefined ? [] : [...out[index].segments];
    for (const { payload, ...run } of writesOf(writes)) {
      const last = segments[segments.length - 1];
      const written = { run, payload };
      if (last !== undefined && last.run.start === run.start) segments[segments.length - 1] = written;
      else segments.push(written);
    }
    const made = { ...record, segments } as unknown as R;
    if (index === undefined) {
      at.set(made.key, out.length);
      out.push(made);
    } else {
      out[index] = made;
    }
  }
  return out;
}

function joinedArrays(before: Float64Array, added: Float64Array): Float64Array {
  const out = new Float64Array(before.length + added.length);
  out.set(before);
  out.set(added, before.length);
  return out;
}

// The run with a push's delta applied (pure): per-frame arrays extended, warnings and materials added, and each collection's
// records written. Work is in the new frames and the touched records, plus the key lookup over the run's records.
export function applyDelta(run: RunScene, delta: RunDelta): RunScene {
  return {
    ...run,
    frameCount: delta.frameCount,
    lattice: joinedArrays(run.lattice, delta.lattice),
    origin: joinedArrays(run.origin, delta.origin),
    translation: joinedArrays(run.translation, delta.translation),
    warnings: [...run.warnings, ...delta.warnings],
    materials: { ...run.materials, ...delta.materials },
    points: withWrites(run.points, delta.points),
    topologies: withWrites(run.topologies, delta.topologies),
    atoms: withWrites(run.atoms, delta.atoms),
    bonds: withWrites(run.bonds, delta.bonds),
    polyhedra: withWrites(run.polyhedra, delta.polyhedra),
    clusters: withWrites(run.clusters, delta.clusters),
    arrows: withWrites(run.arrows, delta.arrows),
  };
}
