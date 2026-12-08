// Step 3c, the runtime claims of the Gemini review checked against release-2 (docs/plans/release-2.md, "Step 3c:
// verified"): the parse pool, with fake workers (web/test/support/verify-runtime.ts).
//
// Each claim states what the code should do. A claim that is still broken is `it.fails`: it passes while the claim fails,
// and it fails the day it starts to pass, so its step removes the marker (the strict xfail of the pytest file). Claim 9
// (frame 1 read 3 to 4 times) has no seam to count reads at, so it is traced by code in the plan's table.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type PoolWorker } from "@/build/motion/parse-lane";
import { workerPool } from "@/build/motion/pool";
import { type ParseReply, type ParseRequest } from "@/build/motion/pool-protocol";
import { poolGivesGzipBatchForTest } from "../support/verify-runtime";

// A parse worker that never answers: a batch is in it when the pool is closed.
class SilentWorker implements PoolWorker {
  onmessage: ((event: MessageEvent<ParseReply>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  postMessage(): void {}
  terminate(): void {}
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("step 3c runtime", () => {
  it("closing the pool settles the requests in flight", async () => {
    // Two requests to a pool of two silent workers, then the pool is closed before any answers (a Stop in the middle of a
    // batch). The requests must settle: "hung" when a request's promise is still not settled 100 ms later, on the fake clock.
    const executor = workerPool(2, () => new SilentWorker());
    const job = { firstFrame: 1, refs: [], frames: { bytes: new Uint8Array(0), from: 0 }, header: null };
    const replies = [0, 1].map((batch) => executor.run({ kind: "parse", batch, job } as unknown as ParseRequest));
    executor.close();
    const settled = Promise.allSettled(replies).then(() => "settled" as const);
    const timeout = new Promise<"hung">((resolve) => setTimeout(() => resolve("hung"), 100));
    const outcome = Promise.race([settled, timeout]);
    await vi.advanceTimersByTimeAsync(100);
    expect(await outcome).toBe("settled");
  });

  // 3c-10: the pool posts a parse request with no transfer list, so a gzip batch's bytes (a copy the read made for this batch
  // alone) are structured-cloned to the worker instead of moved.
  it.fails("a gzip batch's bytes are transferred to the parse worker", () => {
    const [posted] = poolGivesGzipBatchForTest();
    expect(posted.transferred).toBe(true);
  });
});
