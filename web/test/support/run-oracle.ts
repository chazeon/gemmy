// Test-only (the interval engine's oracle tests, docs/plans/phase-4-engine-review.md step 1): the harness the interval engine is
// held to. A case is a source and the options it is run at. The harness streams the source in batches through a *producer*
// (today the production stream and settle, later the interval engine's), applies each delta both with the pure `applyDelta` and
// with the page's `RunStore`, and compares:
//   - every history-off prefix with the full per-frame oracle (`compileRun` with `history: false` over the same frames), its
//     fact segments (the unstyled run a paint edit resolves again), and the documents `sampleRun` draws at every frame and between
//     frames, and at the end each frame with `compileFrame(k)`;
//   - the settled output with `compileRun` with history on at the same h and m, and the same through an edit (paint, tuning)
//     that reuses what the producer kept, with the searches the edit may do counted.
// Each comparison names the first differing key and frame (run-oracle-diff.ts).
import { describe, expect, it } from "vitest";
import { type SceneConfig } from "@/build/config/config";
import { type RunOptions, type StreamSource } from "@/build/engine/run";
import { type RunScene, type RunStreamHeader, runOf } from "@/build/engine/run-types";
import { sampleRun } from "@/build/engine/sample";
import { type UnstyledRun } from "@/build/engine/style-run";
import { type Frame } from "@/core/model/frames";
import { type Scene } from "@/core/model/scene";
import { applyDelta } from "./apply-delta";
import { compileFrame, compileRun, type OracleEdit, type RunSource } from "./oracle/compile-run";
import { createRunCache } from "./oracle/run-cache";
import { openRunStream } from "./oracle/run-stream";
import { clipRun, closeOpen } from "./run-clip";
import { type RunDelta } from "./run-delta";
import { countingSearch } from "./run-drift";
import { describeDifference, diffRuns, diffScenes, type RunLike } from "./run-oracle-diff";
import { RunStore } from "./run-store";

export { type Difference, describeDifference, diffRuns, diffScenes } from "./run-oracle-diff";

// ---- What a producer is ------------------------------------------------------------------------------------------------------

// An opened stream: the header and frame 1's delta, `push` for the later frames, and, where the producer has them, a paint edit
// (`restyle`) and the unstyled run (the records with the facts a paint edit resolves again).
export interface StreamHandle {
  header: RunStreamHeader;
  delta: RunDelta;
  push(frames: readonly Frame[]): RunDelta;
  // The read is over (a stream that looks ahead): what the last frames' debounces were waiting on is decided.
  finish?(): RunDelta;
  restyle?(config: SceneConfig): RunScene;
  unstyled?(): UnstyledRun;
}

// A settled run and the edits made over what it kept: `edit` compiles the source again under the edit's class and options,
// reusing what the first settle kept (the candidates, the machine runs, the unstyled run).
export interface SettleHandle {
  run: RunScene;
  edit(source: RunSource, options: RunOptions, editClass: OracleEdit): RunScene;
}

export interface RunProducer {
  readonly name: string;
  // Whether the stream keeps history and looks ahead of the frames it has read (the interval engine's): it is held to the whole
  // run at each of a case's options. A stream without history is held to the history-off run only.
  readonly history: boolean;
  open(source: StreamSource, first: Frame, options: RunOptions): StreamHandle;
  settle(source: RunSource, options: RunOptions): SettleHandle;
}

// Today's path: the per-frame stream (run-stream.ts) and the settle that compiles every frame (compileRun over one cache).
export const PRODUCTION: RunProducer = {
  name: "production",
  history: false,
  open(source, first) {
    const { stream, header, delta } = openRunStream(source, first);
    return {
      header,
      delta,
      push: (frames) => stream.push(frames),
      restyle: (config) => stream.restyle(config),
      unstyled: () => (stream as unknown as { unstyledRun(): UnstyledRun }).unstyledRun(),
    };
  },
  settle(source, options) {
    const cache = createRunCache(0);
    const run = compileRun(source, options, cache);
    return { run, edit: (next, nextOptions, editClass) => compileRun(next, nextOptions, cache, editClass) };
  },
};

// ---- Cases -------------------------------------------------------------------------------------------------------------------

// An edit made after the settle. `searches` is what the edit may search: "none" (the frames' candidates are reused, as a paint
// edit and a tuning edit within the reach do) or "any" (a tuning edit beyond the reach, or a candidate edit, may search again).
export interface CaseEdit {
  name: string;
  editClass: OracleEdit;
  config?: SceneConfig;
  options?: RunOptions;
  searches: "none" | "any";
}

// The facts a case's trigger check reads: the history-off run over every frame, the run settled at the case's first options, and
// the source.
export interface CaseFacts {
  plain: RunScene;
  settled: RunScene;
  source: RunSource;
}

export interface OracleCase {
  // An exact watermark when a locked block needs lookahead even at zero debounce.
  finalAtZeroDebounce?: (read: number) => number;
  name: string;
  // The review rows (docs/plans/phase-4-engine-review.md, section 1) or the extra cases this fixture covers.
  rows: readonly string[];
  source: RunSource;
  // The options the settled run is compared at (history on). Default: h 0.2 with m 2, and h 0 with m 0.
  options?: readonly RunOptions[];
  // The sizes of the pushes after frame 1, one list per batching. Default: one at a time, seven at a time, and the whole run.
  batches?: readonly (readonly number[])[];
  edits?: readonly CaseEdit[];
  // A paint edit made mid-stream, once the run has at least `at` frames: the stream searches nothing, and the frames before and
  // after it equal the history-off run under `config`. The pushes are the first two batchings.
  paint?: { at: number; config: SceneConfig };
  // Checks that the fixture builds the counterexample it names, on the oracle's own runs (no producer involved).
  triggers(facts: CaseFacts): void;
}

export const PLAIN: RunOptions = { hysteresis: 0, debounce: 0, history: false };
export const DEFAULT_OPTIONS: readonly RunOptions[] = [
  { hysteresis: 0.2, debounce: 2, history: true },
  { hysteresis: 0, debounce: 0, history: true },
];

// The sizes of the pushes that take `rest` frames in groups of `size`.
export function splitsOf(rest: number, size: number): number[] {
  const sizes: number[] = [];
  for (let left = rest; left > 0; left -= size) sizes.push(Math.min(size, left));
  return sizes;
}

export function batchesOf(oracleCase: OracleCase): readonly (readonly number[])[] {
  if (oracleCase.batches !== undefined) return oracleCase.batches;
  const rest = oracleCase.source.frames.length - 1;
  const all = [splitsOf(rest, 1), splitsOf(rest, 7), [rest]].filter((sizes) => sizes.length > 0);
  return all.filter((sizes, i) => all.findIndex((other) => other.join("+") === sizes.join("+")) === i);
}

// ---- Comparisons -------------------------------------------------------------------------------------------------------------

function sameRun(label: string, actual: RunLike, expected: RunLike): void {
  const difference = diffRuns(actual, expected);
  if (difference !== null) throw new Error(`${label}: ${describeDifference(difference)}`);
}

function sameScene(label: string, actual: Scene, expected: Scene, k: number): void {
  const difference = diffScenes(actual, expected, k);
  if (difference !== null) throw new Error(`${label}: ${describeDifference(difference)}`);
}

// The samples compared at a prefix: every frame at alpha 0, and every interval at alpha 0.5 and 0.25.
function sampleAll(
  label: string,
  views: { name: string; run: RunScene }[],
  frames: readonly Frame[],
  expected: RunScene,
): void {
  for (let k = 0; k < expected.frameCount; k++) {
    for (const alphaEff of k + 1 < expected.frameCount ? [0, 0.5, 0.25] : [0]) {
      const sample = { topologyRevision: 0, styleRevision: 0, k, alphaEff };
      const oracle = sampleRun(expected, frames, sample);
      for (const view of views) {
        const name = `${label}: sampleRun(${view.name}, k ${k}, alpha ${alphaEff})`;
        sameScene(name, sampleRun(view.run, frames, sample), oracle, k);
      }
    }
  }
}

// A frame alone (compileFrame) against the run's sample: the same drawn records by key and payload, within rounding (compileFrame
// places each point itself, so a position may differ in the last digits).
function sameFrameAlone(label: string, alone: Scene, sampled: Scene, k: number): void {
  const round = (value: unknown): unknown => {
    if (typeof value === "number") return Math.round(value * 1e9) / 1e9 + 0;
    if (Array.isArray(value)) return value.map(round);
    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, round(inner)]));
    }
    return value;
  };
  const difference = diffScenes(round(alone) as Scene, round(sampled) as Scene, k);
  if (difference !== null) throw new Error(`${label}: ${describeDifference(difference)}`);
}

// Streams the case through the producer in the pushes of `sizes` and compares every prefix with the oracle (see the file's head).
// The stream's frames are final through its limit, which can lag the frames read by the lookahead (R50), so each prefix is the
// whole run (`compileRun` at `options` over every frame) cut to the limit; after the last push the stream is finished and equals
// the whole run. Throws an Error naming the first difference. With `paint` (a prefix length and a config), the stream is
// restyled once the run has at least that many frames, searching nothing, and compared against the run under the new config.
export function checkStream(
  oracleCase: OracleCase,
  producer: RunProducer,
  sizes: readonly number[],
  paint?: { at: number; config: SceneConfig },
  options: RunOptions = PLAIN,
): void {
  const counted = countingSearch(oracleCase.source.search);
  const source: RunSource = { ...oracleCase.source, search: counted };
  const label = `${oracleCase.name} [${producer.name}, pushed as ${sizes.join("+") || "frame 1 only"}, h ${options.hysteresis}, m ${options.debounce}${options.history ? "" : ", no history"}]`;
  const [first, ...rest] = source.frames;
  const handle = producer.open(source, first, options);
  const store = new RunStore(handle.header);
  let applied = applyDelta(runOf(handle.header), handle.delta);
  store.apply(handle.delta);
  let read = 1;
  let config = source.config;
  let painted = false;
  // The oracle compiles with the case's own search, so the stream's searches are the only ones the counter sees.
  const wholes = new Map<SceneConfig, { run: RunScene; unstyled: UnstyledRun }>();
  const whole = () => {
    let made = wholes.get(config);
    if (made === undefined) {
      const cache = createRunCache(0);
      const run = compileRun({ ...source, config, search: oracleCase.source.search }, options, cache);
      made = { run, unstyled: cache.unstyled as UnstyledRun };
      wholes.set(config, made);
    }
    return made;
  };

  const compare = (at: string): void => {
    const limit = applied.frameCount;
    const here = `${label}, ${limit} of ${read} frames final ${at}`;
    expect(limit, `${here}: the limit is within the read`).toBeLessThanOrEqual(read);
    if (options.debounce === 0 && producer.history) {
      const expectedFinal = options.history ? (oracleCase.finalAtZeroDebounce?.(read) ?? read) : read;
      expect(limit, `${here}: the exact watermark at m 0`).toBe(expectedFinal);
    }
    const { run, unstyled } = whole();
    const expected = clipRun(run, limit, applied);
    sameRun(`${here}: applyDelta`, closeOpen(applied), expected);
    sameRun(`${here}: RunStore`, closeOpen(store.view()), expected);
    if (handle.unstyled !== undefined) {
      const facts = handle.unstyled();
      sameRun(`${here}: fact segments`, facts, clipRun(unstyled, limit, facts));
    }
    const views = [
      { name: "applyDelta", run: applied },
      { name: "RunStore", run: store.view() },
    ];
    sampleAll(here, views, source.frames.slice(0, limit), expected);
  };

  const push = (delta: RunDelta, what: string): void => {
    store.apply(delta);
    applied = applyDelta(applied, delta);
    compare(what);
  };

  compare("(after frame 1)");
  let at = 0;
  for (const size of sizes) {
    const frames = rest.slice(at, at + size);
    at += size;
    read += size;
    push(handle.push(frames), `(after a push of ${size})`);
    if (paint !== undefined && !painted && applied.frameCount >= paint.at) {
      if (handle.restyle === undefined) throw new Error(`${label}: the producer has no restyle`);
      const before = counted.searches();
      const restyled = handle.restyle(paint.config);
      if (counted.searches() !== before) {
        throw new Error(`${label}: a paint edit searched (${counted.searches() - before} frames)`);
      }
      const { materials, atoms, bonds, polyhedra, clusters, arrows } = restyled;
      store.restyle({ materials, atoms, bonds, polyhedra, clusters, arrows });
      applied = { ...applied, materials, atoms, bonds, polyhedra, clusters, arrows };
      config = paint.config;
      painted = true;
      compare("(after the paint edit)");
    }
  }
  expect(read, `${label}: the pushes cover the run`).toBe(source.frames.length);
  if (handle.finish !== undefined) {
    push(handle.finish(), "(after the end of the read)");
    expect(applied.frameCount, `${label}: the end of the read makes every frame final`).toBe(source.frames.length);
  }
  // Each frame alone against the run: compileFrame(k) is frame k of the history-off run without the others.
  if (options.history) return;
  const sampled = whole().run;
  for (let k = 0; k < source.frames.length; k++) {
    const sample = { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 };
    const alone = compileFrame(k, { ...source, config, search: oracleCase.source.search });
    sameFrameAlone(`${label}: compileFrame(${k})`, alone, sampleRun(sampled, source.frames, sample), k);
  }
}

// The settled run at `options` against the compile of every frame with history on.
export function checkSettle(oracleCase: OracleCase, producer: RunProducer, options: RunOptions): void {
  const label = `${oracleCase.name} [${producer.name}, settled at h ${options.hysteresis}, m ${options.debounce}]`;
  const settled = producer.settle(oracleCase.source, options);
  const expected = compileRun(oracleCase.source, options);
  sameRun(`${label}: the settled run`, settled.run, expected);
  sampleAll(`${label}: the settled run`, [{ name: "settled", run: settled.run }], oracleCase.source.frames, expected);
}

// An edit made over what the settle at `base` kept, against a fresh compile under the edited config and options.
export function checkEdit(oracleCase: OracleCase, producer: RunProducer, base: RunOptions, edit: CaseEdit): void {
  const label = `${oracleCase.name} [${producer.name}, edit ${edit.name}]`;
  const counted = countingSearch(oracleCase.source.search);
  const source: RunSource = { ...oracleCase.source, search: counted };
  const settled = producer.settle(source, base);
  const before = counted.searches();
  const next: RunSource = { ...source, config: edit.config ?? source.config };
  const options = edit.options ?? base;
  const edited = settled.edit(next, options, edit.editClass);
  const searched = counted.searches() - before;
  if (edit.searches === "none" && searched !== 0) {
    throw new Error(`${label}: the edit searched ${searched} frames, and it may search none`);
  }
  const expected = compileRun({ ...oracleCase.source, config: edit.config ?? source.config }, options);
  sameRun(`${label}: the edited run`, edited, expected);
  sampleAll(`${label}: the edited run`, [{ name: "edited", run: edited }], oracleCase.source.frames, expected);
}

// ---- Registering the cases ---------------------------------------------------------------------------------------------------

// The tests of the cases against a producer: each batching of each case, the settled run at each options, and each edit. Step 4
// calls this with the interval engine's producer on the same cases.
export function describeOracle(cases: readonly OracleCase[], producer: RunProducer): void {
  describe(`the oracle against ${producer.name}`, () => {
    for (const oracleCase of cases) {
      describe(oracleCase.name, () => {
        for (const sizes of batchesOf(oracleCase)) {
          it(`streams as ${sizes.join("+")}: every prefix equals the per-frame oracle`, () => {
            checkStream(oracleCase, producer, sizes);
          });
          if (!producer.history) continue;
          for (const options of oracleCase.options ?? DEFAULT_OPTIONS) {
            it(`streams as ${sizes.join("+")} at h ${options.hysteresis}, m ${options.debounce}: every final prefix equals the settled run`, () => {
              checkStream(oracleCase, producer, sizes, undefined, options);
            });
          }
        }
        const { paint } = oracleCase;
        if (paint !== undefined) {
          for (const sizes of batchesOf(oracleCase).slice(0, 2)) {
            it(`streams as ${sizes.join("+")} with a paint edit at ${paint.at} frames`, () => {
              checkStream(oracleCase, producer, sizes, paint);
            });
          }
        }
        for (const options of oracleCase.options ?? DEFAULT_OPTIONS) {
          it(`settles at h ${options.hysteresis}, m ${options.debounce} as compileRun with history does`, () => {
            checkSettle(oracleCase, producer, options);
          });
        }
        for (const edit of oracleCase.edits ?? []) {
          it(`edits (${edit.name}) as a fresh compile does`, () => {
            checkEdit(oracleCase, producer, (oracleCase.options ?? DEFAULT_OPTIONS)[0], edit);
          });
        }
      });
    }
  });
}

// The cases' own checks that each fixture builds the counterexample it names. They read the oracle's runs only, so they run
// once, whatever the producer.
export function describeTriggers(cases: readonly OracleCase[]): void {
  describe("each oracle fixture builds its counterexample", () => {
    for (const oracleCase of cases) {
      it(`${oracleCase.name} (${oracleCase.rows.join("; ")})`, () => {
        const options = (oracleCase.options ?? DEFAULT_OPTIONS)[0];
        oracleCase.triggers({
          plain: compileRun(oracleCase.source, PLAIN),
          settled: compileRun(oracleCase.source, options),
          source: oracleCase.source,
        });
      });
    }
  });
}
