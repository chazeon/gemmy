// Reading the head of a dropped structure file, and telling a trajectory from one frame. The head is the first pushes of the
// frame scanner (web/src/scan): a file is a trajectory when the scanner has opened two frames, and its first frame is the text
// the types and frame 0 come from. The rest is read by the motion worker (ui/trajectory-load.ts). A file that is one frame
// is read whole, as it always was; a small file's head is its whole text, so it is not read twice.
import { concat } from "../bytes/concat";
import { decodeText, openSource } from "../bytes/source";
import { createScanner } from "../scan/driver";
import { isBlank } from "../scan/classify";
import { frameText } from "../scan/frame-text";
import { splitLines } from "../scan/lines";
import { sniffRow } from "../scan/sniff";
import { chemfilesRowOf, isTpr, TPR_HEAD_BYTES } from "../structure/chem-sniff";
import type { FrameRef, FrameScanner } from "../scan/types";
import { MAX_FILE_BYTES, MEGABYTE, blobText } from "../scene/read";
import type { BinaryOpen } from "../motion/protocol";
import type { ReadStructureOptions } from "../structure/fastatoms";

// The head read first: this much of the file, or the whole file when smaller. A first frame larger than this is looked for
// in a longer head (doubling), up to FIRST_FRAME_CAP_BYTES; a file whose first frame is larger than the cap is read as one
// frame, with a note saying so.
export const HEAD_BYTES = 4 * MEGABYTE;
export const FIRST_FRAME_CAP_BYTES = 64 * MEGABYTE;
// Each retry reads a head this many times the last one's size.
const HEAD_GROWTH = 2;
// Two frames opened show a file is a trajectory: a single frame is read whole.
const MIN_FRAMES = 2;

// A trajectory's read, for the page to start once its tab is shown (ui/loader.ts): the file and the read options the frames
// are read with (the types the first frame was read with).
export interface TrajectoryRequest {
  file: File;
  options: ReadStructureOptions;
  // A binary trajectory's setup and first frame (binary/steps.ts), when the file is one; absent for a text file.
  binary?: BinaryOpen;
  // The file indices of the atoms the scene keeps, when far atoms were left out (far-atoms.ts); absent or null keeps all.
  kept?: number[] | null;
}

// What a file's text is for the page: the text the types and frame 0 are read from, whether the file is a trajectory, and
// a note for the message line when a trajectory is read as one frame because its frames are too large.
export interface StructureText {
  text: string;
  trajectory: boolean;
  note: string | null;
}

// The sizes the head may take. The defaults are the page's; a test passes smaller ones to reach the cap.
export interface HeadLimits {
  head?: number;
  cap?: number;
}

// The file's first bytes, pushed to the scanner as they are read, with the refs the scanner has found so far.
interface Head {
  parts: Uint8Array[];
  read: number;
  refs: FrameRef[];
  ended: boolean;
}

// The text of a file's first `budget` decoded bytes (all of them when it is shorter): the head the page reads.
export async function headText(file: File, budget: number): Promise<string> {
  const source = await openSource(file);
  if (source.seekable) return decodeText(await source.slice(0, budget));
  const parts: Uint8Array[] = [];
  let read = 0;
  for await (const chunk of source.stream()) {
    parts.push(chunk);
    read += chunk.byteLength;
    if (read >= budget) break;
  }
  return decodeText(concat(parts));
}

// The row a text's first lines say it is, from the scanner's sniff (null while the lines do not decide it, or when no row
// holds): the format card preselects it for a file no name rule takes.
export function formatGuessOf(head: string): string | null {
  const chemical = chemfilesRowOf(head);
  if (chemical !== null) return chemical;
  const bytes = new TextEncoder().encode(head);
  const scanner = createScanner("head");
  scanner.push(bytes, false);
  return scanner.cursor.row ?? sniffHeadRow(bytes);
}

// The lines sniffing reads: the first and 8 after it.
const SNIFF_WINDOW = 9;

// The sniff's answer when the scanner has not decided (a head shorter than its lookahead): the head taken as the whole
// file, its blank lines skipped, and the lines sniffing reads (the first and up to 8 after it).
function sniffHeadRow(bytes: Uint8Array): string | null {
  const lines = splitLines(bytes, 0, true)
    .filter((line) => !isBlank(line))
    .slice(0, SNIFF_WINDOW);
  return lines.length === 0 ? null : sniffRow(lines, true);
}

// The format guess of a dropped file, from its head (formatGuessOf), or from its first bytes when it is a binary format's.
export async function rowGuess(file: File): Promise<string | null> {
  if (isTpr(new Uint8Array(await file.slice(0, TPR_HEAD_BYTES).arrayBuffer()))) return "tpr";
  return formatGuessOf(await headText(file, HEAD_BYTES));
}

// The text a dropped structure file is read from. The head is read at HEAD_BYTES; it is read on, doubling, while the scanner
// has opened fewer than two frames, up to the cap, or until the file's end.
export async function structureText(file: File, fileName: string, limits: HeadLimits = {}): Promise<StructureText> {
  const cap = limits.cap ?? FIRST_FRAME_CAP_BYTES;
  let budget = limits.head ?? HEAD_BYTES;
  const scanner = createScanner(fileName);
  const source = await openSource(file);
  const chunks = source.stream();
  const head: Head = { parts: [], read: 0, refs: [], ended: false };
  // The stream is closed on every way out: the head may stop reading long before the file's end.
  try {
    for (;;) {
      await readTo(chunks, head, scanner, budget);
      if (head.refs.length > 0 && scanner.cursor.frames >= MIN_FRAMES) {
        return { text: firstFrameText(head), trajectory: true, note: null };
      }
      if (head.ended) return wholeText(head, scanner);
      if (budget >= cap)
        return {
          text: await blobText(file, file.name, MAX_FILE_BYTES),
          trajectory: false,
          note: tooLargeNote(fileName, cap),
        };
      budget = Math.min(budget * HEAD_GROWTH, cap);
    }
  } finally {
    await chunks.return(undefined);
  }
}

// Pushes the stream's chunks to the scanner until `budget` bytes are read, the stream ends, or the scanner has two frames.
async function readTo(
  chunks: AsyncIterable<Uint8Array>,
  head: Head,
  scanner: FrameScanner,
  budget: number,
): Promise<void> {
  if (head.ended) return;
  const iterator = chunks[Symbol.asyncIterator]();
  while (head.read < budget && scanner.cursor.frames < MIN_FRAMES) {
    const next = await iterator.next();
    if (next.done) {
      head.ended = true;
      return;
    }
    head.parts.push(next.value);
    head.read += next.value.byteLength;
    head.refs.push(...scanner.push(next.value, false));
  }
}

// A file whose whole text is the head. Its scanner is finished, so a file of few lines (which the sniff decides only at
// the end) is seen as a trajectory when it has two frames. The count is the complete frames the scanner emitted: its cursor
// also counts a cut tail that the final push began (a lone count at the end), which is not a frame (Decided 24). A text the
// scanner refuses is one structure: the whole read reports the same error.
function wholeText(head: Head, scanner: FrameScanner): StructureText {
  try {
    head.refs.push(...scanner.push(new Uint8Array(0), true));
  } catch {
    return { text: decodeText(concat(head.parts)), trajectory: false, note: null };
  }
  if (head.refs.length >= MIN_FRAMES) {
    return { text: firstFrameText(head), trajectory: true, note: null };
  }
  return { text: decodeText(concat(head.parts)), trajectory: false, note: null };
}

// The text of a trajectory's first frame, as the reader reads one frame (frameText of its span and its header).
function firstFrameText(head: Head): string {
  const bytes = concat(head.parts);
  const [frame] = head.refs;
  const header = frame.header === null ? null : bytes.subarray(frame.header.start, frame.header.end);
  return frameText(bytes.subarray(frame.start, frame.end), frame, header);
}

function tooLargeNote(fileName: string, cap: number): string {
  return `${fileName} was read as one frame: its frames are larger than ${cap / MEGABYTE} MB.`;
}
