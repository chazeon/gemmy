// Coverage belongs to the hulls present on the sampled frame. Each counter is
// the number of active hulls with that center or that directed center–ligand pair.
import { type HullPayload, type RunPolyhedron, segmentAt } from "./run-types";

export class HullCoverage {
  private readonly centers = new Map<string, number>();
  private readonly ligands = new Map<string, Map<string, number>>();

  atom(point: string): boolean {
    return this.centers.has(point);
  }

  bond(a: string, b: string): boolean {
    return this.ligands.get(a)?.has(b) === true || this.ligands.get(b)?.has(a) === true;
  }

  change({ center, ligands }: Pick<HullPayload, "center" | "ligands">, amount: 1 | -1): void {
    count(this.centers, center, amount);
    let pairs = this.ligands.get(center);
    if (pairs === undefined) {
      pairs = new Map();
      this.ligands.set(center, pairs);
    }
    for (const ligand of ligands) count(pairs, ligand, amount);
    if (pairs.size === 0) this.ligands.delete(center);
  }
}

function count(counts: Map<string, number>, key: string, amount: 1 | -1): void {
  const next = (counts.get(key) ?? 0) + amount;
  if (next === 0) counts.delete(key);
  else counts.set(key, next);
}

export function coverageAt(
  hulls: readonly RunPolyhedron[],
  frame: number,
  covers: (record: RunPolyhedron, hull: HullPayload) => boolean,
): HullCoverage {
  const coverage = new HullCoverage();
  for (const record of hulls) {
    const hull = segmentAt(record.segments, frame)?.payload;
    if (hull !== undefined && covers(record, hull)) coverage.change(hull, 1);
  }
  return coverage;
}

export function installedCoverage(hulls: readonly RunPolyhedron[], frame: number): HullCoverage {
  return coverageAt(hulls, frame, (_record, hull) => hull.covers === true);
}
