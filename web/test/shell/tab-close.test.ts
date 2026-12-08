// Closing the shown tab of a trajectory (app/shell/loader.ts closeAt): the tab's trajectory stops before its runtime closes, so the
// close does not read a graph the close has already disposed. The stage, the card and the panels are stubs; the trajectory
// session is the real one, and its worker is a fake that never answers.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Scene } from "@/core/model/scene";
import { initStructureReader } from "@/read/structure/fastatoms";
import { modelOf } from "../support/session-stories";
import { storyRead } from "../support/story-read";
import { extxyzFractional } from "../support/trajectory-text";

vi.mock("@/app/stage/stage", () => ({
  memoryOfStage: vi.fn(() => null),
  openScene: vi.fn(),
  swapScene: vi.fn(),
  updateScene: vi.fn(),
}));
vi.mock("@/app/shell/home", () => ({
  ask: vi.fn(),
  clearPrompt: vi.fn(),
  fail: vi.fn(),
  focusUrl: vi.fn(),
  hideCard: vi.fn(),
  showHome: vi.fn(),
  showLoadingCard: vi.fn(),
}));
vi.mock("@/app/shell/open-files", () => ({ allowOpen: { peek: () => true, value: true } }));
vi.mock("@/view/page/panels", () => ({ showDetails: vi.fn(), showInspector: vi.fn() }));
vi.mock("@/app/shell/tab-bar", () => ({ showTabs: vi.fn() }));
vi.mock("@/app/shell/cell-box", () => ({ startCellBox: vi.fn() }));
vi.mock("@/app/stage/share", () => ({ setSceneLink: vi.fn(), takePendingAddress: vi.fn(() => null) }));
vi.mock("@/view/page/dom", () => ({ pageName: { value: null } }));
vi.mock("@/view/render/loop", () => ({ framesDrawnCount: 0, nextFrame: () => Promise.resolve() }));
vi.mock("@/app/tab/panel-state", () => ({ dropPanel: vi.fn(), showPanel: vi.fn(), panelStateFor: vi.fn() }));
vi.mock("@/view/page/load-progress", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/view/page/load-progress")>();
  return { ...actual, beginLoad: vi.fn(), endLoad: vi.fn(), reportDrawing: vi.fn() };
});
vi.mock("@/app/tab/structure-load", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/tab/structure-load")>();
  return { ...actual, loadStructure: vi.fn() };
});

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
const STRUCTURE = { kind: "structure", file: new File([TEXT], "traj.xyz"), sidecars: [] } as const;

// A worker the page starts: it never answers, so the trajectory stays in its read.
class SilentWorker {
  onmessage: (event: { data: unknown }) => void = () => undefined;
  onerror: (event: unknown) => void = () => undefined;
  postMessage() {}
  terminate() {}
}

beforeAll(async () => {
  await initStructureReader();
});

beforeEach(() => {
  vi.stubGlobal("Worker", SilentWorker);
  vi.stubGlobal("document", { title: "", querySelector: () => ({ content: "motion.js" }) });
  vi.stubGlobal("location", { href: "http://localhost/index.html" });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("closing a tab", () => {
  it("closing the shown trajectory tab stops its trajectory and does not throw", async () => {
    vi.resetModules();
    const loader = await import("@/app/shell/loader");
    const tabBar = await import("@/app/shell/tab-bar");
    const structureLoad = await import("@/app/tab/structure-load");
    const session = await import("@/app/tab/trajectory-session");
    const first = await storyRead("traj.xyz", TEXT, "config.json", CONFIG);
    vi.mocked(structureLoad.loadStructure).mockResolvedValue({
      doc: {} as unknown as Scene,
      name: "traj.xyz",
      model: modelOf(first, CONFIG),
      warnings: [],
      trajectory: { file: new File([TEXT], "traj.xyz"), options: { fileName: "traj.xyz" }, kept: null } as never,
    });
    await loader.startTabs(() => [STRUCTURE]);
    expect(session.shownSession()).not.toBeNull();

    const handlers = vi.mocked(tabBar.showTabs).mock.calls.at(-1)![2];
    expect(() => handlers.close(0)).not.toThrow();
    expect(session.shownSession()).toBeNull();
  });
});
