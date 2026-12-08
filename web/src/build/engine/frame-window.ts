// The page's drawing-window request policy. Packed and decoded coordinates live in the drawing store.

// Start fetching while this many frames remain, leaving time to decode the next window during playback.
const PREFETCH_EDGE = 24;

export interface FrameWindowPort {
  request(center: number): void;
  changed(first: number, last: number, loading: number | null): void;
}

export class FrameWindow {
  // The requested drawing frame and the center of the latest worker request.
  desired = 0;
  asked: number | null = null;
  // The loaded range, with an exclusive upper bound.
  first = 0;
  last = 0;
  private direction = 1;
  private pending = false;

  constructor(private readonly port: FrameWindowPort) {}

  has(k: number): boolean {
    return k >= this.first && k < this.last;
  }

  nearest(k: number): number {
    return Math.max(this.first, Math.min(this.last - 1, k));
  }

  follow({ k, playing, length, windowed }: { k: number; playing: boolean; length: number; windowed: boolean }): void {
    if (k !== this.desired) this.direction = Math.sign(k - this.desired);
    this.desired = k;
    if (!windowed) return;
    const missing = !this.has(k);
    const edge =
      this.direction > 0
        ? this.last < length && this.last - k <= PREFETCH_EDGE
        : this.first > 0 && k - this.first < PREFETCH_EDGE;
    const seeking = this.pending && this.asked !== null && !this.has(this.asked);
    if ((missing && (!playing || !seeking)) || (!missing && playing && edge && !this.pending)) {
      // A window centered at the head retains the full radius on the side the head came from.
      this.ask(k, missing);
    }
  }

  private ask(center: number, missing: boolean): void {
    if (this.asked === center) return;
    this.asked = center;
    this.pending = true;
    if (missing) this.changed(center);
    this.port.request(center);
  }

  accepts(center: number, first: number, last: number): boolean {
    if (this.asked !== center) return false;
    this.pending = false;
    if (this.has(this.desired) && (this.desired < first || this.desired >= last)) {
      this.asked = null;
      this.changed(null);
      return false;
    }
    return true;
  }

  failed(center: number): void {
    if (this.asked === center) this.pending = false;
  }

  rebaked(): void {
    this.asked = null;
    this.pending = false;
  }

  changed(loading: number | null): void {
    this.port.changed(this.first, this.last, loading);
  }
}
