// Coordinate packets are independently seekable. Keep packed batches within
// the drawing budget, and decode only the few frames the renderer samples.
import { type DrawingStore } from "@/build/engine/drawing-store";
import {
  DRAWING_BUDGET,
  DrawingBatch,
  type DrawingPacket,
  NATIVE_CACHE_BYTES,
  nativeFrameBytes,
  packFrames,
  WINDOW_RADIUS,
} from "@/build/trajectory/drawing-frames";
import { copyFrame, type Frame } from "@/core/model/frames";

// The presenter chooses a window; the store reports the contiguous rows it can draw.
type WindowPolicy = {
  desired: number;
  asked: number | null;
  first: number;
  last: number;
  changed(loading: number | null): void;
  accepts(center: number, first: number, last: number): boolean;
  failed(center: number): void;
  follow(input: { k: number; playing: boolean; length: number; windowed: boolean }): void;
  rebaked(): void;
};

const DECODED_LIMIT = 8;
const CHECKPOINT_STRIDE = 16;

export class DecodedCoordinates implements DrawingStore {
  private readonly batches = new Map<number, DrawingBatch>();
  private readonly checkpoints = new Map<number, DrawingBatch>();
  private readonly native = new Map<number, Frame>();
  private readonly recent = new Map<number, Frame>();
  private readonly policy: WindowPolicy;
  private readonly frameWidth: number;
  length = 1;
  windowed = false;
  private countHint = 0;

  constructor(
    private readonly head: Frame,
    policy: WindowPolicy,
  ) {
    this.policy = policy;
    this.policy.last = 1;
    this.frameWidth = head.positions.fractions.length;
  }

  keepNative(frames: readonly Frame[]): void {
    const held = Math.max(this.countHint, this.length);
    const drawingBytes =
      (this.windowed ? Math.ceil(held / CHECKPOINT_STRIDE) + 2 * WINDOW_RADIUS + 1 : held) *
      this.frameWidth *
      Uint16Array.BYTES_PER_ELEMENT;
    const width = nativeFrameBytes(this.frameWidth);
    const limit = Math.max(0, Math.floor(Math.min(NATIVE_CACHE_BYTES, DRAWING_BUDGET - drawingBytes) / width));
    const target = this.policy.desired;
    for (const frame of frames) this.native.set(frame.index, frame);
    const farthest = [...this.native.keys()].sort((a, b) => Math.abs(b - target) - Math.abs(a - target));
    for (let i = 0, excess = this.native.size - limit; i < excess; i++) this.native.delete(farthest[i]);
  }

  cachedFrames(first: number, last: number): Frame[] {
    const frames: Frame[] = [];
    for (let k = first; k < last; k++) {
      const frame = k === 0 ? this.head : this.native.get(k);
      if (frame !== undefined) frames.push(copyFrame(frame));
    }
    return frames;
  }

  count(frames: number): void {
    this.countHint = frames;
    this.enforceBudget();
    this.keepNative([]);
  }

  add(packet: DrawingPacket | null): void {
    if (packet === null) return;
    this.length = Math.max(this.length, packet.last);
    this.enforceBudget();
    if (!this.windowed) this.keepPacket(packet, packet.first, packet.last);
    else {
      const wanted = this.policy.asked ?? this.policy.desired;
      const packetReachesWanted = packet.first <= wanted && wanted < packet.last;
      const center = this.has(wanted) || packetReachesWanted ? wanted : this.nearest(this.policy.desired);
      const first = center - WINDOW_RADIUS;
      const last = center + WINDOW_RADIUS + 1;
      this.keepCheckpoints(packet);
      this.keepPacket(packet, first, last);
      this.evict(first, last);
      this.updateWindow();
    }
  }

  accept(center: number, packet: DrawingPacket): void {
    const first = Math.max(0, center - WINDOW_RADIUS);
    const last = center + WINDOW_RADIUS + 1;
    if (!this.policy.accepts(center, first, last)) return;
    this.keepCheckpoints(packet);
    this.keepPacket(packet, packet.first, packet.last);
    if (this.has(this.policy.desired)) this.evict(first, last);
    this.updateWindow();
  }

  follow(k: number, playing: boolean): void {
    if (this.windowed && (k === 0 || this.batches.has(k))) this.contiguousAt(k);
    this.policy.follow({ k, playing, length: this.length, windowed: this.windowed });
  }

  nearest(k: number): number {
    if (this.has(k)) return k;
    for (let distance = 1; distance <= k; distance++) {
      if (this.has(k - distance)) return k - distance;
      if (this.has(k + distance)) return k + distance;
    }
    return 0;
  }

  has(k: number): boolean {
    return k === 0 || this.batches.has(k) || this.checkpoints.has(k);
  }

  get firstAvailable(): number {
    return this.policy.first;
  }

  failed(center: number): void {
    this.policy.failed(center);
  }

  rebaked(): void {
    this.policy.rebaked();
  }

  at(k: number): Frame {
    if (k === 0) return this.head;
    const cached = this.recent.get(k);
    if (cached !== undefined) {
      this.recent.delete(k);
      this.recent.set(k, cached);
      return cached;
    }
    let reusable: Frame | undefined;
    if (this.recent.size === DECODED_LIMIT) {
      const oldest = this.recent.keys().next().value!;
      reusable = this.recent.get(oldest)!;
      this.recent.delete(oldest);
    }
    const frame = (this.batches.get(k) ?? this.checkpoints.get(k)!).decode(
      k,
      reusable?.positions.fractions ?? new Float32Array(this.frameWidth),
      reusable?.positions.imageFlags ?? new Int32Array(this.frameWidth),
    );
    this.recent.set(k, frame);
    return frame;
  }

  private enforceBudget(): void {
    if (this.windowed || Math.max(this.countHint, this.length) * this.frameWidth * 2 <= DRAWING_BUDGET) return;
    this.windowed = true;
    const { desired } = this.policy;
    for (const batch of new Set(this.batches.values())) this.keepCheckpoints(batch.packet);
    this.evict(desired - WINDOW_RADIUS, desired + WINDOW_RADIUS + 1);
    this.updateWindow();
  }

  private keepCheckpoints(packet: DrawingPacket): void {
    const origin = new DrawingBatch(packet);
    const first = Math.max(CHECKPOINT_STRIDE, Math.ceil(packet.first / CHECKPOINT_STRIDE) * CHECKPOINT_STRIDE);
    for (let k = first; k < packet.last; k += CHECKPOINT_STRIDE) {
      if (this.checkpoints.has(k)) continue;
      const frame = origin.decode(k, new Float32Array(this.frameWidth), new Int32Array(this.frameWidth));
      this.checkpoints.set(k, new DrawingBatch(packFrames([frame])));
    }
  }

  private keepPacket(packet: DrawingPacket, from: number, to: number): void {
    const first = Math.max(1, from, packet.first);
    const last = Math.min(to, packet.last);
    if (first >= last) return;
    const batch = new DrawingBatch(packet);
    for (let k = first; k < last; k++) this.batches.set(k, batch);
  }

  private evict(first: number, last: number): void {
    for (const k of this.batches.keys()) if (k < first || k >= last) this.batches.delete(k);
  }

  private contiguousAt(k: number): void {
    let first = k;
    let last = k + 1;
    while (first > 0 && (first === 1 || this.batches.has(first - 1))) first--;
    while (this.batches.has(last)) last++;
    this.policy.first = first;
    this.policy.last = last;
  }

  private updateWindow(): void {
    const { desired } = this.policy;
    this.contiguousAt(this.nearest(desired));
    this.policy.changed(this.has(desired) ? null : this.policy.asked);
  }
}
