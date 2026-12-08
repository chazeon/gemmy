// Project the drawing run's active hulls onto the compiled intervals for comparison.
import { installedCoverage } from "@/build/engine/coverage";
import { type RunScene, type RunSegment } from "@/build/engine/run-types";
import { sameValue } from "@/core/lib/same-value";

type Look = ({ material: string } | { materials: string[] }) & { hidden?: true };

export function compiledDrawing(run: RunScene): RunScene {
  const extra = new Set<string>();
  const coverage = Array.from({ length: run.frameCount }, (_, k) => installedCoverage(run.polyhedra, k));
  const materialsOf = (payload: Look) => ("material" in payload ? [payload.material] : payload.materials);
  const compiled = <P extends Look, R extends { segments: RunSegment<P>[] }>(
    records: R[],
    covered: (payload: P, frame: number) => boolean,
  ): R[] =>
    records.flatMap((record) => {
      const segments: RunSegment<P>[] = [];
      for (const { run: span, payload } of record.segments) {
        const { hidden, ...look } = payload;
        for (let k = span.start; k < (span.end ?? run.frameCount); k++) {
          if (hidden || covered(payload, k)) {
            for (const material of materialsOf(payload)) extra.add(material);
            continue;
          }
          const last = segments.at(-1);
          const length = span.firstLength;
          if (
            last !== undefined &&
            last.run.end === k &&
            last.run.firstLength === length &&
            sameValue(last.payload, look)
          )
            last.run.end = k + 1;
          else {
            segments.push({
              run: { start: k, end: k + 1, ...(length === undefined ? {} : { firstLength: length }) },
              payload: look as P,
            });
          }
        }
      }
      return segments.length === 0 ? [] : [{ ...record, segments }];
    });
  const atoms = compiled<RunScene["atoms"][number]["segments"][number]["payload"], RunScene["atoms"][number]>(
    run.atoms,
    ({ point }, k) => coverage[k].atom(point),
  );
  const bonds = compiled<RunScene["bonds"][number]["segments"][number]["payload"], RunScene["bonds"][number]>(
    run.bonds,
    ({ points }, k) => coverage[k].bond(...points),
  );
  const polyhedra = run.polyhedra.map((record) => ({
    ...record,
    segments: record.segments.map(({ run, payload: { covers: _covers, ...payload } }) => ({ run, payload })),
  }));
  const used = new Set<string>();
  for (const records of [atoms, bonds, polyhedra, run.clusters, run.arrows]) {
    for (const record of records) {
      for (const { payload } of record.segments) {
        for (const material of materialsOf(payload)) used.add(material);
      }
    }
  }
  const materials = Object.fromEntries(
    Object.entries(run.materials).filter(([key]) => !extra.has(key) || used.has(key)),
  );
  return { ...run, materials, atoms, bonds, polyhedra };
}
