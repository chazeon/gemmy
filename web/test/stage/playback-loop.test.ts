import { signal } from "@preact/signals-core";
import { expect, it, vi } from "vitest";
import { type CommittedSample } from "@/build/engine/types";
import { viewRevision } from "@/view/camera/view";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { playback } from "@/view/playback/model";
import { decide, NOTHING_SEEN } from "@/view/playback/present-rules";
import { loaded, requestRender } from "@/view/state";

const readInset = vi.hoisted(() => vi.fn(() => 0));
const gpu = vi.hoisted(() => ({ ms: 0, begin: vi.fn() }));
vi.mock("@/view/camera/fly", () => ({ fly: () => false }));
vi.mock("@/view/camera/rig", () => ({
  controls: { addEventListener() {}, handleResize() {}, update() {} },
  stage: { closest: () => null },
}));
vi.mock("@/view/camera/view", () => ({ readBack() {}, syncClip() {}, shownNow: () => 1, viewRevision: signal(0) }));
vi.mock("@/view/page/layout-modes", () => ({ sceneShown: () => true }));
vi.mock("@/view/page/theme", () => ({ theme: signal("light"), systemDark: signal(false) }));
vi.mock("@/view/render/draw", () => ({
  boxMaterial: { color: { set() {} } },
  displayBoxMaterial: { color: { set() {} } },
  colorVar: () => "#000",
  renderer: {
    render() {},
    getContext: () => ({
      getExtension: () => ({ TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 }),
      createQuery: () => ({}),
      beginQuery: gpu.begin,
      endQuery() {},
      deleteQuery() {},
      getParameter: () => false,
      QUERY_RESULT_AVAILABLE: 3,
      getQueryParameter: (_query: unknown, name: number) => (name === 3 ? true : gpu.ms * 1_000_000),
    }),
  },
  scene: {},
  setOutlineScale() {},
  dockInset: readInset,
}));
vi.mock("@/view/render/quality-apply", () => ({ applyQuality() {} }));
vi.mock("@/view/render/triad", () => ({ drawLiveTriad() {} }));
vi.mock("@/view/render/triad3d", () => ({ renderTriad() {} }));

it("paces interpolated draws evenly, retains stepped playback, and honors unrelated invalidations", async () => {
  let tick!: FrameRequestCallback;
  let dockChanged!: () => void;
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
    tick = frame;
  });
  vi.stubGlobal("window", { addEventListener() {}, matchMedia: () => ({ matches: true }) });
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  vi.stubGlobal(
    "MutationObserver",
    class {
      constructor(callback: () => void) {
        dockChanged = callback;
      }
      observe() {}
    },
  );
  try {
    const { framesDrawnCount, startFrames } = await import("@/view/render/loop");
    const publication = { layout: {}, loaded: null } as RunPublication;
    const scene = { ...loaded.peek(), publication };
    playback.frames.setEstimatedFrames(4000);
    playback.frames.setLoaded(4000);
    playback.frames.setReading(false);
    playback.setSmoothPlayback(false);
    playback.play();
    let last = NOTHING_SEEN;
    let drawn: CommittedSample | null = null;
    let now = 0;
    const frames = new Set<number>();
    const samples: { now: number; t: number }[] = [];
    startFrames(() => {
      const t = playback.drawTime.peek();
      const k = Math.floor(t);
      const sample = { k, alphaEff: t - k, topologyRevision: 1, styleRevision: 1 };
      const decision = decide(
        {
          shown: { scene, frame: k, playing: true, sample, selection: null },
          drawing: { publication: drawn === null ? null : publication, sample: drawn },
          held: false,
          now,
        },
        last,
      );
      last = decision.next;
      if (decision.drawSample) {
        drawn = sample;
        frames.add(sample.k);
        samples.push({ now, t });
      }
      if (decision.redraw) requestRender();
    });
    for (let i = 1; i < 120; i++) {
      now = i * (1000 / 120);
      tick(now);
    }
    expect(frames.size).toBe(30);
    expect(framesDrawnCount()).toBe(frames.size);
    expect(readInset).toHaveBeenCalledOnce();
    dockChanged();
    expect(readInset).toHaveBeenCalledTimes(2);
    requestRender();
    tick(++now);
    expect(framesDrawnCount()).toBe(frames.size + 1);
    playback.setSmoothPlayback(true);
    gpu.ms = 12;
    const advance = (ticks: number) => {
      for (let i = 0; i < ticks; i++) {
        now += 1000 / 120;
        tick(now);
      }
    };
    const gaps = () => {
      const recent = samples.slice(-10);
      return recent.slice(1).map(({ now }, i) => Math.round((now - recent[i].now) / (1000 / 120)));
    };
    advance(60);
    expect(new Set(gaps())).toEqual(new Set([2]));
    gpu.ms = 20;
    advance(90);
    expect(new Set(gaps())).toEqual(new Set([3]));
    const recent = samples.slice(-10);
    expect(recent.some(({ t }) => t % 1 !== 0)).toBe(true);
    expect(recent[9].t - recent[0].t).toBeCloseTo(6.75);
    const before = framesDrawnCount();
    requestRender();
    advance(1);
    expect(framesDrawnCount()).toBe(before + 1);
    gpu.ms = 38;
    advance(75);
    expect(new Set(gaps())).toEqual(new Set([4]));
    gpu.ms = 4;
    advance(20);
    expect(new Set(gaps())).toEqual(new Set([4]));
    advance(320);
    expect(new Set(gaps())).toEqual(new Set([1]));
    playback.setSpeed(2);
    gpu.ms = 38;
    advance(75);
    expect(new Set(gaps())).toEqual(new Set([2]));

    playback.setSpeed(1);
    for (const [cost, stride] of [
      [12, 2],
      [4, 1],
      [12, 2],
      [4, 1],
    ]) {
      gpu.ms = cost;
      advance(95);
      expect(new Set(gaps())).toEqual(new Set([stride]));
    }
    gpu.ms = 20;
    const queries = gpu.begin.mock.calls.length;
    advance(100);
    expect(new Set(gaps())).toEqual(new Set([1]));
    expect(gpu.begin).toHaveBeenCalledTimes(queries);
    playback.pause();
    advance(8);
    playback.play();
    advance(35);
    expect(new Set(gaps())).toEqual(new Set([1]));
    viewRevision.value++;
    advance(90);
    expect(new Set(gaps())).toEqual(new Set([3]));

    playback.setSpeed(2);
    for (const [cost, stride] of [
      [12, 2],
      [4, 1],
      [12, 2],
      [4, 1],
    ]) {
      gpu.ms = cost;
      advance(95);
      expect(new Set(gaps())).toEqual(new Set([stride]));
    }
    gpu.ms = 20;
    advance(100);
    expect(new Set(gaps())).toEqual(new Set([1]));
    playback.setSpeed(1);
    advance(90);
    expect(new Set(gaps())).toEqual(new Set([3]));
  } finally {
    vi.unstubAllGlobals();
  }
});
