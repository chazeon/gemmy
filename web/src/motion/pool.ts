// The parse executors of the parse pool (motion.md §11.9). The pool is up to N parse workers: this same bundle, started under
// PARSE_WORKER_NAME (parse-worker.ts), each given whole requests and answering with their replies. A worker starts when a
// request finds every started worker busy, so a short file starts few. A worker that cannot start, or stops, gives its
// requests to the others, or to the parse in this worker when none is left, so a read never waits on a worker that is
// gone. Requests wait in a queue in file order and each worker takes the next when it is free; the first request is given out alone and the rest after its answer (WorkerPool.answered). With no Worker in this environment, or no cores to spare, the pool is the inline parse.
import type { BatchSpec } from "../compile/candidates";
import { parseBatch } from "./parse-batch";
import { BATCH_BYTES } from "../trajectory/batch-size";
import type { StepsRuntime } from "../binary/steps";
import type { ParseExecutor, ParseReply, ParseRequest, ParseRules, ParseSetup } from "./pool-protocol";

// The most parse workers a binary read starts: each one loads the chemfiles module, and reads the file on its own. Each
// worker's open is cheap since chemfiles.js reads ahead in a Blob (counting an XTC takes ~0.1 s), so more of them pay.
export const MAX_BINARY_LANES = 8;

// The name the parse workers are started with (entry.ts runs the parse worker under it).
export const PARSE_WORKER_NAME = "gemmy-parse";

// What the pool uses of a worker: a Worker, or a test's fake.
export interface PoolWorker {
  onmessage: ((event: MessageEvent<ParseReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: ParseRequest | ParseRules | ParseSetup): void;
  terminate(): void;
}

// Starts one parse worker; it throws when it cannot.
export type SpawnWorker = () => PoolWorker;

// Parses each batch in this motion worker, one at a time; `spec` (null: no bake) is pass 1's, as the workers are given it.
export function inlineExecutor(spec: BatchSpec | null, steps: StepsRuntime | null): ParseExecutor {
  // The read's executor is closed when the read ends on every path, so the reader it opened closes with it.
  return { lanes: 0, run: (request) => parseBatch(request, spec, steps), close: () => steps?.close() };
}

// The executor for a read of `bytes` bytes: at most min(cores - 1, the file's batches) parse workers, or the inline parse when
// there are none to start. The core count is the page's (hardwareConcurrency), given by the caller. With `spec` (the bake's
// pass 1), every worker runs pass 1 on the batches it parses.
export function readExecutor(
  cores: number,
  bytes: number,
  spec: BatchSpec | null,
  steps: StepsRuntime | null,
): ParseExecutor {
  const batches = Math.max(1, Math.ceil(bytes / BATCH_BYTES));
  const lanes = steps === null ? cores - 1 : Math.min(cores - 1, MAX_BINARY_LANES);
  const count = Math.min(lanes, batches);
  if (typeof Worker === "undefined" || count < 1) return inlineExecutor(spec, steps);
  const spawn = () => new Worker(import.meta.url, { type: "module", name: PARSE_WORKER_NAME });
  return workerPool(count, spawn, spec, steps);
}

// A pool of up to `count` workers started by `spawn`, each given `spec` when it starts.
export function workerPool(
  count: number,
  spawn: SpawnWorker,
  spec: BatchSpec | null,
  steps: StepsRuntime | null,
): ParseExecutor {
  return new WorkerPool(count, spawn, spec, steps);
}

// A request in a worker, with the reply it waits for and the slot that has it.
interface Pending {
  request: ParseRequest;
  resolve: (reply: ParseReply) => void;
  slot: number;
}

// A request that waits for a worker.
type Waiting = Omit<Pending, "slot">;

// A slot's state: undefined until its worker is started, null once it has failed or stopped, else the worker.
type Slot = PoolWorker | null | undefined;

// The pool of parse workers. Requests wait in one queue in file order, and a worker takes the next one when it has no
// request (a worker is given one at a time, so its reply is posted as soon as its batch is parsed, not after the next
// batch's parse): a new worker starts when every started one is busy and a slot is still unstarted. A worker's error is its
// end: its requests go back to the queue's head.
class WorkerPool implements ParseExecutor {
  readonly lanes: number;
  private readonly spawn: SpawnWorker;
  private readonly spec: BatchSpec | null;
  private readonly steps: StepsRuntime | null;
  private readonly slots: Slot[];
  private readonly busy: boolean[];
  private readonly pending = new Map<number, Pending>();
  // Whether a worker has answered. Workers that open a file together slow each other down (8 of them took 7 s to give a first
  // batch that one gives in 2 s), so the first request has a worker to itself: the queue is given out when it is answered.
  private answered = false;
  private readonly queue: Waiting[] = [];

  constructor(count: number, spawn: SpawnWorker, spec: BatchSpec | null, steps: StepsRuntime | null) {
    this.lanes = count;
    this.spawn = spawn;
    this.spec = spec;
    this.steps = steps;
    this.slots = new Array<Slot>(count).fill(undefined);
    this.busy = new Array<boolean>(count).fill(false);
  }

  run(request: ParseRequest): Promise<ParseReply> {
    return new Promise((resolve) => {
      this.queue.push({ request, resolve });
      this.give();
    });
  }

  close(): void {
    for (const slot of this.slots) slot?.terminate();
    this.slots.fill(null);
    this.pending.clear();
    this.queue.length = 0;
    this.steps?.close();
  }

  // Gives the queue's requests, in order, to the workers that have none, starting a worker for each request no started one
  // can take. With no worker left to start, the rest are parsed in this worker.
  private give(): void {
    while (this.queue.length > 0 && (this.answered || this.pending.size === 0)) {
      const picked = this.free();
      if (picked === null) {
        if (this.slots.some((slot) => slot)) return;
        for (const entry of this.queue.splice(0))
          void parseBatch(entry.request, this.spec, this.steps).then(entry.resolve);
        return;
      }
      const entry = this.queue.shift() as Waiting;
      this.busy[picked.slot] = true;
      this.pending.set(entry.request.batch, { ...entry, slot: picked.slot });
      picked.worker.postMessage(entry.request);
    }
  }

  // A started worker with no request, or a new one. Null when every started worker is busy and none can start.
  private free(): { slot: number; worker: PoolWorker } | null {
    const idle = this.slots.findIndex((worker, slot) => worker && !this.busy[slot]);
    if (idle >= 0) return { slot: idle, worker: this.slots[idle] as PoolWorker };
    while (true) {
      const fresh = this.slots.indexOf(undefined);
      if (fresh < 0) return null;
      const worker = this.start(fresh);
      if (worker !== null) return { slot: fresh, worker };
    }
  }

  private start(slot: number): PoolWorker | null {
    let worker: PoolWorker;
    try {
      worker = this.spawn();
    } catch {
      this.slots[slot] = null;
      return null;
    }
    worker.onmessage = (event) => this.received(slot, event.data);
    worker.onerror = () => this.stopped(slot);
    this.slots[slot] = worker;
    if (this.spec !== null) worker.postMessage({ kind: "rules", spec: this.spec });
    if (this.steps !== null) worker.postMessage({ kind: "setup", binary: this.steps.setup });
    return worker;
  }

  private received(slot: number, reply: ParseReply): void {
    const entry = this.pending.get(reply.batch);
    if (entry === undefined || entry.slot !== slot) return;
    this.pending.delete(reply.batch);
    this.busy[slot] = false;
    this.answered = true;
    entry.resolve(reply);
    this.give();
  }

  // A worker that stops: it is taken out of its slot, and its request goes back to the queue's head (to the others, or inline).
  private stopped(slot: number): void {
    this.slots[slot]?.terminate();
    this.slots[slot] = null;
    this.busy[slot] = false;
    const held = [...this.pending.values()].filter((entry) => entry.slot === slot);
    for (const entry of held) this.pending.delete(entry.request.batch);
    this.queue.unshift(...held.map(({ request, resolve }) => ({ request, resolve })));
    this.give();
  }
}
