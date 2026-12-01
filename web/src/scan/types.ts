/**
 * The frame scanner's contract (design docs/plans/trajectory-clean-design.md, §1 L1 and §2). Types only.
 * These are implemented in web/src/scan/*.ts and mirrored in src/gemmy/readers/scan/. The grammar that
 * the machines follow is web/src/scan/README.md, the one spec.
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
 * - text is the wording after the file name, as the contract words it (R4, R15, R22, R-a, R-c, R-d). It names the
 *   frame itself, for example "frame 2 is cut short, but only the last frame may be". The no-frame wording is
 *   "no complete frame", and its frame is null.
 * - message is `${name}: ${text}`, where name is the name given to createScanner.
 * - After a throw the scanner is closed. Nothing is resumed from it.
 */
export interface FrameError extends Error {
  readonly frame: number | null;
  readonly text: string;
}

/**
 * A scanner over one file, fed in pushes. Invariants:
 * - push returns the refs that complete in that push, in file order. Each ref is returned once.
 * - final is true on the last push only, and a final push may be empty. end is null until the final push returns.
 * - At most the unfinished line plus 8 lookahead lines (the sniff's; the machines need 7 at most, the XDATCAR's) are held.
 *   Nothing else is kept.
 * - push throws FrameError at the line that decides the error, and the scanner is closed after it.
 */
export interface FrameScanner {
  push(bytes: Uint8Array, final: boolean): FrameRef[];
  readonly cursor: ScanCursor;
  readonly end: ScanEnd | null;
}

/**
 * Starts a scanner for the file called name (used in error messages). from resumes a cursor: the bytes are then fed
 * from from.offset, and the refs that come out equal the refs of the unbroken read from that point. Test-facing: the read
 * job never resumes a scanner, but the Python and three-way tests do.
 */
export type CreateScanner = (name: string, from?: ScanCursor) => FrameScanner;

/**
 * The canonical text of one frame, the hand-off to the readers. Rules:
 * - Each kept line is written as its content followed by one LF. The terminator (LF, CRLF or a lone CR) is dropped.
 * - Blank lines (spaces and tabs only) are dropped, except the lines the format requires: the extxyz comment line and
 *   the XDATCAR title line, which may be blank.
 * - Nothing else changes: the spacing inside a line is kept, and no line is reordered.
 * - A dump or extxyz frame is its lines from start to end. An xdatcar frame is its governing header (title through
 *   counts or species) followed by its configuration line and rows.
 * - The header is always included, so a fixed-cell frame with its header is a valid file of its own.
 *
 * span holds the file bytes [ref.start, ref.end). header holds the bytes of ref.header, or null. For an xdatcar
 * variable-cell frame the header lies inside the span and is not repeated: the body starts at ref.header.end.
 * Test-facing: the page calls `frameText` (frame-text.ts) directly; this type is the signature the test entry passes.
 */
export type FrameTextOf = (span: Uint8Array, ref: FrameRef, header: Uint8Array | null) => string;
