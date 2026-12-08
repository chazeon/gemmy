import { type RunScene, type RunSegment } from "@/build/engine/run-types";

// Which records of each look-bearing collection have an open last segment, by key.
export type OpenKeys = { [name in "atoms" | "bonds" | "polyhedra" | "clusters" | "arrows"]: (key: string) => boolean };

// A whole run (a restyle's, joined and closed at the frame count) with the open records' last segments open again (R51.1): the
// page's records are replaced by it, and the pushes after it extend the segments that are still open.
export function reopened(run: RunScene, isOpen: OpenKeys): RunScene {
  const open = <R extends { key: string; segments: RunSegment<unknown>[] }>(
    records: R[],
    is: (key: string) => boolean,
  ): R[] =>
    records.map((record) => {
      if (!is(record.key)) return record;
      const last = record.segments[record.segments.length - 1];
      return {
        ...record,
        segments: [...record.segments.slice(0, -1), { ...last, run: { ...last.run, end: null } }],
      };
    });
  return {
    ...run,
    atoms: open(run.atoms, isOpen.atoms),
    bonds: open(run.bonds, isOpen.bonds),
    polyhedra: open(run.polyhedra, isOpen.polyhedra),
    clusters: open(run.clusters, isOpen.clusters),
    arrows: open(run.arrows, isOpen.arrows),
  };
}
