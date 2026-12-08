import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { PageRun } from "@/app/tab/trajectory-run";
import { setElementStyleVisible } from "@/build/config/config-edit-element-styles";
import { setElementRadius, setElementVisible } from "@/build/config/config-edit-elements";
import { type RunInputs } from "@/build/derived/nodes";
import { openIntervalStream } from "@/build/engine/interval-run";
import { sampleRun } from "@/build/engine/sample";
import { tagRange } from "@/build/motion/column-delta";
import { type RunEdit } from "@/build/motion/run-protocol";
import { DRAWING_BUDGET, packFrames, WINDOW_RADIUS } from "@/build/trajectory/drawing-frames";
import { nextTask } from "@/core/lib/task-queue";
import { initStructureReader } from "@/read/structure/fastatoms";
import { commitSample } from "@/view/draw-data/committed-sample";
import { type DecodedCoordinates } from "@/view/draw-data/decoded-coordinates";
import { INSTALL_BUDGET_MS } from "@/view/draw-data/range-install";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { type SitePayload } from "@/view/draw-data/site-bringers";
import { drawFrame } from "@/view/draw-data/slot-update";
import { updateVisibility } from "@/view/draw-data/slot-visibility";
import { exactSourceOf } from "@/view/playback/exact-blocks";
import { exactView } from "../support/exact-inspect";
import { compileRun } from "../support/oracle/compile-run";
import { openRunStream } from "../support/oracle/run-stream";
import { pageRunParts } from "../support/page-run-parts";
import { rangeOf } from "../support/range-replies";
import { withBringers } from "../support/range-site-bringers";
import { countingSearch, driftConfig, driftSource } from "../support/run-drift";

beforeAll(initStructureReader);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function harness({
  openingOnly = false,
  config = driftConfig(),
  authored = config,
  tailFirst = false,
  length = 8,
  replay,
}: {
  openingOnly?: boolean;
  config?: ReturnType<typeof driftConfig>;
  authored?: ReturnType<typeof driftConfig>;
  tailFirst?: boolean;
  length?: number;
  replay?: (edit: Omit<RunEdit, "kind">) => void;
} = {}) {
  const source = driftSource(
    Array.from({ length }, (_, frame) => frame % 8),
    config,
    countingSearch(),
  );
  const ids = { bonds: ["bond-1"], polyhedra: ["polyhedron-1"], clusters: [] };
  const first: RunInputs = { config: authored, ids, labels: {}, vectors: undefined };
  const tags = { read: 3, configRevision: 1, styleRevision: 1, frames: length };
  let shown: RunPublication;
  let head = 0;
  const page = new PageRun({
    ...pageRunParts(source.structure, first),
    read: tags.read,
    revision: tags.configRevision,
    shownFrame: () => head,
    replay: replay ?? (() => {}),
    targetFrame: () => head,
    show: (publication) => {
      shown = publication;
    },
  });
  const { header } = openRunStream(source, source.frames[0]);
  page.receive({
    kind: "run-opened",
    translation: new Float64Array(3),
    tags: { ...tags, frames: 1 },
    header,
    head: source.frames[0],
  });
  const frames = packFrames(openingOnly ? source.frames.slice(0, 1) : source.frames);
  page.receive({ kind: "run-frames-decoded", tags, progress: 1, consumed: null, from: 0, to: frames.last, frames });
  if (tailFirst) {
    const frames = packFrames(source.frames.slice(4));
    expect(
      page.receive({ kind: "run-frames-decoded", tags, progress: 1, consumed: null, from: 4, to: 8, frames }),
    ).toMatchObject({ kind: "decoded" });
    const gap = packFrames(source.frames.slice(1, 4));
    page.receive({ kind: "run-frames-decoded", tags, progress: 1, consumed: null, from: 1, to: 4, frames: gap });
  }
  return {
    source,
    page,
    first,
    tags,
    showAt: (k: number) => {
      head = k;
      page.presentAt(k);
      return shown;
    },
    shown: () => shown,
  };
}

function withKeyOrder(records: { key: string }[]) {
  return [...records].sort((a, b) => a.key.localeCompare(b.key));
}

function sampleAt(k: number) {
  return { k, alphaEff: 0, topologyRevision: 1, styleRevision: 1 };
}

it("repaints the displayed opening scene before an exact block arrives", () => {
  const { page, first, shown, showAt } = harness();
  const opening = showAt(2);
  const key = "0@0,0,0";
  const radius = opening.store.segment("atoms", key, 0)!.payload.radius;
  expect(page.edit({ ...first, config: setElementRadius(first.config, "Fe", radius * 2) })).toBeNull();

  const painted = shown();
  expect(painted.styleRevision).toBe(2);
  expect(painted.configRevision).toBe(opening.configRevision);
  expect(painted.topologyRevision).toBe(opening.topologyRevision);
  expect(painted.store.frames).toBe(opening.store.frames);
  expect(painted.store.segment("atoms", key, 0)!.payload.radius).toBeCloseTo(radius * 2);
  expect(painted.exactSample!(2)).toMatchObject({ k: 2, recordsK: 0 });
  expect(showAt(3)).toBe(painted);
});

it.each(["steady", "retargeted", "replaced"])("publishes paint on %s held exact records", async (mode) => {
  const { page, source, first, tags, showAt, shown } = harness({ length: 12 });
  const range = (from: number, to: number, config = first.config, rangeTags = tags) => {
    const { stream, header } = openIntervalStream({ ...source, config }, source.frames[0], {
      history: true,
      hysteresis: 0.05,
      debounce: 3,
      pageMasks: true,
      range: { from, to },
    });
    stream.push(source.frames.slice(1));
    stream.finish();
    return tagRange({ ...stream.range(from, to, true), header, from, to, publisher: from + 1 }, rangeTags);
  };
  page.receive(range(0, 4));
  await vi.runAllTimersAsync();
  const held = showAt(2);
  const key = "0@0,0,0";
  const radius = held.store.segment("atoms", key, 2)!.payload.radius;

  let finishDraw!: () => void;
  const drawn = new Promise<void>((resolve) => {
    finishDraw = resolve;
  });
  page.holdSeek({ frame: 6, recordsK: 2 }, drawn);
  expect(showAt(6)).toBe(held);
  expect(held.exactSample!(6)).toMatchObject({ k: 6, recordsK: 2 });

  let config = first.config;
  let rangeTags = tags;
  if (mode === "replaced") {
    config = driftConfig({ bonds: [{ a: "H", b: "H", min: 0, max: 1.7 }] });
    const edit = page.edit({ ...first, config })!;
    rangeTags = { ...tags, configRevision: edit.configRevision };
    page.receive(range(0, 4, config, rangeTags));
    await vi.runAllTimersAsync();
    expect(exactSourceOf(held.store.frames)!.blocks()).toEqual([[0, 4]]);
    expect(shown()).toBe(held);
  }
  expect(page.edit({ ...first, config: setElementRadius(config, "Fe", radius * 2) })).toBeNull();
  const target = mode === "retargeted" ? 10 : 6;
  if (mode === "retargeted") {
    // Run the paint task, which queues a separate layout build, then retarget before it runs.
    await vi.advanceTimersByTimeAsync(0);
    page.holdSeek({ frame: target, recordsK: 2 }, drawn);
    showAt(target);
  }
  await vi.runAllTimersAsync();
  const painted = shown();
  expect(painted.styleRevision).toBe(mode === "replaced" ? 3 : 2);
  expect(painted.exactSample!(target)).toMatchObject({ k: target, recordsK: 2 });
  expect(painted.store.segment("atoms", key, 2)!.payload.radius).toBeCloseTo(radius * 2);
  expect(held.store.segment("atoms", key, 2)!.payload.radius).toBe(radius);
  expect(painted.layout.source).toBe(painted.store);

  page.receive(range(target - 2, target + 2, config, rangeTags));
  await vi.runAllTimersAsync();
  expect(shown()).toBe(painted);
  expect(shown().exactSample!(target)).toMatchObject({ k: target, recordsK: 2 });
  finishDraw();
  await vi.runAllTimersAsync();
  expect(shown().exactSample!(target)).toEqual({ k: target, interpolate: true });
  const iron = shown()
    .store.sampled(target)
    .atoms.find(({ key }) => key.startsWith("0@"))!;
  expect(shown().store.segment("atoms", iron.key, target)!.payload.radius).toBeCloseTo(radius * 2);
});

it("prepares an adjacent exact block while the old one is shown and retains its active hull slots", async () => {
  const { page, source, tags, showAt } = harness();
  page.setPlaying(true);
  const run = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
  page.receive(rangeOf(run, tags, { from: 0, to: 4 }));
  await vi.runAllTimersAsync();
  const { layout, store } = showAt(3);
  updateVisibility({ layout, frames: store.frames, sample: sampleAt(3) });
  const retained = layout.slots.find((slot) => slot.kind === "solid" && slot.cell >= 0);
  expect(retained?.kind).toBe("solid");
  const cell = retained?.kind === "solid" ? retained.cell : -1;
  page.receive(rangeOf(run, tags, { from: 4, to: 8 }));
  await vi.runAllTimersAsync();
  const next = showAt(4);
  expect(next.layout).toBe(layout);
  expect(next.exactSample!(4).k).toBe(4);
  const changed: string[] = [];
  layout.watch.between(3, 4, ({ key }) => changed.push(key));
  expect(changed).not.toContain(retained?.owner);
  updateVisibility({ layout, frames: store.frames, sample: sampleAt(4) });
  expect(retained?.kind === "solid" && retained.cell).toBe(cell);
});

it("draws a read seek with the preceding block's records, then upgrades in the same slots", async () => {
  const { page, source, tags, showAt, shown } = harness();
  const run = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
  const opened = showAt(2);
  const initialLayout = opened.layout;
  expect(opened.exactSample!(2)).toEqual({ k: 2, recordsK: 0, interpolate: true });
  page.receive(rangeOf(run, tags, { from: 0, to: 4 }));
  await vi.runAllTimersAsync();
  const { layout, store } = showAt(3);
  expect(layout).toBe(initialLayout);
  const draw = (k: number) => {
    const publication = shown();
    const selection = publication.exactSample!(k);
    const sample = { ...sampleAt(selection.k), recordsK: selection.recordsK };
    updateVisibility({ layout: publication.layout, frames: store.frames, sample });
    return commitSample(publication, sample).document;
  };
  draw(3);
  const hull = layout.slots.find((slot) => slot.kind === "solid" && slot.cell >= 0);
  expect(hull?.kind).toBe("solid");
  const retained = hull?.kind === "solid" ? hull.cell : -1;
  showAt(6);
  const borrowed = draw(6);
  const expected = sampleRun(run, store.frames, { ...sampleAt(6), recordsK: 3 });
  expect(borrowed.points).toEqual(expected.points);
  expect(borrowed.bonds.map(({ key }) => key)).toEqual(expected.bonds.map(({ key }) => key));
  expect(borrowed.polyhedra).toEqual(expected.polyhedra);
  expect(borrowed.points).not.toEqual(sampleRun(run, store.frames, sampleAt(3)).points);
  expect(shown().exactSample!(6)).toMatchObject({ k: 6, recordsK: 3 });

  page.receive(rangeOf(run, tags, { from: 4, to: 8 }));
  await vi.runAllTimersAsync();
  expect(shown().layout).toBe(layout);
  expect(draw(6)).toEqual(sampleRun(run, store.frames, sampleAt(6)));
  expect(hull?.kind === "solid" && hull.cell).toBe(retained);
});

it.each([false, true])("draws a cold backward seek before layout preparation (exact = %s)", async (exact) => {
  const { page, source, tags, showAt, shown } = harness({ length: 520 });
  const run = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
  for (const from of exact ? [0, 256, 512] : [0, 512]) page.receive(rangeOf(run, tags, { from, to: from + 4 }));
  await vi.runAllTimersAsync();
  showAt(513);
  await vi.runAllTimersAsync();
  const { layout, store } = shown();
  expect(shown().exactSample!(513).k).toBe(513);
  const painted = new Promise<void>((resolve) =>
    requestAnimationFrame(() => {
      const publication = shown();
      expect(publication.layout).toBe(layout);
      const selected = publication.exactSample!(258);
      expect(selected).toMatchObject({ k: 258, recordsK: 513 });
      const sample = { ...sampleAt(selected.k), recordsK: selected.recordsK };
      const borrowed = commitSample(publication, sample).document;
      expect(borrowed.points).toEqual(sampleRun(run, store.frames, sample).points);
      expect(borrowed.points).not.toEqual(sampleRun(run, store.frames, sampleAt(513)).points);
      resolve();
    }),
  );
  page.holdSeek({ frame: 258, recordsK: 513 }, painted);
  showAt(258);
  await vi.runAllTimersAsync();
  await painted;
  if (!exact) {
    expect(shown().layout).toBe(layout);
    page.receive(rangeOf(run, tags, { from: 256, to: 260 }));
    await vi.runAllTimersAsync();
  }
  expect(shown().layout).not.toBe(layout);
  expect(shown().exactSample!(258)).toMatchObject({ k: 258, interpolate: true });
  expect(shown().exactSample!(258).recordsK).toBeUndefined();

  // A second seek can arrive after installation and before the new layout has drawn.
  page.holdSeek({ frame: 514 }, Promise.resolve());
  showAt(514);
  expect(shown().exactSample!(514)).toMatchObject({ k: 514, recordsK: 258 });
  await vi.runAllTimersAsync();
});

it("keeps layout preparation idle until play starts, then prepares only the successor", async () => {
  const { page, source, tags, showAt } = harness({ length: 96 });
  const run = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
  const build = vi.spyOn(showAt(0).layout, "build");
  for (let from = 0; from < 96; from += 16) page.receive(rangeOf(run, tags, { from, to: from + 16 }));
  await vi.runAllTimersAsync();
  expect(build).toHaveBeenCalledTimes(1);
  page.setPlaying(true);
  await vi.runAllTimersAsync();
  expect(build).toHaveBeenCalledTimes(2);
  expect(showAt(17).exactSample!(17)).toEqual({ k: 17, interpolate: true });
  await vi.runAllTimersAsync();
  expect(build).toHaveBeenCalledTimes(3);
});

it("stages the next bounded layout before playback leaves the current one", async () => {
  const { page, source, tags, showAt } = harness({ length: 320 });
  page.setPlaying(true);
  const run = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
  for (let from = 0; from < 320; from += 64) page.receive(rangeOf(run, tags, { from, to: from + 64 }));
  await vi.runAllTimersAsync();
  const first = showAt(0).layout;
  expect(showAt(64).layout === first).toBe(true);
  expect(showAt(128).layout === first).toBe(true);
  expect(showAt(255).layout === first).toBe(true);
  await vi.runAllTimersAsync();
  const next = showAt(256);
  expect(next.exactSample!(256).k).toBe(256);
  expect(next.layout === first).toBe(false);
  expect(showAt(255).layout === first).toBe(true);
});

it.each([
  [true, 4],
  [false, 4],
  [true, 5],
  [false, 5],
] as const)(
  "keeps one exact block after a seek and its planned range overlap (seek first = %s, frame = %s)",
  async (seekFirst, frame) => {
    const { page, source, tags, showAt } = harness();
    const run = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
    const seek = { ...rangeOf(run, tags, { from: frame, to: frame + 1 }), publisher: -frame - 1 };
    const planned = rangeOf(run, tags, { from: 4, to: 8 });
    for (const reply of seekFirst ? [seek, planned] : [planned, seek]) {
      const installed = vi.fn();
      showAt(frame);
      page.receive(reply, installed);
      await vi.runAllTimersAsync();
      await nextTask();
      expect(installed.mock.calls).toEqual([[]]);
      expect(showAt(frame).exactSample!(frame)).toMatchObject({ k: frame });
    }
    const publication = showAt(5);
    expect(exactSourceOf(publication.store.frames)?.blocks()).toEqual([[4, 8]]);
    expect(publication.exactSample!(5)).toMatchObject({ k: 5 });
    expect(withKeyOrder(commitSample(publication, sampleAt(5)).document.atoms)).toEqual(
      withKeyOrder(sampleRun(run, publication.store.frames, sampleAt(5)).atoms),
    );
  },
);

it("joins touching fragments from shuffled ranges and draws the same records as the whole run", async () => {
  const { tags, page, source, showAt } = harness();
  const run = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
  for (const [from, to] of [
    [6, 8],
    [2, 4],
    [4, 6],
    [0, 2],
  ])
    page.receive(rangeOf(run, tags, { from, to }));
  await vi.runAllTimersAsync();
  const view = exactView(page.publication!.store);
  expect(view.lattice).toEqual(run.lattice);
  expect(view.origin).toEqual(run.origin);
  expect(view.translation).toEqual(run.translation);
  for (const collection of ["points", "topologies", "atoms", "bonds", "polyhedra", "clusters", "arrows"] as const) {
    expect(withKeyOrder(view[collection])).toEqual(withKeyOrder(run[collection]));
  }
  for (const frame of [0, 7, 3, 1, 5, 2, 6, 4]) {
    showAt(frame);
    await vi.runAllTimersAsync();
    const publication = showAt(frame);
    expect(publication.exactSample!(frame).recordsK).toBeUndefined();
    const sample = sampleAt(frame);
    const actual = commitSample(publication, sample).document;
    const expected = sampleRun(run, publication.store.frames, sample);
    const { layout, store } = publication;
    updateVisibility({ layout, frames: store.frames, sample });
    for (const collection of ["atoms", "bonds", "polyhedra", "clusters", "arrows"] as const) {
      const drawn = layout.slots.flatMap((slot, i) =>
        slot.collection === collection && layout.shown[i] ? [slot.owner] : [],
      );
      expect(new Set(drawn)).toEqual(new Set(expected[collection].map(({ key }) => key)));
    }
    for (const collection of ["points", "topologies", "atoms", "bonds", "polyhedra", "clusters", "arrows"] as const) {
      expect(withKeyOrder(actual[collection])).toEqual(withKeyOrder(expected[collection]));
    }
  }
});

it("keeps the old frame during a sliced install and switches the entire sample at completion", async () => {
  const { tags, page, source, first, showAt, shown } = harness();
  const run = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
  page.receive(rangeOf(run, tags, { from: 0, to: 8 }));
  await vi.runAllTimersAsync();
  const before = showAt(5);
  const coverage = exactSourceOf(before.store.frames)!;
  const originalBlocks = coverage.blocks();
  expect(originalBlocks).toEqual([[0, 8]]);
  const config = driftConfig({ bonds: [{ a: "H", b: "H", min: 0, max: 0.95 }] });
  const edit = page.edit({ ...first, config })!;
  const edited = compileRun({ ...source, config }, { history: true, hysteresis: 0.05, debounce: 3 });
  // Charge one millisecond for each deadline check to force multiple ticks.
  let clock = 0;
  const now = vi.spyOn(performance, "now").mockImplementation(() => clock++);
  page.receive(rangeOf(edited, { ...tags, configRevision: edit.configRevision }, { from: 4, to: 8 }));
  await vi.advanceTimersByTimeAsync(0);
  expect(clock).toBe(INSTALL_BUDGET_MS + 1);
  expect(shown()).toBe(before);
  await vi.runAllTimersAsync();
  now.mockRestore();
  const after = shown();
  expect(after.configRevision).toBe(edit.configRevision);
  expect(coverage.blocks()).toBe(originalBlocks);
  expect(showAt(3)).toBe(before);
  expect(before.exactSample!(3).interpolate).toBe(false);
  expect(showAt(5)).toBe(after);
  expect(commitSample(after, sampleAt(5)).document.bonds).toEqual(
    sampleRun(edited, after.store.frames, sampleAt(5)).bonds,
  );
});

it("borrows opening records while independently decoded packets arrive out of order", async () => {
  const { tags, page, source, showAt } = harness({ openingOnly: true });
  const run = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
  const packet = packFrames(source.frames.slice(5, 8));
  expect(
    page.receive({ kind: "run-frames-decoded", tags, progress: 1, consumed: null, from: 5, to: 8, frames: packet }),
  ).toMatchObject({
    kind: "decoded",
  });
  const opening = showAt(6);
  const coverage = exactSourceOf(opening.store.frames)!;
  expect(coverage.blocks()).toEqual([]);
  expect(opening.exactSample!(6)).toEqual({ k: 6, recordsK: 0, interpolate: true });
  expect(opening.store.frames.at(6).index).toBe(6);
  expect(opening.store.frames.has(3)).toBe(false);
  page.receive(rangeOf(run, tags, { from: 5, to: 8 }));
  await vi.runAllTimersAsync();
  expect(coverage.blocks()).toEqual([[5, 8]]);
  expect(showAt(4).exactSample!(4)).toEqual({ k: 5, interpolate: true });
  expect(showAt(6).exactSample!(6)).toEqual({ k: 6, interpolate: true });
  const earlier = packFrames(source.frames.slice(1, 5));
  page.receive({ kind: "run-frames-decoded", tags, progress: 1, consumed: null, from: 1, to: 5, frames: earlier });
  expect(showAt(4).store.frames.length).toBe(8);
  expect(showAt(4).store.frames.at(3).index).toBe(3);
  expect(showAt(4).exactSample!(4)).toEqual({ k: 4, recordsK: 0, interpolate: true });
  expect(coverage.blocks()).toEqual([[5, 8]]);
});

it.each([
  [2, 6],
  [5, 9],
])("retires a drawn preview at %i when seeking to uncovered frame %i", async (previewAt, target) => {
  const { page, source, first, tags, showAt, shown } = harness({ length: 12 });
  const options = { history: true, hysteresis: 0.05, debounce: 3 };
  const opening = shown();
  page.receive(rangeOf(compileRun(source, options), tags, { from: 0, to: 4 }));
  await vi.runAllTimersAsync();
  const exact = showAt(2);
  expect(exact.layout).toBe(opening.layout);
  updateVisibility({ layout: exact.layout, frames: exact.store.frames, sample: sampleAt(2) });
  showAt(previewAt);
  const config = driftConfig({ bonds: [{ a: "H", b: "H", min: 0, max: 1.7 }] });
  const edit = page.edit({ ...first, config })!;
  const edited = compileRun({ ...source, config }, options);
  page.receive({
    ...rangeOf(edited, { ...tags, configRevision: edit.configRevision }, { from: previewAt, to: previewAt + 1 }),
    kind: "run-provisional",
  });
  const preview = shown();
  expect(preview.layout).not.toBe(opening.layout);
  preview.prepareDraw!();
  drawFrame(preview.layout, preview.store.frames, sampleAt(previewAt));
  expect(preview.layout.shown.some(Boolean)).toBe(true);
  let finishDraw!: () => void;
  const drawn = new Promise<void>((resolve) => {
    finishDraw = resolve;
  });
  page.holdSeek({ frame: target, recordsK: previewAt }, drawn);
  const fallback = showAt(target);
  expect(fallback).toBe(exact);
  const { k, recordsK } = fallback.exactSample!(target);
  drawFrame(fallback.layout, fallback.store.frames, { ...sampleAt(k), recordsK });
  const visibleAtoms = fallback.layout.slots.filter(
    ({ collection }, index) => collection === "atoms" && fallback.layout.shown[index],
  );
  expect(visibleAtoms).toHaveLength(fallback.store.sampled(recordsK!).atoms.length);
  expect(visibleAtoms.length).toBeGreaterThan(0);
  expect({ k, recordsK }).toEqual({ k: target, recordsK: Math.min(previewAt, 3) });
  finishDraw();
  await drawn;
  expect(shown()).toBe(fallback);
});

it.each([false, true])("shows and hides a hull hidden since load, with read settled = %s", async (settled) => {
  const config = driftConfig({
    cells: { whole_molecules: false, box: { a: [0.4, 0.6] } },
    motion: { keep_centered: false },
  });
  const hidden = { ...config, polyhedra: config.polyhedra.map((rule) => ({ ...rule, visible: false })) };
  const { tags, page, source, first, showAt } = harness({ config, authored: hidden });
  const whole = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
  const run = withBringers(whole, source.frames, config);
  page.receive(rangeOf(run, tags, { from: 0, to: 4 }));
  if (settled) {
    page.receive(rangeOf(run, tags, { from: 4, to: 8 }));
    page.receive({ kind: "run-settled", tags, error: null });
  }
  await vi.runAllTimersAsync();
  const publication = showAt(1);
  const sample = sampleAt(1);
  const draw = () => {
    const { layout, store } = publication;
    updateVisibility({ layout, frames: store.frames, sample });
    const doc = commitSample(publication, sample).document;
    const drawn = layout.slots.filter((slot, i) => slot.collection === "polyhedra" && layout.shown[i]);
    expect(drawn.map(({ owner }) => owner).sort()).toEqual(doc.polyhedra.map(({ key }) => key).sort());
    return doc;
  };
  const oracle = sampleRun(whole, publication.store.frames, sample);
  const lost = new Set(
    run.atoms
      .filter(({ segments }) =>
        segments.some(
          ({ run, payload }) =>
            run.start <= sample.k && sample.k < run.end! && (payload as SitePayload).bringers !== undefined,
        ),
      )
      .map(({ key }) => key),
  );
  expect(lost.size).toBeGreaterThan(0);
  const visible = draw();
  expect(visible.polyhedra).toEqual([]);
  expect(withKeyOrder(visible.atoms)).toEqual(withKeyOrder(oracle.atoms.filter(({ key }) => !lost.has(key))));
  expect(page.edit({ ...first, config })).toBeNull();
  expect(withKeyOrder(draw().atoms)).toEqual(withKeyOrder(oracle.atoms));
  expect(withKeyOrder(draw().polyhedra)).toEqual(withKeyOrder(oracle.polyhedra));
  expect(page.edit({ ...first, config: hidden })).toBeNull();
  expect(draw()).toEqual(visible);
});

it("applies bond and element styles in both directions without a worker edit", async () => {
  const defaults = driftConfig();
  const bondStyle = { ...defaults.bonds[0], min_distance: null, max_distance: null };
  const initial = { ...defaults, bond_styles: [bondStyle] };
  const { tags, page, source, first, showAt } = harness({ config: initial });
  const run = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
  page.receive(rangeOf(run, tags, { from: 0, to: 8 }));
  await vi.runAllTimersAsync();
  const publication = showAt(1);
  const draw = () => commitSample(publication, sampleAt(1)).document;
  const original = draw();
  expect(original.bonds.length).toBeGreaterThan(0);
  for (const config of [
    { ...first.config, bonds: first.config.bonds.map((bond) => ({ ...bond, visible: false })) },
    { ...first.config, bond_styles: [{ ...bondStyle, visible: false }] },
    setElementVisible(first.config, "H", false),
    setElementStyleVisible(first.config, "H", false),
  ]) {
    expect(page.edit({ ...first, config })).toBeNull();
    expect(draw().bonds).toEqual([]);
    expect(page.edit(first)).toBeNull();
    expect(draw()).toEqual(original);
  }
});

it("changes hull styles, covered bonds, cluster eyes and the center atom on the installed frame", async () => {
  const defaults = driftConfig({
    bonds: [{ a: "Fe", b: "O", min: 1.8, max: 2.4, match: "elements" }],
    clusters: [{ kind: "molecule", atoms: ["Fe", "O"], min: 1.8, max: 2.4, min_size: 3, match: "elements" }],
  });
  const { ligands: _ligands, ...hull } = defaults.polyhedra[0];
  const hullStyle = { ...hull, min_distance: null, max_distance: null };
  const { tags, page, source, first, showAt } = harness({ config: { ...defaults, polyhedron_styles: [hullStyle] } });
  const run = compileRun(source, { history: true, hysteresis: 0.05, debounce: 3 });
  page.receive(rangeOf(run, tags, { from: 0, to: 8 }));
  await vi.runAllTimersAsync();
  const publication = showAt(1);
  const draw = () => commitSample(publication, sampleAt(1)).document;
  const original = draw();
  expect(original.clusters.length).toBeGreaterThan(0);
  expect(original.bonds.length).toBeGreaterThan(0);
  expect(original.polyhedra.length).toBeGreaterThan(0);
  const covered = { ...first.config, polyhedron_styles: [{ ...hullStyle, hide_covered_bonds: true }] };
  const hiddenStyle = { ...covered, polyhedron_styles: [{ ...covered.polyhedron_styles[0], visible: false }] };
  expect(page.edit({ ...first, config: covered })).toBeNull();
  expect(draw().bonds.length).toBeLessThan(original.bonds.length);
  expect(page.edit({ ...first, config: hiddenStyle })).toBeNull();
  expect(draw().polyhedra).toEqual([]);
  expect(draw().bonds).toEqual(original.bonds);
  const hiddenCluster = {
    ...first.config,
    clusters: first.config.clusters.map((rule) => ({ ...rule, visible: false })),
  };
  expect(page.edit({ ...first, config: hiddenCluster })).toBeNull();
  expect(draw().clusters).toEqual([]);
  expect(page.edit({ ...first, config: setElementStyleVisible(first.config, "Fe", false) })).toBeNull();
  expect(draw().atoms.length).toBeLessThan(original.atoms.length);
  expect(draw().bonds).toEqual([]);
  expect(draw().polyhedra).toEqual(original.polyhedra);
  expect(page.edit(first)).toBeNull();
  expect(draw()).toEqual(original);
});

it("keeps the current drawing window when an unrelated batch arrives above the budget", () => {
  const { tags, page, source, shown } = harness({ openingOnly: true });
  const width = source.frames[0].positions.fractions.length;
  page.count(Math.floor(DRAWING_BUDGET / (2 * width)) + 1);
  const from = WINDOW_RADIUS * 3;
  const far = packFrames(source.frames.map((frame, i) => ({ ...frame, index: from + i })));
  page.receive({ kind: "run-frames-decoded", tags, progress: 1, consumed: null, from, to: far.last, frames: far });
  const frames = shown().store.frames as DecodedCoordinates;
  expect(frames.windowed).toBe(true);
  expect(frames.has(from)).toBe(true);
  expect(frames.has(from + 1)).toBe(false);
  const next = packFrames(source.frames.slice(1));
  page.receive({ kind: "run-frames-decoded", tags, progress: 1, consumed: null, from: 1, to: next.last, frames: next });
  expect(frames.at(7).index).toBe(7);
  expect(frames.length).toBe(far.last);
});

it("keeps decoded coordinates that arrive out of frame order", async () => {
  const { shown } = harness({ openingOnly: true, tailFirst: true });
  await Promise.resolve();
  expect(shown().store.frames.at(6).index).toBe(6);
  expect(shown().exactSample!(6)).toEqual({ k: 6, recordsK: 0, interpolate: true });
});

it("restores older exact ranges when a partly installed revision is rejected", async () => {
  const { tags, page, source, first, showAt, shown } = harness();
  const options = { history: true, hysteresis: 0.05, debounce: 3 };
  page.receive(rangeOf(compileRun(source, options), tags, { from: 0, to: 8 }));
  await vi.runAllTimersAsync();
  const before = showAt(5);
  const config = driftConfig({ bonds: [{ a: "H", b: "H", min: 0, max: 0.95 }] });
  const { configRevision } = page.edit({ ...first, config })!;
  const edit = compileRun({ ...source, config }, options);
  const next = { ...tags, configRevision };
  page.receive(rangeOf(edit, next, { from: 4, to: 8 }));
  await vi.runAllTimersAsync();
  expect(shown().configRevision).toBe(configRevision);
  page.receive(rangeOf(edit, next, { from: 0, to: 4 }));
  expect(page.receive({ kind: "run-edit-rejected", revision: configRevision, error: "test failure" })).toMatchObject({
    kind: "rejected",
  });
  await vi.runAllTimersAsync();
  expect(shown()).toBe(before);
  expect(showAt(2)).toBe(before);
});

it.each([false, true])("releases wholly replaced blocks and keeps valid worker output = %s", async (valid) => {
  const replay = vi.fn();
  const { tags, page, source, first, showAt, shown } = harness({ replay });
  const options = { history: true, hysteresis: 0.05, debounce: 3 };
  const run = compileRun(source, options);
  const kept = rangeOf(run, tags, { from: 0, to: 4 });
  const replaced = rangeOf(run, tags, { from: 4, to: 8 });
  const buffer = replaced.delta.points.starts.buffer as ArrayBuffer;
  const release = vi.fn(() => {
    structuredClone(buffer, { transfer: [buffer] });
    return new ArrayBuffer(0);
  });
  Object.defineProperty(buffer, "transfer", { value: release });
  page.receive(kept);
  page.receive(replaced);
  await vi.runAllTimersAsync();
  const before = showAt(5);
  expect(release).not.toHaveBeenCalled();
  const config = driftConfig({ bonds: [{ a: "H", b: "H", min: 0, max: 0.95 }] });
  const { configRevision } = page.edit({ ...first, config })!;
  const edited = compileRun({ ...source, config }, options);
  page.receive(rangeOf(edited, { ...tags, configRevision }, { from: 4, to: 8 }));
  await vi.runAllTimersAsync();
  expect(shown().configRevision).toBe(configRevision);
  expect(before.store.sampled(5).points).toEqual([]);
  expect(release).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledWith(0);
  expect(kept.delta.points.starts.byteLength).toBeGreaterThan(0);
  const coverage = exactSourceOf(before.store.frames)!;
  page.receive({
    kind: "run-edit-rejected",
    revision: configRevision,
    error: "late failure",
    ...(valid && { validBlocks: true }),
  });
  if (valid) {
    expect(replay).not.toHaveBeenCalled();
    expect(shown().configRevision).toBe(configRevision);
    expect(coverage.blocks()).toEqual([[0, 8]]);
    expect(page.edit({ ...first, config })!.base).toBe(tags.configRevision);
  } else {
    expect(replay).toHaveBeenCalledOnce();
    const request = replay.mock.calls[0][0];
    expect(request).toMatchObject({ config: first.config, shownFrame: 5, restore: [{ from: 4, to: 8 }] });
    expect(coverage.blocks()).toEqual([[0, 4]]);
    page.receive(rangeOf(run, { ...tags, configRevision: request.configRevision }, { from: 4, to: 8 }));
    await vi.runAllTimersAsync();
    expect(commitSample(shown(), sampleAt(5)).document).toEqual(sampleRun(run, before.store.frames, sampleAt(5)));
    expect(coverage.blocks()).toEqual([[0, 8]]);
  }
});
