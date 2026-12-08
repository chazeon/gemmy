// Packed ligand lists used by an occurrence's style facts and its translated topology points.
import { grown } from "./machines/grow";

export interface LigandRange {
  start: number;
  count: number;
}

export class LigandTable {
  private ids = new Uint32Array(256);
  private used = 0;

  append(ids: readonly number[]): LigandRange {
    const start = this.used;
    this.used += ids.length;
    if (this.used > this.ids.length) this.ids = grown(this.ids, this.used);
    this.ids.set(ids, start);
    return { start, count: ids.length };
  }

  map<T>({ start, count }: LigandRange, read: (id: number) => T): T[] {
    const values: T[] = [];
    for (let i = start; i < start + count; i++) values.push(read(this.ids[i]));
    return values;
  }
}
