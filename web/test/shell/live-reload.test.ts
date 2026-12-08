// A live tab's reload (app/shell/loader.ts reloadLive, app/shell/show-tab.ts reloadShown; docs/ui.md "Live reload"): the version is stamped on the stage only
// when the reload succeeds, a failed reload keeps the scene and shows its error with a Retry, a newer status retries, and a
// reload whose tab is no longer shown shows nothing. The stage, the card, the panels and the page's title are stubs: the
// loader's rules are what is under test. Each test loads the loader afresh, so its state starts empty.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Scene } from "@/core/model/scene";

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
vi.mock("@/view/render/loop", () => ({ framesDrawnCount: 0 }));
vi.mock("@/app/tab/panel-state", () => ({ dropPanel: vi.fn(), showPanel: vi.fn(), panelStateFor: vi.fn() }));
vi.mock("@/app/tab/trajectory-session", () => ({ setShown: vi.fn(), stopTrajectory: vi.fn(), reasonText: vi.fn() }));
vi.mock("@/view/page/load-progress", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/view/page/load-progress")>();
  return { ...actual, beginLoad: vi.fn(), endLoad: vi.fn(), reportDrawing: vi.fn() };
});
vi.mock("@/view/scene/fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/view/scene/fetch")>();
  return { ...actual, fetchServedVersion: vi.fn(), fetchLive: vi.fn(), fetchScene: vi.fn() };
});

const PAGE = { name: "served", from: "gemmy serve" };
const LIVE = { kind: "live", page: PAGE } as const;
const SHOWN_TITLE = "The live scene could not be reloaded";
const scene = (id: number) => ({ id }) as unknown as Scene;
const NO_RULES = { bonds: [], polyhedra: [], clusters: [] };

// A fresh loader with its stage and fetches, the live tab shown at version v1 (its scene is DOC1).
async function startLive() {
  vi.resetModules();
  const loader = await import("@/app/shell/loader");
  const message = await import("@/view/page/message");
  const stage = await import("@/app/stage/stage");
  const fetches = await import("@/view/scene/fetch");
  const progress = await import("@/view/page/load-progress");
  vi.mocked(fetches.fetchServedVersion).mockResolvedValue("v1");
  vi.mocked(fetches.fetchLive).mockResolvedValue(scene(1));
  await loader.startTabs(() => [LIVE]);
  return { loader, message, stage, fetches, progress };
}

// The reload whose read fails with `error`, then the next read's result.
function failNext(fetches: Awaited<ReturnType<typeof startLive>>["fetches"], error: string) {
  vi.mocked(fetches.fetchLive).mockRejectedValueOnce(new Error(error));
}

beforeEach(() => {
  vi.stubGlobal("document", { title: "" });
  vi.stubGlobal("location", { href: "http://localhost/index.html" });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("a live reload", () => {
  it("stamps the served version only when the reload succeeds", async () => {
    const { loader, fetches, stage } = await startLive();
    vi.mocked(fetches.fetchServedVersion).mockResolvedValue("v2");
    failNext(fetches, "gone");
    await loader.reloadLive("v2");
    expect(fetches.fetchLive).toHaveBeenCalledTimes(2);
    // The failed v2 is not the scene on the stage: v1 still is, so a v1 status has nothing to load.
    await loader.reloadLive("v1");
    expect(fetches.fetchLive).toHaveBeenCalledTimes(2);
    // The same v2 status tries again, and this time it succeeds and is stamped.
    vi.mocked(fetches.fetchLive).mockResolvedValue(scene(2));
    await loader.reloadLive("v2");
    expect(stage.updateScene).toHaveBeenCalledWith(scene(2), NO_RULES);
    await loader.reloadLive("v2");
    expect(fetches.fetchLive).toHaveBeenCalledTimes(3);
  });

  it("keeps the scene on the stage and shows the error with a Retry when the read fails", async () => {
    const { loader, message, stage, fetches } = await startLive();
    vi.mocked(fetches.fetchServedVersion).mockResolvedValue("v2");
    failNext(fetches, "gone");
    await loader.reloadLive("v2");
    expect(stage.updateScene).not.toHaveBeenCalled();
    expect(message.timed.value).toMatchObject({
      title: SHOWN_TITLE,
      detail: "Could not load served: gone",
      kind: "error",
      action: { label: "Retry" },
    });
  });

  it("Retry reloads the latest version and clears the error", async () => {
    const { loader, message, stage, fetches } = await startLive();
    vi.mocked(fetches.fetchServedVersion).mockResolvedValue("v2");
    failNext(fetches, "gone");
    await loader.reloadLive("v2");
    vi.mocked(fetches.fetchLive).mockResolvedValue(scene(2));
    message.runNoteAction();
    await vi.waitFor(() => expect(stage.updateScene).toHaveBeenCalledWith(scene(2), NO_RULES));
    expect(message.timed.value).toBeNull();
  });

  it("a newer status retries a failed reload, and its success clears the error", async () => {
    const { loader, message, stage, fetches } = await startLive();
    vi.mocked(fetches.fetchServedVersion).mockResolvedValue("v2");
    failNext(fetches, "gone");
    await loader.reloadLive("v2");
    expect(message.timed.value?.title).toBe(SHOWN_TITLE);
    vi.mocked(fetches.fetchServedVersion).mockResolvedValue("v3");
    vi.mocked(fetches.fetchLive).mockResolvedValue(scene(3));
    await loader.reloadLive("v3");
    expect(stage.updateScene).toHaveBeenCalledWith(scene(3), NO_RULES);
    expect(message.timed.value).toBeNull();
  });

  it("shows nothing when its tab is no longer shown when the read settles", async () => {
    const { loader, stage, fetches } = await startLive();
    let settle: (doc: Scene) => void = () => undefined;
    vi.mocked(fetches.fetchServedVersion).mockResolvedValue("v2");
    vi.mocked(fetches.fetchLive).mockReturnValueOnce(new Promise<Scene>((resolve) => (settle = resolve)));
    const reload = loader.reloadLive("v2");
    // Another tab is chosen while the read runs.
    vi.mocked(fetches.fetchScene).mockResolvedValue(scene(9));
    loader.openSources([{ kind: "url", url: "http://localhost/other.json" }]);
    await vi.waitFor(() => expect(stage.openScene).toHaveBeenCalledTimes(2));
    settle(scene(2));
    await reload;
    expect(stage.updateScene).not.toHaveBeenCalled();
  });

  it("a live reload queued behind a stopped read runs", async () => {
    const { loader, fetches } = await startLive();
    vi.mocked(fetches.fetchServedVersion).mockResolvedValue("v2");
    vi.mocked(fetches.fetchLive).mockReturnValueOnce(new Promise<Scene>(() => undefined));
    const stalled = loader.reloadLive("v2");
    const queued = loader.reloadLive("v3");
    await vi.waitFor(() => expect(fetches.fetchLive).toHaveBeenCalledTimes(2));
    // The live tab is closed while its read is pending: the read stops, and the reloads behind it move on.
    const tabBar = await import("@/app/shell/tab-bar");
    const handlers = vi.mocked(tabBar.showTabs).mock.calls.at(-1)![2];
    handlers.close(0);
    await stalled;
    await queued;
  });

  it("shows its progress under the toolbar", async () => {
    const { loader, fetches, progress } = await startLive();
    expect(progress.beginLoad).toHaveBeenLastCalledWith(expect.objectContaining({ placement: "card" }));
    vi.mocked(fetches.fetchServedVersion).mockResolvedValue("v2");
    vi.mocked(fetches.fetchLive).mockResolvedValue(scene(2));
    await loader.reloadLive("v2");
    expect(progress.beginLoad).toHaveBeenLastCalledWith(expect.objectContaining({ placement: "message" }));
    expect(progress.endLoad).toHaveBeenCalled();
  });
});
