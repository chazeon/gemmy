// The tab runtime's read (web/src/app/tab/tab-runtime.ts, the read graph in app/tab/read-graph.ts), on fake readers: a types question keeps
// its continuation and an answer runs it (the file is not read again); a format answer reads again from the stored answer; closing
// or declining during a question releases the kept read; an answer to a question that was replaced does nothing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ReadResult, type SourceReader, TabRead } from "@/app/tab/read-graph";
import { type Loaded, type NeedsInput, needInput, type Resume } from "@/app/tab/read-input";
import { TabRuntime } from "@/app/tab/tab-runtime";
import { SignalsEngine } from "@/core/graph/signals-engine";
import { type Scene } from "@/core/model/scene";
import { type Answers, type Source } from "@/core/model/session";
import { type TypesPause } from "@/read/structure/head";
import { fetchPageFile } from "@/view/scene/fetch";

const LAMMPS: Source = { kind: "structure", file: new File(["x"], "data.lmp"), sidecars: [] };
const UNNAMED: Source = { kind: "structure", file: new File(["x"], "mystery"), sidecars: [] };
const PAGE: Source = { kind: "page-structure", file: { name: "data.lmp", url: "/data.lmp" }, sidecars: [] };

function scene(name: string): Loaded {
  return { doc: {} as unknown as Scene, name };
}

// A reader that answers each read with the next step (a step may throw a question); the reads it got are recorded in order.
function scripted(...steps: Array<() => Loaded>) {
  const calls: Answers[] = [];
  const reader: SourceReader = async (_source: Source, answers: Answers) => {
    calls.push(answers);
    const step = steps.shift();
    if (step === undefined) throw new Error("the test has no step left");
    return step();
  };
  return { reader, calls };
}

// A types question whose paused read counts its cancels, and whose resume is `resume`.
function typesQuestion(log: { cancelled: number }, resume: Resume): never {
  const paused = {
    cancel: () => {
      log.cancelled += 1;
    },
  } as unknown as TypesPause;
  return needInput({
    need: "types",
    fileName: "data.lmp",
    unresolved: [1],
    suggested: [],
    counts: { 1: 4 },
    framed: false,
    paused,
    resume,
  });
}

const noFormat = () => needInput({ need: "format", fileName: "mystery", guess: null, chosen: null });

function askedOf(result: ReadResult | null): NeedsInput {
  if (result?.status !== "failed" || !("needs" in result.reason)) throw new Error("the read did not ask");
  return result.reason.question as NeedsInput;
}

describe("tab read on fake readers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("a types answer continues the kept read: the reader runs once and the scene shows", async () => {
    const log = { cancelled: 0 };
    const resumed: Answers[] = [];
    const { reader, calls } = scripted(() =>
      typesQuestion(log, async (answers) => {
        resumed.push(answers);
        return scene("data.lmp");
      }),
    );
    const runtime = new TabRuntime(LAMMPS, reader);
    const asked = askedOf(await runtime.open());
    const answered = await runtime.answer(asked, { types: { 1: "Na" } });
    expect(answered?.status).toBe("ready");
    expect(calls).toHaveLength(1);
    expect(resumed).toEqual([{ types: { 1: "Na" } }]);
    expect(log.cancelled).toBe(0);
  });

  it("a page structure's types answer builds the structure with the map, and fetches its files once", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return new Response("1\n");
    });
    const log = { cancelled: 0 };
    const built: string[] = [];
    let reads = 0;
    // The page's loader fetches the files, then reads the structure: the reads of this test are the fetches.
    const reader: SourceReader = async (source) => {
      if (source.kind !== "page-structure") throw new Error("the test reads a page structure");
      await fetchPageFile(source.file);
      reads += 1;
      if (reads > 1) return scene("read again");
      return typesQuestion(log, async (answers) => {
        const name = `built with ${JSON.stringify(answers.types)}`;
        built.push(name);
        return scene(name);
      });
    };
    const runtime = new TabRuntime(PAGE, reader);
    const asked = askedOf(await runtime.open());
    const answered = await runtime.answer(asked, { types: { 1: "Na" } });
    expect(answered?.status).toBe("ready");
    expect(fetched).toEqual(["/data.lmp"]);
    expect(built).toEqual(['built with {"1":"Na"}']);
  });

  it("a format answer reads again from the stored answer, and the kept read is not used", async () => {
    const { reader, calls } = scripted(noFormat, () => scene("mystery"));
    const runtime = new TabRuntime(UNNAMED, reader);
    const asked = askedOf(await runtime.open());
    expect((await runtime.answer(asked, { format: "lammps-data" }))?.status).toBe("ready");
    expect(calls).toEqual([{}, { format: "lammps-data" }]);
  });

  it("closing during a question releases the kept read, and no later answer applies", async () => {
    const log = { cancelled: 0 };
    const { reader, calls } = scripted(() => typesQuestion(log, async () => scene("data.lmp")));
    const runtime = new TabRuntime(LAMMPS, reader);
    const asked = askedOf(await runtime.open());
    runtime.close();
    expect(log.cancelled).toBe(1);
    expect(runtime.answer(asked, { types: { 1: "Na" } })).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("declining releases the kept read, and the next show asks again", async () => {
    const log = { cancelled: 0 };
    const { reader, calls } = scripted(
      () => typesQuestion(log, async () => scene("data.lmp")),
      () => typesQuestion(log, async () => scene("data.lmp")),
    );
    const runtime = new TabRuntime(LAMMPS, reader);
    expect(runtime.decline(askedOf(await runtime.open()))).toBe(true);
    expect(log.cancelled).toBe(1);
    askedOf(await runtime.open());
    expect(calls).toHaveLength(2);
  });

  it("an answer to a question that was replaced does nothing", async () => {
    const log = { cancelled: 0 };
    const { reader, calls } = scripted(
      () => typesQuestion(log, async () => scene("data.lmp")),
      () => scene("data.lmp"),
    );
    const runtime = new TabRuntime(LAMMPS, reader);
    const stale = askedOf(await runtime.open());
    await runtime.restart();
    expect(log.cancelled).toBe(1);
    expect(runtime.answer(stale, { types: { 1: "Na" } })).toBeNull();
    expect(runtime.decline(stale)).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it("stopping a read that is pending settles it, so its caller is not left waiting", async () => {
    const reader: SourceReader = () => new Promise<Loaded>(() => undefined);
    const read = new TabRead(reader, LAMMPS, {});
    const settled = read.settled();
    read.stop();
    expect(await settled).toEqual({ status: "failed", reason: { error: "the read did not finish" } });
  });

  it("settled() of a read that has settled resolves at once and keeps no waiter", async () => {
    const read = new TabRead(async () => scene("data.lmp"), LAMMPS, {});
    await read.settled();
    const waiting = (read as unknown as { waiting: unknown[] }).waiting;
    for (let k = 0; k < 3; k++) expect(await read.settled()).toEqual({ status: "ready", value: scene("data.lmp") });
    expect(waiting).toHaveLength(0);
  });

  it("the callers waiting on a pending read are released by its result, and keep no waiter", async () => {
    let finish: (loaded: Loaded) => void = () => undefined;
    const read = new TabRead(() => new Promise<Loaded>((resolve) => (finish = resolve)), LAMMPS, {});
    const waiting = (read as unknown as { waiting: unknown[] }).waiting;
    const first = read.settled();
    const second = read.settled();
    expect(waiting).toHaveLength(2);
    finish(scene("data.lmp"));
    expect(await first).toEqual({ status: "ready", value: scene("data.lmp") });
    expect(await second).toEqual({ status: "ready", value: scene("data.lmp") });
    expect(waiting).toHaveLength(0);
  });

  it("the callers waiting on one pending read share one engine subscription", async () => {
    let finish: (loaded: Loaded) => void = () => undefined;
    const read = new TabRead(() => new Promise<Loaded>((resolve) => (finish = resolve)), LAMMPS, {});
    const subscribe = vi.spyOn(SignalsEngine.prototype, "subscribe");
    const waiters = Array.from({ length: 5 }, () => read.settled());
    expect(subscribe).toHaveBeenCalledTimes(1);
    finish(scene("data.lmp"));
    for (const waiter of waiters) expect(await waiter).toEqual({ status: "ready", value: scene("data.lmp") });
    subscribe.mockRestore();
  });

  it("a loaded tab is shown again without a read", async () => {
    const { reader, calls } = scripted(() => scene("data.lmp"));
    const runtime = new TabRuntime(LAMMPS, reader);
    expect((await runtime.open())?.status).toBe("ready");
    expect((await runtime.open())?.status).toBe("ready");
    expect(calls).toHaveLength(1);
  });
});
