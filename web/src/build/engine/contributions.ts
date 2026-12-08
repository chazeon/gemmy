// A site or coverage pair is live while any owner contributes it. Only zero crossings enter the dirty queue.
import { grown } from "./machines/grow";

export class Contributions {
  private counts = new Int32Array(64);
  private before = new Uint8Array(64);
  private dirty: number[] = [];

  finish(): void {
    this.counts = new Int32Array(0);
    this.before = new Uint8Array(0);
  }

  isLive(id: number): boolean {
    return this.counts[id] > 0;
  }

  replace(old: readonly number[], next: readonly number[]): void {
    if (old.length === next.length && old.every((id, at) => id === next[at])) return;
    for (const id of old) this.step(id, -1);
    for (const id of next) this.step(id, 1);
  }

  step(id: number, amount: number): void {
    if (id >= this.counts.length) {
      this.counts = grown(this.counts, id + 1);
      this.before = grown(this.before, id + 1);
    }
    const count = this.counts[id];
    const next = count + amount;
    this.counts[id] = next;
    if ((count === 0) === (next === 0) || this.before[id] !== 0) return;
    this.before[id] = count > 0 ? 2 : 1;
    this.dirty.push(id);
  }

  take(): { born: number[]; died: number[] } {
    const born: number[] = [];
    const died: number[] = [];
    for (const id of this.dirty) {
      const was = this.before[id] === 2;
      const live = this.counts[id] > 0;
      if (live !== was) (live ? born : died).push(id);
      this.before[id] = 0;
    }
    this.dirty.length = 0;
    return { born, died };
  }
}
