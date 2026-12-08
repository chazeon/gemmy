import { assert, beforeAll, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { compileIndexedRange, prepareRange, rangeCandidates } from "@/build/engine/compile-range";
import { hullBlockPhase } from "@/build/engine/frame-block";
import { runReach } from "@/build/engine/restart-reach";
import { type RunScene } from "@/build/engine/run-types";
import { fastatomsSearch } from "@/build/motion/pair-search";
import { type Vec3 } from "@/core/model/ids";
import { initStructureReader } from "@/read/structure/fastatoms";
import { compileRange } from "../support/compile-range";
import { openIntervalStream } from "../support/interval-diagnostics";
import { compileRun, type RunSource } from "../support/oracle/compile-run";
import { unpackRanges } from "../support/range-delta";
import { runSourceOf } from "../support/run-frames";
import { COLLECTIONS, compareKey } from "../support/run-oracle-diff";
import { RunStore } from "../support/run-store";
import { writesOf } from "../support/segment-writes";

const HYSTERESIS = 0.2;

beforeAll(initStructureReader);

function anchors(window: number, debounce: number) {
  const reach = window - 1;
  const anchor = 4 * window;
  const imageStart = anchor - reach;
  return { window, debounce, anchor, shown: anchor + reach, imageStart, centerDecision: imageStart - reach };
}

function centeredDash(
  { window, debounce, anchor, shown, imageStart, centerDecision }: ReturnType<typeof anchors>,
  referenceX: number,
): RunSource {
  const config = parseSceneConfig({
    cells: { whole_molecules: false, periodic: [true, true, false] },
    motion: { window, debounce, hysteresis: HYSTERESIS, keep_centered: true },
    bonds: [
      { a: "Li", b: "Li", min: 0.4, max: 1, complete: "none" },
      { a: "H", b: "He", min: 0.2, max: 2, complete: "none", style: "dashed" },
    ],
  });
  const frames = Array.from({ length: shown + 1 }, (_, k): Vec3[] => {
    const x = k < imageStart ? 1.2 : k <= anchor ? 1.01 : 0.99;
    const lithiumX = k === centerDecision ? referenceX : 0.5;
    const lithiumZ = k > centerDecision ? 2_000_001 : 0.3;
    return [
      [lithiumX, 0.35, lithiumZ],
      [lithiumX, 0.42, lithiumZ],
      [lithiumX, 0.49, lithiumZ],
      [x, 0.25, 0.3],
      [x, k <= anchor ? 0.34 : 0.28, 0.3],
      [1 - x, 0.5, 0.3],
      [1 - x, 0.5, 0.3],
    ];
  });
  return runSourceOf(config, ["Li", "Li", "Li", "H", "He", "Ne", "Ne"], frames, fastatomsSearch());
}

function streamed(source: RunSource, first = 0): RunScene {
  const { header, delta, stream } = openIntervalStream(source, source.frames[0], {
    ...source.config.motion,
    history: true,
    drawing: false,
    startFrame: first === 0 ? undefined : source.frames[first],
  });
  const store = new RunStore(header);
  store.apply(delta);
  store.apply(stream.push(source.frames.slice(first + 1)));
  store.apply(stream.finish());
  return store.view();
}

function dashAnchor(run: RunScene, shown: number): number | undefined {
  const record = run.bonds.find(({ key }) => key === "3@0,0,0|4@0,0,0|1");
  return record?.segments.find(({ run }) => run.start <= shown && shown < (run.end ?? Infinity))?.run.firstLength;
}

it.each([
  [7, 0],
  [64, 3],
])("centering, image holds, and dash anchors exceed the R61 pre-roll at W = %s and m = %s", (window, debounce) => {
  const positions = anchors(window, debounce);
  const { shown, centerDecision } = positions;
  const inside = centeredDash(positions, 0.52);
  const outside = centeredDash(positions, 0.5);
  const options = { hysteresis: HYSTERESIS, debounce, history: true };
  const preRoll = 2 * (window - 1) + debounce;
  const first = shown - preRoll;
  expect(shown - centerDecision).toBe(3 * (window - 1));
  expect(inside.frames[0]).toEqual(outside.frames[0]);
  expect(inside.frames.slice(first)).toEqual(outside.frames.slice(first));

  // The last available center changes whether image zero starts. The image can stay held
  // through the start of the dash block, where the bond takes its first drawn length.
  const withImage = dashAnchor(compileRun(inside, options), shown);
  const withoutImage = dashAnchor(compileRun(outside, options), shown);
  expect(withImage).toBeCloseTo(0.9);
  expect(withoutImage).toBeCloseTo(0.3);
  expect(dashAnchor(streamed(inside), shown)).toBe(withImage);
  expect(dashAnchor(streamed(outside), shown)).toBe(withoutImage);
  const exact = runReach(inside, { ...options }).lead;
  const restart = Math.max(0, shown - exact);
  expect(dashAnchor(streamed(inside, restart), shown - restart)).toBe(withImage);
  const aligned = Math.max(0, shown - runReach(inside, options, shown).lead);
  const setup = { source: inside, head: inside.frames[0], options };
  const clipped = compileRange(setup, {
    from: shown,
    to: shown + 1,
    endOfFile: true,
    frames: inside.frames.slice(aligned),
  });
  const joined = new RunStore(clipped.header);
  joined.apply(clipped.delta, null, true);
  expect(dashAnchor(joined.view(), shown)).toBe(withImage);
  expect(dashAnchor(streamed(inside, centerDecision), shown - centerDecision)).toBe(withImage);
  expect(dashAnchor(streamed(inside, centerDecision + 1), shown - centerDecision - 1)).toBe(withoutImage);
  expect(dashAnchor(streamed(inside, first), preRoll)).toBe(withoutImage);
  expect(dashAnchor(streamed(inside, first + 1), preRoll - 1)).toBe(withoutImage);
});

it("composes active holds and lookaheads along the longest paths", () => {
  const { config, ...source } = centeredDash(anchors(7, 0), 0.52);
  const reach = (config: RunSource["config"], debounce = 0) =>
    runReach({ ...source, config }, { hysteresis: HYSTERESIS, debounce, history: true, paintAnchors: false });
  const centered = reach(config);
  const uncentered = { ...config, motion: { ...config.motion, keep_centered: false } };
  const solid = { ...uncentered, bonds: uncentered.bonds.map((rule) => ({ ...rule, style: "solid" as const })) };
  expect(centered).toEqual({ lead: 30, ahead: 0 });
  expect(reach(config, 3)).toEqual({ lead: 40, ahead: 10 });
  expect(reach(uncentered)).toEqual({ lead: 12, ahead: 0 });
  expect(reach(solid)).toEqual({ lead: 6, ahead: 0 });
  const locked = {
    ...solid,
    polyhedra: parseSceneConfig({ polyhedra: [{ center: "Li", ligands: ["He"], min: 0.2, max: 2 }] }).polyhedra,
  };
  expect(reach(locked)).toEqual({ lead: 12, ahead: 6 });
  expect(reach({ ...locked, polyhedra: [] })).toEqual({ lead: 6, ahead: 0 });
});

it("publishes the same exact records from independently searched slices", async () => {
  const source = centeredDash(anchors(7, 3), 0.52);
  const options = { ...source.config.motion, history: true, drawing: false };
  const head = source.frames[0];
  const setup = { source, head, options: { ...options, frameOne: prepareRange(source, head, options) } };
  const end = source.frames.length;
  for (const first of [0, 3]) {
    const frames = source.frames.slice(first);
    const input = { from: end - 3, to: end - 1, endOfFile: true };
    const raw = compileRange(setup, { ...input, frames });
    async function* searched() {
      for (let at = 0; at < frames.length; at += 7) yield rangeCandidates(setup)(frames.slice(at, at + 7));
    }
    const prepared = await compileIndexedRange(setup, { ...input, batches: searched() });
    assert(prepared);
    const delta = unpackRanges()(prepared.delta, prepared.publisher);
    expect({ ...prepared, delta }).toEqual(raw);
    expect(prepared.delta.translation).toEqual(streamed(source).translation.slice(input.from * 3, input.to * 3));
    const joined = new RunStore(prepared.header);
    joined.apply(delta, null, true);
    expect(dashAnchor(joined.view(), input.to - 1)).toEqual(dashAnchor(streamed(source), input.to - 1));
  }
});

it.each(["pair", "image"] as const)("needs the oldest %s start through a full W = 7 hold", (stage) => {
  const window = 7;
  const begin = 8;
  const shown = begin + window - 1;
  const pair = stage === "pair";
  const config = parseSceneConfig({
    cells: { whole_molecules: false },
    motion: { keep_centered: false, window, debounce: 0, hysteresis: HYSTERESIS },
    bonds: pair ? [{ a: "H", b: "He", min: 0.2, max: 1, complete: "none" }] : [],
  });
  const source = runSourceOf(
    config,
    pair ? ["H", "He"] : ["H"],
    Array.from({ length: shown + 1 }, (_, k): Vec3[] => {
      if (pair)
        return [
          [0.5, 0.5, 0.5],
          [k < begin ? 0.7 : k === begin ? 0.59 : 0.61, 0.5, 0.5],
        ];
      return [[k < begin ? 1.2 : k === begin ? 0.99 : 1.01, 0.5, 0.5]];
    }),
  );
  const options = { ...config.motion, history: true, paintAnchors: false, drawing: false };
  const setup = { source, options, head: source.frames[0] };
  const { lead } = runReach(source, options);
  expect(lead).toBe(window - 1);
  const at = (first: number) => {
    const { header, delta } = compileRange(setup, {
      from: shown,
      to: shown + 1,
      frames: source.frames.slice(first),
      endOfFile: true,
    });
    const store = new RunStore(header);
    store.apply(delta, null, true);
    const run = store.view();
    return COLLECTIONS.map((name) => [...run[name]].sort(compareKey));
  };
  const full = at(0);
  const collection = pair ? "bonds" : "atoms";
  expect(full[COLLECTIONS.indexOf(collection)].some(({ key }) => key.startsWith("0@0,0,0"))).toBe(true);
  expect(at(shown - lead)).toEqual(full);
  expect(at(shown - lead + 1)).not.toEqual(full);
});

it.each(["pair", "image"] as const)("reads the %s hold at the start of a dash block", (stage) => {
  const window = 7;
  const anchor = 3 * window;
  const decision = anchor - window + 1;
  const shown = anchor + window - 1;
  const config = parseSceneConfig({
    cells: { whole_molecules: false },
    motion: { keep_centered: false, window, debounce: 0, hysteresis: HYSTERESIS },
    bonds: [{ a: "H", b: "He", min: 0.2, max: 1, complete: "none", style: "dashed" }],
  });
  const source = runSourceOf(
    config,
    ["H", "He"],
    Array.from({ length: shown + 1 }, (_, k): Vec3[] => {
      const pair = stage === "pair";
      const x = pair ? 0.5 : k < decision ? 1.2 : k === decision || k > anchor ? 0.99 : 1.01;
      const length = pair
        ? k < decision
          ? 0.2
          : k === decision
            ? 0.09
            : k <= anchor
              ? 0.11
              : 0.08
        : k <= anchor
          ? 0.09
          : 0.08;
      return [
        [x, 0.3, 0.5],
        [x, 0.3 + length, 0.5],
      ];
    }),
  );
  const options = { ...config.motion, history: true, drawing: false };
  const setup = { source, options, head: source.frames[0] };
  const lead = runReach(source, options).lead;
  expect(lead).toBe(2 * (window - 1));
  const at = (first: number) => {
    const { delta } = compileRange(setup, {
      from: shown,
      to: shown + 1,
      frames: source.frames.slice(first),
      endOfFile: true,
    });
    const zero = delta.bonds.find(({ record }) => record.key === "0@0,0,0|1@0,0,0|0")!;
    return [...writesOf(zero.writes)][0].firstLength;
  };
  expect(at(0)).toBeCloseTo(stage === "pair" ? 1.1 : 0.9);
  expect(at(shown - lead)).toBe(at(0));
  expect(at(shown - lead + 1)).toBeCloseTo(0.8);
});

it("looks through the last frame of a locked hull's block", () => {
  const window = 7;
  const from = 2 * window;
  const to = from + 1;
  const config = parseSceneConfig({
    motion: { window, keep_centered: false, debounce: 0, hysteresis: HYSTERESIS },
    polyhedra: [{ center: "Fe", ligands: ["O"], min: 0.4, max: 2.4, min_coordination: 4 }],
  });
  const source = runSourceOf(
    config,
    ["Fe", "O", "O", "O", "O"],
    Array.from({ length: from + 2 * window }, (_, k) => {
      const line: Vec3[] = [
        [0.3, 0.5, 0.5],
        [0.4, 0.5, 0.5],
        [0.6, 0.5, 0.5],
        [0.7, 0.5, 0.5],
      ];
      const square: Vec3[] = [
        [0.3, 0.5, 0.5],
        [0.5, 0.4, 0.5],
        [0.5, 0.6, 0.5],
        [0.7, 0.5, 0.5],
      ];
      return [[0.5, 0.5, 0.5], ...(k === from + window - 1 ? square : line)];
    }),
  );
  const options = { ...config.motion, history: true, drawing: false };
  const setup = { source, options, head: source.frames[0] };
  const { lead, ahead } = runReach(source, options);
  expect(ahead).toBe(window - 1);
  const at = (end: number) =>
    compileRange(setup, { from, to, frames: source.frames.slice(from - lead, end), endOfFile: false });
  expect(at(to + ahead).delta.polyhedra).toHaveLength(1);
  expect(() => at(to + ahead - 1)).toThrow("Compile did not settle");
});

it.each(["centering", "images"] as const)(
  "uses the last decided partition for %s while the bridge atom flickers",
  (stage) => {
    const centered = stage === "centering";
    const window = 7;
    const debounce = 3;
    const decision = 10;
    const shown = decision + window - 1;
    const config = parseSceneConfig({
      cells: { whole_molecules: !centered, periodic: [true, true, false] },
      motion: { keep_centered: centered, window, debounce, hysteresis: HYSTERESIS },
      bonds: [{ a: "H", b: "He", min: 0.2, max: 1, complete: "none" }],
    });
    const source = runSourceOf(
      config,
      ["H", "H", "He"],
      Array.from({ length: shown + 3 }, (_, k): Vec3[] => {
        const far = k > decision && (k - decision) % 3 !== 2;
        const offset = centered ? 0 : 0.67;
        return [
          [0.3 + offset, 0.3, 0.3],
          [0.46 + offset, 0.3, 0.3],
          [0.38 + offset, 0.3, far ? 2_000_001 : 0.3],
        ];
      }),
      fastatomsSearch(),
    );
    const options = { ...config.motion, history: true };
    const setup = { source, options, head: source.frames[0] };
    const at = (first: number) => {
      const { delta } = compileRange(setup, {
        from: shown,
        to: shown + 1,
        frames: source.frames.slice(first),
        endOfFile: true,
      });
      return centered ? delta.translation[0] : Number(delta.atoms.some(({ record }) => record.key === "0@0,0,0"));
    };
    const partitionReach = window - 1 + debounce - 1;
    expect(at(0)).toBeCloseTo(centered ? 0.12 : 0);
    expect(at(shown - partitionReach)).toBe(at(0));
    expect(at(shown - partitionReach + 1)).toBeCloseTo(centered ? 0.2 : 1);
  },
);

it("reads a held hull's coverage when choosing a dash anchor", () => {
  const window = 7;
  const center = 21;
  expect(hullBlockPhase(center, 0, window)).toBe(1);
  const dashBlock = 4 * window;
  const hullBlock = dashBlock - window + 1;
  const decision = hullBlock - window + 1;
  const shown = dashBlock + window - 1;
  const config = parseSceneConfig({
    cells: { whole_molecules: false },
    motion: { keep_centered: false, window, debounce: 0, hysteresis: HYSTERESIS },
    bonds: [{ a: "Fe", b: "O", min: 0.2, max: 2.5, complete: "none", style: "dotted" }],
    polyhedra: [{ center: "Fe", ligands: ["O"], min: 0.3, max: 2, min_coordination: 4, hide_covered_bonds: true }],
  });
  const spectators = Array.from({ length: center }, (_, i): Vec3 => [0.1 + i * 0.01, 0.1, 0.1]);
  const source = runSourceOf(
    config,
    [...spectators.map(() => "Ne"), "Fe", "O", "O", "O", "O"],
    Array.from({ length: shown + 2 }, (_, k): Vec3[] => {
      const distance = k > decision && k <= hullBlock ? 0.22 : k <= dashBlock ? 0.18 : 0.12;
      const ligands: Vec3[] = [
        [0.5 + distance, 0.5, 0.5],
        [0.5 - distance, 0.5, 0.5],
        k === hullBlock ? [0.5, 0.5 + distance, 0.5] : [0.5 + distance - 0.01, 0.5, 0.5],
        k === hullBlock ? [0.5, 0.5 - distance, 0.5] : [0.5 - distance + 0.01, 0.5, 0.5],
      ];
      return [...spectators, [0.5, 0.5, 0.5], ...ligands];
    }),
  );
  const options = { ...config.motion, history: true, drawing: false };
  const setup = { source, options, head: source.frames[0] };
  const { lead } = runReach(source, options);
  expect(lead).toBe(3 * (window - 1));
  const at = (first: number) => {
    const { delta } = compileRange(setup, {
      from: shown,
      to: shown + 1,
      frames: source.frames.slice(first),
      endOfFile: true,
    });
    const bond = delta.bonds.find(({ record }) => record.key === "21@0,0,0|22@0,0,0|0")!;
    return [...writesOf(bond.writes)][0].firstLength;
  };
  expect(at(0)).toBeCloseTo(1.2);
  expect(at(shown - lead)).toBe(at(0));
  expect(at(shown - lead + 1)).toBeCloseTo(1.8);
});
