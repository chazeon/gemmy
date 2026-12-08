// A trajectory's read on the page (app/tab/trajectory-load.ts) over the tab's graph, with a real run driver in the motion worker's
// place: what the page sends back for each edit (a paint edit restyles, a topology edit recompiles, a change of what the read
// depends on opens a new read), what it installs, and what it tells the worker. The worker's transport is faked (the opens and
// the handle's edits are recorded); its replies are the driver's.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startTrajectory } from "@/app/tab/trajectory-load";
import { setShown, shownSession, stopTrajectory, type TrajectoryOwner } from "@/app/tab/trajectory-session";
import { type SceneConfig } from "@/build/config/config";
import { setDetectionTolerance } from "@/build/config/config-edit-detection";
import { MapFileSource } from "@/build/config/files";
import { type TabGraph, trajectoryNodes } from "@/build/derived/nodes";
import { compileStructureFrame } from "@/build/engine/assemble-frame";
import { RunDriver } from "@/build/motion/run-driver";
import { type RunEdit } from "@/build/motion/run-protocol";
import { SignalsEngine } from "@/core/graph/signals-engine";
import { initStructureReader } from "@/read/structure/fastatoms";
import { neighborSource } from "@/read/structure/neighbors";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { note } from "@/view/page/message";
import { playback } from "@/view/playback/model";
import { type TrajectoryHandlers, type TrajectoryOpening } from "@/view/scene/motion-client";
import { memoryReplay } from "../support/memory-replay";
import { driftConfig, driftSource, farRuleSearch, farSource } from "../support/run-drift";

const faked = vi.hoisted(() => ({
  opened: [] as { opening: TrajectoryOpening; handlers: TrajectoryHandlers }[],
  edits: [] as Omit<RunEdit, "kind">[],
  installed: [] as [number, number][],
  canceled: [] as number[],
}));

vi.mock("@/view/page/message", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/view/page/message")>();
  return { ...real, note: vi.fn() };
});

vi.mock("@/view/scene/motion-client", () => ({
  openTrajectory: (opening: TrajectoryOpening, handlers: TrajectoryHandlers) => {
    faked.opened.push({ opening, handlers });
    const index = faked.opened.length - 1;
    return {
      edit: (edit: Omit<RunEdit, "kind">) => void faked.edits.push(edit),
      installed: (read: number, frames: number) => void faked.installed.push([read, frames]),
      window: () => undefined,
      prioritize: () => undefined,
      cancel: () => void faked.canceled.push(index),
    };
  },
}));

const FRAMES = [0, 1, 2, 3];
const IDS = { bonds: ["bond-1"], polyhedra: [], clusters: [] };

// A tab's graph for the drifting structure and a config, and the owner that holds the session.
function ownerOf(config: SceneConfig) {
  const source = driftSource(FRAMES, config);
  const graph: TabGraph = {
    engine: new SignalsEngine(),
    nodes: trajectoryNodes(
      {
        compileStructure: ({ structure, source, config, warnings }) =>
          compileStructureFrame(structure, source, config, { labels: {}, vectors: undefined }, warnings),
        neighborSource,
        runFiles: () => ({ labels: {}, vectors: undefined }),
      },
      { structure: source.structure, files: new MapFileSource({}), trajectory: true },
    ),
  };
  graph.nodes.setConfig(graph.engine, config, IDS);
  const owner: TrajectoryOwner = { trajectory: null, graph };
  return { owner, graph, source };
}

// The page shows the owner's trajectory and starts its read; the driver answers the opened read as the worker would.
function story(config = driftConfig()) {
  const { owner, graph } = ownerOf(config);
  const shown: RunPublication[] = [];
  const framings: unknown[] = [];
  setShown(owner);
  startTrajectory(
    owner,
    { file: { name: "traj.xyz", size: 1000 } as File, options: { fileName: "traj.xyz" } },
    {
      afterDraw: () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
      showPublication: (publication, framing) => {
        shown.push(publication);
        framings.push(framing);
      },
    },
  );
  const drivers: RunDriver[] = [];
  // Opens the driver of the read at `index`: its replies go to that read's handlers, its edits come from the handle.
  const answer = (index: number, frames = FRAMES, run = driftSource(frames, config)) => {
    const { opening, handlers } = faked.opened[index];
    const driver = new RunDriver({
      read: opening.read,
      search: run.search,
      post: (reply) => handlers.onRun(reply),
    });
    drivers[index] = driver;
    driver.open({
      kind: "run-open",
      setup: opening.setup,
      structure: run.structure,
      first: run.frames[0],
      replay: memoryReplay(run.frames, run.structure),
    });
    driver.frames(run.frames.slice(1), { progress: 1, consumed: 1000 });
  };
  const edit = (next: SceneConfig, index = faked.opened.length - 1) => {
    graph.nodes.setConfig(graph.engine, next, IDS);
    const sent = faked.edits.at(-1);
    if (sent !== undefined) void drivers[index]?.edit({ kind: "run-edit", ...sent });
  };
  return { owner, graph, shown, framings, answer, edit, drivers };
}

beforeAll(() => initStructureReader());

beforeEach(() =>
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 0),
  ),
);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(note).mockClear();
  stopTrajectory(shownSession()?.runtime ?? null);
  setShown(null);
  faked.opened.length = 0;
  faked.edits.length = 0;
  faked.installed.length = 0;
  faked.canceled.length = 0;
});

describe("a trajectory's read on the page", () => {
  it("opens one read with the config, installs the run's publications and tells the worker what it installed", () => {
    const { answer, shown } = story();
    expect(faked.opened).toHaveLength(1);
    expect(faked.opened[0].opening.setup.config).toMatchObject({ bonds: [{ a: "H", b: "H" }] });
    answer(0);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.at(-1)).toMatchObject({ read: 1, frames: 1 });
    expect(faked.installed.at(-1)).toEqual([1, 4]);
    expect(playback.frames.loaded.peek()).toBe(4);
  });

  it("tells the far-atom notes of the run once, when it settles (R34.4, R43.7)", async () => {
    const { answer, drivers } = story();
    answer(0, FRAMES, farSource(5, farRuleSearch()));
    expect(note).not.toHaveBeenCalled();
    await drivers[0].end(null);
    await vi.waitFor(() => expect(note).toHaveBeenCalledTimes(1));
    expect(vi.mocked(note).mock.calls[0][0].detail).toContain("Atom 0 is far outside the cell from frame 3.");
  });

  it("keeps accepted frames loaded and playable when the read fails after a batch (R25.2)", async () => {
    const { answer, drivers, shown, owner } = story();
    answer(0);
    await drivers[0].end("frame 5 is cut short");
    await vi.waitFor(() => expect(shown.at(-1)).toMatchObject({ frames: FRAMES.length }));
    expect(shownSession()?.runtime).toBe(owner);
    expect(playback.frames.loaded.peek()).toBe(FRAMES.length);
    expect(vi.mocked(note).mock.calls[0][0]).toMatchObject({
      title: "Could not read all of traj.xyz",
      detail: expect.stringContaining("frame 5 is cut short"),
    });
  });

  it("applies paint on the page without a worker edit or a second read", async () => {
    const { answer, edit, shown, drivers } = story();
    answer(0);
    await drivers[0].end(null);
    await vi.waitFor(() => expect(shown.at(-1)?.frames).toBe(FRAMES.length));
    const before = shown.at(-1)!;
    edit(driftConfig({ bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.9, radius: 0.2 }] }));
    expect(faked.edits).toEqual([]);
    expect(faked.opened).toHaveLength(1);
    await vi.waitFor(() => expect(shown.at(-1)?.styleRevision).toBe(2));
    expect(shown.at(-1)?.store).not.toBe(before.store);
    expect(shown.at(-1)?.store.frames).toBe(before.store.frames);
  });

  it("sends a bond window edit on the existing read", () => {
    const { answer, edit } = story();
    answer(0);
    edit(driftConfig({ bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 1.4 }] }));
    expect(faked.edits).toHaveLength(1);
    expect(faked.opened).toHaveLength(1);
  });

  it("sends a hysteresis edit with the new values", () => {
    const { answer, edit } = story();
    answer(0);
    edit(driftConfig({ motion: { keep_centered: true, hysteresis: 0.2, debounce: 4 } }));
    expect(faked.edits).toHaveLength(1);
    expect(faked.edits[0].tuning).toEqual({ hysteresis: 0.2, debounce: 4 });
  });

  it("sends nothing for a detection tolerance edit", () => {
    const { answer, graph } = story();
    answer(0);
    graph.nodes.setConfig(graph.engine, setDetectionTolerance(driftConfig(), 0.3), IDS);
    expect(faked.edits).toHaveLength(0);
    expect(faked.opened).toHaveLength(1);
  });

  it("gives the next edit's rule ids to the publication the worker makes for it", () => {
    const { answer, graph, shown } = story();
    answer(0);
    const moreIds = { bonds: ["bond-1", "bond-2"], polyhedra: [], clusters: [] };
    graph.nodes.setConfig(
      graph.engine,
      driftConfig({ bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 1.4 }] }),
      moreIds,
    );
    const sent = faked.edits.at(-1) as Omit<RunEdit, "kind">;
    expect(sent.config.bonds[0].max_distance).toBe(1.4);
    expect(shown.at(-1)?.ruleIds).toEqual(IDS);
  });

  it("reads the file again when what the read depends on changes, and keeps the old publication until the new opening", () => {
    const { answer, graph, shown, framings } = story();
    answer(0);
    const old = shown.at(-1) as RunPublication;
    graph.nodes.setConfig(
      graph.engine,
      driftConfig({ cells: { whole_molecules: false, periodic: [true, true, false] } }),
      IDS,
    );
    expect(faked.opened).toHaveLength(2);
    expect(faked.opened[1].opening.read).toBe(2);
    expect(shown.at(-1)).toBe(old);
    expect(faked.canceled).toEqual([]);
    answer(1);
    expect(shown.at(-1)?.read).toBe(2);
    expect(faked.canceled).toEqual([0]);
    // The first read keeps the camera the head document framed; the new read is framed from its own bounds (R43.4).
    expect(framings[0]).toBeNull();
    expect(framings.filter((framing) => framing !== null)).toEqual([
      { center: expect.any(Array), extent: expect.any(Number) },
    ]);
    expect(playback.frames.loaded.peek()).toBe(4);
  });

  it("cancels an unopened replacement and keeps the displayed read until the newest opening", () => {
    const { answer, graph, owner, shown } = story();
    answer(0);
    const previous = shown.at(-1);
    graph.nodes.setConfig(graph.engine, driftConfig({ cells: { periodic: [true, true, false] } }), IDS);
    graph.nodes.setConfig(graph.engine, driftConfig({ cells: { periodic: [true, false, false] } }), IDS);
    expect(faked.opened).toHaveLength(3);
    expect(shown.at(-1)).toBe(previous);
    expect(faked.canceled).toEqual([1]);
    answer(1);
    expect(shown.at(-1)).toBe(previous);
    answer(2);
    expect(shown.at(-1)?.read).toBe(3);
    expect(faked.canceled).toEqual([1, 0]);
    stopTrajectory(owner);
    expect(faked.canceled).toEqual([1, 0, 2]);
  });
});
