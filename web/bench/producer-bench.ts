// Bundle with the same esbuild options as pooled-run-bench.ts.
// Run: node producer-bench.mjs <dump> <config> <frame count>

import { drawingConfig } from "@/build/motion/drawing-config";
import { fastatomsSearch } from "@/build/motion/pair-search";
import { type Frame } from "@/core/model/frames";
import { type IntervalStream, openIntervalStream } from "../test/support/interval-diagnostics";
import { openWindowRead } from "./window-bench-read";

const BATCH_FRAMES = 64;

async function measure(trajectory: string, configFile: string, total: number): Promise<void> {
  const read = await openWindowRead(trajectory, configFile);
  const config = drawingConfig(read.config);
  const pending: Frame[] = [];
  let accepted = 1;
  let settled = 0;
  let stream!: IntervalStream;
  let initial!: Record<string, number>;
  let producer = 0;
  let failure: string | null = null;

  function push(frames: Frame[]): void {
    const started = performance.now();
    stream.push(frames);
    producer += performance.now() - started;
  }

  await read.run({
    opened(head, structure) {
      const source = { config, structure, labels: read.labels, vectors: read.vectors, search: fastatomsSearch() };
      const options = { ...config.motion, history: true, pageMasks: true, range: { from: 0, to: total } };
      stream = openIntervalStream(source, head, options).stream;
      initial = stream.timings;
    },
    frames({ frames }) {
      accepted += frames.length;
      pending.push(...frames);
      while (pending.length >= BATCH_FRAMES) push(pending.splice(0, BATCH_FRAMES));
    },
    installed: () => Promise.resolve(),
    async ended(error) {
      failure = error;
      if (failure !== null) return;
      if (pending.length > 0) push(pending);
      const started = performance.now();
      settled = stream.finish().frameCount;
      producer += performance.now() - started;
    },
  });

  if (failure !== null || accepted !== total || settled !== total)
    throw new Error(failure ?? `Expected ${total} frames, accepted ${accepted} and settled ${settled}`);
  const { search, step } = stream.timings;
  const rest = accepted - 1;
  console.log(
    JSON.stringify({
      frameCount: accepted,
      producer: producer / rest,
      search: (search - initial.search) / rest,
      assembly: (step - initial.step) / rest,
    }),
  );
}

const [trajectory, configFile, count] = process.argv.slice(2);
if (!trajectory || !configFile || !count) throw new Error("Expected the trajectory, config and frame count");
await measure(trajectory, configFile, Number(count));
