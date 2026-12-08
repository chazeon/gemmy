import { type RunBond } from "@/build/engine/run-types";
import { type PaintContext } from "@/build/engine/style-paint";
import { type RunDelta, type SegmentWrite } from "./run-delta";

export function maskRuleDelta(
  delta: RunDelta,
  paint: PaintContext,
  { sentMaterials, drawing }: { sentMaterials: Set<string>; drawing: boolean },
): void {
  const { config } = paint.coloring;
  if (drawing) {
    delta.bonds = delta.bonds.map((change) =>
      config.bonds[change.record.rule].visible
        ? change
        : {
            ...change,
            writes: (change.writes as SegmentWrite<RunBond["segments"][number]["payload"]>[]).map(
              ({ payload, ...span }) => ({
                ...span,
                payload: { ...payload, hidden: true as const },
              }),
            ),
          },
    );
  } else delta.bonds = delta.bonds.filter(({ record }) => config.bonds[record.rule].visible);
  delta.polyhedra = delta.polyhedra.filter(({ record }) => config.polyhedra[record.rule].visible);
  delta.clusters = delta.clusters.filter(({ record }) => config.clusters[record.rule].visible);
  const add = (id: string): void => {
    if (sentMaterials.has(id)) return;
    sentMaterials.add(id);
    delta.materials[id] = paint.materials.materials.get(id)!;
  };
  const { atoms, bonds, polyhedra, clusters, arrows } = delta;
  for (const collection of [atoms, bonds, polyhedra, clusters, arrows]) {
    for (const { writes } of collection) {
      for (const { payload } of writes as SegmentWrite<{ material: string } | { materials: string[] }>[]) {
        if ("material" in payload) add(payload.material);
        else for (const id of payload.materials) add(id);
      }
    }
  }
}
