import { type CompileRange, prepareRange, rangeCandidates } from "@/build/engine/compile-range";
import { intervalHeader } from "@/build/engine/interval-run";
import { runReach } from "@/build/engine/restart-reach";
import { type PreparedFrame } from "@/build/engine/run";
import { type PairSearch } from "@/build/engine/run-candidates";
import {
  type DrawingFractions,
  drawingViews,
  NATIVE_CACHE_BYTES,
  nativeFrameBytes,
  packFrames,
} from "@/build/trajectory/drawing-frames";
import { type ReplayRange } from "@/build/trajectory/frame-replay";
import { type RunReplay } from "@/build/trajectory/read-replay";
import { errorText } from "@/core/errors";
import { copyFrame, type Frame } from "@/core/model/frames";
import { rangeTransfers, tagRange } from "./column-delta";
import {
  type CompileDispatch,
  type CompilePool,
  type CompileSetup,
  type CompileSlice,
  inlineCompilation,
  RangeInstallError,
  REPLAY_BATCH_FRAMES,
} from "./compile-pool";
import { drawingConfig } from "./drawing-config";
import { FragmentRows } from "./fragment-rows";
import { RangeDelivery } from "./range-delivery";
import { releasable } from "./releasable";
import { type FragmentSource, RunBatches } from "./run-batches";
import {
  type BatchProgress,
  editNumber,
  type RunEdit,
  type RunOpen,
  type RunReply,
  type RunTags,
} from "./run-protocol";
import { frameViews, transferList } from "./transfer";
import { type WindowReply, type WindowRequest } from "./window-protocol";

type PreviewDispatch = CompileDispatch & { tags: RunTags };

export interface RunDriverParts {
  read: number;
  search: PairSearch;
  pool?: CompilePool;
  cached?: (first: number, last: number, signal: AbortSignal) => Promise<Frame[]>;
  post: (reply: RunReply, transfer: Transferable[]) => void;
}

type RowFeed = { last: number; take: (from: number, to: number) => Promise<PreparedFrame[]> };
type ReplayFeed = RowFeed & { ahead: number; size?: number };

// The coordinator keeps decoded input across edits and replaces the exact compilation wave.
export class RunDriver {
  private opening: RunOpen | undefined;
  private readonly pool: CompilePool;
  private readonly delivery = new RangeDelivery();
  private replay!: RunReplay;
  private setup!: RunOpen["setup"];
  // The last accepted config is the source for recovery if a replacement wave fails.
  private committed!: RunOpen["setup"];
  private wave!: RunBatches;
  private accepted = 0;
  // One notification per change to the decoded prefix, shared by waiting fragments.
  private arrivals = releasable();
  private inputEnded = false;
  private readonly readFinished = releasable();
  private cachedCenter = 0;
  private readDone = false;
  private finishing: Promise<void> | undefined;
  private failure: string | null = null;
  private progress: BatchProgress = { progress: 0, consumed: null };

  constructor(private readonly parts: RunDriverParts) {
    this.pool = parts.pool ?? inlineCompilation(parts.search);
  }

  open(opening: RunOpen): void {
    this.opening = opening;
    this.replay = opening.replay;
    this.setup = opening.setup;
    this.committed = this.setup;
    const compile = this.prepare(this.setup);
    this.wave = this.fragments(compile, this.setup);
    const head = copyFrame(opening.first);
    const frameOne = compile.options.frameOne!;
    this.parts.post(
      {
        kind: "run-opened",
        tags: this.tags(1),
        header: intervalHeader(frameOne, compile.options.hysteresis),
        translation: frameOne.prepared.context.translation,
        head,
      },
      transferList(frameViews([head])),
    );
    this.frames([opening.first], this.progress);
  }

  frames(frames: Frame[], { drawing, ...progress }: BatchProgress & { drawing?: DrawingFractions }): void {
    this.progress = progress;
    const from = this.accepted;
    const to = from + frames.length;
    this.accepted = to;
    this.notifyInput();
    const packet = packFrames(frames, { drawing, images: this.replay.drawingImages(from, to) });
    const radius = Math.floor(NATIVE_CACHE_BYTES / nativeFrameBytes(frames[0].positions.fractions.length));
    const native =
      this.parts.cached === undefined || from > this.cachedCenter + radius || to <= this.cachedCenter - radius
        ? undefined
        : frames.filter(({ index }) => Math.abs(index - this.cachedCenter) <= radius).map(copyFrame);
    this.parts.post(
      { kind: "run-frames-decoded", from, to, tags: this.tags(to), frames: packet, native, ...progress },
      transferList([...drawingViews(packet), ...frameViews(native ?? [])]),
    );
    this.advance();
  }

  edit(next: RunEdit): Promise<void> | undefined {
    if (next.shownFrame !== undefined) this.replay.prioritize(next.shownFrame);
    const cancel = new AbortController();
    try {
      const { held, ...edit } = next;
      const { shownFrame: frame, preview } = edit;
      let shownReady: Promise<void> | undefined;
      const compile = this.prepare(next, (setup) => {
        if (frame !== undefined && frame < this.accepted && next.restore === undefined)
          shownReady = this.provisional({ ...setup, held }, frame, {
            signal: cancel.signal,
            tags: this.tags(frame + 1, next),
            preview,
          });
      });
      const wave = this.fragments(compile, next, { shown: frame ?? 0, cancel, restore: next.restore });
      this.wave.stop();
      this.wave = wave;
      this.setup = edit;
      if (this.finishing !== undefined) return this.finishWave(wave, this.replay.gzip ? shownReady : undefined);
      this.advance();
    } catch (error) {
      cancel.abort();
      this.parts.post({ kind: "run-edit-rejected", revision: editNumber(next), error: errorText(error) }, []);
    }
  }

  private async provisional(setup: CompileSetup, frame: number, dispatch: PreviewDispatch): Promise<void> {
    const { signal, tags } = dispatch;
    try {
      const normalized = this.replay.normalized(frame, frame + 1);
      const compile = (slice: CompileSlice) => this.pool.provisional?.(setup, slice, dispatch);
      const range = this.replay.gzip
        ? await this.replay.withFrames({ from: frame, to: frame + 1 }, signal, (frames) => compile({ frames }))
        : await compile(
            normalized === undefined
              ? await this.fragmentSlice(frame, frame + 1, signal)
              : { indexed: [normalized], native: [] },
          );
      if (range !== undefined && !signal.aborted)
        this.parts.post({ ...tagRange(range, tags), kind: "run-provisional" }, rangeTransfers(range.delta));
    } catch {
      // The exact wave still owns edit validation and failure reporting.
    }
  }

  prioritize(frame: number, seek: boolean): void {
    this.cachedCenter = frame;
    this.replay.prioritize(frame);
    this.wave.prioritize(frame, seek);
  }

  async end(failure: string | null): Promise<void> {
    if (this.accepted === 0) return this.parts.post({ kind: "run-failed", message: failure! }, []);
    this.failure = failure;
    this.parts.post({ kind: "run-read-ended", tags: this.tags(this.accepted) }, []);
    this.inputEnded = true;
    this.readFinished.release();
    this.notifyInput();
    this.finishWave(this.wave);
    // An edit can replace the wave while the read drains; await the latest wave.
    while (!this.readDone) await this.finishing;
  }

  get finalFrames(): number {
    return this.accepted;
  }

  get generation(): number {
    return editNumber(this.setup);
  }

  async window(
    request: WindowRequest,
    { range, signal, post }: { range: ReplayRange; signal: AbortSignal; post: (reply: WindowReply) => void },
  ): Promise<void> {
    this.cachedCenter = request.center;
    this.replay.prioritize(request.center);
    for (const chunk of this.replay.chunks(range)) {
      await this.replay.withFrames(chunk, signal, (frames) => {
        const native = this.parts.cached === undefined ? undefined : frames.map(copyFrame);
        post({ ...request, ...packFrames(frames), kind: "window-reply", native });
      });
    }
  }

  private prepare(setup: RunOpen["setup"], preview?: (compile: CompileSetup) => void) {
    const { first: head, structure } = this.opening!;
    const options = { ...setup.tuning, history: true, pageMasks: true };
    const editable = { config: setup.config, structure, labels: setup.labels, vectors: setup.vectors };
    const indexedReader = this.replay.reader;
    // Preview can use the resolved edit config while this wave prepares its frame-one anchor.
    preview?.({ source: editable, head, indexedReader, options });
    const source = { ...editable, config: drawingConfig(editable.config) };
    const withSearch = { ...source, search: this.parts.search };
    const [first] = rangeCandidates({ source: withSearch, options })([head]);
    const frameOne = prepareRange(withSearch, head, { ...options, startFrame: first });
    return { source, head, indexedReader, options: { ...options, frameOne }, first };
  }

  private fragments(
    { first: head, ...compile }: ReturnType<RunDriver["prepare"]>,
    setup: RunOpen["setup"],
    {
      shown,
      cancel = new AbortController(),
      restore,
    }: Pick<FragmentSource, "shown" | "restore"> & { cancel?: AbortController } = {},
  ): RunBatches {
    if (shown === undefined) this.delivery.prefer(0, "grant");
    const tags = this.tags(0, setup);
    const replacementLanes = this.readDone ? this.pool.replacementLanes : undefined;
    const rows = new FragmentRows(head, rowBudgetBytes(shown, this.pool.drainAhead, replacementLanes));
    return new RunBatches(compile, this.pool, {
      cancel,
      delivery: this.delivery,
      reach: runReach(compile.source, compile.options),
      shown,
      replacementLanes,
      liveLanes: this.replay.gzip && shown === undefined ? 1 : undefined,
      restore,
      input: (input) => {
        const replaying = replacementLanes !== undefined;
        const focused = replaying && input.from === shown;
        const take: RowFeed["take"] = (start, end) => {
          const pending = rows.take(
            { first: start, last: end },
            (from, to, signal) =>
              this.search(
                compile,
                { from, to },
                {
                  signal,
                  waitForRead: !input.seek,
                  first: () => focused || input.preferred(),
                },
              ),
            input.signal,
          );
          // Readers register synchronously, so the cache can release its ownership now.
          input.registered(end);
          return pending;
        };
        return this.rowsFor(input, take, { focused, replaying });
      },
      release: (before, needed) => rows.release(before, needed),
      tags,
      publish: (range) => this.parts.post(tagRange(range, tags), rangeTransfers(range.delta)),
    });
  }

  private rowsFor(
    input: Parameters<FragmentSource["input"]>[0],
    take: RowFeed["take"],
    { focused, replaying }: { focused: boolean; replaying: boolean },
  ) {
    const { first, last, signal } = input;
    const ahead = focused ? this.pool.focusLanes! : 1;
    const batches = replaying
      ? this.replayRows(first, {
          last,
          take,
          ahead,
          size: focused ? Math.min(64, Math.ceil((last - first) / ahead)) : undefined,
        })
      : this.liveRows(first, { last, signal, take });
    return { focused, rows: this.consumeRows(batches, input) };
  }

  private async *consumeRows(
    batches: AsyncIterable<PreparedFrame[]>,
    { signal, consumed }: Parameters<FragmentSource["input"]>[0],
  ) {
    for await (const batch of batches) {
      signal.throwIfAborted();
      consumed(batch.at(-1)!.index + 1);
      yield batch;
    }
  }

  private notifyInput(): void {
    this.arrivals.release();
    this.arrivals = releasable();
  }

  private async *liveRows(first: number, { last, signal, take }: RowFeed & { signal: AbortSignal }) {
    const abort = releasable();
    signal.addEventListener("abort", abort.release, { once: true });
    try {
      const ahead = this.pool.drainAhead;
      for (let from = first; from < last; ) {
        if (ahead !== undefined && this.inputEnded && last <= this.accepted) {
          yield* this.replayRows(from, { last, take, ahead });
          return;
        }
        const target = Math.min(from + 64, last);
        while (this.accepted < target && !this.inputEnded) {
          signal.throwIfAborted();
          await Promise.race([this.arrivals.released, abort.released]);
        }
        signal.throwIfAborted();
        const to = Math.min(this.accepted, target);
        if (from === to) return;
        yield await take(from, to);
        from = to;
      }
    } finally {
      signal.removeEventListener("abort", abort.release);
    }
  }

  private async *replayRows(first: number, { last, take, ahead, size = REPLAY_BATCH_FRAMES }: ReplayFeed) {
    let next = first;
    const pending: Promise<PreparedFrame[]>[] = [];
    const request = () => {
      const end = Math.min(next + size, last);
      const rows = take(next, end);
      void rows.catch(() => {});
      pending.push(rows);
      next = end;
    };
    while (next < last && pending.length < ahead) request();
    while (pending.length > 0) {
      const batch = await pending.shift()!;
      if (next < last) request();
      yield batch;
    }
  }

  private async search(
    setup: CompileSetup,
    { from, to }: ReplayRange,
    { waitForRead, ...dispatch }: Pick<CompileDispatch, "signal" | "first"> & { waitForRead: boolean },
  ): Promise<PreparedFrame[]> {
    const { signal } = dispatch;
    if (!this.replay.gzip) return this.pool.search(setup, await this.fragmentSlice(from, to, signal), dispatch);
    const search = (frames: Frame[]) => this.pool.search(setup, { frames }, dispatch);
    const resident = this.replay.withResident({ from, to }, signal, search);
    if (resident !== undefined) return resident;
    // A background fragment can wait for EOF. A seek can explicitly request cold data during the read.
    if (waitForRead && !this.inputEnded) await this.waitForReadEnd(signal);
    const rows: PreparedFrame[] = [];
    for (const chunk of this.replay.chunks({ from, to })) {
      rows.push(...(await this.replay.withFrames(chunk, signal, search)));
    }
    return rows;
  }

  private async waitForReadEnd(signal: AbortSignal): Promise<void> {
    const abort = releasable();
    signal.addEventListener("abort", abort.release, { once: true });
    try {
      signal.throwIfAborted();
      await Promise.race([this.readFinished.released, abort.released]);
      signal.throwIfAborted();
    } finally {
      signal.removeEventListener("abort", abort.release);
    }
  }

  private fragmentSlice(first: number, last: number, signal: AbortSignal): CompileSlice | Promise<CompileSlice> {
    const replay = this.replay;
    const normalized = this.pool.replacementLanes === undefined ? undefined : replay.normalized(first, last);
    if (normalized !== undefined) return { indexed: [normalized], native: [] };
    return this.indexedSlice(replay, { from: first, to: last }, signal);
  }

  private async indexedSlice(replay: RunReplay, { from: first, to: last }: CompileRange, signal: AbortSignal) {
    const cached = (await this.parts.cached?.(first, last, signal)) ?? [];
    signal.throwIfAborted();
    const native = cached.filter(({ index }) => first <= index && index < last);
    const missing: ReturnType<RunReplay["indexed"]>[] = [];
    let at = first;
    for (const frame of native) {
      if (at < frame.index) missing.push(replay.indexed(at, frame.index, signal));
      at = frame.index + 1;
    }
    if (at < last) missing.push(replay.indexed(at, last, signal));
    return { indexed: await Promise.all(missing), native };
  }

  private advance(): void {
    const estimate = this.replay.estimate;
    this.wave.advance(this.accepted, estimate);
  }

  private finishWave(wave: RunBatches, shownReady?: Promise<void>): Promise<void> {
    this.finishing = this.finish(wave, shownReady);
    return this.finishing;
  }

  private async finish(wave: RunBatches, shownReady?: Promise<void>): Promise<void> {
    if (shownReady !== undefined) {
      // Keep the read's exact fanout from competing for the cores that build the visible edit preview.
      await shownReady;
      if (wave !== this.wave) return;
    }
    let failure: unknown;
    try {
      await wave.finish(this.accepted);
    } catch (error) {
      failure = error;
    }
    if (wave !== this.wave) return;
    const compileError = failure === undefined ? null : errorText(failure);
    if (compileError !== null && this.setup !== this.committed) {
      const revision = this.generation;
      this.setup = this.committed;
      const validBlocks = failure instanceof RangeInstallError ? undefined : true;
      this.parts.post({ kind: "run-edit-rejected", revision, error: compileError, validBlocks }, []);
      if (!this.readDone) {
        this.wave = this.fragments(this.prepare(this.setup), this.setup);
        await this.finish(this.wave);
      }
      return;
    }
    this.committed = this.setup;
    if (!this.readDone) {
      this.readDone = true;
      this.parts.post({ kind: "run-settled", tags: this.tags(this.accepted), error: this.failure ?? compileError }, []);
    } else {
      this.parts.post({ kind: "run-edited", tags: this.tags(this.accepted) }, []);
    }
  }

  private tags(frames: number, { configRevision, styleRevision } = this.setup): RunTags {
    return { read: this.parts.read, configRevision, styleRevision, frames };
  }
}

// Six history lanes can retain four MiB apiece outside the coordinator's row cache.
const LANE_ROWS_MIB = 6 * 4;
const ROW_MIB = { opening: 384, draining: 256, liveEdit: 160, settledEdit: 32 };

function rowBudgetBytes(shown?: number, drainAhead?: number, replacementLanes?: number) {
  const mode =
    shown === undefined
      ? drainAhead === undefined
        ? "opening"
        : "draining"
      : replacementLanes === undefined
        ? "liveEdit"
        : "settledEdit";
  return (ROW_MIB[mode] - LANE_ROWS_MIB) * 1024 * 1024;
}
