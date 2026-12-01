// Where a read's frames go for the bake (docs/plans/motion.md §10.7k). The motion worker hands each batch to a BakeSink
// before the batch goes to the page: the inline sink runs the Baker here, the nested sink gives the frames to a bake
// worker, so pass 1 never holds up the batches the page is waiting for. The bake worker is this same bundle (motion.js),
// started with the name BAKE_WORKER_NAME (bake-worker.ts): a second bundle would need its own URL beside the page's
// hashed one, and the page does not know it.
import { errorText } from "../errors";
import type { BakeRules } from "../compile/baked";
import type { BatchCandidates } from "../compile/candidates";
import type { ConnectivityOptions } from "../compile/connectivity";
import { neighborPairsBatch } from "../structure/neighbors";
import type { TrajectoryFrame } from "../trajectory/coordinator";
import { Baker } from "./bake";
import type { BakeFailedMessage, BakeMessage, ErrorMessage, Post } from "./protocol";

// The name the bake worker is started with: the same bundle, told apart by its name (entry.ts).
export const BAKE_WORKER_NAME = "gemmy-bake";

// What the motion worker asks of a read's bake. frames takes a batch's frames before the page copies them (so the sink
// reads or copies them first), and runs pass 1 on them; candidates takes a batch whose pass 1 a parse worker ran already
// (the batch's frames then go to the page without a bake copy). finish ends the read, and retune bakes the candidates again.
// The sink posts its bake to the page itself, through the motion worker's post.
export interface BakeSink {
  frames(frames: TrajectoryFrame[]): void;
  candidates(batch: BatchCandidates): void;
  finish(): void;
  retune(options: ConnectivityOptions): void;
}

// The requests the motion worker sends to the bake worker. The frames are copies the bake worker keeps; the candidates
// are moved (the motion worker does not keep them).
export type BakeRequest =
  | { kind: "start"; rules: BakeRules }
  | { kind: "frames"; frames: TrajectoryFrame[] }
  | { kind: "candidates"; batch: BatchCandidates }
  | { kind: "finish" }
  | { kind: "retune"; options: ConnectivityOptions };

// What the bake worker sends back: ready once its start has loaded the reader, then its bake, or an error that stops it.
export type BakeReply = { kind: "ready" } | BakeMessage | ErrorMessage;

// The bake's sink for a read with rules: nested in a bake worker when this environment has workers, else inline. A nested
// bake whose worker fails before it is ready is made inline instead (NestedBake).
export function startBake(rules: BakeRules, post: Post): BakeSink {
  const inline = (): BakeSink => new InlineBake(new Baker(rules, neighborPairsBatch), post);
  if (typeof Worker === "undefined") return inline();
  let worker: Worker;
  try {
    worker = new Worker(import.meta.url, { type: "module", name: BAKE_WORKER_NAME });
  } catch {
    return inline();
  }
  return new NestedBake(rules, worker, post, inline);
}

// A worker that stops gives an ErrorEvent: a load failure or an exception gives a message, and a worker stopped by the
// browser (out of memory, say) gives none, so the reason is then where it stopped, or that it stopped.
export function workerStopReason(event: ErrorEvent): string {
  if (event.message) return event.message;
  if (event.filename) return `the bake worker stopped at ${event.filename}:${event.lineno}`;
  return "the bake worker stopped (out of memory?)";
}

function bakeFailed(reason: string): BakeFailedMessage {
  return { kind: "bake-failed", message: `the bake failed: ${reason}` };
}

// The bake in this worker: each batch's frames are pushed to the Baker before the batch goes out. A bake that throws is
// reported once as bake-failed, and no further bake is made: the read goes on without one.
export class InlineBake implements BakeSink {
  private readonly baker: Baker;
  private readonly post: Post;
  private failed = false;

  constructor(baker: Baker, post: Post) {
    this.baker = baker;
    this.post = post;
  }

  frames(frames: TrajectoryFrame[]): void {
    this.attempt(() => {
      this.baker.push(frames);
    });
  }

  candidates(batch: BatchCandidates): void {
    this.attempt(() => {
      this.baker.pushCandidates(batch);
    });
  }

  finish(): void {
    this.attempt(() => postBake(this.baker.finish(), this.post));
  }

  retune(options: ConnectivityOptions): void {
    this.attempt(() => postBake(this.baker.retune(options), this.post));
  }

  private attempt(step: () => void): void {
    if (this.failed) return;
    try {
      step();
    } catch (error) {
      this.failed = true;
      this.post(bakeFailed(errorText(error)), []);
    }
  }
}

// The bake in a bake worker. Its requests wait in pending until the worker says it is ready. If the worker fails before
// that, the worker is terminated and the requests are replayed into an inline bake (inline), so the bake still arrives.
// If it fails after it is ready, the read goes on without a bake and the page is told why (bake-failed). A batch's frames
// are copied; nothing here waits for the worker.
export class NestedBake implements BakeSink {
  private readonly worker: Worker;
  private readonly post: Post;
  private readonly inline: () => BakeSink;
  private pending: { request: BakeRequest; transfer: Transferable[] }[] = [];
  private ready = false;
  private fallback: BakeSink | null = null;

  constructor(rules: BakeRules, worker: Worker, post: Post, inline: () => BakeSink) {
    this.worker = worker;
    this.post = post;
    this.inline = inline;
    worker.onmessage = (event: MessageEvent<BakeReply>) => this.received(event.data);
    worker.onerror = (event: ErrorEvent) => this.failed(workerStopReason(event));
    this.worker.postMessage({ kind: "start", rules } satisfies BakeRequest, []);
  }

  frames(frames: TrajectoryFrame[]): void {
    const copies = frames.map((frame) => ({
      lattice: frame.lattice,
      fractional: frame.fractional.slice(),
      timestep: frame.timestep,
    }));
    this.send({ kind: "frames", frames: copies }, copies.map(frameBuffer));
  }

  candidates(batch: BatchCandidates): void {
    this.send({ kind: "candidates", batch }, candidateBuffers(batch));
  }

  finish(): void {
    this.send({ kind: "finish" }, []);
  }

  retune(options: ConnectivityOptions): void {
    this.send({ kind: "retune", options }, []);
  }

  private send(request: BakeRequest, transfer: Transferable[]): void {
    if (this.fallback !== null) deliver(this.fallback, request);
    else if (this.ready) this.worker.postMessage(request, transfer);
    else this.pending.push({ request, transfer });
  }

  private received(reply: BakeReply): void {
    if (reply.kind === "ready") {
      this.ready = true;
      for (const { request, transfer } of this.pending) this.worker.postMessage(request, transfer);
      this.pending = [];
    } else if (reply.kind === "bake") {
      postBake(reply, this.post);
    } else {
      this.failed(reply.message);
    }
  }

  private failed(reason: string): void {
    if (this.fallback !== null) return;
    if (this.ready) {
      this.post(bakeFailed(reason), []);
      return;
    }
    this.worker.terminate();
    const inline = this.inline();
    this.fallback = inline;
    for (const { request } of this.pending) deliver(inline, request);
    this.pending = [];
  }
}

// Gives one request to a sink (the start is never replayed: the worker it is for has failed).
function deliver(sink: BakeSink, request: BakeRequest): void {
  if (request.kind === "frames") sink.frames(request.frames);
  else if (request.kind === "candidates") sink.candidates(request.batch);
  else if (request.kind === "finish") sink.finish();
  else if (request.kind === "retune") sink.retune(request.options);
}

function frameBuffer(frame: TrajectoryFrame): ArrayBuffer {
  return frame.fractional.buffer as ArrayBuffer;
}

// The buffers of a batch's candidate pairs, which move to the bake worker with it.
function candidateBuffers(batch: BatchCandidates): ArrayBuffer[] {
  return batch.frames.flatMap((pairs) => [
    pairs.i.buffer as ArrayBuffer,
    pairs.j.buffer as ArrayBuffer,
    pairs.shift.buffer as ArrayBuffer,
    pairs.distance.buffer as ArrayBuffer,
  ]);
}

// Posts a bake, its arrays' buffers moving to the page with it.
export function postBake(bake: BakeMessage, post: Post): void {
  post(bake, bakeBuffers(bake));
}

// The buffers of the bake's arrays, which move with the message.
function bakeBuffers(bake: BakeMessage): ArrayBuffer[] {
  return [bake.bonds, bake.links].flatMap((baked) =>
    [baked.i, baked.j, baked.shift, baked.first, baked.start, baked.end].map((array) => array.buffer as ArrayBuffer),
  );
}
