// The interval producer (engine/interval-run.ts) held to the oracle: every case of ORACLE_CASES at every batching, the settled
// run at each options, and the edits, equal the per-frame compile (docs/plans/phase-4-engine-review.md, step 4).
import { expect, it } from "vitest";
import { openIntervalStream } from "../support/interval-diagnostics";
import { settleInterval } from "../support/oracle/settle-interval";
import { describeOracle, type RunProducer } from "../support/run-oracle";
import { ORACLE_CASES } from "../support/run-oracle-cases";
import { NONE_PERIODIC, sourceOf } from "../support/run-oracle-fixtures";

const intervalProducer: RunProducer = {
  name: "interval",
  history: true,
  open(source, first, options) {
    const { stream, header, delta } = openIntervalStream(source, first, { ...options, drawing: false });
    return {
      header,
      delta,
      push: (frames) => stream.push(frames),
      finish: () => stream.finish(),
      restyle: (config) => stream.restyle(config),
      unstyled: () => stream.unstyledRun(),
    };
  },
  settle: (source, options) => settleInterval(source, options) as ReturnType<RunProducer["settle"]>,
};

describeOracle(ORACLE_CASES, intervalProducer);

it("seeds the machines once and skips a certified adaptive recheck", () => {
  const example = ORACLE_CASES.find(
    (item) => item.name === "an adaptive hull changes its faces while its ligands stay",
  );
  const { source } = example as (typeof ORACLE_CASES)[number];
  const { frames, search, ...context } = source;
  let searches = 0;
  const { stream, delta } = openIntervalStream(
    {
      ...context,
      search: {
        ...search,
        pairs: (cell, cutoff) => {
          searches++;
          return search.pairs(cell, cutoff);
        },
      },
    },
    frames[0],
    { hysteresis: 0.05, debounce: 3, history: true },
  );
  expect(searches).toBe(1);
  expect(delta.frameCount).toBe(1);
  const first = stream.metrics.hullChecks?.evaluated;
  stream.push([frames[1]]);
  expect(stream.metrics.hullChecks?.evaluated).toBe(first);
  expect(stream.metrics.hullChecks?.certified).toBeGreaterThan(0);
  stream.push(frames.slice(2));
  stream.finish();
  expect(stream.metrics.hullChecks?.evaluated).toBeGreaterThan(first as number);
});

it("restores an image that starts outside the Cartesian cuts", () => {
  const { frames, ...source } = sourceOf({
    config: { cell: { cartesian_limits: { x: [2, 4] } }, motion: { keep_centered: false } },
    elements: ["O"],
    periodic: NONE_PERIODIC,
    frames: [[[1, 3, 3]], [[3, 3, 3]], [[4.5, 3, 3]], [[3, 3, 3]]],
  });
  const { stream, delta } = openIntervalStream(source, frames[0], { hysteresis: 0.05, debounce: 3, history: true });
  expect(delta.atoms).toEqual([]);
  stream.push(frames.slice(1));
  stream.finish();
  expect(stream.unstyledRun().atoms[0].segments.map(({ run }) => run)).toEqual([
    { start: 1, end: 2 },
    { start: 3, end: 4 },
  ]);
});
