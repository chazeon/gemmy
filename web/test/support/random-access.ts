// Test-only: the random-access check (web/src/build/trajectory/frame-replay.ts) shared by its tests. A run is a file opened the
// way the page reads it (its source, decoder, every frame's ref, and frame 1's normalizer context and state). The sequential
// reference normalizes every frame in file order; the random access decodes every checkpoint and random ranges from the events
// and the bytes, and each frame must equal the reference bit for bit.
import { expect } from "vitest";
import { batchesOf } from "@/build/trajectory/frame-replay";
import { type FrameSource } from "@/build/trajectory/frame-source";
import { type ImageEvents } from "@/build/trajectory/image-events";
import { type Ref } from "@/build/trajectory/refs";
import { type Frame } from "@/core/model/frames";
import { normalizeDecodedNative } from "@/read/structure/normalize/normalize";
import { type Decoder, type NormalizeContext, type NormalizeState } from "@/read/structure/read-types";
import { CheckpointTable, decodeFrames, imageEventsOf } from "./replay-oracle";

export interface OpenRun {
  source: FrameSource;
  decoder: Decoder;
  // Every frame's ref: frame k at refs[k].
  refs: Ref[];
  context: NormalizeContext;
  head: Frame;
  state: NormalizeState;
}

// A seeded generator, so every run of a test sees the same numbers.
export function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The sequential reference: every frame normalized in file order, the state carried from batch to batch.
export async function sequential(run: OpenRun, batchBytes: number): Promise<Frame[]> {
  const frames: Frame[] = [run.head];
  let state = run.state;
  for (const batch of await batchesOf(run.source, run.refs.slice(1), batchBytes)) {
    const decoded = await run.decoder.decode(batch);
    const normalized = normalizeDecodedNative({ decoded, first: batch.first, context: run.context, state });
    if (normalized.failure !== null) throw new Error(normalized.failure.text);
    frames.push(...normalized.frames);
    state = normalized.state;
  }
  return frames;
}

const bytesOf = (view: ArrayBufferView) => Buffer.from(view.buffer, view.byteOffset, view.byteLength);

// Bit for bit: the frame's index, timestep, periodic axes, cell rows and origin, and the stored Float32 fractions and Int32 flags.
export function expectSameFrame(got: Frame, want: Frame, label: string): void {
  expect(got.index, label).toBe(want.index);
  expect(got.timestep, label).toBe(want.timestep);
  expect(got.rawPbc, label).toEqual(want.rawPbc);
  expect(bytesOf(got.cell.lattice).equals(bytesOf(want.cell.lattice)), `${label} lattice`).toBe(true);
  expect(bytesOf(got.cell.origin).equals(bytesOf(want.cell.origin)), `${label} origin`).toBe(true);
  expect(bytesOf(got.positions.fractions).equals(bytesOf(want.positions.fractions)), `${label} fractions`).toBe(true);
  expect(bytesOf(got.positions.imageFlags).equals(bytesOf(want.positions.imageFlags)), `${label} flags`).toBe(true);
}

// Random ranges over the frames (inclusive ends), from a generator of the seed's own.
export function rangesOf(frames: number, count: number, seed: number): [number, number][] {
  const rng = generator(seed);
  return Array.from({ length: count }, () => {
    const from = Math.floor(rng() * frames);
    const to = from + Math.floor(rng() * (frames - from));
    return [from, to];
  });
}

// The check: the events of the run, then for each checkpoint interval every checkpoint (and the frame the table resumes from)
// and random ranges, decoded and compared with the sequential reference. `exact` says whether the run has no events (its
// positions are exact as read, so the unwrap moves nothing); null asserts neither. Returns the events, for the caller's numbers.
export async function checkRandomAccess(run: OpenRun, exact: boolean | null): Promise<ImageEvents> {
  const frames = run.refs.length;
  const reference = await sequential(run, 1);
  const whole = await sequential(run, 2 ** 30);
  expect(reference.length).toBe(frames);
  reference.forEach((frame, k) => {
    expectSameFrame(whole[k], frame, `whole ${k}`);
  });
  // A case that says whether it has events must have frames with image flags, so it is not trivially unwrapped.
  if (exact !== null)
    expect(reference.some((frame) => frame.positions.imageFlags.some((flag) => flag !== 0))).toBe(true);
  const events = await imageEventsOf({
    source: run.source,
    decoder: run.decoder,
    refs: run.refs,
    context: run.context,
    head: run.state,
  });
  if (exact === true) expect(events.table.frames.length).toBe(0);
  if (exact === false) expect(events.table.frames.length).toBeGreaterThan(0);

  for (const interval of [3, 64]) {
    const table = new CheckpointTable(interval);
    for (let k = 0; k < frames; k++) {
      if (table.isDue(k)) table.add({ frame: k, ref: run.refs[k] });
    }
    // A burst of changes forces one more checkpoint in the middle of the run.
    const burst = Math.floor(frames / 2) + 1;
    table.addAdaptive({ frame: burst, ref: run.refs[burst] });
    // Every checkpoint is a start, and so is every frame the table resumes from (the nearest one at or before it).
    const starts = Array.from({ length: frames }, (_, k) => k).filter((k) => table.nearestAtOrBefore(k)?.frame === k);
    expect(starts.length).toBe(table.size);
    for (const from of starts) {
      const to = Math.min(frames - 1, from + 1 + ((from * 7) % 40));
      const got = await decodeFrames({
        source: run.source,
        decoder: run.decoder,
        refs: run.refs,
        context: run.context,
        events,
        from,
        to,
        batchBytes: 1,
      });
      expect(got.length).toBe(to - from + 1);
      got.forEach((frame, k) => {
        expectSameFrame(frame, reference[from + k], `interval ${interval} from ${from} frame ${from + k}`);
      });
    }
    for (const [from, to] of rangesOf(frames, 8, 100 + interval)) {
      const got = await decodeFrames({
        source: run.source,
        decoder: run.decoder,
        refs: run.refs,
        context: run.context,
        events,
        from,
        to,
      });
      expect(got.length).toBe(to - from + 1);
      got.forEach((frame, k) => {
        expectSameFrame(frame, reference[from + k], `range ${from}-${to} frame ${from + k}`);
      });
    }
  }
  return events;
}
