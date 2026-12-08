import { type Frame } from "@/core/model/frames";
import { type GzipCursor } from "@/read/gzip/cursor";
import { governingHeader } from "@/read/scan/governing";
import { type FrameRef } from "@/read/scan/types";
import {
  carryNativeBatch,
  normalizeDecodedNative,
  normalizeIndependentNative,
} from "@/read/structure/normalize/normalize";
import { type Decoder, type NormalizeContext, type NormalizeState } from "@/read/structure/read-types";
import { type ReplayRange } from "./frame-replay";
import { type FrameSource } from "./frame-source";
import { type GzipReplayIndex, type ReplayCheckpoint } from "./gzip-replay-index";
import { type GzipResident } from "./gzip-resident";
import { type Ref } from "./refs";

interface GzipSource {
  source: FrameSource;
  context: NormalizeContext;
  head: Frame;
  openDecoder(): Promise<Pick<Decoder, "decode" | "close">>;
}

interface GzipAccess {
  index: GzipReplayIndex;
  resident: GzipResident;
  refs: readonly Ref[];
  storedBatch(end: number): (() => Promise<Frame[]>) | undefined;
}

// Repeats the live normalization path from a carry checkpoint for frames absent from the native cache.
export class GzipDecode {
  constructor(
    private readonly input: GzipSource,
    private readonly access: GzipAccess,
  ) {}

  // Gzip replays whole live batches from a sparse checkpoint, then returns only the requested frames.
  async *batches(
    { from: first, to: last }: ReplayRange,
    { state, nextBatch }: ReplayCheckpoint,
    signal?: AbortSignal,
  ): AsyncGenerator<Frame[]> {
    signal?.throwIfAborted();
    if (first === 0) {
      yield [this.input.head];
      first++;
    }
    if (first === last) return;
    const { resident, index, storedBatch } = this.access;
    let decoder: Pick<Decoder, "decode" | "close"> | undefined;
    const close = () => {
      decoder?.close();
      decoder = undefined;
    };
    let cursor: GzipCursor | undefined;
    signal?.addEventListener("abort", close, { once: true });
    try {
      for (let from = state.last!.index + 1; from < last; ) {
        signal?.throwIfAborted();
        const { end, independent, lastExact } = index.batch(nextBatch);
        const stored = storedBatch(end);
        const cached = resident.has(from, end) ? resident.read(from, end) : undefined;
        if (stored !== undefined || cached !== undefined) {
          if (cursor !== undefined) await cursor.close();
          cursor = undefined;
        }
        let next: { frames: Frame[]; state: NormalizeState };
        if (cached !== undefined) next = replayAccepted(cached, lastExact, state);
        else if (stored !== undefined) next = replayAccepted(await stored(), lastExact, state);
        else {
          decoder ??= await this.input.openDecoder();
          signal?.throwIfAborted();
          cursor ??= this.openCursor({ from, to: last }, nextBatch, signal);
          next = await this.readGzipBatch(decoder, cursor, { from, end, independent, state, signal });
        }
        nextBatch++;
        signal?.throwIfAborted();
        state = next.state;
        const selected = next.frames.slice(Math.max(0, first - from), last - from);
        if (selected.length > 0) yield selected;
        from = end;
      }
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    } finally {
      signal?.removeEventListener("abort", close);
      close();
      await cursor?.close();
    }
  }

  private openCursor({ from, to: last }: ReplayRange, batch: number, signal?: AbortSignal): GzipCursor {
    let to = from;
    while (to < last) {
      const { end } = this.access.index.batch(batch++);
      if (this.access.storedBatch(end) !== undefined) break;
      to = end;
    }
    const first = this.access.refs[from] as FrameRef;
    const final = this.access.refs[to - 1] as FrameRef;
    return this.input.source.gzipCursor!(first.start, final.end, signal);
  }

  private async readGzipBatch(
    decoder: Pick<Decoder, "decode">,
    cursor: GzipCursor,
    {
      from,
      end,
      independent,
      state,
      signal,
    }: {
      from: number;
      end: number;
      independent: boolean;
      state: NormalizeState;
      signal?: AbortSignal;
    },
  ) {
    const refs = this.access.refs.slice(from, end) as FrameRef[];
    const batch = await this.input.source.batchOf(refs, governingHeader(refs[0]), { cursor });
    signal?.throwIfAborted();
    const decoded = await decoder.decode(batch, independent);
    signal?.throwIfAborted();
    return this.carryGzipBatch({ decoded, from, state, independent });
  }

  private carryGzipBatch({
    decoded,
    from,
    state,
    independent,
  }: {
    decoded: Awaited<ReturnType<Decoder["decode"]>>;
    from: number;
    state: NormalizeState;
    independent: boolean;
  }) {
    const { context } = this.input;
    if (independent) {
      const local = normalizeIndependentNative(decoded, from, context)!;
      return { frames: local.frames, state: carryNativeBatch(local, state, context)!.state };
    }
    const next = normalizeDecodedNative({ decoded, first: from, context, state });
    if (next.failure !== null) throw new Error(next.failure.text);
    return next;
  }
}

function replayAccepted(frames: Frame[], lastExact: number, before: NormalizeState) {
  const last = frames.at(-1)!;
  const previous = lastExact - frames[0].index;
  return { frames, state: { last, lastExact: previous < 0 ? before.lastExact : frames[previous] } };
}
