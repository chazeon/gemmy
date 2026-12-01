export interface ScanOptions {
    /** Prepended to the messages of this scanner's errors, as "name: message". */
    readonly name?: string;
}
/** A byte range [start, end) of the input. */
export interface ByteRange {
    readonly start: number;
    readonly end: number;
}
/**
 * One complete frame, numbered from 1 in file order. `start` is the first byte
 * of its first line and `end` the byte after the terminator of its last line.
 * `timestep` is the dump's TIMESTEP (null for formats without one), `header`
 * the governing header of an xdatcar frame (null otherwise), and `firstLine`
 * the 1-based line number of its first line.
 */
export interface FrameRef {
    readonly number: number;
    readonly start: number;
    readonly end: number;
    readonly timestep: number | null;
    readonly header: ByteRange | null;
    readonly firstLine: number;
}
/** The outcome of a finished scan, from `Scanner.end()`. */
export interface ScanEnd {
    /** The final push cut a frame that was still open, and dropped it. */
    readonly droppedTail: boolean;
    /** Complete frames emitted, numbered 1 to `frames`. */
    readonly frames: number;
}
/**
 * A scanner error. `frame` is the frame it names, or null when it names none
 * (an unknown format, a bad cursor, a misused scanner). `line` is the 1-based
 * file line the error was decided on, or null when no line decides it (no
 * complete frame, the frame-number limit, a cursor problem). `message` is the
 * scanner's text, prefixed with the scanner's `name` when it has one.
 */
export declare class FrameError extends Error {
    readonly frame: number | null;
    readonly line: number | null;
    constructor(message: string, frame: number | null, line?: number | null);
}
/**
 * A scanner over one input. `push` takes the next bytes of the input and returns
 * the frames they complete. An error stops the scanner: every later call throws
 * the same FrameError.
 */
export declare class Scanner {
    #private;
    /**
     * @param format the layout: `"lammps-dump"` (or `"dump"`), `"extxyz"`, `"xdatcar"` (or
     *   `"vasp-xdatcar"`), or `"lines-test"` (the test machine, in test builds). The input must
     *   be that layout by its content (see `sniff`).
     * @param options see ScanOptions.
     * @param cursor the bytes of a cursor from `cursor`: the scan resumes there,
     *   and the next push must start at its offset.
     * @throws FrameError for an unknown format, or a cursor that is not a valid one of that format.
     */
    constructor(format: string, options?: ScanOptions, cursor?: Uint8Array);
    /**
     * Pushes the next bytes of the input. The Scanner holds the bytes after the
     * last complete line (a partial line, or a CR that may start a CRLF), so push
     * the bytes that come next, not the ones from `cursor.offset`. A Scanner
     * resumed from a cursor starts with nothing held: feed it from the cursor's
     * offset on. `final` is true on the last push: a frame still open then is
     * dropped (see `end`), and an input with no complete frame is an error.
     *
     * A chunk may be a view on the wasm heap, but not a view on the scanner's own
     * input buffer (the bytes a previous push held there): push a copy of those.
     *
     * @returns the frames this push completed, in file order.
     * @throws FrameError at the line that decides the error. The frames of this push
     *   before that line are not returned; resume from the last good cursor.
     */
    push(chunk: Uint8Array, final: boolean): FrameRef[];
    /**
     * The outcome of the final push. Throws a FrameError before the final push.
     */
    end(): ScanEnd;
    /** The cursor as bytes: save it, and pass it to a new Scanner to resume. */
    get cursor(): Uint8Array;
    /** Frees the native scanner now, rather than when the garbage collector finds this one. */
    dispose(): void;
}
/** The layouts sniffing names: LAMMPS dump, extended XYZ and XDATCAR. */
export type Layout = "lammps-dump" | "extxyz" | "xdatcar";
/**
 * The layout of the input, from its first bytes (the spec's format by content). A
 * Layout when decided; "undecided" when more bytes are needed (only without `final`);
 * "none" when the input is not a multi-frame layout. A UTF-8 BOM is skipped.
 * @throws FrameError when the native call fails.
 */
export declare function sniff(bytes: Uint8Array, final: boolean): Layout | "undecided" | "none";
/**
 * The canonical text of one frame: each kept line as its content and one LF, the
 * XDATCAR header first. `bytes` is the whole input (the ref's offsets are file
 * offsets), `ref` a frame of a Scanner's push, and `format` its layout: "lammps-dump",
 * "extxyz" or "xdatcar".
 * @throws FrameError for a ref that is not of that layout, or that lies outside `bytes`.
 */
export declare function frameText(bytes: Uint8Array, ref: FrameRef, format: string): string;
