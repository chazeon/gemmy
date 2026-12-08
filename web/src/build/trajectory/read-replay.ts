// The seek index owns one byte range (or binary step) per frame and sparse changes to its image flags.

import { type Frame } from "@/core/model/frames";
import {
  type Batch,
  type Decoder,
  type DecodeSetup,
  type NormalizeContext,
  type NormalizeState,
} from "@/read/structure/read-types";
import { batchesOf, CHECKPOINT_INTERVAL, decodeIndexedBatches, type ReplayRange } from "./frame-replay";
import { type FrameSource } from "./frame-source";
import { GzipDecode } from "./gzip-decode";
import { GzipReplayIndex, type ReplayCheckpoint } from "./gzip-replay-index";
import { residentFrameBytes } from "./gzip-resident";
import { ImageEvents, ImageEventsBuilder, type ImageTable } from "./image-events";
import { type Ref } from "./refs";
import { ReplayBudget, replayBytes, replayOutputBytes, replayWorkspace } from "./replay-budget";

interface ReplaySource extends IndexedReader {
  source: FrameSource;
  openDecoder: () => Promise<Pick<Decoder, "decode" | "close">>;
  head: Frame;
}

export interface IndexedReader {
  decode: DecodeSetup;
  context: NormalizeContext;
}

export type RunReplay = Pick<
  ReadReplay,
  | "estimate"
  | "reader"
  | "drawingImages"
  | "normalized"
  | "indexed"
  | "gzip"
  | "chunks"
  | "withFrames"
  | "withResident"
  | "batches"
  | "prioritize"
>;

type FrameCell = Omit<Frame, "positions">;
export type NormalizedFrames = { stored: FrameCell[]; fractions: Blob; images: ImageTable };
export type IndexedFrames = FileFrames | NormalizedFrames;

interface FileFrames {
  batches: Batch[];
  images: ImageTable;
  startsAtHead: boolean;
}

type GzipInput = { frames: Frame[]; checkpoint?: never } | { checkpoint: ReplayCheckpoint; frames?: never };

export class ReadReplay {
  private readonly refs: Ref[] = [];
  private readonly stored: FrameCell[] = [];
  private readonly blocks: { first: number; last: number; fractions: Blob }[] = [];
  private readonly stride: number;
  private readonly gzipIndex: GzipReplayIndex | null;
  private readonly gzipBudget: ReplayBudget | null;
  private readonly gzipDecode: GzipDecode | null;
  private readonly oversized = new Map<number, NormalizedFrames>();
  private recording: ImageEventsBuilder | null;
  private images: ImageEvents | null = null;

  constructor(private readonly input: ReplaySource) {
    this.gzipIndex = input.source.compressed ? new GzipReplayIndex(input.head) : null;
    this.gzipBudget = input.source.compressed ? new ReplayBudget(residentFrameBytes(input.head)) : null;
    this.gzipBudget?.keep([input.head]);
    this.gzipDecode =
      this.gzipIndex === null
        ? null
        : new GzipDecode(input, {
            index: this.gzipIndex,
            resident: this.gzipBudget!.resident,
            refs: this.refs,
            storedBatch: (end) => {
              const stored = this.oversized.get(end);
              if (stored !== undefined) return () => nativeReplay(stored);
            },
          });
    this.recording = this.gzipIndex === null ? new ImageEventsBuilder(input.context.atoms.count) : null;
    this.stride = input.head.positions.fractions.byteLength;
    if (this.gzipIndex === null) this.addPlain([input.head]);
  }

  index(ref: Ref): void {
    this.refs.push(ref);
  }

  // Replay uses the live batch cuts and the normalization method that succeeded at each cut.
  add(
    frames: readonly Frame[],
    state: NormalizeState,
    { independent, bytes }: { independent: boolean; bytes: number },
  ): void {
    if (this.gzipIndex === null) {
      this.addPlain(frames);
      return;
    }
    const end = frames.at(-1)!.index + 1;
    const { count } = this.input.context.atoms;
    let textBytes = bytes;
    if (replayBytes(count, 1, replayWorkspace(count, frames.length, textBytes)) > this.gzipBudget!.workLimit) {
      // A single unusually large frame cannot be re-parsed within the budget. Keep its accepted native coordinates.
      this.oversized.set(end, packNativeFrames(frames));
      textBytes = 0;
    }
    this.gzipIndex.add({ end, independent, textBytes }, state);
    this.gzipBudget!.keep(frames);
  }

  // Keep one lossless copy of the wrapped fractions. The image index already holds their flags.
  private addPlain(frames: readonly Frame[]): void {
    for (const { index, positions } of frames) this.recording!.record(index, positions.imageFlags);
    const first = this.stored.length;
    const limit = Math.floor((384 * 1024 * 1024) / (this.stride + 128));
    if (first === limit) return;
    const parts = frames.slice(0, limit - first).map(({ positions, ...frame }) => {
      this.stored.push(frame);
      return positions.fractions;
    });
    this.blocks.push({ first, last: this.stored.length, fractions: new Blob(parts) });
  }

  finish(): void {
    if (this.gzipIndex !== null) return;
    this.images = this.recording!.finish();
    this.recording = null;
  }

  get estimate(): number {
    const { end, byteLength, progress } = this.input.source;
    if (end !== null) return end.frames;
    if (this.gzipIndex !== null) return Math.ceil(this.refs.length / (progress || 1));
    const last = this.refs.at(-1);
    return last !== undefined && "end" in last && byteLength !== undefined
      ? Math.ceil((byteLength * this.refs.length) / last.end)
      : this.refs.length;
  }

  get reader(): IndexedReader {
    const { decode, context } = this.input;
    return { decode, context };
  }

  imagesFor(first: number, last: number): ImageTable {
    return (this.images ?? this.recording)!.slice(first, last);
  }

  drawingImages(first: number, last: number): ImageTable | undefined {
    return this.gzipIndex === null ? this.imagesFor(first, last) : undefined;
  }

  normalized(first: number, last: number): NormalizedFrames | undefined {
    if (last > this.stored.length) return;
    const parts = this.blocks
      .filter((block) => block.first < last && first < block.last)
      .map((block) =>
        block.fractions.slice(Math.max(0, first - block.first) * this.stride, (last - block.first) * this.stride),
      );
    return {
      stored: this.stored.slice(first, last),
      fractions: new Blob(parts),
      images: this.imagesFor(first, last),
    };
  }

  get gzip(): boolean {
    return this.gzipIndex !== null;
  }

  prioritize(frame: number): void {
    if (this.gzipBudget !== null) this.gzipBudget.resident.head = frame;
  }

  *chunks({ from, to }: ReplayRange): Generator<ReplayRange> {
    while (from < to) {
      let end = to;
      while (
        this.gzip &&
        end > from + 1 &&
        this.bytes(from, end, this.gzipIndex!.checkpoint(from)) > this.gzipBudget!.workLimit
      )
        end = from + Math.ceil((end - from) / 2);
      yield { from, to: end };
      from = end;
    }
  }

  private bytes(first: number, last: number, { state, nextBatch }: ReplayCheckpoint): number {
    let textBytes = 0;
    let batchFrames = 0;
    let from = state.last!.index + 1;
    for (let i = nextBatch; from < last; i++) {
      const batch = this.gzipIndex!.batch(i);
      textBytes = Math.max(textBytes, batch.textBytes);
      batchFrames = Math.max(batchFrames, batch.end - from);
      from = batch.end;
    }
    const { count } = this.input.context.atoms;
    return replayBytes(count, last - first, replayWorkspace(count, batchFrames, textBytes));
  }

  // Start a resident consumer in this turn so an edit can dispatch its preview before the exact wave.
  withResident<T>(
    range: ReplayRange,
    signal: AbortSignal | undefined,
    consume: (frames: Frame[]) => T | Promise<T>,
  ): Promise<T> | undefined {
    signal?.throwIfAborted();
    const { from, to } = range;
    const resident = this.gzipBudget?.takeResident(range, replayOutputBytes(this.input.context.atoms.count, to - from));
    if (resident === undefined) return;
    return this.consumeResident(resident, consume);
  }

  private async consumeResident<T>(
    { frames, release }: { frames: Frame[]; release: () => void },
    consume: (frames: Frame[]) => T | Promise<T>,
  ): Promise<T> {
    try {
      return await consume(frames);
    } finally {
      release();
    }
  }

  // The consumer can pack, transfer, or wait for the compile lane before giving up its reservation.
  async withFrames<T>(
    { from, to }: ReplayRange,
    signal: AbortSignal | undefined,
    consume: (frames: Frame[]) => T | Promise<T>,
  ): Promise<T> {
    const range = { from, to };
    const resident = this.withResident(range, signal, consume);
    if (resident !== undefined) return resident;
    const lease = this.gzip ? await this.borrow(range, signal) : undefined;
    const frames = lease?.frames ?? [];
    let complete = false;
    try {
      if (lease?.frames === undefined) {
        const batches =
          lease === undefined
            ? this.batches(from, to, signal)
            : this.gzipDecode!.batches(range, lease.checkpoint, signal);
        for await (const batch of batches) frames.push(...batch);
      }
      signal?.throwIfAborted();
      const result = await consume(frames);
      complete = true;
      return result;
    } finally {
      lease?.release();
      if (complete && lease?.checkpoint !== undefined) this.gzipBudget!.keep(frames);
    }
  }

  private async borrow(range: ReplayRange, signal?: AbortSignal) {
    const { from, to } = range;
    const budget = this.gzipBudget!;
    let input!: GzipInput;
    const release = await budget.reserve(() => {
      if (budget.resident.has(from, to)) {
        return {
          bytes: replayOutputBytes(this.input.context.atoms.count, to - from),
          cold: false,
          start: () => {
            input = { frames: budget.resident.read(from, to) };
          },
        };
      }
      const carry = this.gzipIndex!.checkpoint(from);
      return {
        bytes: this.bytes(from, to, carry),
        cold: true,
        start: () => {
          input = { checkpoint: carry };
        },
      };
    }, signal);
    return { ...input, release };
  }

  async indexed(first: number, last: number, signal?: AbortSignal): Promise<IndexedFrames> {
    signal?.throwIfAborted();
    const { source } = this.input;
    return {
      batches: await batchesOf(source, this.refs.slice(Math.max(1, first), last)),
      images: this.imagesFor(first, last),
      startsAtHead: first === 0,
    };
  }

  async *batches(first: number, last: number, signal?: AbortSignal): AsyncGenerator<Frame[]> {
    if (this.gzipIndex !== null) {
      const range = { from: first, to: last };
      const lease = await this.borrow(range, signal);
      try {
        signal?.throwIfAborted();
        if (lease.frames !== undefined) yield lease.frames;
        else yield* this.gzipDecode!.batches(range, lease.checkpoint, signal);
      } finally {
        lease.release();
      }
      return;
    }
    signal?.throwIfAborted();
    if (first === 0) {
      yield [this.input.head];
      first++;
    }
    if (first === last) return;
    const normalized = this.normalized(first, last);
    if (normalized !== undefined) {
      yield await nativeReplay(normalized);
      return;
    }
    const { context } = this.input;
    const decoder = await this.input.openDecoder();
    try {
      for (let from = first; from < last; ) {
        const end = Math.min(from + CHECKPOINT_INTERVAL, last);
        const batches = await batchesOf(this.input.source, this.refs.slice(from, end));
        yield* decodeIndexedBatches(batches, {
          decoder,
          context,
          events: (this.images ?? this.recording)!,
          absoluteFlags: true,
        });
        from = end;
      }
    } finally {
      decoder.close();
    }
  }
}

export function packNativeFrames(frames: readonly Frame[]): NormalizedFrames {
  const events = new ImageEventsBuilder(frames[0].positions.fractions.length / 3);
  const stored: FrameCell[] = [];
  const parts = frames.map(({ positions, ...cell }) => {
    events.record(cell.index, positions.imageFlags);
    stored.push(cell);
    return positions.fractions;
  });
  return { stored, fractions: new Blob(parts), images: events.finish().table };
}

export async function nativeReplay({ stored, fractions, images }: NormalizedFrames): Promise<Frame[]> {
  const coords = new Float32Array(await fractions.arrayBuffer());
  const stride = coords.length / stored.length;
  const events = new ImageEvents(images.offsets, images.frames, images.cells);
  return stored.map((frame, k) => ({
    ...frame,
    positions: {
      fractions: coords.subarray(k * stride, (k + 1) * stride),
      imageFlags: events.cellsAt(frame.index, new Int32Array(stride)),
    },
  }));
}
