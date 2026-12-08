import { describe, expect, it, vi } from "vitest";
import { type SceneConfig } from "@/build/config/config";
import { type RunPost, type RunSetup } from "@/build/motion/run-protocol";
import { RunRead } from "@/build/motion/run-read";
import { memoryReplay } from "../support/memory-replay";
import { frameInstallGate } from "../support/read-hold";
import { driftConfig, driftSource } from "../support/run-drift";
import { bruteSearch } from "../support/run-frames";

const TUNING = { hysteresis: 0.2, debounce: 2 };
const SETUP: RunSetup = {
  config: driftConfig(),
  labels: {},
  vectors: undefined,
  tuning: TUNING,
  configRevision: 1,
  styleRevision: 1,
};
const FRAMES = [0, 1, 2, 3];

// The real glue and the replies it posted.
function harness() {
  const source = driftSource(FRAMES);
  const replies: Parameters<RunPost>[0][] = [];
  const read = new RunRead({
    read: 4,
    setup: SETUP,
    installGate: frameInstallGate(),
    search: bruteSearch(),
    post: (reply) => void replies.push(reply),
  });
  const open = () =>
    read.sink.opened(source.frames[0], source.structure, memoryReplay(source.frames, source.structure));
  const feed = (from: number, to: number) =>
    read.sink.frames({ frames: source.frames.slice(from, to), progress: to / FRAMES.length, consumed: to });
  const edit = (config: SceneConfig, revision: number) =>
    read.receive({
      kind: "run-edit",
      config,
      labels: {},
      vectors: undefined,
      tuning: TUNING,

      base: 1,
      configRevision: revision,
      styleRevision: revision,
    });
  return { read, replies, open, feed, edit };
}

describe("a run's read in the worker", () => {
  it("posts decoded batches as they arrive, before the fragment settles", () => {
    const { replies, open, feed } = harness();
    open();
    feed(1, 2);
    feed(2, 4);
    expect(replies.map((reply) => reply.kind)).toEqual([
      "run-opened",
      "run-frames-decoded",
      "run-frames-decoded",
      "run-frames-decoded",
    ]);
  });

  it("compiles the first publication under the revisions an edit before the open gave", () => {
    const { replies, open, edit } = harness();
    edit(driftConfig({ elements: { Fe: { color: [0.9, 0.1, 0.1] } } }), 2);
    open();
    const [opened] = replies;
    expect(opened).toMatchObject({
      kind: "run-opened",
      tags: { read: 4, configRevision: 2, styleRevision: 2, frames: 1 },
    });
  });

  it("compiles the edited read under its new revision", async () => {
    const { replies, open, edit, read } = harness();
    open();
    edit(driftConfig({ bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.95 }] }), 2);
    await read.sink.ended(null);
    expect(replies.at(-2)).toMatchObject({ kind: "run-range", tags: { configRevision: 2, frames: 1 } });
  });

  it("settles when the read ends, and carries an error that ended it", async () => {
    const { replies, open, feed, read } = harness();
    open();
    feed(1, 4);
    await read.sink.ended("the file is cut");
    expect(replies.map((reply) => reply.kind).slice(-1)).toEqual(["run-settled"]);
    const settled = replies[replies.length - 1];
    expect(settled).toMatchObject({ kind: "run-settled", error: "the file is cut", tags: { frames: 4 } });
  });

  it("lets the read wait for the frames the page has installed", async () => {
    const { read, open } = harness();
    open();
    let waited = false;
    void read.sink.installed(1).then(() => {
      waited = true;
    });
    await Promise.resolve();
    expect(waited).toBe(false);
    read.receive({ kind: "run-installed", read: 4, frames: 1 });
    await Promise.resolve();
    expect(waited).toBe(true);
  });
});

it("replies for the latest window center and the installed run", async () => {
  const { read, replies, open, edit } = harness();
  open();
  await read.sink.ended(null);
  read.receive({ kind: "window-request", run: 1, center: 0 });
  read.receive({ kind: "window-request", run: 1, center: 2 });
  await vi.waitFor(() =>
    expect(replies.at(-1)).toMatchObject({ kind: "window-reply", run: 1, center: 2, first: 0, last: 1 }),
  );
  edit(driftConfig({ elements: { Fe: { color: [0.9, 0.1, 0.1] } } }), 2);
  read.receive({ kind: "window-request", run: 1, center: 0 });
  await vi.waitFor(() => expect(replies.at(-1)).toMatchObject({ kind: "run-edited", tags: { configRevision: 2 } }));
  read.receive({ kind: "window-request", run: 2, center: 0 });
  await vi.waitFor(() => expect(replies.at(-1)).toMatchObject({ kind: "window-reply", run: 2, center: 0 }));
});
