// The read of a trajectory file (design §4): one pipeline. The scanner's refs (TextFrameSource.index) are cut into batches of
// about BATCH_BYTES; each batch is parsed by the executor (the parse pool, or this worker); the parsed frames are checked and
// unwrapped by the coordinator in file order; and the frames go to the bake and to the page. A batch starts as soon as its
// refs are found, so no read waits for the whole index. One Stop token ends the read: the first error is the read's, and
// run() is the pipeline's one catch.
import { batchOffset, type BatchCandidates, shiftCandidates } from "../compile/candidates";
import { errorText } from "../errors";
import type { BakeSink } from "../motion/bake-sink";
import type { MotionMessage, Post, ReadHold, ReadMode } from "../motion/protocol";
import type { ParseExecutor, ParseReply } from "../motion/pool-protocol";
import type { ByteRange } from "../scan/types";
import { sortedFrame } from "../structure/batch-frames";
import type { ReadStructureOptions } from "../structure/fastatoms";
import { pickAtoms } from "../structure/far-atoms";
import { boxOf } from "../structure/made-up-box";
import type { Structure } from "../structure/structure";
import { Coordinator, type TrajectoryFrame } from "./coordinator";
import { type AnyBatch, type FrameSource, governingHeader, type Ref, refWeight, type RawFrame } from "./frame-source";
import { BATCH_BYTES, batchSizeAt } from "./batch-size";
import { createStop, type Stop } from "./stop";
import { batchBytes, frameTextIn, readFrameExact } from "./text-batch";
import { type PageFrame, pageBase, pageFrame } from "./store";

// What a read is given: the file's source and reader options, the executor that parses the batches, the bake (null: none),
// the mode (protocol.ts ReadMode) and the post that sends to the page.
export interface ReadInput {
  readonly source: FrameSource;
  readonly options: ReadStructureOptions;
  readonly executor: ParseExecutor;
  readonly bake: BakeSink | null;
  readonly mode: ReadMode;
  readonly post: Post;
  // A batch's size in bytes (BATCH_BYTES by default; the tests cut smaller ones).
  readonly batchBytes?: number;
  // The test hook's hold: the read waits once for `released`, at "first" (before its first frames are published, so the
  // browser test sees the player's loading state) or at "after" (right after its first batch has been posted, so the test
  // watches a file that is still being read). "none" never waits. Set only by the test hook (ui/test-hooks.ts), so
  // production never waits.
  readonly hold?: { readonly at: ReadHold; readonly released: Promise<void> };
  // The axes the frames are unwrapped along: the config's periodic axes (coordinator.ts).
  readonly periodic: readonly boolean[];
  // The file indices of the atoms the page keeps, when far atoms were left out (far-atoms.ts); null keeps every atom.
  readonly kept?: readonly number[] | null;
}

// A batch in flight: its frames (the job), and its reply once it has come (`settled`), so a settled batch at the head of the
// queue is applied while the index is still being scanned.
interface InFlight {
  readonly job: AnyBatch;
  readonly reply: Promise<ParseReply>;
  settled: ParseReply | null;
}

export class TrajectoryRead {
  // Every complete frame's ref, in file order: frame k is refs[k - 1].
  readonly refs: Ref[] = [];
  private readonly input: ReadInput;
  private readonly stop: Stop = createStop();
  // Batches in flight: at most two per lane (one when the parse is in this worker).
  private readonly window: number;
  private readonly batchBytes: number;
  private readonly queue: InFlight[] = [];
  // The options the batches are parsed with: the read's, and frame 1's cell (boxOf).
  private parseOptions: ReadStructureOptions;
  // Frame 1's whole cells (pageBase), set by the first frames; the page's frames are kept less them.
  private base: Float64Array | null = null;
  private structureSent = false;
  // The refs of the batch being cut, and its governing header (null when it has none outside its spans).
  private pending: Ref[] = [];
  private pendingBytes = 0;
  private pendingHeader: ByteRange | null = null;
  private batches = 0;
  private held = false;
  private indexPosted = false;
  // The file's bytes that the frames posted so far end at (a plain file), or null for a gzip file.
  private consumed: number | null = null;

  constructor(input: ReadInput) {
    this.input = input;
    this.parseOptions = input.options;
    this.window = Math.max(1, 2 * input.executor.lanes);
    this.batchBytes = input.batchBytes ?? BATCH_BYTES;
    this.stop.onCancel(() => input.executor.close());
  }

  // Runs the read to its end. A failure stops the read and is posted once, as the read's error message.
  async run(): Promise<void> {
    try {
      await this.read();
    } catch (error) {
      this.stop.cancel(error instanceof Error ? error : new Error(errorText(error)));
      this.input.post({ kind: "error", message: errorText(error) }, []);
    } finally {
      this.input.executor.close();
    }
  }

  private async read(): Promise<void> {
    const { first: fileFirst } = await this.input.source.open();
    const kept = this.input.kept ?? null;
    const first = kept === null ? fileFirst : pickAtoms(fileFirst, kept);
    // A later frame with no cell is read in frame 1's cell, made up when frame 1 has none (R27).
    this.parseOptions = { ...this.input.options, box: boxOf(first) };
    const coordinator = new Coordinator(this.input.options.fileName, first, this.input.periodic, kept);
    for await (const found of this.input.source.index(this.stop)) {
      this.stop.check();
      // A binary file's count is known with its first refs: the page has it before any batch.
      this.postIndex();
      for (const ref of found) {
        this.refs.push(ref);
        await this.add(ref, coordinator);
      }
      await this.applySettled(coordinator);
    }
    const end = this.input.source.end;
    if (end === null) throw new Error(`${this.input.options.fileName}: the index ended without the file's end`);
    this.postIndex();
    await this.cut(coordinator);
    while (this.queue.length > 0) await this.applyOldest(coordinator);
    const note = end.droppedTail
      ? `${this.input.options.fileName}: the last frame is cut short and was dropped; ${countFrames(end.frames)} kept`
      : null;
    this.input.post({ kind: "done", note }, []);
    this.input.bake?.finish();
  }

  // The file's frame count, posted once, as soon as the source knows it (a binary file's right after it opens, a plain
  // file's when its scanner ends).
  private postIndex(): void {
    const end = this.input.source.end;
    if (end === null || this.indexPosted || this.input.mode !== "read") return;
    this.indexPosted = true;
    this.input.post({ kind: "index", frames: end.frames }, []);
  }

  // The test hook's hold (ReadInput.hold), taken once, at the point it names. At "after" the first frames are on their way
  // to the page, so the page has frames to play while the read is certain not to have ended, whatever the speed of the machine.
  private async holdOnce(which: ReadHold): Promise<void> {
    const hold = this.input.hold;
    if (hold === undefined || hold.at !== which || this.held) return;
    this.held = true;
    await hold.released;
    this.stop.check();
  }

  // Adds a ref to the batch being cut. The batch is cut first when it is full, or when the header that governs its frames
  // changes (an XDATCAR's fixed-cell frames share one header, which the batch carries).
  private async add(ref: Ref, coordinator: Coordinator): Promise<void> {
    const header = governingHeader(ref);
    if (
      this.pending.length > 0 &&
      (this.pendingBytes >= batchSizeAt(this.batches, this.batchBytes) || !sameRange(this.pendingHeader, header))
    ) {
      await this.cut(coordinator);
    }
    if (this.pending.length === 0) this.pendingHeader = header;
    this.pending.push(ref);
    this.pendingBytes += refWeight(ref);
  }

  // Sends the batch being cut to the executor. The queue is kept at the window: the oldest batch is applied first when it is full.
  private async cut(coordinator: Coordinator): Promise<void> {
    if (this.pending.length === 0) return;
    const refs = this.pending;
    const header = this.pendingHeader;
    this.pending = [];
    this.pendingBytes = 0;
    while (this.queue.length >= this.window) await this.applyOldest(coordinator);
    const job = await this.input.source.batchOf(refs, refs[0].number, header);
    const reply = this.input.executor.run({
      kind: "parse",
      batch: this.batches++,
      job,
      reader: this.input.source.readerName,
      options: this.parseOptions,
    });
    const entry: InFlight = { job, reply, settled: null };
    void reply.then((settled) => {
      entry.settled = settled;
    });
    this.queue.push(entry);
    // While the batches ramp, the replies of the first ones are given a turn (a macrotask) and applied, instead of waiting
    // until the window is full of batches cut in one go from an index that came whole (a binary file's).
    if (batchSizeAt(this.batches, this.batchBytes) < this.batchBytes) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      await this.applySettled(coordinator);
    }
  }

  // The batches at the head of the queue whose replies have come are applied now (the index is still being scanned).
  private async applySettled(coordinator: Coordinator): Promise<void> {
    while (this.queue.length > 0 && this.queue[0].settled !== null) await this.applyOldest(coordinator);
  }

  // The oldest batch, applied in file order: its frames are checked and unwrapped, then posted. A refused batch fails the read,
  // naming its frame; a frame that differs from frame 1 fails it too, named from its own read.
  private async applyOldest(coordinator: Coordinator): Promise<void> {
    const entry = this.queue.shift();
    if (entry === undefined) return;
    const reply = await entry.reply;
    this.stop.check();
    if (reply.kind === "refused") {
      throw new Error(`${this.input.options.fileName}: frame ${reply.frame}: ${reply.message}`);
    }
    const accepted = coordinator.accept(reply.frames);
    if ("refused" in accepted) throw await this.differenceOf(entry.job, accepted.refused, coordinator);
    await this.holdOnce("first");
    this.publish(accepted.frames, candidatesOf(reply, accepted.frames), entry.job, coordinator.first);
    await this.holdOnce("after");
  }

  // The error for a frame that differs from frame 1: its atoms are named from its own Structure, read for this error only.
  private async differenceOf(job: AnyBatch, frame: RawFrame, coordinator: Coordinator): Promise<Error> {
    // A binary frame is read with the file's own identity, so only its atom count can differ from frame 1.
    if ("steps" in job) return coordinator.stepsDifferenceOf(frame);
    const bytes = await batchBytes(job.frames);
    const ref = job.refs[frame.number - job.firstFrame];
    const later = readFrameExact(frameTextIn(job, ref, bytes, job.frames.from), frame.number, this.input.options);
    return coordinator.differenceOf(frame, later);
  }

  // The frames of a batch, to the bake (with its candidates, when a parse ran pass 1 on them, and they still fit the
  // coordinator's unwrap) and to the page as Float32 less frame 1's base. A rebake reads for its bake only, so its frames are
  // not posted.
  private publish(
    frames: TrajectoryFrame[],
    candidates: BatchCandidates | null,
    job: AnyBatch,
    first: Structure,
  ): void {
    if (frames.length === 0) return;
    if (this.base === null) this.base = pageBase(frames[0]);
    const bake = this.input.bake;
    if (bake !== null) {
      if (candidates !== null) bake.candidates(candidates);
      else bake.frames(frames);
    }
    const base = this.base;
    const page: PageFrame[] = frames.map((frame) => pageFrame(frame, base));
    // Frame 1's Structure and base go with the first frames, and with no other batch.
    const structure = this.structureSent ? null : first;
    this.structureSent = true;
    if (this.input.source.seekable && !("steps" in job)) this.consumed = job.refs[job.refs.length - 1].end;
    if (this.input.mode !== "read") return;
    const transfer = page.map((frame) => frame.fractional.buffer as ArrayBuffer);
    const message: MotionMessage = {
      kind: "frames",
      frames: page,
      progress: this.input.source.progress,
      structure,
      consumed: this.consumed,
      base: structure === null ? null : base,
    };
    this.input.post(message, transfer);
  }
}

// The candidates of a batch that a parse ran pass 1 on, moved to the coordinator's unwrap (compile/candidates.ts): null when
// there are none, or when the offset moves an atom on an axis the search does not wrap (the bake then runs pass 1 itself).
function candidatesOf(reply: ParseReply, frames: readonly TrajectoryFrame[]): BatchCandidates | null {
  if (reply.kind !== "parsed" || reply.candidates === undefined) return null;
  const first = sortedFrame(reply.frames[0]);
  return shiftCandidates(reply.candidates, batchOffset(frames[0].fractional, first.scaled)) ? reply.candidates : null;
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
