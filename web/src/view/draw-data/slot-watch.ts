// The owners whose visibility can change at a segment start or end. The frame
// indexes each bucket, and each Int32 entry in the bucket indexes an owner.
export const WATCH_SPAN_LIMIT = 64;

interface FrameBoundaries {
  ids: Int32Array;
  count: number;
}

export class Boundaries<T extends object> {
  private readonly owners: T[] = [];
  private readonly ids = new WeakMap<T, number>();
  private readonly byFrame = new Map<number, FrameBoundaries>();

  constructor(private readonly tracked = true) {}

  add(frame: number, owner: T): void {
    if (!this.tracked) return;
    let id = this.ids.get(owner);
    if (id === undefined) {
      id = this.owners.length;
      this.owners.push(owner);
      this.ids.set(owner, id);
    }
    let listed = this.byFrame.get(frame);
    if (listed === undefined) {
      listed = { ids: new Int32Array(4), count: 0 };
      this.byFrame.set(frame, listed);
    }
    if (listed.count === listed.ids.length) {
      const larger = new Int32Array(listed.count * 2);
      larger.set(listed.ids);
      listed.ids = larger;
    }
    listed.ids[listed.count++] = id;
  }

  walkable(from: number, to: number): boolean {
    return Math.abs(to - from) <= WATCH_SPAN_LIMIT;
  }

  *keep(frame: number, changed: (owner: T) => boolean): Generator<void> {
    const bucket = this.byFrame.get(frame);
    if (bucket === undefined) return;
    let kept = 0;
    for (let index = 0; index < bucket.count; index++) {
      const id = bucket.ids[index];
      if (changed(this.owners[id])) bucket.ids[kept++] = id;
      yield;
    }
    bucket.count = kept;
  }

  // A boundary b is crossed when it is after the lower frame and at or before the higher one.
  between(from: number, to: number, visit: (record: T) => void): void {
    const low = Math.min(from, to);
    const high = Math.max(from, to);
    for (let frame = low + 1; frame <= high; frame++) {
      const listed = this.byFrame.get(frame);
      if (listed === undefined) continue;
      for (let i = 0; i < listed.count; i++) visit(this.owners[listed.ids[i]]);
    }
  }
}
