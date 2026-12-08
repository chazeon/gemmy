// Each tab's trajectory is its own (docs/plans/phase-3-contract.md, P3-8b; app/tab/trajectory-session.ts): stopping one tab's
// trajectory ends its worker only, a worker of a tab that was left changes nothing on the shown tab, and the shown tab's
// worker keeps delivering after another tab's worker ended. The workers are fakes that record their messages and whether
// they were terminated.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drawn } from "@/app/stage/committed";
import { createPresenterState, presentFrame, readoutFrame } from "@/app/stage/presenter";
import { TabRuntime } from "@/app/tab/tab-runtime";
import { startTrajectory } from "@/app/tab/trajectory-load";
import { failTrajectory, setShown, shownSession, stopTrajectory } from "@/app/tab/trajectory-session";
import { initStructureReader } from "@/read/structure/fastatoms";
import { clearNote, timed } from "@/view/page/message";
import { noRead } from "../support/no-read";
import { modelOf } from "../support/session-stories";
import { storyRead } from "../support/story-read";
import { extxyzFractional } from "../support/trajectory-text";

// The presenter's picking module imports the camera and the canvas, which need the page; the presenter is drawn here, not them.
vi.mock("@/view/camera/view", () => ({ glideTarget: () => undefined }));
vi.mock("@/view/render/draw", () => ({ renderer: undefined }));
vi.mock("@/view/page/panels", () => ({ showDetails: () => undefined }));
vi.mock("@/app/stage/pivot", () => ({ releasePivot: () => undefined }));

const CUBE = [
  [10.0, 0.0, 0.0],
  [0.0, 10.0, 0.0],
  [0.0, 0.0, 10.0],
];
const ALL = [true, true, true];
const FRAMES: [string, number[]][][] = [
  [
    ["Fe", [0.1, 0.5, 0.5]],
    ["O", [0.25, 0.5, 0.5]],
  ],
  [
    ["Fe", [0.1, 0.5, 0.5]],
    ["O", [0.27, 0.5, 0.5]],
  ],
];
const TEXT = FRAMES.map((atoms) => extxyzFractional(CUBE, ALL, atoms)).join("");
const BOND = { a: "Fe", b: "O", min: 0.0, max: 2.0, radius: 0.1, material: "bond" };
const CONFIG = JSON.stringify({ cell: { periodic: ALL }, bonds: [BOND] });
const HOME = { kind: "home" } as const;

// A worker the page starts: it records what the page posts to it, and whether the page terminated it.
const workers: FakeWorker[] = [];
class FakeWorker {
  onmessage: (event: { data: unknown }) => void = () => undefined;
  onerror: (event: unknown) => void = () => undefined;
  posted: unknown[] = [];
  terminated = false;
  constructor() {
    workers.push(this);
  }
  postMessage(message: unknown) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
}

// The page's globals the worker's address needs (the gemmy-motion meta and the location).
function stubPage(): void {
  vi.stubGlobal("Worker", FakeWorker);
  vi.stubGlobal("document", { querySelector: () => ({ content: "motion.js" }) });
  vi.stubGlobal("location", { href: "http://localhost/index.html" });
}

const tabs: TabRuntime[] = [];

// Starts a trajectory on `runtime`, as the loader does when the tab is shown (the caller decides what is shown).
async function startOn(runtime: TabRuntime): Promise<void> {
  const first = await storyRead("traj.xyz", TEXT, "config.json", CONFIG);
  const file = { name: "traj.xyz", size: TEXT.length } as unknown as File;
  tabs.push(runtime);
  runtime.presentModel(
    modelOf(first, CONFIG),
    () => undefined,
    () => undefined,
  );
  startTrajectory(runtime, { file, options: { fileName: "traj.xyz" }, kept: null } as never, {
    afterDraw: () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
    showPublication: () => undefined,
  });
}

// Shows a new tab with a trajectory: the tab shown before stops its trajectory, as the loader does.
async function showTrajectory(): Promise<TabRuntime> {
  stopTrajectory(shownSession()?.runtime ?? null);
  const runtime = new TabRuntime(HOME, noRead);
  setShown(runtime);
  await startOn(runtime);
  return runtime;
}

beforeAll(async () => {
  await initStructureReader();
});

beforeEach(() => {
  stubPage();
  clearNote();
});

afterEach(() => {
  stopTrajectory(shownSession()?.runtime ?? null);
  for (const tab of tabs.splice(0)) tab.leave();
  setShown(null);
  workers.length = 0;
  vi.unstubAllGlobals();
});

describe("a tab's trajectory", () => {
  it("ending one tab's trajectory ends its worker only", async () => {
    const a = new TabRuntime(HOME, noRead);
    const b = new TabRuntime(HOME, noRead);
    await startOn(a);
    await startOn(b);
    const [workerA, workerB] = workers;
    stopTrajectory(a);
    expect([workerA.terminated, workerB.terminated]).toEqual([true, false]);
    expect(a.trajectory).toBeNull();
    expect(b.trajectory).not.toBeNull();
  });

  it("a worker of a tab that was left changes nothing on the shown tab", async () => {
    const a = await showTrajectory();
    const left = a.trajectory!;
    const b = await showTrajectory();
    const [workerA, workerB] = workers;
    expect([workerA.terminated, workerB.terminated]).toEqual([true, false]);
    // The left tab's worker answers late with a failure: nothing shows, and the shown tab keeps its trajectory.
    workerA.onmessage({ data: { kind: "error", message: "late" } });
    failTrajectory(left, "late");
    expect(timed.value).toBeNull();
    expect(shownSession()).toBe(b.trajectory);
  });

  it("the shown tab's worker keeps delivering after another tab's worker ended", async () => {
    await showTrajectory();
    await showTrajectory();
    const [, workerB] = workers;
    workerB.onmessage({ data: { kind: "error", message: "boom" } });
    // The shown tab's own failure stops it, with its file's name in the message.
    expect(shownSession()).toBeNull();
    expect(timed.value?.title).toBe("Could not load traj.xyz");
  });

  it("a tab that leaves takes its run with it: no session is on show and the presenter draws nothing from it", async () => {
    await showTrajectory();
    // The loader stops the shown trajectory, then shows a tab without one.
    stopTrajectory(shownSession()?.runtime ?? null);
    setShown(new TabRuntime(HOME, noRead));
    expect(shownSession()).toBeNull();
    presentFrame(createPresenterState());
    expect(readoutFrame.value).toBeNull();
    expect(drawn.peek()).toBeNull();
  });
});
