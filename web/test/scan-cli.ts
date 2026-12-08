/**
 * The scanner test driver's loop (design docs/plans/trajectory-clean-design.md, §7.3): one request per line in, one
 * reply per line out, in request order. The protocol types are below. The scanner is passed in, so this file imports
 * only the contract types: the bundle that runs it (tests/scan_cli.py) names the scanner's module.
 *
 * Request: the whole file as base64, its name, and the split points. The pushes are the slices between the splits, and
 * the last push is final. Reply: the frames (number, timestep, start, end: a frame is its byte range), or the one
 * framing error (frame and text), as FrameError carries them.
 */
import { type CreateScanner, type FrameError, type FrameRef } from "../src/read/scan/types";

/** One request line. */
export interface ScanRequest {
  /** The file's bytes, base64. */
  readonly bytes: string;
  /** The file name, used as the scanner's name. */
  readonly name: string;
  /** Ascending split offsets in (0, file length). Omitted: one final push of the whole file. */
  readonly splits?: readonly number[];
}

/** A complete frame as the scanner emitted it. */
export interface ScanReplyFrame {
  readonly number: number;
  readonly timestep: number | null;
  readonly start: number;
  readonly end: number;
}

/** The reply when the file scans. */
export interface ScanReplyFrames {
  readonly frames: readonly ScanReplyFrame[];
  readonly droppedTail: boolean;
}

/** The reply when the scanner raises a FrameError. */
export interface ScanReplyError {
  readonly error: { readonly frame: number | null; readonly text: string };
}

export type ScanReply = ScanReplyFrames | ScanReplyError;

/** The pushes: the file cut at the split offsets, the last piece final. */
function pushesOf(bytes: Uint8Array, splits: readonly number[]): Uint8Array[] {
  const cuts = [0, ...splits, bytes.length];
  const pieces: Uint8Array[] = [];
  for (let i = 1; i < cuts.length; i++) pieces.push(bytes.subarray(cuts[i - 1], cuts[i]));
  return pieces;
}

/** The file's bytes from base64 text (the request carries them so a line stays one line). */
export function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function isFrameError(error: unknown): error is FrameError {
  return error instanceof Error && "frame" in error && "text" in error;
}

/** Scans one request and builds its reply. The frames before a framing error are dropped, as the page drops them. */
export function scanRequest(request: ScanRequest, create: CreateScanner): ScanReply {
  const bytes = decodeBase64(request.bytes);
  const pieces = pushesOf(bytes, request.splits ?? []);
  const scanner = create(request.name);
  const refs: FrameRef[] = [];
  try {
    pieces.forEach((piece) => {
      refs.push(...scanner.push(piece));
    });
    refs.push(...scanner.finish());
  } catch (error) {
    if (isFrameError(error)) return { error: { frame: error.frame, text: error.text } };
    throw error;
  }
  const frames = refs.map((ref) => ({
    number: ref.number,
    timestep: ref.timestep,
    start: ref.start,
    end: ref.end,
  }));
  return { frames, droppedTail: scanner.end?.droppedTail ?? false };
}

/**
 * The loop: each request line is answered by one reply line, in request order. The bundle that runs this
 * (tests/scan_cli.py) passes the stdin reader and the stdout writer, so this file needs no node types.
 */
export function runScanLoop(
  create: CreateScanner,
  onLine: (handle: (line: string) => void) => void,
  write: (text: string) => void,
): void {
  onLine((line) => {
    const reply = scanRequest(JSON.parse(line) as ScanRequest, create);
    write(`${JSON.stringify(reply)}\n`);
  });
}
