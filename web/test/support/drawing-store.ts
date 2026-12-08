// Packed drawing frames, kept whole when they fit the drawing budget or in a single playback window.

import { FrameWindow, type FrameWindowPort } from "@/build/engine/frame-window";
import { DRAWING_BUDGET, DrawingBatch, type DrawingPacket, WINDOW_RADIUS } from "@/build/trajectory/drawing-frames";
import { type Frame } from "@/core/model/frames";
import { DecodedFrames } from "./decoded-frames";

export class DrawingStore {
  private readonly packed = new Map<number, DrawingBatch>();
  private readonly decoded = new DecodedFrames();
  private readonly window: FrameWindow;
  // Frame 1 is also the exact normalized head. Later frames decode from 16-bit fractions.
  head: Frame | undefined;
  private width = 0;
  // The length reported by the file index, which can arrive before the frames.
  private expected = 0;
  windowed = false;
  length = 0;

  constructor(port: FrameWindowPort = { request: () => {}, changed: () => {} }) {
    this.window = new FrameWindow(port);
  }

  static fromFrame(frame: Frame): DrawingStore {
    const store = new DrawingStore();
    store.head = frame;
    store.window.last = store.length = 1;
    return store;
  }

  count(frames: number): void {
    this.expected = frames;
    this.applyBudget();
  }

  private applyBudget(): void {
    if (this.windowed || Math.max(this.length, this.expected) * this.width * 2 <= DRAWING_BUDGET) return;
    this.windowed = true;
    const { desired, last } = this.window;
    this.keep(Math.max(0, desired - WINDOW_RADIUS), Math.min(last, desired + WINDOW_RADIUS + 1));
    this.window.changed(null);
  }

  add(packet: DrawingPacket | null): void {
    if (packet === null) return;
    this.width = packet.positions.length / (packet.last - packet.first);
    this.length = packet.last;
    this.applyBudget();
    const last = this.windowed ? (this.window.asked ?? this.window.desired) + WINDOW_RADIUS + 1 : this.length;
    if (packet.first <= this.window.last && packet.first < last) {
      this.install(packet, Math.min(packet.last, last));
      const end = Math.min(this.length, last);
      if (this.windowed) {
        this.keep(Math.max(this.window.first, end - 2 * WINDOW_RADIUS - 1), end);
        this.window.changed(null);
      } else this.window.last = end;
    }
  }

  // A reply replaces the packed range. Recently decoded frames remain available to the last committed drawing.
  accept(center: number, packet: DrawingPacket): void {
    if (!this.window.accepts(center, packet.first, packet.last)) return;
    this.install(packet);
    this.keep(packet.first, packet.last);
    this.window.changed(null);
  }

  failed(center: number): void {
    this.window.failed(center);
  }

  get firstAvailable(): number {
    return this.window.first;
  }

  rebaked(): void {
    this.window.rebaked();
  }

  private install(packet: DrawingPacket, last: number = packet.last): void {
    const batch = new DrawingBatch(packet);
    for (let k = packet.first; k < last; k++) this.packed.set(k, batch);
  }

  private keep(first: number, last: number): void {
    for (const k of this.packed.keys()) if (k < first || k >= last) this.packed.delete(k);
    this.window.first = first;
    this.window.last = last;
  }

  follow(k: number, playing: boolean): void {
    this.window.follow({ k, playing, length: this.length, windowed: this.windowed });
  }

  nearest(k: number): number {
    if (!this.windowed || (k === 0 && this.head !== undefined)) return k;
    return this.window.nearest(k);
  }

  has(k: number): boolean {
    return this.window.has(k);
  }

  at(k: number): Frame {
    if (k === 0 && this.head !== undefined) return this.head;
    return this.decoded.at(k, this.packed, this.width);
  }
}
