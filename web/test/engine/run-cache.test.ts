// The run's cache (phase-4 contract §5.1, R23 decision 3): each edit does the work its class asks and no more, and the result
// equals a fresh compileRun under the edited config. The searches are counted at the injected search (one `far` call a frame),
// the machine runs at the link machines (one `machinesFrom` call each time the machines settle).
import { describe, expect, it, vi } from "vitest";
import { type RunOptions } from "@/build/engine/run";
import { compileRun, type RunSource } from "../support/oracle/compile-run";
import { createRunCache } from "../support/oracle/run-cache";
import { machinesFrom } from "../support/oracle/run-machines";
import { countingSearch, driftConfig, driftSource } from "../support/run-drift";

vi.mock("../support/oracle/run-machines", async (original) => {
  const module = await original<typeof import("../support/oracle/run-machines")>();
  return { ...module, machinesFrom: vi.fn(module.machinesFrom) };
});

const FRAMES = [0, 1, 2, 3, 4, 5, 6, 7];
const RUN: RunOptions = { hysteresis: 0.2, debounce: 2, history: true };
const settlements = () => vi.mocked(machinesFrom).mock.calls.length;

// A source over the drifting case with a counting search; its frames are the same objects whatever the config.
function sourceWith(patch: Record<string, unknown> = {}): { source: RunSource; searches: () => number } {
  const search = countingSearch();
  return { source: driftSource(FRAMES, driftConfig(patch), search), searches: search.searches };
}

// The run under the edit, compiled over the cache the first compile filled, and a fresh compile of the same: the work the
// edit did and whether the two agree.
function edited(patch: Record<string, unknown>, options: RunOptions = RUN) {
  const cache = createRunCache(0);
  const first = sourceWith();
  compileRun(first.source, RUN, cache);
  const before = { searches: first.searches(), settled: settlements() };
  const next = sourceWith(patch);
  const run = compileRun(next.source, options, cache);
  const work = { searches: next.searches(), settled: settlements() - before.settled };
  const fresh = compileRun(sourceWith(patch).source, options);
  return { run, fresh, work, frames: FRAMES.length };
}

describe("the run's cache", () => {
  it("searches every frame and settles the machines once on a first compile", () => {
    vi.mocked(machinesFrom).mockClear();
    const { source, searches } = sourceWith();
    compileRun(source, RUN, createRunCache(0));
    expect(searches()).toBe(FRAMES.length);
    expect(settlements()).toBe(1);
  });

  it("searches the resident frames again on a candidate edit, and equals a fresh compile", () => {
    vi.mocked(machinesFrom).mockClear();
    const { run, fresh, work, frames } = edited({
      bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.95 }],
    });
    expect(work).toEqual({ searches: frames, settled: 1 });
    expect(run).toEqual(fresh);
  });

  it("searches again when the periodic axes change: they are candidate inputs", () => {
    vi.mocked(machinesFrom).mockClear();
    const { run, fresh, work, frames } = edited({ cells: { whole_molecules: false, periodic: [true, true, false] } });
    expect(work.searches).toBe(frames);
    expect(run).toEqual(fresh);
  });

  it("reuses the candidates on a tuning edit within their reach, settling the machines again", () => {
    vi.mocked(machinesFrom).mockClear();
    const { run, fresh, work } = edited({}, { hysteresis: 0.1, debounce: 3, history: true });
    expect(work).toEqual({ searches: 0, settled: 1 });
    expect(run).toEqual(fresh);
  });

  it("searches again on a tuning edit that grows the reach, and equals a fresh compile", () => {
    vi.mocked(machinesFrom).mockClear();
    const { run, fresh, work, frames } = edited({}, { hysteresis: 0.3, debounce: 2, history: true });
    expect(work).toEqual({ searches: frames, settled: 1 });
    expect(run).toEqual(fresh);
  });

  it("reuses a reach grown earlier when the hysteresis comes back down", () => {
    const cache = createRunCache(0);
    const wide = sourceWith();
    compileRun(wide.source, { hysteresis: 0.3, debounce: 2, history: true }, cache);
    vi.mocked(machinesFrom).mockClear();
    const narrow = sourceWith();
    const run = compileRun(narrow.source, RUN, cache);
    expect(narrow.searches()).toBe(0);
    expect(run).toEqual(compileRun(sourceWith().source, RUN));
  });

  it("reuses the settled machine runs on an assembly edit, equal to a fresh compile", () => {
    vi.mocked(machinesFrom).mockClear();
    const { run, fresh, work } = edited({ motion: { keep_centered: false } });
    expect(work).toEqual({ searches: 0, settled: 0 });
    expect(run).not.toEqual(compileRun(sourceWith().source, RUN));
    expect(run).toEqual(fresh);
  });

  it("does not reuse the cache of another read", () => {
    const stale = createRunCache(0);
    compileRun(sourceWith().source, RUN, stale);
    const next = sourceWith();
    const run = compileRun(next.source, RUN, createRunCache(1));
    expect(next.searches()).toBe(FRAMES.length);
    expect(run).toEqual(compileRun(sourceWith().source, RUN));
  });
});
