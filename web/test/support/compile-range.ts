import { type CompiledRange, type CompileRange, openRange } from "@/build/engine/compile-range";
import { type PreparedFrame } from "@/build/engine/run";
import { type Frame } from "@/core/model/frames";
import { unpackRanges } from "./range-delta";
import { type RunDelta } from "./run-delta";

const COMPILE_BATCH_FRAMES = 64;

export function compileRange(
  setup: Parameters<typeof openRange>[0],
  { from, to, frames, endOfFile }: CompileRange & { frames: (Frame | PreparedFrame)[]; endOfFile: boolean },
): Omit<CompiledRange, "delta"> & { delta: RunDelta } {
  const { stream, header } = openRange(setup, frames[0], { from, to });
  for (let at = 1; at < frames.length; at += COMPILE_BATCH_FRAMES) {
    stream.push(frames.slice(at, at + COMPILE_BATCH_FRAMES));
  }
  if (endOfFile) stream.finish();
  const { delta, paint } = stream.range(from, to);
  return { from, to, header, publisher: from, delta: unpackRanges()(delta, from), paint };
}
