import { expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { sampleRun } from "@/build/engine/sample";
import { createSlotLayout } from "@/view/draw-data/slot-layout";
import { setSlotMask } from "@/view/draw-data/slot-mask";
import { updateVisibility } from "@/view/draw-data/slot-visibility";
import { growFixtureLayout } from "../support/exact-inspect";
import { openIntervalStream } from "../support/interval-diagnostics";
import { compileRun } from "../support/oracle/compile-run";
import { CELL, runSourceOf } from "../support/run-frames";
import { diffScenes } from "../support/run-oracle-diff";
import { RunStore } from "../support/run-store";

it("masks centers and bonds covered by at least one visible hull rule, on steps and seeks", () => {
  const config = parseSceneConfig({
    bonds: [{ a: "Al", b: "O", match: "elements", min: 0.1, max: 2.4 }],
    polyhedra: [2.4, 2.2].map((max) => ({
      center: "Al",
      ligands: ["O"],
      match: "elements",
      min: 0.1,
      max,
      min_coordination: 4,
      hide_covered_bonds: true,
    })),
  });
  const source = runSourceOf(
    config,
    ["Al", "O", "O", "O", "O"],
    [1.8, 2.3, 3, 1.8].map((x) =>
      [
        [5, 5, 5],
        [5 + x, 5, 5],
        [3.2, 5, 5],
        [5, 6.8, 5],
        [5, 5, 6.8],
      ].map(([a, b, c]) => [a / CELL, b / CELL, c / CELL]),
    ),
  );
  const { frames } = source;
  const options = { hysteresis: 0, debounce: 0, history: true } as const;
  const { stream, header, delta } = openIntervalStream(source, frames[0], options);
  const store = new RunStore(header);
  const layout = createSlotLayout(header, 0);
  for (const changes of [delta, stream.push(frames.slice(1)), stream.finish()]) {
    store.apply(changes);
    growFixtureLayout(layout, store, changes);
  }
  const centerRecord = store.record("atoms", "0@0,0,0")!;
  const bondRecord = store.record("bonds", "0@0,0,0|2@0,0,0|0")!;
  for (const record of [centerRecord, bondRecord]) {
    expect(record.segments.map(({ run }) => ({ start: run.start, end: run.end }))).toEqual([{ start: 0, end: null }]);
    expect(record.segments[0].payload).not.toHaveProperty("covers");
  }
  const ids = { bonds: [], polyhedra: [], clusters: [] };
  const installed = { config, ids };
  const mask = (requested = config) => setSlotMask({ layout, store, installed, requested: { config: requested, ids } });
  const sample = (k: number) => ({ k, alphaEff: 0, topologyRevision: 0, styleRevision: 0 });
  const shown = (k: number) => {
    updateVisibility({ layout, frames, sample: sample(k) });
    return {
      center: layout.slots.some(
        (slot, i) => slot.collection === "atoms" && slot.owner.startsWith("0@") && layout.shown[i],
      ),
      bonds: new Set(
        layout.slots.flatMap((slot, i) => (slot.collection === "bonds" && layout.shown[i] ? [slot.owner] : [])),
      ).size,
    };
  };
  mask();
  expect([0, 1, 2, 3, 2, 1, 0].map(shown)).toEqual([
    { center: false, bonds: 0 },
    { center: false, bonds: 0 },
    { center: true, bonds: 3 },
    { center: false, bonds: 0 },
    { center: true, bonds: 3 },
    { center: false, bonds: 0 },
    { center: false, bonds: 0 },
  ]);
  const oracle = compileRun(source, options);
  for (let k = 0; k < frames.length; k++) {
    expect(diffScenes(sampleRun(store.view(), frames, sample(k)), sampleRun(oracle, frames, sample(k)), k)).toBeNull();
  }
  const withEyes = (visible: boolean[]) => ({
    ...config,
    polyhedra: config.polyhedra.map((rule, index) => ({ ...rule, visible: visible[index] })),
  });
  mask(withEyes([false, true]));
  expect(shown(0)).toEqual({ center: false, bonds: 0 });
  expect(shown(1)).toEqual({ center: true, bonds: 4 });
  mask(withEyes([false, false]));
  expect(shown(0)).toEqual({ center: true, bonds: 4 });
  mask(withEyes([true, false]));
  expect(shown(0)).toEqual({ center: false, bonds: 0 });
});
