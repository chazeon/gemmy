// From the repository root:
//   web/node_modules/.bin/esbuild web/bench/window-differences.ts --bundle --platform=browser --format=esm '--external:node:*' --outfile=/tmp/window-differences.mjs
//   node /tmp/window-differences.mjs <dump or extended XYZ> <TOML or JSON config> [window ...]

import { fastatomsSearch } from "@/build/motion/pair-search";
import { type IntervalStream, openIntervalStream } from "../test/support/interval-diagnostics";
import { openWindowRead } from "./window-bench-read";
import { HullCounts } from "./window-hull-counts";
import { epochDifferences, MachineCounts, machineDifferences } from "./window-machine-counts";

async function measure(
  trajectory: string,
  configPath: string,
  policy: { window: number; baseline: HullCounts } | null,
) {
  const window = policy?.window ?? null;
  const read = await openWindowRead(trajectory, configPath);
  const { labels, vectors } = read;
  const config = window === null ? read.config : { ...read.config, motion: { ...read.config.motion, window } };
  const measurement = new MachineCounts(window === null);
  let stream!: IntervalStream;
  const hulls = new HullCounts(policy?.baseline.changes);
  let error: string | null = null;
  await read.run({
    opened(first, structure) {
      const opened = openIntervalStream({ config, structure, labels, vectors, search: fastatomsSearch() }, first, {
        ...config.motion,
        history: true,
        measurement,
      });
      stream = opened.stream;
      hulls.apply(opened.delta);
    },
    frames(batch) {
      hulls.apply(stream.push(batch.frames));
    },
    async installed() {},
    async ended(failure) {
      error = failure;
      if (failure === null) hulls.apply(stream.finish());
    },
  });
  if (error !== null) throw new Error(error);
  return { config, frames: hulls.frames, measurement, hulls, hullChecks: stream.metrics.hullChecks };
}

async function main([trajectory, configPath, ...requested]: string[]) {
  if (!trajectory || !configPath) throw new Error("usage: window-differences <trajectory> <config> [window ...]");
  const windows = requested.length === 0 ? [16, 32, 64, 128] : requested.map(Number);
  if (windows.some((window) => !Number.isSafeInteger(window) || window <= 0))
    throw new Error("Windows must be positive integers");
  const baseline = await measure(trajectory, configPath, null);
  const { frames, measurement } = baseline;
  console.log(
    JSON.stringify({
      frames,
      fullHistory: {
        epochs: measurement.epochCount,
        hullOccurrences: measurement.hullCount,
        hullChecks: baseline.hullChecks,
      },
    }),
  );
  for (const window of windows) {
    const next = await measure(trajectory, configPath, { window, baseline: baseline.hulls });
    if (next.frames !== frames) throw new Error("The trajectory's frame count changed between passes");
    console.log(
      JSON.stringify({
        window,
        ...machineDifferences(next.config, measurement, next.measurement, frames),
        pairsInBandLongerThanWindow: [...measurement.longestBand.values()].filter((length) => length > window).length,
        epochs: next.measurement.epochCount,
        epochDifferences: epochDifferences(measurement, next.measurement, frames),
        hullOccurrences: next.measurement.hullCount,
        hullChecks: next.hullChecks,
        framesWithDifferentDrawnHulls: next.hulls.different,
      }),
    );
  }
}

await main(process.argv.slice(2));
