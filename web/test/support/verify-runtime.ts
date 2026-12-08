// Step 3c (docs/plans/release-2.md, "Step 3c: verified"): the probes of the runtime claims. Test-only; the pool's probes are
// run by the Vitest file that names them (web/test/motion/runtime-3c.test.ts).

import { type PoolWorker } from "../../src/build/motion/parse-lane";
import { workerPool } from "../../src/build/motion/pool";
import { type ParseReply, type ParseRequest, type ParseStart } from "../../src/build/motion/pool-protocol";

// A parse worker that never answers: a batch is in it when the pool is closed.
class SilentWorker implements PoolWorker {
  onmessage: ((event: MessageEvent<ParseReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage(): void {}
  terminate(): void {}
}

// 3c-7: two requests to a pool of two silent workers, then the pool is closed before any answers (a Stop in the middle of a
// batch). "hung" when a request's promise is still not settled 100 ms later.
export async function poolCloseSettlesForTest(): Promise<"settled" | "hung"> {
  const executor = workerPool(2, () => new SilentWorker());
  const job = { firstFrame: 1, refs: [], frames: { bytes: new Uint8Array(0), from: 0 }, header: null };
  const replies = [0, 1].map((batch) => executor.run({ kind: "parse", batch, job } as unknown as ParseRequest));
  executor.close();
  const settled = Promise.allSettled(replies).then(() => "settled" as const);
  const timeout = new Promise<"hung">((resolve) => setTimeout(() => resolve("hung"), 100));
  return Promise.race([settled, timeout]);
}

// 3c-10: a gzip file's batch (its bytes are a copy the read made) given to a worker: how many arguments the pool's postMessage
// got, and whether the batch's bytes buffer is in the transfer list.
export function poolGivesGzipBatchForTest() {
  const bytes = new Uint8Array(1024);
  const seen: { args: number; transferred: boolean }[] = [];
  const worker = {
    onmessage: null,
    onerror: null,
    postMessage(...args: unknown[]) {
      const [message, transfer] = args as [ParseRequest | ParseStart, Transferable[] | undefined];
      if (message.kind === "parse") {
        seen.push({ args: args.length, transferred: transfer?.includes(bytes.buffer) === true });
      }
    },
    terminate() {},
  } as PoolWorker;
  const executor = workerPool(1, () => worker);
  const request = {
    kind: "parse",
    batch: 0,
    job: { firstFrame: 1, refs: [], frames: { bytes, from: 0 }, header: null },
  } as unknown as ParseRequest;
  void executor.run(request);
  executor.close();
  return seen;
}
