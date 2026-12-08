import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type SceneConfig } from "@/build/config/config";
import { setElementRadius } from "@/build/config/config-edit-elements";
import { sampleRun } from "@/build/engine/sample";
import { type Frame } from "@/core/model/frames";
import { GzipIndexer } from "@/read/gzip/indexer";
import { GzipRestarter } from "@/read/gzip/restarter";
import { initStructureReader } from "@/read/structure/fastatoms";
import { CheckpointCache } from "@/view/draw-data/checkpoint-cache";
import { type RunPublication } from "@/view/draw-data/run-publication";
import * as slotLayout from "@/view/draw-data/slot-layout";
import { META_FLOATS, META_SHOWN } from "@/view/draw-data/slot-refs";
import { type Collection } from "@/view/draw-data/slot-types";
import { drawFrame } from "@/view/draw-data/slot-update";
import { updateVisibility } from "@/view/draw-data/slot-visibility";
import { fragmentWorld } from "../support/edit-fragments";
import {
  BASE,
  configWith,
  HIDDEN,
  HIDDEN_CENTER,
  HIDDEN_SOLID,
  PAINTED,
  RETUNED,
  SHOWN,
  WINDOW,
} from "../support/edit-replay";

vi.mock("@/read/gzip/module", async (importOriginal) => {
  const module = await importOriginal<typeof import("@/read/gzip/module")>();
  const address = new URL("../../vendor/gzindex/gzindex.mjs", import.meta.url).href;
  return { ...module, gzipModule: () => module.gzipModule(address) };
});

beforeEach(async () => {
  await initStructureReader();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 0),
  );
});
afterEach(() => vi.unstubAllGlobals());

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function drawOwners(publication: RunPublication, k: number, collection: Collection): string[] {
  const { layout, store, topologyRevision, styleRevision } = publication;
  updateVisibility({ layout, frames: store.frames, sample: { k, alphaEff: 0, topologyRevision, styleRevision } });
  return layout.slots.flatMap((slot, i) => (layout.shown[i] && slot.collection === collection ? [slot.owner] : []));
}

describe.each([false, true])("edits a seekable run with read in flight = %s", (duringRead) => {
  it.each([
    ["eye", HIDDEN],
    ["paint", PAINTED],
    ["geometry", WINDOW],
    ["tuning", RETUNED],
  ] as const)("applies %s and agrees with the independent oracle at each frame", async (kind, next) => {
    const held = gate();
    const w = await fragmentWorld({ holdRead: duringRead ? { after: 60, gate: held.promise } : undefined });
    if (duringRead) await vi.waitFor(() => expect(w.native.length).toBeGreaterThanOrEqual(60));
    else await w.settle();
    const mark = w.ranges.length;
    try {
      const edit = w.edit(next);
      if (kind === "paint" || kind === "eye") expect(edit).toBeNull();
      else expect(edit?.config).toEqual(next);
    } finally {
      held.release();
    }
    await w.settle();
    if (kind === "paint") await vi.waitFor(() => expect(w.shown().styleRevision).toBe(2));
    if (kind === "geometry" || kind === "tuning")
      await vi.waitFor(() => expect(w.replies.at(-1)?.kind).toBe(duringRead ? "run-settled" : "run-edited"));
    await w.compare(next);
    const revised = w.ranges.slice(mark).filter(({ tags }) => tags.configRevision > 1);
    if (kind === "eye" || kind === "paint") expect(revised).toEqual([]);
    else expect(revised[0]).toMatchObject({ from: SHOWN, to: SHOWN + 1 });
  });
});

it("keeps the worker's head and cached cells after transferring a window reply", async () => {
  const world = await fragmentWorld();
  await world.settle();
  const firstFrames = structuredClone(world.native.slice(0, 2));
  for (const [index, center] of [120, 0, 0].entries()) {
    world.reader.receive({ kind: "window-request", run: 1, center });
    await vi.waitFor(() => expect(world.windows).toHaveLength(index + 1));
    expect(world.native.slice(0, 2)).toEqual(firstFrames);
  }
});

it("does not re-inflate a fitting gzip trajectory during read, edit or window delivery", async () => {
  const index = vi.spyOn(GzipIndexer.prototype, "inflate");
  const restart = vi.spyOn(GzipRestarter.prototype, "start");
  try {
    const world = await fragmentWorld({ gzip: true, frameCount: 24 });
    await world.settle();
    expect(world.ranges.at(-1)?.to).toBe(24);
    world.edit(WINDOW);
    await vi.waitFor(() => expect(world.replies.at(-1)?.kind).toBe("run-edited"));
    expect(world.replies.some(({ kind }) => kind === "run-provisional")).toBe(true);
    await world.compare(WINDOW);
    world.reader.receive({ kind: "window-request", run: 2, center: 15 });
    await vi.waitFor(() => expect(world.windows).toEqual([15]));
    expect(restart).not.toHaveBeenCalled();
    expect(index).not.toHaveBeenCalled();
  } finally {
    restart.mockRestore();
    index.mockRestore();
  }
});

it("retrieves earlier gzip native frames losslessly", async () => {
  const world = await fragmentWorld({ gzip: true });
  await world.settle();
  const replay = world.replay();
  expect(replay).toBeDefined();
  expect(replay!.normalized(5, 6)).toBeUndefined();
  for (const [first, last] of [
    [120, 124],
    [5, 9],
  ]) {
    const frames: Frame[] = [];
    for await (const batch of replay!.batches(first, last)) frames.push(...batch);
    expect(frames).toEqual(world.native.slice(first, last));
  }
});

it("keeps the drawn layout and payloads together while a radius edit builds new slots", async () => {
  const world = await fragmentWorld({ frameCount: 16 });
  await world.settle();
  const sample = world.sample(SHOWN);
  const { layout, store } = world.shown();
  const atom = "0@0,0,0";
  const radius = store.segment("atoms", atom, SHOWN)!.payload.radius;
  const create = slotLayout.createSlotLayout;
  let during: (() => number) | undefined;
  const watch = vi.spyOn(slotLayout, "createSlotLayout").mockImplementation((...args) => {
    const next = create(...args);
    const build = next.build;
    next.build = function* (...input) {
      try {
        drawFrame(layout, store.frames, sample);
        const displayedRadius = store.segment("atoms", atom, SHOWN)!.payload.radius;
        during = () => displayedRadius;
      } catch (error) {
        during = () => {
          throw error;
        };
      }
      yield* build(...input);
    };
    return next;
  });
  try {
    world.edit(setElementRadius(BASE, "Al", radius * 2));
    await vi.waitFor(() => expect(world.shown().styleRevision).toBe(2));
    expect(during!()).toBe(radius);
    expect(world.shown().store.segment("atoms", atom, SHOWN)!.payload.radius).toBeCloseTo(radius * 2);
  } finally {
    watch.mockRestore();
  }
});

it.each([false, true])(
  "keeps the exact dotted-bond anchor for an unrelated edit (checkpoint evicted: %s)",
  async (evicted) => {
    const config = { ...configWith({ style: "dotted" }), polyhedra: [] };
    const world = await fragmentWorld({
      config,
      frameCount: 70,
      shownFrame: 65,
      hydrogenOffset: (frame) => (frame < 65 ? 1.2 : 1.8) / Math.sqrt(3),
    });
    await world.settle();
    world.sample(65);
    const bond = "0@0,0,0|7@0,0,0|0";
    expect(world.shown().store.segment("bonds", bond, 65)?.run.firstLength).toBeCloseTo(1.2);
    const lookup = CheckpointCache.prototype.get;
    const eviction = vi.spyOn(CheckpointCache.prototype, "get").mockImplementation(function (
      this: CheckpointCache<unknown>,
      block,
    ) {
      if (evicted) this.drop(block);
      return lookup.call(this, block);
    });
    try {
      world.edit({ ...config, polyhedra: BASE.polyhedra });
      expect(eviction).toHaveBeenCalledOnce();
      await vi.waitFor(() => {
        const preview = world.replies.find((reply) => reply.kind === "run-provisional");
        expect(preview?.delta.bonds.lengths?.[0]).toBeCloseTo(1.2);
      });
    } finally {
      eviction.mockRestore();
    }
  },
);

it("installs the exact shown frame before held fragments, reuses native positions, and rejects stale edit publications", async () => {
  const held = gate();
  const started = gate();
  const config = { ...BASE, motion: { ...BASE.motion, window: 7 } };
  const shown = 184;
  const world = await fragmentWorld({
    config,
    shownFrame: shown,
    holdCompile(revision, from) {
      if (revision === 2 || (revision === 3 && from !== shown)) {
        started.release();
        return held.promise;
      }
    },
  });
  await world.settle();
  const before = world.shown();
  const mark = world.ranges.length;
  world.edit({ ...WINDOW, motion: config.motion });
  await started.promise;
  const next = { ...configWith({}, { max_distance: 2.3 }), motion: config.motion };
  world.edit(next);
  try {
    await vi.waitFor(() => expect(world.shown().configRevision).toBe(3));
    expect(world.ranges.slice(mark)).toMatchObject([{ from: shown, to: shown + 1, tags: { configRevision: 3 } }]);
    await world.compare(next, shown, shown + 1);
    expect(world.cacheHits).toContain(shown);
    world.page.presentAt(0);
    expect(world.shown()).toBe(before);
    world.reader.receive({ kind: "window-request", run: 3, center: 120 });
    await vi.waitFor(() => expect(world.windows).toEqual([120]));
  } finally {
    held.release();
  }
  await world.compare(next);
  expect(world.ranges.slice(mark).every(({ tags }) => tags.configRevision === 3)).toBe(true);
});

it("paints both the held geometry and incoming fragments while a geometry edit is pending", async () => {
  const held = gate();
  const world = await fragmentWorld({ holdCompile: (revision) => (revision === 2 ? held.promise : undefined) });
  await world.settle();
  world.edit(WINDOW);
  const painted = configWith({ color: [0.1, 0.8, 0.1] }, { max_distance: 2.2 });
  const before = world.ranges.length;
  try {
    expect(world.edit(painted)).toBeNull();
    await vi.waitFor(() => expect(world.shown().styleRevision).toBe(3));
    expect(world.shown().configRevision).toBe(1);
    await world.compare(PAINTED);
    expect(world.ranges).toHaveLength(before);
  } finally {
    held.release();
  }
  await world.compare(painted);
  expect(world.ranges.slice(before).every(({ tags }) => tags.configRevision === 2)).toBe(true);
});

it.each([
  ["bond", HIDDEN, "bonds"],
  ["polyhedron", HIDDEN_SOLID, "polyhedra"],
  ["center", HIDDEN_CENTER, "atoms"],
] as const)(
  "masks the %s eye on the same layout and restores it on the next draw",
  async (_kind, hidden, collection) => {
    const world = await fragmentWorld();
    await world.settle();
    const before = world.shown();
    const mark = world.replies.length;
    const draw = () => drawOwners(world.shown(), SHOWN, collection);
    const original = draw();
    expect(original.length).toBeGreaterThan(0);
    expect(world.edit(hidden, () => expect(draw().length).toBeLessThan(original.length))).toBeNull();
    expect(world.shown().layout).toBe(before.layout);
    expect(world.edit(BASE, () => expect(draw()).toEqual(original))).toBeNull();
    expect(world.replies).toHaveLength(mark);
  },
);

// A short window lets real fragments arrive while the read's next batches are held.
async function visibilityWorld(
  config: SceneConfig,
  duringRead = false,
  holdCompile?: NonNullable<Parameters<typeof fragmentWorld>[0]>["holdCompile"],
) {
  const held = gate();
  const withWindow = (next: SceneConfig) => ({ ...next, motion: { ...next.motion, window: 3 } });
  const w = await fragmentWorld({
    config: withWindow(config),
    holdCompile,
    holdRead: duringRead ? { after: 180, gate: held.promise } : undefined,
  });
  if (duringRead) {
    await vi.waitFor(() => {
      // An adopted range can advance the frame count before its sliced layout is ready to draw.
      const sample = w.shown().exactSample?.(SHOWN);
      expect(sample?.k).toBe(SHOWN);
      expect(sample?.recordsK ?? sample?.k).toBe(SHOWN);
      expect(w.native.length).toBeGreaterThanOrEqual(180);
    });
    expect(w.replies.some(({ kind }) => kind === "run-settled")).toBe(false);
  } else await w.settle();
  return {
    ...w,
    edit: (next: SceneConfig, masked?: () => void) => w.edit(withWindow(next), masked),
    compare(next: SceneConfig, from = 0, to = w.native.length) {
      const expected = w.oracle(withWindow(next));
      for (let k = from; k < to; k++) {
        const pose = w.sample(k);
        const shown = w.shown();
        const scene = sampleRun(expected, shown.store.frames, pose);
        // R56 also masks the bonds incident to an element whose eye is off.
        const hiddenPoints = new Set(
          scene.points.filter(({ element }) => next.element_styles[element!]?.visible === false).map(({ key }) => key),
        );
        const drawn = {
          ...scene,
          bonds: scene.bonds.filter(({ points }) => points.every((key) => !hiddenPoints.has(key))),
        };
        for (const collection of ["atoms", "bonds", "polyhedra"] as const) {
          expect([...new Set(drawOwners(shown, k, collection))].sort(), `${collection} at ${k}`).toEqual(
            drawn[collection].map(({ key }) => key).sort(),
          );
        }
      }
      w.sample(SHOWN);
    },
    settle: () => {
      held.release();
      return w.settle();
    },
  };
}

describe("visibility on the next draw", () => {
  for (const duringRead of [false, true]) {
    it(`masks a polyhedron eye ${duringRead ? "during" : "after"} the read before the worker receives it`, async () => {
      const w = await visibilityWorld(BASE, duringRead);
      const before = w.ranges.length;
      expect(drawOwners(w.shown(), SHOWN, "polyhedra")).not.toHaveLength(0);
      w.edit(HIDDEN_SOLID, () => {
        expect(w.ranges).toHaveLength(before);
        expect(drawOwners(w.shown(), SHOWN, "polyhedra")).toEqual([]);
        expect(drawOwners(w.shown(), SHOWN + 1, "polyhedra")).toEqual([]);
      });
      await w.settle();
      await w.compare(HIDDEN_SOLID);
      expect(w.ranges.every(({ tags }) => tags.configRevision === 1)).toBe(true);
    });
  }

  for (const duringRead of [false, true]) {
    it(`toggles covered centers and bonds before publication ${duringRead ? "during" : "after"} the read`, async () => {
      const config = {
        ...BASE,
        bonds: [...BASE.bonds, { ...BASE.bonds[0], b: "O", max_distance: 2.4 }],
        polyhedra: BASE.polyhedra.map((rule) => ({ ...rule, hide_covered_bonds: true })),
      };
      const hidden = { ...config, polyhedra: config.polyhedra.map((rule) => ({ ...rule, visible: false })) };
      const uncovered = {
        ...config,
        polyhedra: config.polyhedra.map((rule) => ({ ...rule, hide_covered_bonds: false })),
      };
      const w = await visibilityWorld(config, duringRead);
      const draw = () => ({
        atoms: drawOwners(w.shown(), SHOWN, "atoms"),
        bonds: [...new Set(drawOwners(w.shown(), SHOWN, "bonds"))],
        hulls: drawOwners(w.shown(), SHOWN, "polyhedra"),
      });
      const covered = draw();
      expect(covered.hulls).not.toHaveLength(0);
      const installed = w.ranges.length;
      w.edit(hidden, () => {
        const exposed = draw();
        expect(exposed.hulls).toEqual([]);
        expect(exposed.atoms.length).toBe(covered.atoms.length + 1);
        expect(exposed.bonds.length).toBe(covered.bonds.length + 6);
        expect(w.ranges).toHaveLength(installed);
      });
      w.edit(config, () => expect(draw()).toEqual(covered));
      await w.settle();
      await w.compare(config);
      w.edit(hidden);
      await w.settle();
      await w.compare(hidden);
      const exposed = draw();
      w.edit(config, () => expect(draw()).toEqual(covered));
      w.edit(hidden, () => expect(draw()).toEqual(exposed));
      await w.settle();
      await w.compare(hidden);
      w.edit(config, () => expect(draw()).toEqual(covered));
      await w.settle();
      await w.compare(config);
      w.edit(uncovered, () => {
        const exposed = draw();
        expect(exposed.hulls).toEqual(covered.hulls);
        expect(exposed.atoms.length).toBe(covered.atoms.length + 1);
        expect(exposed.bonds.length).toBe(covered.bonds.length + 6);
      });
      await w.settle();
      await w.compare(uncovered);
      w.edit(config, () => expect(draw()).toEqual(covered));
      await w.settle();
      await w.compare(config);
    });
  }

  it("restores coverage after an exact hide publishes during the read", async () => {
    const config = configWith({}, { hide_covered_bonds: true });
    const hidden = configWith({}, { hide_covered_bonds: true, visible: false });
    const pending = gate();
    const w = await visibilityWorld(config, true, (_revision, from) => (from === 0 ? undefined : pending.promise));
    const atoms = () => drawOwners(w.shown(), SHOWN, "atoms");
    const covered = atoms();
    const before = w.ranges.length;
    expect(w.edit(hidden)).toBeNull();
    pending.release();
    await vi.waitFor(() => expect(w.ranges.length).toBeGreaterThan(before));
    expect(w.replies.some(({ kind }) => kind === "run-settled")).toBe(false);
    await w.compare(hidden, SHOWN, SHOWN + 1);
    expect(atoms()).toHaveLength(covered.length + 1);
    w.edit(config, () => expect(atoms()).toEqual(covered));
    await w.settle();
    await w.compare(config);
    expect(drawOwners(w.shown(), SHOWN, "polyhedra")).not.toHaveLength(0);
  });

  it("applies a polyhedron style's coverage checkbox before replay", async () => {
    const config = {
      ...BASE,
      polyhedron_styles: [{ ...BASE.polyhedra[0], min_distance: null, max_distance: null }],
    };
    const covered = {
      ...config,
      polyhedron_styles: config.polyhedron_styles.map((rule) => ({ ...rule, hide_covered_bonds: true })),
    };
    const w = await visibilityWorld(config);
    await w.settle();
    const atoms = () => drawOwners(w.shown(), SHOWN, "atoms");
    const exposed = atoms();
    w.edit(covered, () => expect(atoms()).toHaveLength(exposed.length - 1));
    await w.settle();
    await w.compare(covered);
    w.edit(config, () => expect(atoms()).toEqual(exposed));
    await w.settle();
    await w.compare(config);
  });

  it("restores a hidden solid on the next draw and keeps one copy after replay", async () => {
    const w = await visibilityWorld(BASE);
    await w.settle();
    const original = drawOwners(w.shown(), SHOWN, "polyhedra");
    const { layout } = w.page.publication!;
    const [group] = layout.solidGroups;
    const regions = [...group.slots];
    const flags = () => group.meta.view().filter((_, i) => i % META_FLOATS === META_SHOWN);
    group.cornerRefs.takeDirty();
    const before = w.ranges.length;
    w.edit(HIDDEN_SOLID, () => {
      expect(drawOwners(w.shown(), SHOWN, "polyhedra")).toEqual([]);
      expect(group.slots).toEqual(regions);
      expect(flags().every((flag) => flag === 0)).toBe(true);
    });
    w.edit(BASE, () => {
      expect(w.ranges).toHaveLength(before);
      expect(drawOwners(w.shown(), SHOWN, "polyhedra")).toEqual(original);
      expect(group.slots).toEqual(regions);
      expect(group.cornerRefs.takeDirty()).toEqual([]);
      expect(flags().every((flag) => flag === 1)).toBe(true);
    });
    await w.settle();
    expect(drawOwners(w.shown(), SHOWN, "polyhedra")).toEqual(original);
    await w.compare(BASE);
  });

  it("masks the atom element eye and Show center atom before replay", async () => {
    const w = await visibilityWorld(BASE);
    await w.settle();
    const { store } = w.page.publication!;
    const original = drawOwners(w.shown(), SHOWN, "atoms");
    const withCenterHidden = original.filter(
      (key) => store.record("points", key, SHOWN)!.segments[0].payload.element !== "Al",
    );
    expect(withCenterHidden.length).toBeLessThan(original.length);
    w.edit(HIDDEN_CENTER, () => expect(drawOwners(w.shown(), SHOWN, "atoms")).toEqual(withCenterHidden));
    await w.settle();
    await w.compare(HIDDEN_CENTER);
  });
  it("unmasks atom and bond styles hidden from the opening", async () => {
    const config = {
      ...HIDDEN_CENTER,
      bond_styles: [{ ...BASE.bonds[0], min_distance: null, max_distance: null, visible: false }],
    };
    const shown = {
      ...BASE,
      bond_styles: config.bond_styles.map((style) => ({ ...style, visible: true })),
    };
    const w = await visibilityWorld(config);
    await w.settle();
    const draw = () => ({
      atoms: drawOwners(w.shown(), SHOWN, "atoms"),
      bonds: drawOwners(w.shown(), SHOWN, "bonds"),
    });
    const hidden = draw();
    expect(hidden.bonds).toHaveLength(0);
    w.edit(shown, () => {
      expect(draw().atoms).toHaveLength(hidden.atoms.length + 1);
      expect(draw().bonds).not.toHaveLength(0);
    });
    await w.settle();
    await w.compare(shown);
    w.edit(config, () => expect(draw()).toEqual(hidden));
    await w.settle();
    await w.compare(config);
  });

  it.each(["none", "ends"] as const)("masks a bond rule with completion=%s on the next draw", async (complete) => {
    const config = configWith({ complete });
    const hidden = configWith({ complete, visible: false });
    const w = await visibilityWorld(config);
    const bonds = () => drawOwners(w.shown(), SHOWN, "bonds");
    const visible = bonds();
    expect(visible).not.toHaveLength(0);
    const before = w.ranges.length;
    expect(w.edit(hidden, () => expect(bonds()).toHaveLength(0))).toBeNull();
    expect(w.ranges).toHaveLength(before);
    await w.compare(hidden);
    expect(w.edit(config, () => expect(bonds()).toEqual(visible))).toBeNull();
    expect(w.ranges).toHaveLength(before);
    await w.compare(config);
  });
});
