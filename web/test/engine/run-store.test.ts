// The page's run store (phase-4 contract R37.1, R38.2): applying each push of a stream in place equals the pure applyDelta after
// every push, sampleRun reads the store's view as it reads the reference, a replace and a restyle take a whole run's fields,
// and the store never writes through the run it was given.
import { describe, expect, it } from "vitest";
import { type RunOptions } from "@/build/engine/run";
import { runOf } from "@/build/engine/run-types";
import { sampleRun } from "@/build/engine/sample";
import { packFrames } from "@/build/trajectory/drawing-frames";
import { type Frame } from "@/core/model/frames";
import { applyDelta } from "../support/apply-delta";
import { compileRun } from "../support/oracle/compile-run";
import { createRunCache } from "../support/oracle/run-cache";
import { openRunStream } from "../support/oracle/run-stream";
import { type RunDelta } from "../support/run-delta";
import { driftConfig, driftSource } from "../support/run-drift";
import { RunStore } from "../support/run-store";

const SPLITS = [[1, 1, 1, 1, 1, 1, 1], [2, 3, 2], [7]];

describe("the run store", () => {
  for (const splits of SPLITS) {
    it(`equals applyDelta after every push of the drift run, pushed as ${splits.join("+")}`, () => {
      const source = driftSource([0, 1, 2, 3, 4, 5, 6, 7]);
      const [first, ...rest] = source.frames;
      const { stream, header, delta } = openRunStream(source, first);
      const store = new RunStore(header);
      let reference = runOf(header);
      const step = (next: RunDelta, frames: Frame[]) => {
        store.apply(next, packFrames(frames));
        reference = applyDelta(reference, next);
        expect(store.view()).toEqual(reference);
        const k = reference.frameCount - 1;
        const sample = { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 };
        expect(sampleRun(store.view(), store.frames, sample)).toEqual(sampleRun(reference, store.frames, sample));
        if (k === 0) return;
        const between = { ...sample, k: k - 1, alphaEff: 0.4 };
        expect(sampleRun(store.view(), store.frames, between)).toEqual(sampleRun(reference, store.frames, between));
      };
      step(delta, [first]);
      let at = 0;
      for (const size of splits) {
        const frames = rest.slice(at, at + size);
        step(stream.push(frames), frames);
        at += size;
      }
      expect(store.frames.length).toBe(source.frames.length);
      for (const frame of source.frames) {
        const stored = store.frames.at(frame.index);
        expect(stored.cell).toEqual(frame.cell);
        expect(stored.timestep).toBe(frame.timestep);
        expect(stored.positions.imageFlags).toEqual(frame.positions.imageFlags);
        for (const [i, value] of frame.positions.fractions.entries()) {
          expect(Math.abs(value - stored.positions.fractions[i])).toBeLessThan(1 / 65535);
        }
      }
    });
  }

  it("takes a whole run by replace, and does not write through it when a later push extends it", () => {
    const source = driftSource([0, 1, 2, 3, 4, 5]);
    const options: RunOptions = { hysteresis: 0, debounce: 0, history: false };
    const whole = compileRun({ ...source, frames: source.frames.slice(0, 3) }, options);
    const before = structuredClone(whole);
    const store = new RunStore(whole);
    store.replace(whole);
    expect(store.view()).toEqual(whole);
    const { stream } = openRunStream(source, source.frames[0]);
    stream.push(source.frames.slice(1, 3));
    store.apply(stream.push(source.frames.slice(3, 6)));
    expect(whole).toEqual(before);
  });

  it("takes a restyle's records and materials and leaves the topology and the frames", () => {
    const source = driftSource([0, 1, 2, 3, 4, 5]);
    const options: RunOptions = { hysteresis: 0.2, debounce: 2, history: true };
    const cache = createRunCache(0);
    const before = compileRun(source, options, cache);
    const red = driftConfig({ elements: { Fe: { color: [0.9, 0.1, 0.1] } } });
    const after = compileRun({ ...source, config: red }, options, cache, "paint");
    const store = new RunStore(before);
    store.replace(before);
    const { materials, atoms, bonds, polyhedra, clusters, arrows } = after;
    store.restyle({ materials, atoms, bonds, polyhedra, clusters, arrows });
    expect(store.view()).toEqual(after);
    expect(store.view()).not.toEqual(before);
  });

  it("views its records without copying them: the arrays of two views are the store's own", () => {
    const source = driftSource([0, 1]);
    const { header, delta } = openRunStream(source, source.frames[0]);
    const store = new RunStore(header);
    store.apply(delta);
    expect(store.view().atoms).toBe(store.view().atoms);
    expect(store.view().atoms.length).toBeGreaterThan(0);
  });
});

describe("open segments (R51.1)", () => {
  const point = (end: number | null) => ({
    record: { key: "p", image: null, members: [] },
    isNew: end === null,
    writes: [{ start: 0, end, payload: {} }],
  });
  const delta = (frameCount: number, points: ReturnType<typeof point>[]) =>
    ({
      frameCount,
      lattice: new Float64Array(9 * (frameCount > 0 ? 1 : 0)),
      origin: new Float64Array(0),
      translation: new Float64Array(0),
      warnings: [],
      materials: {},
      points,
      topologies: [],
      atoms: [],
      bonds: [],
      polyhedra: [],
      clusters: [],
      arrows: [],
    }) as unknown as RunDelta;

  it("keeps an open segment open through pushes that do not write it, and closes it at the number a later push gives", () => {
    const header = { ...runOf({ kind: "molecule" } as never) } as never;
    const store = new RunStore(header);
    let pure = applyDelta(runOf(header), delta(2, [point(null)]));
    store.apply(delta(2, [point(null)]));
    pure = applyDelta(pure, delta(5, []));
    store.apply(delta(5, []));
    expect(pure.points[0].segments[0].run.end).toBeNull();
    expect(store.view().points[0].segments[0].run.end).toBeNull();
    pure = applyDelta(pure, delta(6, [point(5)]));
    store.apply(delta(6, [point(5)]));
    expect(pure.points[0].segments[0].run.end).toBe(5);
    expect(store.view().points[0].segments[0].run.end).toBe(5);
  });
});
