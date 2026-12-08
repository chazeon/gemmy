/**
 * The frame scanner's contract. Types only.
 * These are implemented in web/src/read/scan/*.ts and mirrored in src/gemmy/readers/scan/. The grammar that
 * the machines follow is web/src/read/scan/README.md, the one spec.
 *
 * Offsets are file offsets: byte 0 is the first byte of the file, a BOM included. The first push skips a BOM, but
 * every offset still counts it.
 */

/** The three multi-frame layouts. Anything else is not a multi-frame row and the single-frame readers take it. */
export type Row = "lammps-dump" | "extxyz" | "xdatcar";

/** A half-open byte range [start, end) of the file. */
export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

/**
 * One complete frame, in file order. Invariants:
 * - Only complete frames are emitted. A cut frame is never a FrameRef; a cut last frame only sets
 *   ScanEnd.droppedTail.
 * - number counts from 1. Complete frames are numbered 1..n with no gap, because only the last frame can be cut.
 * - start and end are file offsets on line boundaries: start is the first byte of the frame's first line, end is the
 *   byte after the terminator of its last line (LF, CRLF or a lone CR).
 * - timestep is the dump's TIMESTEP number (R18). It is null for extxyz and xdatcar.
 * - header is set for xdatcar only: the range of the header that governs the frame, from its title line through its
 *   counts (or species) line. It is the frame's own header for a variable-cell frame, and the last header before it
 *   for a fixed-cell frame, which then starts at its configuration line. null for the other formats.
 * - The refs of any split of the input equal the refs of one push of the whole input.
 */
export interface FrameRef {
  readonly number: number;
  readonly start: number;
  readonly end: number;
  readonly timestep: number | null;
  readonly header: ByteRange | null;
}

/**
 * Where a scanner stands, as plain data (it is stored, and it can cross a worker boundary). Invariants:
 * - offset is the first byte of the first line the machine has not processed. Lines held back for lookahead are not
 *   processed, so a scanner restored from this cursor is fed the bytes from offset on.
 * - frames counts the frames opened so far, cut ones included.
 * - row is null until sniffing has decided the format.
 * - state is the machine's own state: the open frame, the header in force, the held lines. It is JSON-serializable.
 *   Its shape belongs to each machine, which narrows it.
 */
export interface ScanCursor {
  readonly offset: number;
  readonly frames: number;
  readonly row: Row | null;
  readonly state: unknown;
}

/**
 * The end of a read, set by the final push. droppedTail is true when the last frame was cut and is not in the refs.
 * frames counts the complete frames, which is the largest FrameRef.number.
 */
export interface ScanEnd {
  readonly frames: number;
  readonly droppedTail: boolean;
}

/**
 * A framing error, raised at the line that decides it. Invariants:
 * - frame is the frame the error names, or null when the error names no frame (the file has no complete frame).
 * - text is the wording after the file name, as the contract words it. It names the
 *   frame itself, for example "frame 2 is cut short, but only the last frame may be". The no-frame wording is
 *   "no complete frame", and its frame is null.
 * - message is `${name}: ${text}`, where name is the name given to createScanner.
 * - After a throw the scanner is closed. Nothing is resumed from it.
 * - emitted is the refs that the throwing push completed before the error (the frames before the failing one): push
 *   would have returned them, so the caller takes them before it ends the scan (R45).
 */
export class FrameError extends Error {
  readonly frame: number | null;
  readonly text: string;
  // The refs the push that threw completed before the error (the frames before the failing one, R45): the driver gives them.
  emitted: FrameRef[] = [];

  constructor(name: string, frame: number | null, text: string) {
    super(`${name}: ${text}`);
    this.name = "FrameError";
    this.frame = frame;
    this.text = text;
  }
}

/**
 * A scanner over one file, fed in pushes. Invariants:
 * - push returns the refs that complete in that push, in file order. Each ref is returned once.
 * - finish is called once, after the last push, and it may follow an empty push. end is null until finish returns.
 * - At most the unfinished line plus 8 lookahead lines (the sniff's; the machines need 7 at most, the XDATCAR's) are held.
 *   Nothing else is kept.
 * - push and finish throw FrameError at the line that decides the error, and the scanner is closed after it.
 */
export interface FrameScanner {
  push(bytes: Uint8Array): FrameRef[];
  /** The end of the input: the refs that complete in it. */
  finish(): FrameRef[];
  readonly cursor: ScanCursor;
  readonly end: ScanEnd | null;
}

/**
 * Starts a scanner for the file called name (used in error messages). from resumes a cursor: the bytes are then fed
 * from from.offset, and the refs that come out equal the refs of the unbroken read from that point. Test-facing: the read
 * job never resumes a scanner, but the Python and three-way tests do.
 */
export type CreateScanner = (name: string, from?: ScanCursor) => FrameScanner;
