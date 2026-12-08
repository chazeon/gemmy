// The parse pool's test harness: a trajectory read through the pool with fake (in-process) workers, and the messages it gives.
// Used by pool.test.ts and xdatcar.test.ts. Time is the caller's: a fake worker's turn is a setTimeout, so the caller runs it
// under fake timers (support/fake-time.ts).

import { type ParseParts, parseBatch as refParseBatch } from "../../src/build/motion/parse-batch";
import { type PoolWorker } from "../../src/build/motion/parse-lane";
import { inlineExecutor, workerPool } from "../../src/build/motion/pool";
import {
  type ParseExecutor,
  type ParseReply,
  type ParseRequest,
  type ParseStart,
} from "../../src/build/motion/pool-protocol";
import { createDecoder } from "../../src/read/structure/decode";
import { type ReadStructureOptions } from "../../src/read/structure/read-prep";
import { readPipeline } from "./read-pipeline";
import { type ReadMessage } from "./read-sink";

// The messages of a read, in order: the kinds, the frames in their consumers' form (Float64, the cell and the fractions), the
// atom count, the note of a cut-short last frame, and the index. A read error is thrown with its message.
export interface PostedRead {
  kinds: string[];
  frames: { lattice: unknown; fractional: number[]; timestep: number | null }[];
  atomCount: number | null;
  note: string | null;
  index: number | null;
}

// Test-only (the read): the messages of a read, the frames as the consumers read them. `scrambled` answers the parses out of
// order (later batches first) through an inline executor.
export async function postedReadOf(
  text: string,
  options: ReadStructureOptions,
  batchBytes: number,
  kind: "inline" | "scrambled",
): Promise<PostedRead> {
  const inline = inlineExecutor();
  const executor: ParseExecutor =
    kind === "scrambled"
      ? {
          lanes: 3,
          start: inline.start,
          run: (request) =>
            new Promise<void>((resolve) => setTimeout(resolve, (request.batch * 7) % 5)).then(() =>
              inline.run(request),
            ),
          close: () => undefined,
        }
      : inline;
  const messages: ReadMessage[] = [];
  await readPipeline(text, options, executor, batchBytes, messages);
  return summarize(messages);
}

// The read's messages as the tests check them. A failed read is thrown with its message.
function summarize(messages: ReadMessage[]): PostedRead {
  const out: PostedRead = { kinds: [], frames: [], atomCount: null, note: null, index: null };
  let failure: string | null = null;
  for (const message of messages) {
    out.kinds.push(message.kind);
    if (message.kind === "frames") {
      if (out.atomCount === null && message.frames.length > 0) out.atomCount = message.frames[0].fractional.length / 3;
      for (const frame of message.frames) {
        out.frames.push({ lattice: frame.lattice, fractional: Array.from(frame.fractional), timestep: frame.timestep });
      }
    } else if (message.kind === "done") {
      out.note = message.note;
    } else if (message.kind === "index") {
      out.index = message.frames;
    } else if (message.kind === "error") {
      failure = message.message;
    }
  }
  if (failure !== null) throw new Error(failure);
  return out;
}

// Test-only (the read): a pooled read's frames, its atom count and its note; a read error is thrown with its message.
// `scrambled` answers the parses out of order (later batches first), so the coordinator's ordering is what is tested.
export async function poolReadOfText(
  text: string,
  options: ReadStructureOptions,
  batchBytes: number,
  scrambled: boolean,
) {
  const read = await postedReadOf(text, options, batchBytes, scrambled ? "scrambled" : "inline");
  return { atomCount: read.atomCount, frames: read.frames, note: read.note };
}

// Test-only (the parse pool): a fake parse worker that parses in this context after a turn. The first worker stops (an error,
// its request unanswered) when it has been given `failAfter` requests (0: never), so its held requests must go again.
interface FakeWorkerLog {
  spawned: number;
  given: number[];
}

interface FakeWorkerBehavior {
  failAfter: number;
  delay?: (batch: number) => number;
  complete?: (reply: ParseReply) => void;
}

class FakeParseWorker implements PoolWorker {
  onmessage: ((event: MessageEvent<ParseReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  // The worker's decoder with the read's context, made when its start arrives.
  private parts: Promise<ParseParts> | null = null;
  private readonly index: number;
  private readonly log: FakeWorkerLog;
  private readonly behavior: FakeWorkerBehavior;

  constructor(index: number, log: FakeWorkerLog, behavior: FakeWorkerBehavior) {
    this.index = index;
    this.log = log;
    this.behavior = behavior;
    log.given.push(0);
  }

  postMessage(message: ParseRequest | ParseStart): void {
    if (message.kind === "start") {
      const { context } = message;
      this.parts = createDecoder(message.decode).then((decoder) => ({ decoder, context }));
      return;
    }
    this.log.given[this.index] += 1;
    const { failAfter, delay, complete } = this.behavior;
    if (this.index === 0 && failAfter > 0 && this.log.given[0] === failAfter) {
      setTimeout(() => this.onerror?.({} as ErrorEvent), 0);
      return;
    }
    void (this.parts as Promise<ParseParts>)
      .then((parts) => refParseBatch(message, parts))
      .then((reply) => {
        const answer = () => {
          complete?.(reply);
          this.onmessage?.({ data: reply } as MessageEvent<ParseReply>);
        };
        if (delay === undefined) answer();
        else setTimeout(answer, delay(reply.batch));
      });
  }

  terminate(): void {
    this.onmessage = null;
  }
}

export function fakeParsePool(lanes: number, behavior: FakeWorkerBehavior) {
  const log: FakeWorkerLog = { spawned: 0, given: [] };
  const executor = workerPool(lanes, () => new FakeParseWorker(log.spawned++, log, behavior));
  return { executor, log };
}

// Test-only (the parse pool): a read through the pool's real WorkerPool with fake workers. The result is the read's frames,
// structure and note, plus how many workers started and how many requests each one was given.
export async function poolReadWithWorkers(
  text: string,
  options: ReadStructureOptions,
  batchBytes: number,
  lanes: number,
  failAfter: number,
) {
  const { executor, log } = fakeParsePool(lanes, { failAfter });
  const read = await postedReadWith(text, options, batchBytes, executor);
  return { atomCount: read.atomCount, frames: read.frames, note: read.note, spawned: log.spawned, given: log.given };
}

// Test-only (the parse pool): a fake parse worker that answers only when the test says so, and notes each request it is given.
class HeldParseWorker implements PoolWorker {
  onmessage: ((event: MessageEvent<ParseReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  private readonly index: number;
  private readonly given: { worker: number; batch: number }[];

  constructor(index: number, given: { worker: number; batch: number }[]) {
    this.index = index;
    this.given = given;
  }

  postMessage(message: ParseRequest | ParseStart): void {
    if (message.kind === "parse") this.given.push({ worker: this.index, batch: message.batch });
  }

  answer(batch: number): void {
    this.onmessage?.({
      data: { kind: "parsed", batch, decoded: { runs: [], failure: null } },
    } as unknown as MessageEvent<ParseReply>);
  }

  terminate(): void {
    this.onmessage = null;
  }
}

// Test-only (the parse pool): five requests, in file order, to a pool of three workers that answer when told. `steps` are
// batch numbers whose worker answers next; the result is, after each step, the requests given so far as (worker, batch)
// and the batches whose replies the pool has resolved, in the order they resolved.
export async function poolWhileWorkersAnswer(count: number, requests: number, steps: number[]) {
  const given: { worker: number; batch: number }[] = [];
  const workers: HeldParseWorker[] = [];
  const executor = workerPool(count, () => workers[workers.push(new HeldParseWorker(workers.length, given)) - 1]);
  executor.start({ decode: {}, context: {} } as never, {} as never);
  const resolved: number[] = [];
  for (let batch = 0; batch < requests; batch++) {
    void executor.run({ kind: "parse", batch } as ParseRequest).then((reply) => resolved.push(reply.batch));
  }
  const snapshots = [{ given: given.map((g) => ({ ...g })), resolved: [...resolved], started: workers.length }];
  for (const batch of steps) {
    workers[given.find((g) => g.batch === batch)?.worker ?? -1].answer(batch);
    await Promise.resolve();
    snapshots.push({ given: given.map((g) => ({ ...g })), resolved: [...resolved], started: workers.length });
  }
  return snapshots;
}

// The posted read with a given executor (the read's own messages, as postedReadOf gives them).
async function postedReadWith(
  text: string,
  options: ReadStructureOptions,
  batchBytes: number,
  executor: ParseExecutor,
): Promise<PostedRead> {
  const messages: ReadMessage[] = [];
  await readPipeline(text, options, executor, batchBytes, messages);
  return summarize(messages);
}
