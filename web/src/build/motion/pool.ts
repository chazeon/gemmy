// Decoders and candidate searches share lanes. Fragment assembly uses disposable lanes.

import { BATCH_BYTES } from "@/build/trajectory/batch-size";
import { type Decoder } from "@/read/structure/read-types";
import {
  type CompileDispatch,
  type CompilePool,
  type CompileReply,
  type CompileSetup,
  compileInline,
  compileProvisional,
  inlineCompilation,
  type LaneWork,
  searchSlice,
} from "./compile-pool";
import { type ParseParts, parseBatch } from "./parse-batch";
import { type Connect, type PoolWorker, type SpawnWorker, spawnParseWorker } from "./parse-lane";
import { type ParseExecutor, type ParseReply, type ParseRequest, type ReadSetup } from "./pool-protocol";
import { workerBudget } from "./worker-budget";
import { tuneWorkerCount } from "./worker-rate";

export function inlineExecutor(): ParseExecutor {
  let parts: ParseParts | null = null;
  return {
    lanes: 0,
    start: (setup, decoder) => {
      parts = { decoder, context: setup.context };
    },
    run: (request) => parseBatch(request, parts as ParseParts),
    close: () => undefined,
  };
}

// A single worker lane runs both stages inline in the motion coordinator.
export function readExecutor(
  cores: number,
  bytes: number,
  { connect, spawn = spawnParseWorker }: { connect?: Connect; spawn?: SpawnWorker } = {},
): ParseExecutor & { compilation: CompilePool } {
  const budget = workerBudget(cores, Math.max(1, Math.ceil(bytes / BATCH_BYTES)));
  const { parse, assembly, search, drain, replacement, focus: focusLanes } = budget;
  if (typeof Worker === "undefined" || parse < 1) return { ...inlineExecutor(), compilation: inlineCompilation() };
  const pool = workerPool(parse, spawn, {
    count: assembly,
    spawn: () => spawnParseWorker(connect),
  });
  let drainRate: ((frames: number) => void) | undefined;
  const produced = (frames: number) => drainRate?.(frames);
  let focus: AbortSignal | undefined;
  let previews = 0;
  return {
    lanes: parse,
    start: (setup, decoder) => pool.start(setup, decoder),
    run: (request) => pool.run(request),
    produced: pool.rateFor(parse, budget.parseLimit),
    close() {
      drainRate = pool.rateFor(drain, budget.drainLimit, 500);
      pool.finishParsing(drain);
    },
    drained() {
      drainRate = undefined;
      pool.resize(search);
      pool.assembly.resize(Math.max(assembly, replacement));
    },
    compilation: {
      ...pool.compilation,
      provisional(setup, slice, dispatch) {
        previews++;
        return pool.compilation.provisional!(setup, slice, dispatch).finally(() => previews--);
      },
      replacementLanes: replacement,
      focusLanes,
      drainAhead: budget.drainLimit > search ? 2 : undefined,
      run(setup, input, dispatch) {
        if (!input.focused) return pool.compilation.run(setup, input, { ...dispatch, produced });
        focus = dispatch.signal;
        pool.resize(focusLanes + Number(previews > 0));
        const release = () => {
          if (focus !== dispatch.signal) return;
          focus = undefined;
          pool.resize(search);
        };
        return pool.compilation
          .run(setup, input, {
            ...dispatch,
            firstInstalled() {
              release();
              dispatch.firstInstalled?.();
            },
          })
          .finally(release);
      },
    },
  };
}

export function workerPool(count: number, spawn: SpawnWorker, assembly = { count, spawn }) {
  const compile = new WorkerPool(assembly.count, { spawn: assembly.spawn, lifetime: "job" }, undefined);
  return new WorkerPool(count, { spawn, lifetime: "pool" }, compile);
}

interface Pending {
  request: ParseRequest;
  resolve: (reply: ParseReply) => void;
  slot: number;
}

type Waiting = Omit<Pending, "slot">;

// An unstarted slot is undefined. Failed slots are null.
type Slot = PoolWorker | null | undefined;

type CompileJob = { run: (worker?: PoolWorker) => Promise<void>; first?: () => boolean };

// Search lanes can keep their setup. Assembly lanes release the fragment heap after every job.
class WorkerPool<Assembly extends WorkerPool<undefined> | undefined = undefined> implements ParseExecutor {
  readonly lanes: number;
  private setup: ReadSetup | null = null;
  private parts: ParseParts | null = null;
  private readonly slots: Slot[];
  private readonly busy: boolean[];
  private capacity: number;
  private readonly pending = new Map<number, Pending>();
  // The first parse has a worker to itself before other workers contend for the file.
  private answered = false;
  private compiling = 0;
  private readonly queue: Waiting[] = [];
  private readonly compiles: CompileJob[] = [];
  readonly compilation: CompilePool;

  constructor(
    count: number,
    private readonly options: { spawn: SpawnWorker; lifetime: "job" | "pool" },
    readonly assembly: Assembly,
  ) {
    this.capacity = this.lanes = count;
    this.compilation = {
      lanes: assembly?.lanes ?? count,
      provisional: async (setup, slice, dispatch) => {
        const reply = await this.compute(setup, { slice, provisional: true }, { ...dispatch, first: () => true });
        return "range" in reply ? reply.range : undefined;
      },
      search: async (setup, slice, dispatch) => {
        const reply = await this.compute(setup, { slice }, dispatch);
        return (reply as Extract<CompileReply, { rows: unknown }>).rows;
      },
      run:
        assembly?.compilation.run ??
        (async (setup, input, dispatch) => {
          const reply = await this.compute(setup, { input }, dispatch);
          return "range" in reply ? reply.range : null;
        }),
    };
    this.slots = Array<Slot>(count).fill(undefined);
    this.busy = new Array<boolean>(count).fill(false);
  }

  start(setup: ReadSetup, decoder: Pick<Decoder, "decode">): void {
    this.setup = setup;
    this.parts = { decoder, context: setup.context };
  }

  run(request: ParseRequest): Promise<ParseReply> {
    return new Promise((resolve) => {
      this.queue.push({ request, resolve });
      this.dispatchQueued();
    });
  }

  finishParsing(capacity: number): void {
    this.setup = null;
    this.resize(capacity, true);
  }

  rateFor(initial: number, limit: number, windowMs?: number): (frames: number) => void {
    const tune = tuneWorkerCount({ initial, limit, windowMs }, (lanes) => this.resize(lanes));
    return (frames) => tune(frames, performance.now());
  }

  resize(capacity: number, releaseParsers = false): void {
    while (this.slots.length < capacity) {
      this.slots.push(undefined);
      this.busy.push(false);
    }
    this.capacity = capacity;
    this.slots.forEach((worker, slot) => {
      if (!worker || this.busy[slot] || (!releaseParsers && slot < capacity)) return;
      worker.terminate();
      this.slots[slot] = undefined;
    });
    this.dispatchQueued();
  }

  // Ends the pool: its workers stop, and every request in flight or queued is refused (a run never rejects), so whoever
  // awaits one goes on to the read's stop.
  close(): void {
    for (const slot of this.slots) slot?.terminate();
    this.slots.fill(null);
    const refuse = ({ request, resolve }: Waiting) =>
      resolve({
        kind: "refused",
        batch: request.batch,
        message: "the parse pool was closed",
      });
    for (const entry of this.pending.values()) refuse(entry);
    for (const entry of this.queue.splice(0)) refuse(entry);
    this.pending.clear();
    this.dispatchQueued();
  }

  private dispatchQueued(): void {
    while ((this.queue.length > 0 || this.compiles.length > 0) && (this.answered || this.pending.size === 0)) {
      const picked = this.workerForNextJob();
      if (picked === null) {
        if (this.slots.some((slot) => slot)) return;
        for (const entry of this.queue.splice(0))
          void parseBatch(entry.request, this.parts as ParseParts).then(entry.resolve);
        for (const job of this.compiles.splice(0)) void job.run();
        return;
      }
      const first = this.compiles.findIndex((job) => job.first?.());
      if (first >= 0 || this.canRunQueuedCompile()) {
        const [job] = this.compiles.splice(Math.max(first, 0), 1);
        this.busy[picked.slot] = true;
        this.compiling++;
        void job.run(picked.worker).finally(() => {
          this.busy[picked.slot] = false;
          this.compiling--;
          if (
            (this.options.lifetime === "job" || picked.slot >= this.capacity) &&
            this.slots[picked.slot] === picked.worker
          ) {
            picked.worker.terminate();
            this.slots[picked.slot] = undefined;
          }
          this.dispatchQueued();
        });
        continue;
      }
      const entry = this.queue.shift() as Waiting;
      this.busy[picked.slot] = true;
      this.pending.set(entry.request.batch, { ...entry, slot: picked.slot });
      picked.worker.postMessage(entry.request);
    }
  }

  // Run a compile beside live parsing when there is no other compile on this pool.
  private canRunQueuedCompile(): boolean {
    return this.compiles.length > 0 && (this.queue.length === 0 || (this.setup !== null && this.compiling === 0));
  }

  private compute(setup: CompileSetup, request: LaneWork, dispatch: CompileDispatch): Promise<CompileReply> {
    return new Promise((resolve, reject) => {
      const run: CompileJob["run"] = async (worker) => {
        try {
          dispatch.signal.throwIfAborted();
          if (worker !== undefined) resolve(await worker.compile!(setup, request, dispatch));
          else if ("slice" in request) {
            if (request.provisional) resolve({ range: await compileProvisional(setup, request.slice) });
            else resolve({ rows: await searchSlice(setup, request.slice) });
          } else resolve({ range: await compileInline({ ...request, setup }) });
        } catch (error) {
          reject(error);
        }
      };
      if (dispatch.extraLane) {
        void this.runExtraAssembly(run);
        return;
      }
      if ("slice" in request) this.compiles.push({ run, first: dispatch.first });
      else this.compiles.unshift({ run });
      this.dispatchQueued();
    });
  }

  // The only assembly worker can be parked on cold input until EOF. A seek owns a disposable lane.
  private async runExtraAssembly(run: CompileJob["run"]): Promise<void> {
    let worker: PoolWorker;
    try {
      worker = this.options.spawn();
    } catch {
      return run();
    }
    try {
      await run(worker);
    } finally {
      worker.terminate();
    }
  }

  private workerForNextJob(): { slot: number; worker: PoolWorker } | null {
    const idle = this.slots.findIndex((worker, slot) => slot < this.capacity && worker && !this.busy[slot]);
    if (idle >= 0) return { slot: idle, worker: this.slots[idle] as PoolWorker };
    while (true) {
      const fresh = this.slots.indexOf(undefined);
      if (fresh < 0 || fresh >= this.capacity) return null;
      const worker = this.spawnWorker(fresh);
      if (worker !== null) return { slot: fresh, worker };
    }
  }

  private spawnWorker(slot: number): PoolWorker | null {
    let worker: PoolWorker;
    try {
      worker = this.options.spawn();
    } catch {
      this.slots[slot] = null;
      return null;
    }
    worker.onmessage = (event) => this.received(slot, event.data);
    worker.onerror = () => this.stopped(slot);
    this.slots[slot] = worker;
    if (this.setup !== null) worker.postMessage({ kind: "start", ...this.setup });
    return worker;
  }

  private received(slot: number, reply: ParseReply): void {
    const entry = this.pending.get(reply.batch);
    if (entry === undefined || entry.slot !== slot) return;
    this.pending.delete(reply.batch);
    this.busy[slot] = false;
    this.answered = true;
    if (slot >= this.capacity) {
      this.slots[slot]?.terminate();
      this.slots[slot] = undefined;
    }
    entry.resolve(reply);
    this.dispatchQueued();
  }

  // A worker that stops: it is taken out of its slot, and its request goes back to the queue's head (to the others, or inline).
  private stopped(slot: number): void {
    this.slots[slot]?.terminate();
    this.slots[slot] = null;
    this.busy[slot] = false;
    const held = [...this.pending.values()].filter((entry) => entry.slot === slot);
    for (const entry of held) this.pending.delete(entry.request.batch);
    this.queue.unshift(...held.map(({ request, resolve }) => ({ request, resolve })));
    this.dispatchQueued();
  }
}
