import { namedMessage } from "../../src/core/errors";
import { type ReadFailure } from "../../src/core/model/trajectory";
import { openSource } from "../../src/read/gzip/source";
import { createDecoder } from "../../src/read/structure/decode";
import { fastatomsReaders } from "../../src/read/structure/fastatoms-readers";
import { type HeadResult, handoffOf, readHead } from "../../src/read/structure/head";
import { type ReadStructureOptions } from "../../src/read/structure/read-prep";
import { type Structure } from "../../src/read/structure/structure";

// Test-only: the head the page reads a text file with (readHead over the file, with the options' answers). A prompt is an error:
// the tests that use this give the file its format and types.
export async function pageHead(file: Blob, options: ReadStructureOptions): Promise<HeadResult> {
  const answers = { format: options.format ?? null, configTypes: options.configTypes, pageTypes: options.pageTypes };
  const read = await readHead(await openSource(file), options.fileName, answers, fastatomsReaders);
  if (read.kind === "format") throw new Error(`${options.fileName}: no format fits it`);
  return read.kind === "types" ? read.head : read;
}

import { type TrajectoryFrame, trajectoryFrame } from "@/core/model/frames";
import { TextFrameSource } from "../../src/build/trajectory/frame-source";
import { createStop } from "../../src/build/trajectory/stop";
import { type Frame } from "../../src/core/model/frames";
import { type FrameRef } from "../../src/read/scan/types";
import { neighborSource } from "../../src/read/structure/neighbors";
import { normalizationChoices, normalizeBatch, normalizeHead } from "../../src/read/structure/normalize/normalize";
import { type NormalizeState } from "../../src/read/structure/read-types";
import { type UnwrapForest, unwrapForestOf } from "../../src/read/structure/unwrap-forest";

// What a reference read gives: frame 1 as the page's compile reads it, the frames the read kept, the note of a cut last
// frame, and the text of the failure that ended the read, when one did (the frames before it are kept: R-b).
export interface ReferenceRead {
  structure: Structure;
  frames: TrajectoryFrame[];
  note: string | null;
  failure: string | null;
}

// Test-only (the reference read): a whole text read in one piece through the same stages the page's read runs (the source's
// head and batches, one decoder, normalizeHead and normalizeBatch with the state carried), one after another in this
// process, `perBatch` frames to a batch. Every other read is held to it. A failure of frame 1 is thrown (it has no frames);
// a later failure is the result's `failure`, after the frames before it. `periodicOf` maps frame 1's own periodic axes to the config's.
export async function readTrajectoryFrames(
  text: string,
  options: ReadStructureOptions,
  perBatch = 64,
  periodicOf: (pbc: [boolean, boolean, boolean]) => [boolean, boolean, boolean] = (pbc) => pbc,
): Promise<ReferenceRead> {
  const name = options.fileName;
  const file = new Blob([new TextEncoder().encode(text)]);
  const head = await pageHead(file, options);
  const source = new TextFrameSource(name, file, await openSource(file), handoffOf(head));
  const { structure } = head;
  const refs: FrameRef[] = [];
  let failure: ReadFailure | null = null;
  let scanFailure: ReadFailure | null = null;
  try {
    for await (const found of source.index(createStop())) refs.push(...(found as FrameRef[]));
  } catch (error) {
    scanFailure = { frame: refs.length, stage: "scan", text: error instanceof Error ? error.message : String(error) };
  }
  const decoder = await createDecoder(head.setup);
  try {
    const choices = {
      ...normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }),
      periodic: periodicOf(structure.pbc),
    };
    const opened = normalizeHead(head.first, choices, name, neighborSource);
    if ("failure" in opened) throw new Error(namedMessage(name, opened.failure.text));
    const frames: Frame[] = [opened.frame];
    let state: NormalizeState = opened.state;
    for (let at = 0; at < refs.length; at += perBatch) {
      const batch = await source.batchOf(refs.slice(at, at + perBatch), headerOf(refs.slice(at, at + perBatch)));
      const result = await decoder.decode(batch);
      let first = batch.first;
      let ended: ReadFailure | null = null;
      for (const run of result.runs) {
        const normalized = normalizeBatch(run, first, opened.context, state);
        frames.push(...normalized.frames);
        state = normalized.state;
        first += run.frames.count;
        ended = normalized.failure;
        if (ended !== null) break;
      }
      ended ??= result.failure;
      if (ended !== null) {
        failure = ended;
        break;
      }
    }
    failure ??= scanFailure;
    const end = source.end;
    const note =
      end?.droppedTail === true
        ? `${name}: the last frame is cut short and was dropped; ${refCount(end.frames)} kept`
        : null;
    return {
      structure,
      frames: frames.map((frame) => trajectoryFrame(frame)),
      note,
      failure: failure === null ? null : namedMessage(name, failure.text),
    };
  } finally {
    decoder.close();
  }
}

// The header outside a batch's spans that governs its frames (an XDATCAR's fixed-cell frames share one), or null.
function headerOf(refs: readonly FrameRef[]) {
  return refs.find((ref) => ref.header !== null && ref.header.start !== ref.start)?.header ?? null;
}

export function refCount(count: number): string {
  return count === 1 ? "1 frame" : `${count} frames`;
}

// Test-only (the trajectory reader): the reference read as plain arrays; a failure is thrown with its text, as the page's
// read reports it.
export async function readTrajectoryPlain(text: string, options: ReadStructureOptions) {
  const trajectory = await readTrajectoryPrefix(text, options);
  if (trajectory.failure !== null) throw new Error(trajectory.failure);
  return trajectory;
}

// Test-only (the trajectory reader): the reference read as plain arrays, with the failure (if any) as a value and the frames
// before it.
export async function readTrajectoryPrefix(text: string, options: ReadStructureOptions) {
  const trajectory = await readTrajectoryFrames(text, options);
  return {
    ...trajectory,
    frames: trajectory.frames.map((frame) => ({ ...frame, fractional: Array.from(frame.fractional) })),
  };
}

// Test-only (the read): frame 1's molecules as the page's neighbor source gives them, over the structure's own periodic axes.
export function forestOf(first: Structure): UnwrapForest {
  return unwrapForestOf(first, neighborSource(first, first.pbc), []);
}
