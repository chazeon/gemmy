// The index feeds independent parse jobs. Their replies carry into file order.

import { type ParsedBatch, type ParseExecutor, type ParseReply, type RefusedBatch } from "@/build/motion/pool-protocol";
import { type MotionMessage, type Post } from "@/build/motion/protocol";
import { errorText, namedMessage } from "@/core/errors";
import { nextTask } from "@/core/lib/task-queue";
import { type Frame } from "@/core/model/frames";
import { type ReadFailure } from "@/core/model/trajectory";
import { governingHeader } from "@/read/scan/governing";
import { type ByteRange, type ScanEnd } from "@/read/scan/types";
import { withAtomsOf } from "@/read/structure/decode/topology-atoms";
import { neighborSource } from "@/read/structure/neighbors";
import { carryNativeBatch, normalizeDecodedNative, normalizeHead } from "@/read/structure/normalize/normalize";
import {
  type Batch,
  type DecodedRun,
  type Decoder,
  type DecodeSetup,
  type NormalizeContext,
  type NormalizeState,
} from "@/read/structure/read-types";
import { type Structure } from "@/read/structure/structure";
import { BATCH_BYTES, batchSizeAt } from "./batch-size";
import { type DrawingFractions } from "./drawing-frames";
import { type FrameSource, type Head } from "./frame-source";
import { type ReadContext } from "./read-context";
import { ReadReplay, type RunReplay } from "./read-replay";
import { type Ref, refWeight } from "./refs";
import { createStop, type Stop } from "./stop";

// Native frames and the file progress at delivery.
export interface NativeBatch {
  frames: Frame[];
  drawing?: DrawingFractions;
  progress: number;
  consumed: number | null;
}

// The read hold waits for installed frames. The terminal reply precedes job completion.
export interface NativeSink {
  opened(head: Frame, structure: Structure, replay: RunReplay): void;
  frames(batch: NativeBatch): void | Promise<void>;
  installed(frames: number): Promise<void>;
  ended(failure: string | null): Promise<void>;
}

export interface ReadInput {
  readonly source: FrameSource;
  readonly context: ReadContext;
  readonly makeDecoder: (setup: DecodeSetup) => Promise<Decoder>;
  readonly makeReplayDecoder?: (
    setup: DecodeSetup,
    context: NormalizeContext,
  ) => Promise<Pick<Decoder, "decode" | "close">>;
  readonly executor: ParseExecutor;
  readonly native: NativeSink;
  readonly post: Post;
  // A batch's size in bytes (BATCH_BYTES by default; the tests cut smaller ones).
  readonly batchBytes?: number;
  readonly checkpoint?: (stage: "first" | "after", frames: number, flush: () => Promise<void>) => Promise<void>;
}

interface InFlight {
  readonly job: Batch;
  readonly reply: Promise<ParseReply>;
  settled: ParseReply | null;
}

export class TrajectoryRead {
  private replay: ReadReplay | undefined;
  private readonly input: ReadInput;
  private readonly stop: Stop = createStop();
  // One batch per parser plus up to two spare batches shared by the pool.
  private readonly window: number;
  private readonly batchBytes: number;
  private readonly queue: InFlight[] = [];
  private readonly nativeBatches: Promise<void>[] = [];
  private decoder: Decoder | null = null;
  // What the normalizer holds every frame to, and what it carries from batch to batch (set by the head).
  private normal: { context: NormalizeContext; state: NormalizeState } | null = null;
  private pending: Ref[] = [];
  private pendingBytes = 0;
  private pendingHeader: ByteRange | null = null;
  private batches = 0;
  private indexPosted = false;
  private delivered = 0;
  private consumed: number | null = null;

  constructor(input: ReadInput) {
    this.input = input;
    const { lanes } = input.executor;
    this.window = Math.max(1, lanes + Math.min(2, lanes));
    this.batchBytes = input.batchBytes ?? BATCH_BYTES;
    this.stop.onCancel(() => input.executor.close());
  }

  async run(): Promise<void> {
    try {
      await this.read();
    } catch (error) {
      this.stop.cancel(error instanceof Error ? error : new Error(errorText(error)));
      await this.endNative(this.input.native, errorText(error), null);
    } finally {
      this.decoder?.close();
    }
  }

  private async read(): Promise<void> {
    const end = await this.scan();
    const note = end.droppedTail
      ? `${this.input.context.options.fileName}: the last frame is cut short and was dropped; ${countFrames(end.frames)} kept`
      : null;
    await this.checkpoint("after");
    await this.endNative(this.input.native, null, note);
  }

  private async scan(): Promise<ScanEnd> {
    const { source, context } = this.input;
    try {
      await this.openHead(await source.open());
      await this.indexed();
      const end = source.end;
      if (end === null) throw new Error(`${context.options.fileName}: the index ended without the file's end`);
      this.postIndex();
      await this.applyAll();
      await this.flushNative();
      return end;
    } finally {
      await source.finishScan();
    }
  }

  // A framing error still delivers the complete batches before it.
  private async indexed(): Promise<void> {
    const refs = this.input.source.index(this.stop);
    try {
      for (;;) {
        let next: IteratorResult<Ref[]>;
        try {
          next = await refs.next();
        } catch (error) {
          await this.applyAll();
          throw error;
        }
        if (next.done) return;
        this.stop.check();
        // A binary file's count is known with its first refs: the page has it before any batch.
        this.postIndex();
        for (const ref of next.value) {
          this.replay?.index(ref);
          if (ref.number > 1) await this.add(ref);
          else this.batches++;
        }
        await this.applySettled();
      }
    } finally {
      await refs.return(undefined);
    }
  }

  private async applyAll(): Promise<void> {
    await this.cut();
    while (this.queue.length > 0) await this.applyOldest();
  }

  private async endNative(sink: NativeSink, failure: string | null, note: string | null): Promise<void> {
    if (failure === null) this.replay?.finish();
    this.input.executor.close();
    await sink.ended(failure);
    this.input.executor.drained?.();
    this.input.post({ kind: "done", note }, []);
  }

  // A text head is handed over decoded. A binary head fixes the normalization context.
  private async openHead(head: Head): Promise<void> {
    const { fileName } = this.input.context.options;
    const { makeDecoder, makeReplayDecoder, source } = this.input;
    const { setup } = head;
    const decoder = await makeDecoder(setup);
    this.decoder = decoder;
    const run = await this.firstRun(decoder, head, fileName);
    const opened = normalizeHead(run, this.input.context.choices, fileName, neighborSource);
    if ("failure" in opened) throw new Error(failureText(fileName, opened.failure));
    const { context } = opened;
    this.normal = { context, state: opened.state };
    this.input.executor.start({ decode: head.setup, context }, decoder);
    // A binary file's count is known once it opens: the page has it before the hold and before the run's first publication.
    this.postIndex();
    await this.checkpoint("first");
    // Binary trajectories replay by step number. Text trajectories replay by byte offset.
    this.replay = new ReadReplay({
      source,
      context,
      decode: setup,
      openDecoder: () => makeReplayDecoder?.(setup, context) ?? makeDecoder(setup),
      head: opened.frame,
    });
    if (head.ref !== null) this.replay.index(head.ref);
    this.input.native.opened(opened.frame, opened.structure, this.replay);
    this.delivered = 1;
  }

  private async firstRun(decoder: Decoder, head: Head, fileName: string): Promise<DecodedRun> {
    if ("run" in head.first) return head.first.run;
    const decoded = await decoder.decode(head.first.batch);
    if (decoded.runs.length === 0) throw new Error(failureText(fileName, decoded.failure));
    return head.topology === null ? decoded.runs[0] : withAtomsOf(decoded.runs[0], head.topology);
  }

  private postIndex(): void {
    const end = this.input.source.end;
    if (end === null || this.indexPosted) return;
    this.indexPosted = true;
    const message: MotionMessage = { kind: "index", frames: end.frames };
    this.input.post(message, []);
  }

  private async checkpoint(stage: "first" | "after"): Promise<void> {
    await this.input.checkpoint?.(stage, this.delivered, () => this.flushNative());
    this.stop.check();
  }

  // Batches carry one governing header.
  private async add(ref: Ref): Promise<void> {
    // A binary step has no header; a text frame may be read under one outside its span.
    const header = "start" in ref ? governingHeader(ref) : null;
    const bytes = refWeight(ref);
    if (
      this.pending.length > 0 &&
      (this.pendingBytes >= batchSizeAt(this.batches, this.batchBytes) ||
        this.pendingBytes + bytes > this.batchBytes ||
        !sameRange(this.pendingHeader, header))
    ) {
      await this.cut();
    }
    if (this.pending.length === 0) this.pendingHeader = header;
    this.pending.push(ref);
    this.pendingBytes += bytes;
  }

  // The window is bounded by applying the oldest batch before cutting another.
  private async cut(): Promise<void> {
    if (this.pending.length === 0) return;
    const refs = this.pending;
    const header = this.pendingHeader;
    this.pending = [];
    this.pendingBytes = 0;
    while (this.queue.length >= this.window) await this.applyOldest();
    const job = await this.input.source.batchOf(refs, header);
    const reply = this.input.executor.run({ kind: "parse", batch: this.batches++, job });
    const entry: InFlight = { job, reply, settled: null };
    void reply.then((settled) => {
      entry.settled = settled;
    });
    this.queue.push(entry);
    // While the batches ramp, the replies of the first ones are given a turn (a macrotask) and applied, instead of waiting
    // until the window is full of batches cut in one go from an index that came whole (a binary file's).
    if (batchSizeAt(this.batches, this.batchBytes) < this.batchBytes) {
      await nextTask();
      await this.applySettled();
    }
  }

  private async applySettled(): Promise<void> {
    while (this.queue.length > 0 && this.queue[0].settled !== null) await this.applyOldest();
  }

  private async applyOldest(): Promise<void> {
    const entry = this.queue.shift();
    if (entry === undefined) return;
    await this.applyNative(entry, this.input.native);
  }

  // Keep the engine fed while the page receives ordered native frames.
  private async applyNative(entry: InFlight, sink: NativeSink): Promise<void> {
    const { frames, drawing, failure, independent } = await this.nativeFramesOf(entry);
    if (frames.length > 0) {
      if (this.input.source.seekable && entry.job.refs !== null) {
        this.consumed = entry.job.refs[entry.job.refs.length - 1].end;
      }
      this.delivered += frames.length;
      this.input.executor.produced?.(frames.length);
      const bytes = entry.job.bytes + (entry.job.governingHeader?.byteLength ?? 0);
      this.replay!.add(frames, this.normal!.state, { independent, bytes });
      const done = Promise.resolve(
        sink.frames({ frames, drawing, progress: this.input.source.progress, consumed: this.consumed }),
      );
      // Keep the engine busy while one more batch is prepared. Consume errors in file order.
      void done.catch(() => {});
      this.nativeBatches.push(done);
      if (this.nativeBatches.length === 2) await this.nativeBatches.shift();
    }
    if (failure !== null) {
      await this.flushNative();
      throw new Error(failureText(this.input.context.options.fileName, failure));
    }
    if (this.input.checkpoint !== undefined) await this.checkpoint("after");
  }

  private async flushNative(): Promise<void> {
    for (const done of this.nativeBatches.splice(0)) await done;
  }

  // Carry independent batches or normalize them with the ordered state.
  private async nativeFramesOf(
    entry: InFlight,
  ): Promise<Pick<NativeBatch, "frames" | "drawing"> & { failure: ReadFailure | null; independent: boolean }> {
    const reply = await entry.reply;
    this.stop.check();
    const normal = this.normal as NonNullable<TrajectoryRead["normal"]>;
    let decoded: ParsedBatch | RefusedBatch;
    if (reply.kind === "native") {
      const carried = carryNativeBatch(reply.normalized, normal.state, normal.context);
      if (carried !== undefined) {
        normal.state = carried.state;
        // The batch that holds frame 1 has it among its frames.
        return { frames: reply.normalized.frames, failure: null, drawing: reply.drawing, independent: true };
      }
      decoded = (await this.input.executor.run({
        kind: "parse",
        batch: reply.batch,
        job: entry.job,
        plain: true,
      })) as ParsedBatch | RefusedBatch;
      this.stop.check();
    } else {
      decoded = reply;
    }
    if (decoded.kind === "refused") throw new Error(namedMessage(this.input.context.options.fileName, decoded.message));
    const run = normalizeDecodedNative({
      decoded: decoded.decoded,
      first: entry.job.first,
      context: normal.context,
      state: normal.state,
    });
    normal.state = run.state;
    return { ...run, independent: false };
  }
}

function failureText(fileName: string, failure: ReadFailure | null): string {
  return namedMessage(fileName, failure?.text ?? "the file has no frame");
}

// Two header ranges are the same range, or both absent.
function sameRange(first: ByteRange | null, later: ByteRange | null): boolean {
  if (first === null || later === null) return first === later;
  return first.start === later.start && first.end === later.end;
}

// "1 frame" or "2 frames".
function countFrames(count: number): string {
  return count === 1 ? "1 frame" : `${count} frames`;
}
