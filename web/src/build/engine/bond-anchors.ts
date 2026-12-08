import { blockStart } from "./frame-block";

// The first drawn length belongs to the bond's frame block, even if the bond briefly disappears.
export class BondAnchors<Key> {
  private block = -Infinity;
  private readonly lengths = new Map<Key, number>();

  constructor(
    readonly window: number | undefined,
    private readonly origin = 0,
  ) {}

  start(frame: number): boolean {
    if (this.window === undefined) return false;
    const block = blockStart(frame + this.origin, this.window, 0);
    if (block === this.block) return false;
    this.block = block;
    this.lengths.clear();
    return true;
  }

  length(key: Key, measure: () => number): number {
    if (this.window === undefined) return measure();
    const known = this.lengths.get(key);
    if (known !== undefined) return known;
    const length = measure();
    this.lengths.set(key, length);
    return length;
  }
}
