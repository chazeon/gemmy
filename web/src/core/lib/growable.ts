// Growable typed arrays for the drawn numbers that grow by delta (phase-4 contract R27.1, R33.3). An append copies only the
// numbers it adds, and the store doubles when it runs out of room, so a delta costs time in its own numbers, not in the run.

const INITIAL_CAPACITY = 64;
// Writes are tracked by chunk of this many numbers: a write marks the chunks it lands in, and the dirty spans are runs of marked chunks.
const DIRTY_CHUNK = 1024;
// The most spans a takeDirty gives: past it the closest spans are joined, so a scatter of writes does not become a call for each.
const MAX_SPANS = 64;

export class Growable<A extends Float32Array | Float64Array> {
  private store: A;
  private size = 0;
  // The chunks written since the last takeDirty.
  private readonly dirty = new Set<number>();

  constructor(private readonly kind: { new (length: number): A }) {
    this.store = new kind(INITIAL_CAPACITY);
  }

  // How many numbers the array holds.
  get length(): number {
    return this.size;
  }

  // The numbers so far, as a view of the store: writing through it writes the array. A view is valid until the next append.
  view(): A {
    return this.store.subarray(0, this.size) as A;
  }

  // The whole store, room included. It is the same object until an append runs out of room, so a GPU buffer over it is uploaded
  // whole only when the store changes, and by the dirty spans otherwise.
  storage(): A {
    return this.store;
  }

  // Marks numbers written in place through a view, so the next takeDirty names them.
  touch(from: number, to: number): void {
    if (from >= to) return;
    for (let chunk = Math.floor(from / DIRTY_CHUNK); chunk <= Math.floor((to - 1) / DIRTY_CHUNK); chunk++) {
      this.dirty.add(chunk);
    }
  }

  // The spans written (appended or touched) since the last call, as [from, to) in order, each a run of whole chunks cut at the end of
  // the store; none when nothing was written. The spans are cleared.
  takeDirty(): { from: number; to: number }[] {
    const chunks = [...this.dirty].sort((a, b) => a - b);
    this.dirty.clear();
    const spans: { from: number; to: number }[] = [];
    for (const chunk of chunks) {
      const last = spans[spans.length - 1];
      if (last !== undefined && last.to === chunk * DIRTY_CHUNK) last.to += DIRTY_CHUNK;
      else spans.push({ from: chunk * DIRTY_CHUNK, to: (chunk + 1) * DIRTY_CHUNK });
    }
    for (const span of spans) span.to = Math.min(span.to, this.store.length);
    return joinClosest(spans, MAX_SPANS);
  }

  // The array made again from these numbers alone; the room it has stays.
  replace(values: ArrayLike<number>): void {
    this.size = 0;
    this.append(values);
  }

  // Adds the numbers after the last one. The numbers already there keep their places.
  append(values: ArrayLike<number>): void {
    const needed = this.size + values.length;
    if (needed > this.store.length) this.grow(needed);
    this.store.set(values, this.size);
    this.touch(this.size, needed);
    this.size = needed;
  }

  private grow(needed: number): void {
    const bigger = new this.kind(Math.max(needed, 2 * this.store.length));
    bigger.set(this.store.subarray(0, this.size));
    this.store = bigger;
  }
}

// The spans with the closest neighbors joined until at most `most` are left.
function joinClosest(spans: { from: number; to: number }[], most: number): { from: number; to: number }[] {
  if (spans.length <= most) return spans;
  const gaps = spans.slice(1).map((span, index) => span.from - spans[index].to);
  const limit = [...gaps].sort((a, b) => a - b)[spans.length - most - 1];
  const joined = [{ ...spans[0] }];
  spans.slice(1).forEach((span, index) => {
    if (gaps[index] <= limit) joined[joined.length - 1].to = span.to;
    else joined.push({ ...span });
  });
  return joined;
}
