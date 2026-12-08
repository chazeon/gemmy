import assert from "node:assert/strict";
import { expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { type CompiledRange, compileIndexedRange, prepareRange, rangeCandidates } from "@/build/engine/compile-range";
import { hullBlockPhase } from "@/build/engine/frame-block";
import { restartReach } from "@/build/engine/restart-reach";
import { type RunScene, type RunSegment } from "@/build/engine/run-types";
import { type Vec3 } from "@/core/model/ids";
import { openIntervalStream } from "../support/interval-diagnostics";
import { compileRun, type RunSource } from "../support/oracle/compile-run";
import { generator } from "../support/random-access";
import { unpackRanges } from "../support/range-delta";
import { closeOpen } from "../support/run-clip";
import { runSourceOf } from "../support/run-frames";
import { COLLECTIONS, compareKey } from "../support/run-oracle-diff";
import { RunStore } from "../support/run-store";

const window = 7;
const tuning = { hysteresis: 0.2, debounce: 3, history: true };
const BIPYRAMID: Vec3[] = [
  [0, 0, 2],
  [0, 0, -2],
  [2, 0, 0],
  [-1, 1.732, 0],
  [-1, -1.732, 0],
];
const PYRAMID: Vec3[] = [
  [0, 0, 2],
  [2, 0, 0],
  [0, 2, 0],
  [-2, 0, 0],
  [0, -2, 0],
];

function sourceOf(centered: boolean): RunSource {
  const config = parseSceneConfig({
    cells: { whole_molecules: centered },
    motion: { keep_centered: centered, window },
    bonds: [{ a: "H", b: "H", min: 0.6, max: 1, style: "dotted", complete: "ends" }],
    polyhedra: [
      { center: "Fe", ligands: ["O"], min: 1.7, max: 2.4 },
      { center: "Si", ligands: ["F"], min: 1.7, max: 2.4 },
    ],
  });
  const positions = Array.from({ length: 148 }, (_, k): Vec3[] => {
    const x = 0.2 + 0.057 * k;
    const stretch = k % 25 === 0 ? 0.092 : k % 25 < 19 ? 0.108 : 0.126;
    const shape = Math.floor(k / 13) % 2 === 0 ? BIPYRAMID : PYRAMID;
    return [
      [x, 0.3, 0.2],
      [x, 0.55, 0.5],
      ...shape.map(([a, b, c]): Vec3 => [x + a / 10, 0.55 + b / 10, 0.5 + c / 10]),
      [x - 0.24, 0.13, 0.2],
      [x - 0.24 + stretch, 0.13, 0.2],
      [x, 0.2, 0.4],
      [x, 0.2, 0.6],
      [x, 0.55, 0.5],
      ...shape.map(([a, b, c]): Vec3 => [x + a / 10, 0.55 + b / 10, 0.5 + c / 10]),
    ];
  });
  return runSourceOf(
    config,
    ["Ne", "Fe", "O", "O", "O", "O", "O", "H", "H", "Ne", "Ne", "Si", "F", "F", "F", "F", "F"],
    positions,
  );
}

function streamed(source: RunSource, first: number, { options = tuning }: { options?: typeof tuning } = {}): RunScene {
  const { stream, header, delta } = openIntervalStream(source, source.frames[0], {
    ...options,
    drawing: false,
    ...(first > 0 ? { startFrame: source.frames[first] } : {}),
  });
  const store = new RunStore(header);
  store.apply(delta);
  for (let k = first + 1; k < source.frames.length; k += 9) store.apply(stream.push(source.frames.slice(k, k + 9)));
  store.apply(stream.finish());
  return closeOpen(store.view());
}

function suffix(run: RunScene, shown: number) {
  const records = COLLECTIONS.map((name) =>
    run[name]
      .map((record) => ({
        ...record,
        segments: (record.segments as RunSegment<unknown>[])
          .filter(({ run: span }) => span.end! > shown)
          .map(({ run: span, payload }) => ({
            run: { ...span, start: Math.max(0, span.start - shown), end: span.end! - shown },
            payload,
          })),
      }))
      .filter(({ segments }) => segments.length > 0)
      .sort(compareKey),
  );
  return {
    records,
    lattice: run.lattice.slice(shown * 9),
    origin: run.origin.slice(shown * 3),
    translation: run.translation.slice(shown * 3),
  };
}

it.each([false, true])("restarts random shown frames exactly with centering and fragments %s", (centered) => {
  const source = sourceOf(centered);
  const full = streamed(source, 0);
  const oracle = compileRun(source, tuning);
  expect(oracle.polyhedra.length).toBeGreaterThan(1);
  expect(suffix(full, 0)).toEqual(suffix(oracle, 0));
  const { lead } = restartReach(
    { window, debounce: tuning.debounce },
    {
      fragments: centered,
      centered,
      hulls: true,
      bonds: true,
    },
  );
  const phases = [hullBlockPhase(1, 0, window), hullBlockPhase(11, 1, window)];
  expect(new Set(phases).size).toBe(2);
  expect(phases.every((phase) => phase > 0)).toBe(true);
  const midBlockStart = Array.from({ length: window }, (_, i) => i + 1).find((frame) =>
    phases.every((phase) => frame % window !== phase),
  )!;
  expect(suffix(streamed(source, midBlockStart), lead)).toEqual(suffix(full, midBlockStart + lead));
  const random = generator(9332);
  for (let i = 0; i < 12; i++) {
    const shown = lead + 1 + Math.floor(random() * (source.frames.length - lead - 1));
    const first = shown - lead;
    const restarted = streamed(source, first);
    expect(suffix(restarted, shown - first), `shown frame ${shown + 1}, lead-in starts at ${first + 1}`).toEqual(
      suffix(full, shown),
    );
  }
});

it("needs the first machine decision to retain the current block's anchor", () => {
  const options = { hysteresis: 0.2, debounce: 0, history: true };
  const phase = hullBlockPhase(1, 0, window);
  const anchor = 3 * window + phase;
  const shown = anchor + window - 1;
  const decision = anchor - (window - 1);
  const config = parseSceneConfig({
    motion: { window, keep_centered: false },
    polyhedra: [{ center: "Fe", ligands: ["O"], min: 0.3, max: 2, min_coordination: 4 }],
  });
  const row = (distance: number): Vec3[] => [
    [distance, 0, 0],
    [-distance, 0, 0],
    [distance - 0.1, 0, 0],
    [-distance + 0.1, 0, 0],
  ];
  const cross: Vec3[] = [
    [2.2, 0, 0],
    [-2.2, 0, 0],
    [0, 2.2, 0],
    [0, -2.2, 0],
  ];
  const frames = Array.from({ length: shown + 1 }, (_, k): Vec3[] => {
    const ligands = k === anchor ? cross : row(k > decision && k < anchor ? 2.2 : 1.8);
    return [
      [0.1, 0.1, 0.1],
      [0.5, 0.5, 0.5],
      ...ligands.map(([x, y, z]): Vec3 => [0.5 + x / 10, 0.5 + y / 10, 0.5 + z / 10]),
    ];
  });
  const source = runSourceOf(config, ["Ne", "Fe", "O", "O", "O", "O"], frames);
  const full = streamed(source, 0, { options });
  expect(suffix(full, 0)).toEqual(suffix(compileRun(source, options), 0));
  expect(full.polyhedra.some(({ segments }) => segments.some(({ run }) => run.end === shown + 1))).toBe(true);
  const { lead } = restartReach(
    { window, debounce: options.debounce },
    {
      fragments: false,
      centered: false,
      hulls: true,
      bonds: false,
    },
  );
  // The current block starts W - 1 frames before shown, and its anchor reads a decision another W - 1 frames back.
  expect(lead).toBe(2 * (window - 1));
  expect(suffix(streamed(source, shown - window, { options }), window)).not.toEqual(suffix(full, shown));
  const first = shown - lead;
  expect(suffix(streamed(source, first, { options }), lead)).toEqual(suffix(full, shown));
  expect(suffix(streamed(source, first + 1, { options }), lead - 1)).not.toEqual(suffix(full, shown));
});

it("publishes exact edits with checkpoint capture without changing their records", async () => {
  const source = sourceOf(true);
  const { config } = source;
  const head = source.frames[0];
  const end = source.frames.length;
  const from = end - 9;
  const to = end;
  const compile = async (scene: typeof config, first: number, capture: boolean) => {
    const next = { ...source, config: scene };
    const options = { ...tuning, drawing: false };
    const setup = { source: next, head, options: { ...options, frameOne: prepareRange(next, head, options) } };
    const search = rangeCandidates(setup);
    async function* batches() {
      for (let k = first; k < end; k += 7) yield search(source.frames.slice(k, k + 7));
    }
    let published: CompiledRange | undefined;
    const output = await compileIndexedRange(
      setup,
      { from, to, expectedInput: end, endOfFile: true, batches: batches() },
      capture
        ? {
            publish: (piece) => {
              published = piece;
            },
          }
        : {},
    );
    const result = published ?? output;
    assert(result);
    if (capture) expect(result.delta.held?.byteLength).toBeGreaterThan(0);
    const { held: _held, ...records } = result.delta;
    return unpackRanges()(records, result.publisher);
  };
  for (const first of [0, 3]) {
    const lower = structuredClone(config);
    lower.polyhedra[0].min_distance = 1.85;
    const shorter = structuredClone(config);
    shorter.polyhedra[0].max_distance = 2.35;
    const assembly = structuredClone(config);
    assembly.polyhedra[0].hide_covered_bonds = true;
    const original = await compile(config, first, true);
    expect(original.polyhedra.length).toBeGreaterThan(0);
    for (const next of [lower, shorter, assembly]) {
      expect(await compile(next, first, true)).toEqual(await compile(next, first, false));
    }
  }
});
