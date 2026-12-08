// Keep the last live transition for each held decision.
import { type StageChanges } from "./interval-mirror";

export class StageSnapshot {
  private readonly placed = new Map<number, StageChanges["placed"][number]>();
  private readonly bonds = new Map<number, StageChanges["bonds"][number]>();
  private readonly clusters = new Map<number, StageChanges["clusters"][number]>();
  private readonly occurrences = new Map<number, StageChanges["occurrences"][number]>();

  constructor(private readonly ruleCount: number) {}
  take(changes: StageChanges): void {
    for (const item of changes.placed) retain(this.placed, item.site, item.copy === null ? undefined : item);
    for (const item of changes.bonds) retain(this.bonds, item.machine, item.on ? item : undefined);
    for (const item of changes.clusters) retain(this.clusters, item.machine, item.on ? item : undefined);
    for (const item of changes.occurrences) {
      const slot = item.center * this.ruleCount + item.rule;
      retain(this.occurrences, slot, item.occurrence === null ? undefined : item);
    }
  }

  current(far: StageChanges["far"] = []): StageChanges {
    return {
      far,
      placed: [...this.placed.values()],
      bonds: [...this.bonds.values()],
      clusters: [...this.clusters.values()],
      occurrences: [...this.occurrences.values()],
    };
  }
}

function retain<T>(live: Map<number, T>, id: number, item: T | undefined): void {
  if (item === undefined) live.delete(id);
  else live.set(id, item);
}
