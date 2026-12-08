// The head of a dropped structure file: frame 1 is read once, here, and what the page and the motion
// worker need from it is handed on as plain data. readHead scans the file's head (the frame scanner, web/src/read/scan), picks the
// reader, decodes frame 1 with the decoder it is given, and normalizes that run (normalizeHead), which gives the Structure the
// compile draws. A multi-frame row decodes its first frame alone (a batch of one frame, cut as frame-source.ts cuts it); a
// whole single-structure file (a POSCAR, a CIF, a LAMMPS data file) is decoded whole. A file whose first frame is larger than
// the cap is read as one structure, its last complete frame, with a note (the cap rule).
//
// Everything the head needs from fastatoms comes in through HeadReaders (the decoder factory, fastatoms' content guess and
// the neighbor source), so this module never imports the wasm: the bundle that holds it (compile.js) must not pull fastatoms.
// The reader's choice: a format answer, the scanner's row, a POSCAR's layout, the content guess, then the file name; a file
// none of them takes is a format prompt. A LAMMPS file with unresolved types and no map is a types prompt; each prompt keeps
// the bytes read so far, and its resume answers it without reading the file again.
import { type ByteSource, decodeText, MEGABYTE } from "@/core/bytes/source";
import { noCellError, zeroCellError } from "@/core/geom/made-up-box";
import { type TypeCensus, type TypeMap } from "@/core/model/trajectory";
import { resumePoint } from "@/read/scan/driver";
import { splitLines } from "@/read/scan/lines";
import { isPoscarLike } from "@/read/scan/sniff";
import { type FrameRef, type ScanCursor } from "@/read/scan/types";
import { idsOf, typesOf } from "./head-census";
import { type Decoded, decodeFirstFrame } from "./head-decode";
import { MIN_FRAMES, type ScannedHead, scanHead } from "./head-scan";
import { type NeighborSourceMaker, normalizationChoices, normalizeHead } from "./normalize/normalize";
import { cellOf } from "./normalize/positions";
import {
  checkConfigMap,
  FRACTIONAL_FORMATS,
  MULTI_FRAME_ROWS,
  POSCAR_HEAD,
  type TypeChoice,
  typeChoice,
} from "./read-prep";
import { type DecodedRun, type Decoder, type DecodeSetup, type NormalizeContext } from "./read-types";
import { READERS, type ReaderEntry, readerFor, readerForFormat, readerNamed } from "./readers";
import { type Structure } from "./structure";

// The head is read first at HEAD_BYTES, and read on, doubling, while no two frames are open, up to FIRST_FRAME_CAP_BYTES.
export const HEAD_BYTES = 4 * MEGABYTE;
const FIRST_FRAME_CAP_BYTES = 64 * MEGABYTE;

// The sizes the head may take. The defaults are the page's; a test passes smaller ones to reach the cap.
export interface HeadLimits {
  readonly head?: number;
  readonly cap?: number;
  // Called once the head's bytes are read and before frame 1 is decoded (the page's load stage moves on here).
  readonly scanned?: () => void;
}

// What the page knows about the file that the reader needs: a format the user chose (a reader's name, readers.ts), and the
// LAMMPS type maps (the config's strict map, the page's lenient one; read-prep.ts).
export interface HeadAnswers {
  readonly format: string | null;
  readonly configTypes?: TypeMap;
  readonly pageTypes?: TypeMap;
}

// The injected readers of a head: the decoder factory (createDecoder in decode/, or a test's counting wrapper), fastatoms'
// content guess (the format fastatoms reads the text as, or "" when it cannot tell), and the neighbor source the forest reads.
// fastatoms-readers.ts gives the fastatoms ones.
export interface HeadReaders {
  readonly makeDecoder: (setup: DecodeSetup) => Promise<Decoder>;
  readonly guessFormat: (text: string) => string;
  readonly neighbors: NeighborSourceMaker;
}

// Frame 1 of a file, read: the run it decodes to, the Structure the compile draws from it, what the page asks about its types,
// and where the scanner stands (createScanner(name, cursor) resumes it).
export interface HeadResult {
  readonly name: string;
  readonly kind: "structure" | "trajectory";
  readonly format: string; // the reader's name (ReaderEntry.name); the decode setup's format
  readonly refs: readonly FrameRef[]; // the complete frames the scanner has found
  readonly cursor: ScanCursor;
  readonly setup: DecodeSetup; // the setup frame 1 was decoded under
  readonly first: DecodedRun; // frame 1, decoded once
  readonly context: NormalizeContext; // what every later frame is held to (normalizeHead)
  readonly structure: Structure; // frame 1's atoms, cell, exact fractions and partly occupied sites
  readonly ids: readonly string[] | null; // each atom's id as the file writes it; null when the file has none
  readonly unresolvedTypes: number[]; // LAMMPS types the map and the file leave without an element
  readonly typeCensus: TypeCensus | null; // the file's types (the signature a saved map is matched by); null with no types
  readonly note: string | null; // a note for the message line (a first frame larger than the cap)
}

// What the motion worker is handed of a text file's head: frame 1's run, decoded here, the refs the head
// found (frame 1 first) and the scanner's cursor. The worker resumes the scan at the cursor and starts its first batch at
// frame 2, so it never scans the head or decodes frame 1 again. `rewind` is the first byte the worker keeps of the file's
// stream: a gzip file is inflated from its start (a live stream cannot cross threads) and its bytes from here on are kept for
// the refs that the resumed scan finds (an open frame's start, a header a fixed-cell frame is governed by).
export interface HeadHandoff {
  readonly setup: DecodeSetup; // the setup frame 1 was decoded under
  readonly first: DecodedRun; // frame 1, decoded once, on the page
  readonly refs: readonly FrameRef[]; // the complete frames the head found; refs[0] is frame 1
  readonly cursor: ScanCursor; // where the head's scanner stands
  readonly rewind: number; // the first byte of the file the worker keeps (see above)
}

// The handoff of a head that reads a trajectory (its kind is "trajectory"): plain data, for the worker's message. The rewind keeps
// the bytes of the complete frames the head found after frame 1 (the worker batches them), the governing headers of all of them,
// and the open frame the scan resumes in.
export function handoffOf(head: HeadResult): HeadHandoff {
  const starts = head.refs.slice(1).map((ref) => ref.start);
  const headers = head.refs.flatMap((ref) => (ref.header === null ? [] : [ref.header.start]));
  const rewind = Math.min(resumePoint(head.cursor), ...starts, ...headers);
  return { setup: head.setup, first: head.first, refs: head.refs, cursor: head.cursor, rewind };
}

// A read that waits for the user's format. The bytes and the scan are kept: resume(answers) reads them again without scanning.
export interface FormatPause {
  readonly kind: "format";
  readonly choices: readonly string[]; // the reader names a format answer may name
  readonly refs: readonly FrameRef[];
  readonly cursor: ScanCursor;
  resume(answers: HeadAnswers): Promise<HeadResult | PausedRead>;
  cancel(): void;
}

// A read that waits for the type map: frame 1 was read with no map, and `head` is that read. resume(answers) decodes frame 1
// again with the answers' map; the file is not read again.
export interface TypesPause {
  readonly kind: "types";
  readonly census: TypeCensus;
  readonly unresolvedTypes: number[];
  readonly head: HeadResult;
  resume(answers: HeadAnswers): Promise<HeadResult | PausedRead>;
  cancel(): void;
}

export type PausedRead = FormatPause | TypesPause;

// Frame 1 is normalized with no config: the file's own cell and periodic axes, the wrapped convention.
const NO_CHOICES = normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] });

export async function readHead(
  source: ByteSource,
  name: string,
  answers: HeadAnswers,
  readers: HeadReaders,
  limits: HeadLimits = {},
): Promise<HeadResult | PausedRead> {
  const scanned = await scanHead(source, name, limits.head ?? HEAD_BYTES, limits.cap ?? FIRST_FRAME_CAP_BYTES);
  limits.scanned?.();
  return decide(scanned, answers, readers);
}

// The type map's choice a read is made under (read-prep.ts typeChoice), from the answers.
function choiceOf(name: string, answers: HeadAnswers): TypeChoice | undefined {
  return typeChoice({ fileName: name, configTypes: answers.configTypes, pageTypes: answers.pageTypes });
}

// The read's choice from the scan (see the header): the reader the answers, the row, a POSCAR's layout, the content guess or
// the file name names; when none does, the readers are tried in turn, as the per-row fallback tries them, and a file
// none of them reads is a format prompt.
async function decide(
  scanned: ScannedHead,
  answers: HeadAnswers,
  readers: HeadReaders,
): Promise<HeadResult | PausedRead> {
  const { name, scanner, bytes, failed } = scanned;
  const row = scanner.cursor.row;
  if (failed !== null && row !== null) throw failed.thrown;
  const reader = readerOf(answers.format, row, bytes, name, readers);
  if (reader !== undefined) return readAs(scanned, reader, answers, readers);
  for (const candidate of READERS) {
    if (MULTI_FRAME_ROWS.has(candidate.fastatomsFormat) && scanned.refs.length === 0) continue;
    let decoded: Decoded;
    try {
      decoded = await decodeFirstFrame(scanned, candidate, choiceOf(name, answers), readers.makeDecoder);
    } catch {
      continue;
    }
    return finish(scanned, candidate, answers, readers, decoded);
  }
  return formatPrompt(scanned, readers);
}

// Reads a file as one reader: decodes frame 1, then builds the head. A decode failure is the read's error.
async function readAs(
  scanned: ScannedHead,
  reader: ReaderEntry,
  answers: HeadAnswers,
  readers: HeadReaders,
): Promise<HeadResult | PausedRead> {
  if (MULTI_FRAME_ROWS.has(reader.fastatomsFormat) && scanned.refs.length === 0) {
    throw new Error(`cannot read ${scanned.name} as a structure: the file has no complete frame`);
  }
  const decoded = await decodeFirstFrame(scanned, reader, choiceOf(scanned.name, answers), readers.makeDecoder);
  return finish(scanned, reader, answers, readers, decoded);
}

// The head of a decoded frame 1: the strict map's check, the cell's refusals, the normalized Structure, and the types.
function finish(
  scanned: ScannedHead,
  reader: ReaderEntry,
  answers: HeadAnswers,
  readers: HeadReaders,
  decoded: Decoded,
): HeadResult | TypesPause | FormatPause {
  const { run, setup } = decoded;
  const { name, scanner, refs, tooLarge, cap } = scanned;
  const frame = MULTI_FRAME_ROWS.has(reader.fastatomsFormat) ? (tooLarge ? refs[refs.length - 1] : refs[0]) : null;
  const choice = choiceOf(name, answers);
  if (choice?.strict) checkConfigMap(name, reader, run.frames.types, choice.map);
  const { frames, header } = run;
  const own = cellOf(frames, 0);
  if (own === null && header.atomCount === 0) throw noCellError(name);
  if (own === null && FRACTIONAL_FORMATS.has(reader.fastatomsFormat)) throw zeroCellError(name);
  const normal = normalizeHead(run, NO_CHOICES, name, readers.neighbors);
  if ("failure" in normal) throw new Error(`cannot read ${name} as a structure: ${normal.failure.text}`);
  const structure: Structure = { ...normal.structure, partial: [...(frames.partial ?? [])] };
  const types = typesOf(run, structure, reader, choice !== undefined);
  const result: HeadResult = {
    name,
    kind:
      frame !== null && !tooLarge && (scanned.decided ? refs.length > 0 : refs.length >= MIN_FRAMES)
        ? "trajectory"
        : "structure",
    format: reader.name,
    refs,
    cursor: scanner.cursor,
    setup,
    first: run,
    context: normal.context,
    structure,
    ids: idsOf(run),
    unresolvedTypes: types.unresolved,
    typeCensus: types.census,
    note: tooLarge ? tooLargeNote(name, cap) : null,
  };
  // A LAMMPS file with unresolved types and no map is answered by the page's type map (a prompt).
  if (choice === undefined && types.unresolved.length > 0 && types.census !== null) {
    return typesPrompt(scanned, readers, result, types.unresolved, types.census);
  }
  return result;
}

// The reader a read is made with (see the header). A row the reader table does not list, or a guess it does not, is left to
// the file name.
function readerOf(
  format: string | null,
  row: string | null,
  bytes: Uint8Array,
  name: string,
  readers: HeadReaders,
): ReaderEntry | undefined {
  if (format !== null) return readerNamed(format);
  if (row !== null) return readerForFormat(row);
  if (isPoscarLike(splitLines(bytes, 0, true).slice(0, POSCAR_HEAD))) return readerNamed("vasp");
  const guessed = readers.guessFormat(decodeText(bytes));
  const byGuess = guessed === "" ? undefined : readerForFormat(guessed);
  return byGuess ?? readerFor(name);
}

// The file's first frame larger than the cap, as the page's note says it.
function tooLargeNote(fileName: string, cap: number): string {
  return `${fileName} was read as one frame: its frames are larger than ${cap / MEGABYTE} MB.`;
}

// The format prompt: the bytes and the scan are kept for resume, and cancel() drops them.
function formatPrompt(scanned: ScannedHead, readers: HeadReaders): FormatPause {
  return {
    kind: "format",
    choices: READERS.map((reader) => reader.name),
    refs: [...scanned.refs],
    cursor: scanned.scanner.cursor,
    resume: (answers) => decide(scanned, answers, readers),
    cancel: () => release(scanned),
  };
}

// The types prompt: frame 1 read with no map, kept with the bytes; resume decodes frame 1 again with the answers' map.
function typesPrompt(
  scanned: ScannedHead,
  readers: HeadReaders,
  head: HeadResult,
  unresolved: number[],
  census: TypeCensus,
): TypesPause {
  return {
    kind: "types",
    census,
    unresolvedTypes: unresolved,
    head,
    resume: (answers) => decide(scanned, answers, readers),
    cancel: () => release(scanned),
  };
}

// Drops a prompt's kept bytes and refs.
function release(scanned: ScannedHead): void {
  scanned.bytes = new Uint8Array(0);
  scanned.refs.length = 0;
}
