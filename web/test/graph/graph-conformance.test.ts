// The graph's conformance suite (docs/design/graph.md, "Rules for the spec"): one set of cases run against every engine,
// with a fake scheduler and fake workers, so a run finishes only when the test says so.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Graph } from "@/core/graph/port";
import { SignalsEngine } from "@/core/graph/signals-engine";
import { asyncNode, input, type Job, type Kept, Needs, node, type Result } from "@/core/graph/spec";
import { ReferenceEngine } from "../support/reference-engine";

interface Rig {
  graph: Graph;
  // Lets queued starts and promise continuations run.
  flush(): Promise<void>;
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const engines: Record<string, () => Rig> = {
  signals: () => ({ graph: new SignalsEngine(), flush: tick }),
  reference: () => {
    const queue: (() => void)[] = [];
    return {
      graph: new ReferenceEngine((task) => queue.push(task)),
      flush: async () => {
        do {
          for (const task of queue.splice(0)) task();
          await tick();
        } while (queue.length > 0);
      },
    };
  },
};

// A fake worker pool: every run of the node waits here until the test resolves or rejects it.
interface FakeRun<K, T> {
  key: K;
  job: Job<T>;
  previous?: Kept;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function fakeWorker<K, T>() {
  const runs: FakeRun<K, T>[] = [];
  const run = (key: K, job: Job<T>, previous?: Kept) =>
    new Promise<T>((resolve, reject) => {
      runs.push({ key, job, previous, resolve, reject });
    });
  return { runs, run };
}

const summary = (r: Result<unknown>) =>
  r.status === "ready"
    ? `ready ${JSON.stringify(r.value)}`
    : r.status === "failed"
      ? "failed"
      : r.growing
        ? `grow ${r.growing.watermark}`
        : "pending";

describe.each(Object.keys(engines))("graph conformance: %s engine", (name) => {
  const rig = () => engines[name]();

  it("runs nothing before a read", async () => {
    const { graph, flush } = rig();
    const worker = fakeWorker<number, number>();
    const n = input("n", 1);
    const slow = asyncNode({ name: "slow", parents: [n] as const, key: ([v]) => v, run: worker.run });
    await flush();
    expect(worker.runs).toHaveLength(0);
    expect(graph.read(slow).status).toBe("pending");
    await flush();
    expect(worker.runs).toHaveLength(1);
  });

  it("aborts the running job when the key changes", async () => {
    const { graph, flush } = rig();
    const worker = fakeWorker<number, number>();
    const n = input("n", 1);
    const slow = asyncNode({ name: "slow", parents: [n] as const, key: ([v]) => v, run: worker.run });
    graph.read(slow);
    await flush();
    expect(worker.runs[0].job.signal.aborted).toBe(false);
    graph.set(n, 2);
    await flush();
    expect(worker.runs[0].job.signal.aborted).toBe(true);
    expect(worker.runs.map((r) => r.key)).toEqual([1, 2]);
    expect(worker.runs[1].job.signal.aborted).toBe(false);
  });

  it("drops a late result after an abort", async () => {
    const { graph, flush } = rig();
    const worker = fakeWorker<number, string>();
    const n = input("n", 1);
    const slow = asyncNode({ name: "slow", parents: [n] as const, key: ([v]) => v, run: worker.run });
    graph.read(slow);
    await flush();
    graph.set(n, 2);
    await flush();
    worker.runs[0].resolve("stale");
    worker.runs[0].job.grow({ watermark: 9, value: "stale-partial" });
    await flush();
    expect(summary(graph.read(slow))).toBe("pending");
    worker.runs[1].resolve("fresh");
    await flush();
    expect(graph.read(slow)).toEqual({ status: "ready", value: "fresh" });
  });

  it("cuts off at an equal sync value and keeps the children valid", async () => {
    const { graph } = rig();
    let childRuns = 0;
    const n = input("n", 1);
    const parity = node({ name: "parity", parents: [n] as const, key: ([v]) => v, run: (v) => v % 2 });
    const label = node({
      name: "label",
      parents: [parity] as const,
      key: ([p]) => p,
      run: (p) => {
        childRuns++;
        return p ? "odd" : "even";
      },
    });
    expect(graph.read(label)).toEqual({ status: "ready", value: "odd" });
    graph.set(n, 3);
    expect(graph.read(label)).toEqual({ status: "ready", value: "odd" });
    expect(childRuns).toBe(1);
    graph.set(n, 4);
    expect(graph.read(label)).toEqual({ status: "ready", value: "even" });
    expect(childRuns).toBe(2);
  });

  it("cuts off when an async parent resolves an equal value", async () => {
    const { graph, flush } = rig();
    const worker = fakeWorker<number, number>();
    const n = input("n", 1);
    const parent = asyncNode({ name: "parent", parents: [n] as const, key: ([v]) => v, run: worker.run });
    let childRuns = 0;
    const child = node({
      name: "child",
      parents: [parent] as const,
      key: ([v]) => v,
      run: (v) => {
        childRuns++;
        return v * 10;
      },
    });
    graph.read(child);
    await flush();
    worker.runs[0].resolve(7);
    await flush();
    expect(graph.read(child)).toEqual({ status: "ready", value: 70 });
    graph.set(n, 2);
    await flush();
    expect(summary(graph.read(child))).toBe("pending");
    worker.runs[1].resolve(7);
    await flush();
    expect(graph.read(child)).toEqual({ status: "ready", value: 70 });
    expect(childRuns).toBe(1);
  });

  it("publishes growth in order and shows each watermark to the children", async () => {
    const { graph, flush } = rig();
    const worker = fakeWorker<null, number[]>();
    const go = input("go", true);
    const frames = asyncNode({ name: "frames", parents: [go] as const, key: () => null, run: worker.run });
    const count = node({
      name: "count",
      parents: [frames] as const,
      key: ([f]) => f,
      run: (f) => f.length,
      partial: true,
    });
    const seen: string[] = [];
    graph.subscribe(count, (r) => {
      const line = summary(r);
      if (seen.at(-1) !== line) seen.push(line);
    });
    await flush();
    const job = worker.runs[0].job;
    job.grow({ watermark: 1, value: [1] });
    await flush();
    job.grow({ watermark: 2, value: [1, 2] });
    await flush();
    job.grow({ watermark: 3, value: [1, 2, 3] });
    await flush();
    worker.runs[0].resolve([1, 2, 3]);
    await flush();
    expect(seen).toEqual(["pending", "grow 1", "grow 2", "grow 3", "ready 3"]);
    expect((graph.read(count) as { value: number }).value).toBe(3);
  });

  it("keeps state and resumes when only an answer changed, else releases it", async () => {
    const { graph, flush } = rig();
    const worker = fakeWorker<{ bytes: string; answers: string }, string>();
    const bytes = input("bytes", "a");
    const answers = input("answers", "none");
    let released = 0;
    const read = asyncNode({
      name: "read",
      parents: [bytes, answers] as const,
      key: ([b, a]) => ({ bytes: b, answers: a }),
      run: (key, job, previous) => {
        job.keep({ state: `paused ${key.bytes}/${key.answers}`, release: () => released++ });
        return worker.run(key, job, previous);
      },
      resume: (previous, next) => previous.bytes === next.bytes,
    });
    graph.read(read);
    await flush();
    expect(worker.runs[0].previous).toBeUndefined();
    graph.set(answers, "types");
    await flush();
    expect(worker.runs[1].previous?.state).toBe("paused a/none");
    expect(released).toBe(0);
    graph.set(bytes, "b");
    await flush();
    expect(worker.runs[2].previous).toBeUndefined();
    expect(released).toBe(1);
  });

  it("aborts in-flight jobs and releases kept state on dispose", async () => {
    const { graph, flush } = rig();
    const worker = fakeWorker<number, number>();
    const n = input("n", 1);
    let released = 0;
    const slow = asyncNode({
      name: "slow",
      parents: [n] as const,
      key: ([v]) => v,
      run: (key, job) => {
        job.keep({ state: key, release: () => released++ });
        return worker.run(key, job);
      },
    });
    const other = asyncNode({ name: "other", parents: [n] as const, key: ([v]) => v, run: worker.run });
    graph.read(slow);
    graph.subscribe(other, () => {});
    await flush();
    expect(worker.runs).toHaveLength(2);
    graph.dispose();
    expect(worker.runs.map((r) => r.job.signal.aborted)).toEqual([true, true]);
    expect(released).toBe(1);
    worker.runs[0].resolve(1);
    await flush();
  });

  it("shows the last ready value as stale while a node or its parent is pending", async () => {
    const { graph, flush } = rig();
    const worker = fakeWorker<number, number>();
    const n = input("n", 1);
    const parent = asyncNode({ name: "parent", parents: [n] as const, key: ([v]) => v, run: worker.run });
    const child = node({ name: "child", parents: [parent] as const, key: ([v]) => v, run: (v) => v * 10 });
    graph.read(child);
    expect(graph.read(parent)).toEqual({ status: "pending" });
    await flush();
    worker.runs[0].resolve(1);
    await flush();
    expect(graph.read(child)).toEqual({ status: "ready", value: 10 });
    graph.set(n, 2);
    await flush();
    expect(graph.read(parent)).toEqual({ status: "pending", stale: 1 });
    expect(graph.read(child)).toEqual({ status: "pending", stale: 10 });
    worker.runs[1].reject(new Error("boom"));
    await flush();
    expect(graph.read(parent).status).toBe("failed");
    expect("stale" in graph.read(parent)).toBe(false);
  });

  it("has no stale value in a rebuilt graph", async () => {
    const first = rig();
    const n = input("n", 1);
    const double = node({ name: "double", parents: [n] as const, key: ([v]) => v, run: (v) => v * 2 });
    first.graph.read(double);
    first.graph.dispose();
    expect(rig().graph.read(double)).toEqual({ status: "ready", value: 2 });
    const worker = fakeWorker<number, number>();
    const slow = asyncNode({ name: "slow", parents: [n] as const, key: ([v]) => v, run: worker.run });
    const second = rig();
    expect(second.graph.read(slow)).toEqual({ status: "pending" });
  });

  it("blocks the children of a failed parent without running them", async () => {
    const { graph, flush } = rig();
    const worker = fakeWorker<number, number>();
    const n = input("n", 1);
    const parent = asyncNode({ name: "parent", parents: [n] as const, key: ([v]) => v, run: worker.run });
    let syncRuns = 0;
    const syncChild = node({
      name: "sync",
      parents: [parent] as const,
      key: ([v]) => v,
      run: (v) => {
        syncRuns++;
        return v;
      },
    });
    const asyncChild = asyncNode({ name: "async", parents: [parent] as const, key: ([v]) => v, run: worker.run });
    graph.read(syncChild);
    graph.read(asyncChild);
    await flush();
    worker.runs[0].reject(new Error("boom"));
    await flush();
    expect(graph.read(parent)).toEqual({ status: "failed", reason: { error: "Error: boom" } });
    expect(summary(graph.read(syncChild))).toBe("pending");
    expect(summary(graph.read(asyncChild))).toBe("pending");
    await flush();
    expect(syncRuns).toBe(0);
    expect(worker.runs).toHaveLength(1);
  });

  it("clears a needs-input failure when its input is set", async () => {
    const { graph, flush } = rig();
    const format = input("format", "");
    let runs = 0;
    const structure = asyncNode({
      name: "structure",
      parents: [format] as const,
      key: ([f]) => f,
      run: async (f) => {
        runs++;
        if (!f) throw new Needs("format");
        return `read as ${f}`;
      },
    });
    graph.read(structure);
    await flush();
    expect(graph.read(structure)).toEqual({ status: "failed", reason: { needs: "format" } });
    graph.set(format, "xyz");
    await flush();
    expect(graph.read(structure)).toEqual({ status: "ready", value: "read as xyz" });
    expect(runs).toBe(2);
  });

  it("starts one run for the sets of a batch", async () => {
    const { graph, flush } = rig();
    const worker = fakeWorker<string, number>();
    const a = input("a", 1);
    const b = input("b", 1);
    const slow = asyncNode({ name: "slow", parents: [a, b] as const, key: ([x, y]) => `${x}${y}`, run: worker.run });
    graph.read(slow);
    await flush();
    graph.batch(() => {
      graph.set(a, 2);
      graph.set(b, 2);
    });
    await flush();
    expect(worker.runs.map((r) => r.key)).toEqual(["11", "22"]);
  });

  it("computes a diamond once per change", () => {
    const { graph } = rig();
    let runs = 0;
    const x = input("x", 1);
    const a = node({ name: "a", parents: [x] as const, key: ([v]) => v, run: (v) => v + 1 });
    const b = node({ name: "b", parents: [x] as const, key: ([v]) => v, run: (v) => v * 2 });
    const d = node({
      name: "d",
      parents: [a, b] as const,
      key: ([p, q]) => [p, q],
      run: ([p, q]) => {
        runs++;
        return p + q;
      },
    });
    expect(graph.read(d)).toEqual({ status: "ready", value: 4 });
    graph.set(x, 1);
    expect(graph.read(d)).toEqual({ status: "ready", value: 4 });
    expect(runs).toBe(1);
    graph.set(x, 5);
    expect(graph.read(d)).toEqual({ status: "ready", value: 16 });
    expect(runs).toBe(2);
  });
});

describe("graph boundary", () => {
  it("lets only signals-engine.ts import @preact/signals-core", () => {
    const dir = new URL("../../src/core/graph/", import.meta.url);
    const importers = readdirSync(dir, { recursive: true, encoding: "utf-8" }).filter(
      (file) => file.endsWith(".ts") && readFileSync(new URL(file, dir), "utf-8").includes("@preact/signals-core"),
    );
    expect(importers).toEqual(["signals-engine.ts"]);
  });

  it("lets no module outside src/core/graph/ import graph/run.ts", () => {
    const src = new URL("../../src/", import.meta.url);
    const importers = readdirSync(src, { recursive: true, encoding: "utf-8" }).filter(
      (file) =>
        file.endsWith(".ts") &&
        !file.startsWith("graph/") &&
        readFileSync(new URL(file, src), "utf-8").includes("graph/run"),
    );
    expect(importers).toEqual([]);
  });
});
