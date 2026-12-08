import { resolvedPeriodic } from "@/build/config/config";
import { type RangeDelta } from "@/build/motion/run-protocol";
import { type Frame } from "@/core/model/frames";
import { openIntervalStream } from "./interval-run";
import { hasDashAnchors } from "./restart-reach";
import {
  frameSourceOf,
  machineOptionsOf,
  type PreparedFrame,
  type RunOptions,
  type StreamSource,
  sitesOf,
} from "./run";
import { candidatePolicyOf } from "./run-candidates";
import { type RunMeasurement } from "./run-measurement";
import { type RunStreamHeader } from "./run-types";
import { type FrameOneContext, frameOneContext, searchOf, seedStream } from "./stream-seed";
import { type FragmentPaint } from "./style-run";

export interface CompileRange {
  from: number;
  to: number;
}

export interface RangeInput extends CompileRange {
  endOfFile: boolean;
  expectedInput?: number;
  focused?: boolean;
  publisher?: number;
}

export interface CompiledRange extends CompileRange {
  header: RunStreamHeader;
  delta: RangeDelta;
  publisher: number;
  paint?: FragmentPaint;
}

interface RangeSetup {
  source: StreamSource;
  head: Frame;
  options: RangeOptions;
}

export type RangeOptions = RunOptions & {
  drawing?: boolean;
  pageMasks?: boolean;
  frameOne?: FrameOneContext;
  measurement?: RunMeasurement;
};

export function prepareRange(
  source: StreamSource,
  head: Frame,
  options: RunOptions & { startFrame?: PreparedFrame },
): FrameOneContext {
  return frameOneContext(seedStream(source, head, options));
}

// Search a decoded slice and return transferable rows with file indices.
export function rangeCandidates({ source, options }: Pick<RangeSetup, "source" | "options">) {
  const { config, structure, labels, search } = source;
  const { hysteresis } = machineOptionsOf(config, options);
  const { sites, periodic } = options.frameOne?.prepared ?? {
    sites: sitesOf(structure, labels, config),
    periodic: resolvedPeriodic(config.cell, structure.pbc),
  };
  const policy = candidatePolicyOf(config, sites, periodic, hysteresis);
  const batch = search.batch === undefined ? undefined : searchOf(policy, search);
  return (frames: readonly Frame[]): PreparedFrame[] => {
    const sources = frames.map(frameSourceOf);
    const inputs = sources.map(({ fractions, lattice }) => ({ fractional: fractions, lattice }));
    const skin = batch ?? searchOf(policy, search);
    const found = skin.prepare?.(inputs);
    return sources.map((source, k) => ({
      index: frames[k].index,
      source,
      candidates: found ? found[k] : skin.next(inputs[k]),
    }));
  };
}

export function openRange({ source, head, options }: RangeSetup, first: Frame | PreparedFrame, range: CompileRange) {
  return openIntervalStream(source, head, {
    ...options,
    startFrame: first,
    range,
    bondAnchors: hasDashAnchors(source.config, options),
  });
}

export interface RangePublication {
  pieceFrames?: number;
  publish?: (range: CompiledRange) => void | Promise<void>;
  facts?: boolean;
  reserve?: (range: CompileRange) => Promise<void>;
}

// Publish only decisions below the history stream’s final watermark.
export async function compileIndexedRange(
  setup: RangeSetup,
  {
    from,
    to,
    endOfFile,
    expectedInput,
    focused,
    publisher,
    batches,
  }: RangeInput & { batches: AsyncIterable<(Frame | PreparedFrame)[]> },
  { pieceFrames = Infinity, publish, facts, reserve }: RangePublication = {},
): Promise<CompiledRange | null> {
  const input = batches[Symbol.asyncIterator]();
  try {
    let first = (await input.next()).value;
    const headEnd = from + (focused ? 1 : pieceFrames);
    const captureHeld = (frame: number) => frame === from || (frame - headEnd) % pieceFrames === 0;
    const options = { ...setup.options, captureHeld: publish && setup.options.history ? captureHeld : undefined };
    const { stream, header } = openRange({ ...setup, options }, first![0], { from, to });
    stream.push(first!.slice(1));
    let start = from;
    let limit = to;
    let received = first!.at(-1)!.index + 1;
    first = undefined;
    let latest: CompiledRange | null = null;
    const pieceEnd = () => Math.min(start === from ? headEnd : start + pieceFrames, limit);
    const flush = async () => {
      for (let end = pieceEnd(); start < end && end <= stream.through; end = pieceEnd()) {
        if (reserve !== undefined) await reserve({ from: start, to: end });
        const output = stream.range(start, end, facts);
        const piece = {
          from: start,
          to: end,
          publisher: publisher ?? from,
          header: { ...header, bondReach: [...header.bondReach] },
          ...output,
        };
        if (publish === undefined) latest = piece;
        else await publish(piece);
        start = end;
      }
    };
    await flush();
    for (;;) {
      const batch = await input.next();
      if (batch.done) break;
      received = batch.value.at(-1)!.index + 1;
      stream.push(batch.value);
      await flush();
    }
    const truncated = expectedInput !== undefined && received < expectedInput;
    if (truncated) limit = Math.min(limit, received);
    if (endOfFile || truncated) stream.finish();
    await flush();
    if (start !== limit) throw new Error(`Compile did not settle through frame ${limit}`);
    return latest;
  } finally {
    await input.return?.();
  }
}
