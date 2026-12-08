// The slot layout (phase-4 contract §8.5 4c.4, R24.4, R27.1, R33.3): one slot per drawable variant of a run's records, a pure
// function of the topology and the style revision, a restyle that keeps the topology, and growth by a stream's deltas that
// never moves a slot and equals applyDelta on the engine's side.
import { describe, expect, it } from "vitest";
import { openRange } from "@/build/engine/compile-range";
import { runOf } from "@/build/engine/run-types";
import { columnsOfRun } from "@/build/motion/column-delta";
import { ExactStore } from "@/view/draw-data/exact-store";
import { buildLayoutNow, createSlotLayout, layoutOfRun } from "@/view/draw-data/slot-layout";
import { type Slot } from "@/view/draw-data/slot-types";
import { drawFrame } from "@/view/draw-data/slot-update";
import { applyDelta } from "../support/apply-delta";
import { DrawingStore } from "../support/drawing-store";
import { growFixtureLayout } from "../support/exact-inspect";
import { openRunStream } from "../support/oracle/run-stream";
import { driftConfig, driftSource } from "../support/run-drift";
import { runSourceOf } from "../support/run-frames";
import { RunStore } from "../support/run-store";
import { ATOM_POINTS, CLUSTER, smallRun } from "./slot-fixture";

const idsOf = (slots: readonly Slot[]): string[] =>
  slots.map(({ collection, owner, variant, ...slot }) =>
    slot.kind === "solid" ? `${collection}|${owner}|${variant}|${slot.faceKey}` : `${collection}|${owner}|${variant}`,
  );

describe("the slot layout of a run", () => {
  it("draws every piece of a later block's longer bond anchor", () => {
    const config = driftConfig({
      motion: { keep_centered: false, window: 64 },
      bonds: [{ a: "H", b: "H", min: 0, max: 2, style: "dotted" }],
      polyhedra: [],
    });
    const source = runSourceOf(
      config,
      ["H", "H"],
      Array.from({ length: 70 }, (_, frame) => [
        [0.2, 0.2, 0.2],
        [frame === 64 ? 0.6 : 0.32, 0.2, 0.2],
      ]),
    );
    const { frames } = source;
    const { stream, header } = openRange(
      { source, head: frames[0], options: { history: true, hysteresis: 0.05, debounce: 3 } },
      frames[0],
      { from: 0, to: frames.length },
    );
    const store = new ExactStore({ ...header, bondReach: [...header.bondReach] }, new DrawingStore());
    const layout = createSlotLayout(header, 0, { ranged: true });
    stream.push(frames.slice(1));
    stream.finish();
    for (const [from, to] of [
      [0, 64],
      [64, 70],
    ]) {
      const tables = store.adopt({ from, to, publisher: 0, delta: stream.range(from, to).delta });
      buildLayoutNow(layout, store, tables);
    }
    expect(header.bondReach[0]).toBeCloseTo(4);
    drawFrame(layout, frames, { k: 64, alphaEff: 0, topologyRevision: 0, styleRevision: 0 });
    const drawn = layout.slots.filter((slot, i) => slot.collection === "bonds" && layout.shown[i]);
    const gate = layout.slots.find((slot) => slot.kind === "instance" && slot.collection === "bonds")!;
    if (gate.kind !== "instance") throw new Error("expected instance bond pieces");
    expect(drawn).toHaveLength(gate.gate!.countOf(4));
  });

  it("has one slot per drawable variant: atoms, both bonds' halves, arrow parts by anchor, and the cluster's triangles", () => {
    const layout = layoutOfRun(smallRun(), 0);
    const ownedBy = (key: string) => layout.slots.filter((slot) => slot.owner === key).length;
    for (const atom of ATOM_POINTS) expect(ownedBy(atom)).toBe(1);
    expect(ownedBy(`${ATOM_POINTS[0]}|${ATOM_POINTS[1]}|0`)).toBe(1);
    // The dashed bond reserves the dashes its reach (4 A) allows, four a half, in its two materials' halves.
    expect(ownedBy(`${ATOM_POINTS[1]}|${ATOM_POINTS[2]}|1`)).toBe(8);
    expect(ownedBy(`${ATOM_POINTS[1]}|0`)).toBe(4);
    const solids = layout.slots.filter((slot) => slot.kind === "solid");
    expect(solids.map((slot) => [slot.owner, slot.variant, slot.vertexCount, slot.edgeCount])).toEqual([
      [CLUSTER, "m2", 3, 3],
    ]);
  });

  it("gives every instance a distinct matrix slot in its group", () => {
    const layout = layoutOfRun(smallRun(), 0);
    const seen = new Map<number, Set<number>>();
    for (const slot of layout.slots) {
      if (slot.kind !== "instance") continue;
      const indices = seen.get(slot.group) ?? new Set<number>();
      expect(indices.has(slot.index)).toBe(false);
      indices.add(slot.index);
      seen.set(slot.group, indices);
    }
    layout.instanceGroups.forEach((group, index) => {
      expect(seen.get(index)?.size).toBe(group.count);
    });
  });

  it("is a pure function of the run: the same run gives the same slots, the same keys and the same header arrays", () => {
    const first = layoutOfRun(smallRun(), 0);
    const second = layoutOfRun(smallRun(), 0);
    expect(idsOf(second.slots)).toEqual(idsOf(first.slots));
    expect(second.points.map((point) => point.key)).toEqual(first.points.map((point) => point.key));
    expect(second.run.lattice).toEqual(first.run.lattice);
  });

  it("gives a restyle a new layout over the same topology: the same points, owners and solid faces, new variants", () => {
    const before = layoutOfRun(smallRun(0.5), 0);
    const after = layoutOfRun(smallRun(0.7), 1);
    expect(after.styleRevision).toBe(1);
    expect(after.points.map((point) => point.key)).toEqual(before.points.map((point) => point.key));
    expect([...after.solids.keys()]).toEqual([...before.solids.keys()]);
    expect(after.slots.map((slot) => slot.owner)).toEqual(before.slots.map((slot) => slot.owner));
    const atomIds = (layout: typeof before) => idsOf(layout.slots.filter((slot) => slot.owner === ATOM_POINTS[0]));
    expect(atomIds(after)).not.toEqual(atomIds(before));
  });

  it("reuses equal faces across stores and adds slots for changed faces", () => {
    const run = smallRun();
    const frames = new DrawingStore();
    const layout = createSlotLayout(run, 0, { ranged: true });
    const build = (picture: typeof run) => {
      const store = new ExactStore(picture, frames);
      const tables = store.adopt({ from: 0, to: picture.frameCount, publisher: 0, delta: columnsOfRun(picture) });
      for (const _ of layout.build(store, tables)) {
      }
      layout.shownAt = 0;
    };
    build(run);
    const initial = layout.slots.length;
    build(structuredClone(run));
    expect(layout.slots).toHaveLength(initial);
    const changed = structuredClone(run);
    changed.topologies[0].segments[0].payload.faces[0] = [0, 2, 1];
    build(changed);
    expect(layout.slots).toHaveLength(initial + 1);
  });
});

describe("growing a layout by a stream's deltas", () => {
  // The stream of the drift run in three pushes: frame 1 with the header, then two more pushes.
  function driftPushes() {
    const source = driftSource([0, 1, 2, 3, 4, 5]);
    const { stream, header, delta } = openRunStream(source, source.frames[0]);
    const second = stream.push(source.frames.slice(1, 3));
    const third = stream.push(source.frames.slice(3, 6));
    return { header, deltas: [delta, second, third] };
  }

  it("appends slots and never moves one, and the result matches the engine's applyDelta", () => {
    const { header, deltas } = driftPushes();
    const layout = createSlotLayout(header, 0);
    const store = new RunStore(header);
    const afterEach: string[][] = [];
    for (const delta of deltas) {
      store.apply(delta);
      growFixtureLayout(layout, store, delta);
      afterEach.push(idsOf(layout.slots));
    }
    const [one, two, three] = afterEach;
    expect(one.length).toBeGreaterThan(0);
    expect(three.length).toBeGreaterThan(one.length);
    expect(two.slice(0, one.length)).toEqual(one);
    expect(three.slice(0, two.length)).toEqual(two);

    const whole = deltas.reduce((run, delta) => applyDelta(run, delta), runOf(header));
    const reference = layoutOfRun(whole, 0);
    expect(new Set(three)).toEqual(new Set(idsOf(reference.slots)));
    expect(layout.run).toEqual(whole);
    expect(layout.run).toEqual(store.view());
    expect(layout.run.frameCount).toBe(whole.frameCount);
    expect(layout.run.materials).toEqual(whole.materials);
  });

  it("keeps no copy of the run: the layout's run is the store's view, and a grown array keeps every earlier number", () => {
    const { header, deltas } = driftPushes();
    const layout = createSlotLayout(header, 0);
    const store = new RunStore(header);
    store.apply(deltas[0]);
    growFixtureLayout(layout, store, deltas[0]);
    const firstLattice = Float64Array.from(layout.run.lattice);
    for (const delta of deltas.slice(1)) {
      store.apply(delta);
      growFixtureLayout(layout, store, delta);
    }
    expect(layout.run.lattice.slice(0, firstLattice.length)).toEqual(firstLattice);
    expect(layout.run.atoms).toBe(store.view().atoms);
    expect(layout.run.atoms.length).toBeGreaterThan(0);
  });
});

describe("the small run's cluster", () => {
  it("draws its triangle's corners at the three atoms", () => {
    const layout = layoutOfRun(smallRun(), 0);
    const solid = layout.slots.find((slot) => slot.kind === "solid");
    expect(solid?.kind === "solid" && [...solid.corners]).toEqual([0, 1, 2]);
  });
});
