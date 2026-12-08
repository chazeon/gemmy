// The TypeScript frame scanner (web/src/read/scan): the machines on the three hand-written examples
// (tests/fixtures/reader-contract/*/scan.expect.json), the split properties on every reader-contract input, and the
// line rule, the classifiers and the cut policy on small synthetic texts. Moved from tests/test_ts_scan.py.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { dumpHeader, fieldCount } from "@/read/scan/classify";
import { createScanner } from "@/read/scan/driver";
import { dumpMachine } from "@/read/scan/dump";
import { commentValue } from "@/read/scan/extxyz";
import { type Line, splitLines } from "@/read/scan/lines";
import { type FrameRef, type FrameScanner } from "@/read/scan/types";

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/reader-contract/", import.meta.url));
const NOT_INPUTS = new Set(["expected.json", "scan.expect.json", "README.md", "SCAN-FORMAT.md"]);
const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

// Every input of every reader-contract case: the files that are not expectations or notes.
function inputsOf(): string[] {
  const inputs: string[] = [];
  for (const caseName of readdirSync(FIXTURES).sort()) {
    const folder = join(FIXTURES, caseName);
    if (!statSync(folder).isDirectory()) continue;
    for (const file of readdirSync(folder).sort()) {
      if (!NOT_INPUTS.has(file)) inputs.push(join(folder, file));
    }
  }
  return inputs;
}

const INPUTS = inputsOf();
const labelOf = (path: string) => path.split("/").slice(-2).join("/");

// The frames of a scan as the tests compare them: the frame's own fields and its header range.
interface FrameOut {
  number: number;
  timestep: number | null;
  start: number;
  end: number;
  header: [number, number] | null;
}
interface ScanFrames {
  frames: FrameOut[];
  droppedTail: boolean;
  cursorOffset?: number;
}
interface ScanError {
  error: { frame: number | null; text: string };
}
type ScanResult = ScanFrames | ScanError;
interface ScanJob {
  name: string;
  data: Uint8Array;
  splits?: number[];
  resume?: number;
}

function framesOf(refs: FrameRef[]): FrameOut[] {
  return refs.map((ref) => ({
    number: ref.number,
    timestep: ref.timestep,
    start: ref.start,
    end: ref.end,
    header: ref.header === null ? null : [ref.header.start, ref.header.end],
  }));
}

// One scan of a job's bytes: whole, cut at its splits (the last push final), or resumed from a cursor. A framing error
// becomes the result, and any other error is thrown.
function scan(job: ScanJob): ScanResult {
  try {
    if (job.resume !== undefined) {
      const first = createScanner(job.name);
      const early = first.push(job.data.subarray(0, job.resume));
      const cursor = first.cursor;
      const second = createScanner(job.name, cursor);
      const late = [...second.push(job.data.subarray(cursor.offset)), ...second.finish()];
      return {
        frames: framesOf([...early, ...late]),
        droppedTail: second.end?.droppedTail ?? false,
        cursorOffset: cursor.offset,
      };
    }
    const scanner = createScanner(job.name);
    const points = [0, ...(job.splits ?? []), job.data.length];
    const refs: FrameRef[] = [];
    for (let k = 0; k + 1 < points.length; k++) {
      refs.push(...scanner.push(job.data.subarray(points[k], points[k + 1])));
    }
    refs.push(...scanner.finish());
    return { frames: framesOf(refs), droppedTail: scanner.end?.droppedTail ?? false };
  } catch (error) {
    const framing = error as { frame?: number | null; text?: unknown };
    if (typeof framing.text !== "string") throw error;
    return { error: { frame: framing.frame ?? null, text: framing.text } };
  }
}

function framesOfResult(result: ScanResult): FrameOut[] {
  expect(result, JSON.stringify(result)).toHaveProperty("frames");
  return (result as ScanFrames).frames;
}

// The three hand-written examples (scan.expect.json).
describe("the hand-written examples match their expectation", () => {
  it.each(["R3-dump-frames-vary", "R19-xdatcar-variable-cell", "R24-extxyz-cut-last-row"])("%s", (kase) => {
    const folder = join(FIXTURES, kase);
    const expect_ = JSON.parse(readFileSync(join(folder, "scan.expect.json"), "utf-8"));
    const dataFile = readdirSync(folder).find((file) => !NOT_INPUTS.has(file));
    if (dataFile === undefined) throw new Error(`no input in ${folder}`);
    const data = new Uint8Array(readFileSync(join(folder, dataFile)));
    const result = scan({ name: dataFile, data });
    expect((result as ScanFrames).droppedTail).toBe(expect_.droppedTail);
    const got = framesOfResult(result).map((frame) => ({
      number: frame.number,
      timestep: frame.timestep,
      start: frame.start,
      end: frame.end,
    }));
    expect(got).toEqual(expect_.frames);
  });
});

// The split properties on every reader-contract input.
describe.each(INPUTS.map((path) => [labelOf(path), path] as const))("the split properties on %s", (_label, path) => {
  const name = path.split("/").pop() as string;
  const data = new Uint8Array(readFileSync(path));
  const whole = scan({ name, data });

  it("every two-part split gives the same frames", () => {
    for (let k = 1; k < data.length; k++) {
      expect(scan({ name, data, splits: [k] }), `split at ${k}`).toEqual(whole);
    }
  });

  it("one-byte pushes give the same frames", () => {
    const splits = Array.from({ length: data.length - 1 }, (_, k) => k + 1);
    expect(scan({ name, data, splits })).toEqual(whole);
  });

  it("a resumed scanner gives the rest of the frames", () => {
    for (let k = 0; k <= data.length; k++) {
      const { cursorOffset: _offset, ...resumed } = scan({ name, data, resume: k }) as ScanFrames;
      expect(resumed, `resume at ${k}`).toEqual(whole);
    }
  });
});

// The line rule.
function linesOf(text: string, final = true): number[][] {
  return splitLines(enc(text), 0, final).map((line) => [line.start, line.end, line.next]);
}

describe("the line rule", () => {
  it("LF, CRLF and a lone CR end lines", () => {
    expect(linesOf("ab\ncd\r\nef\rgh")).toEqual([
      [0, 2, 3],
      [3, 5, 7],
      [7, 9, 10],
      [10, 12, 12],
    ]);
  });

  it("a CR at the end waits unless final", () => {
    expect(linesOf("ab\r", false)).toEqual([]);
    expect(linesOf("ab\r", true)).toEqual([[0, 2, 3]]);
  });

  it("an unterminated last line counts only at final", () => {
    expect(linesOf("ab\ncd", false)).toEqual([[0, 2, 3]]);
    expect(linesOf("ab\ncd", true)).toEqual([
      [0, 2, 3],
      [3, 5, 5],
    ]);
  });
});

// Classifiers.
describe("the classifiers", () => {
  it("fields split on space and tab only", () => {
    // \v is not a separator (S5): a, b, c, the vertical tab and d. A blank line (terminated: an unterminated blank last
    // line is no line, Decided 27) has none.
    const first = splitLines(enc(" a\tb  c \x0b d"), 0, true)[0];
    const blank = splitLines(enc("   \n"), 0, true)[0];
    expect([fieldCount(first), fieldCount(blank)]).toEqual([5, 0]);
  });

  it("a dump block is matched on whole tokens", () => {
    const line = splitLines(enc("ITEM: TIME\n"), 0, true)[0];
    expect(dumpHeader(line)).toEqual({ block: "TIME", columns: [] });
  });
});

// The cut policy and the errors.
function dumpText(step: number, rows: string[], atoms: number): string {
  const body = rows.map((row) => `${row}\n`).join("");
  return (
    `ITEM: TIMESTEP\n${step}\nITEM: NUMBER OF ATOMS\n${atoms}\nITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\n` +
    `ITEM: ATOMS id type x y z\n${body}`
  );
}

describe("the cut policy and the errors", () => {
  it("a cut middle dump frame names its frame", () => {
    const data = enc(dumpText(0, ["1 1 1 1 1"], 2) + dumpText(1, ["1 1 1 1 1"], 1));
    expect(scan({ name: "d.dump", data })).toEqual({
      error: { frame: 1, text: "frame 1 is cut short, but only the last frame may be" },
    });
  });

  it("a push that fails keeps the frames it completed before the error (R45)", () => {
    // Frame 1 completes in the same push as the cut frame 2 that fails: it is on the error, not lost with the push.
    const complete = dumpText(0, ["1 1 1 1 1"], 1);
    const scanner = createScanner("d.dump");
    const data = enc(complete + dumpText(1, ["1 1 1 1 1"], 2) + dumpText(2, ["1 1 1 1 1"], 1));
    let emitted: FrameRef[] | null = null;
    try {
      scanner.push(data);
      scanner.finish();
    } catch (error) {
      emitted = (error as { emitted: FrameRef[] }).emitted;
    }
    expect(emitted?.map((ref) => ref.number)).toEqual([1]);
    expect(emitted?.[0].end).toBe(complete.length);
  });

  it("a dump row with more fields is the row error even as the last row", () => {
    const data = enc(dumpText(0, ["1 1 1 1 1 9"], 1));
    expect(scan({ name: "d.dump", data })).toEqual({
      error: { frame: 1, text: "frame 1 has a row with 6 fields, but its ITEM: ATOMS names 5 columns" },
    });
  });

  it("a dump row with fewer fields as the last row is cut", () => {
    const data = enc(dumpText(0, ["1 1 1 1 1"], 1) + dumpText(1, ["1 1 1 1"], 1));
    expect((scan({ name: "d.dump", data }) as ScanFrames).droppedTail).toBe(true);
  });

  const HEAD = "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\n";
  it.each([
    [`${HEAD}ITEM: NUMBER OF ATOMS\n2\n`, "NUMBER OF ATOMS"],
    [`${HEAD}ITEM: BOX BOUNDS pp pp pp\n0 4\n0 4\n0 4\n`, "BOX BOUNDS"],
    [`${HEAD}ITEM: ATOMS id x y z\n1 0 0 0\nITEM: ATOMS id x y z\n`, "ATOMS"],
  ])("a repeated dump block in one frame is an error (%#)", (text, block) => {
    // NUMBER OF ATOMS, BOX BOUNDS and ATOMS are held once per frame; the repeat names its block.
    expect(scan({ name: "d.dump", data: enc(text) })).toEqual({
      error: { frame: 1, text: `frame 1 has a second ITEM: ${block} block` },
    });
  });

  it("an unreadable extxyz Properties is an error unless it ends the bytes", () => {
    // A Properties width that is not an integer. A line after its comment decides it: an error; at the end of the bytes
    // the frame is a cut tail.
    const bad = 'Lattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:x';
    const frame = "1\nc\nFe 1 2 2\n";
    const error = { error: { frame: 1, text: "frame 1's Properties cannot be read" } };
    expect(scan({ name: "s.xyz", data: enc(`1\n${bad}\nFe 1 2 2\n`) })).toEqual(error);
    const cut = scan({ name: "s.xyz", data: enc(`${frame}1\n${bad}`) }) as ScanFrames;
    expect(cut.droppedTail).toBe(true);
    expect(cut.frames.map((f) => f.end)).toEqual([frame.length]);
  });

  it("an extxyz VEC line after the rows belongs to the frame", () => {
    const text = '1\nLattice="4 0 0 0 4 0 0 0 4" Properties=species:S:1:pos:R:3\nFe 1 2 2\nVEC1 1 0 0\n2\nc\nO 2 2 2\n';
    const result = scan({ name: "s.xyz", data: enc(text) }) as ScanFrames;
    // The frame ends after its VEC1 line; the second frame (2 atoms declared, one row) is cut and dropped.
    expect(result.frames).toHaveLength(1);
    expect(result.frames[0].end).toBe(text.indexOf("2\nc"));
    expect(result.droppedTail).toBe(true);
  });

  it("an extxyz fourth VEC line is an error", () => {
    const data = enc("1\nc\nFe 1 2 2\nVEC1\nVEC2\nVEC3\nVEC1\n");
    expect(scan({ name: "s.xyz", data })).toEqual({
      error: { frame: 2, text: "frame 2 should start with an atom count" },
    });
  });

  it("a file with no complete frame is an error", () => {
    expect(scan({ name: "s.xyz", data: enc("2\nc\nFe 1 2 2\n") })).toEqual({
      error: { frame: null, text: "no complete frame" },
    });
  });

  it("a XDATCAR configuration line needs its equals sign", () => {
    const header = "Fe O\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n1 1\n";
    // Not a header, so the text is not a multi-frame row: no complete frame (README, Decided 9).
    const noFrame = { error: { frame: null, text: "no complete frame" } };
    expect(scan({ name: "X", data: enc(`${header}Direct configuration 1\n0 0 0\n0 0 0\n`) })).toEqual(noFrame);
    const withEquals = scan({ name: "X", data: enc(`${header}Direct configuration= 1\n0 0 0\n0 0 0\n`) }) as ScanFrames;
    expect(withEquals.droppedTail).toBe(false);
  });

  it("a BOM inside the file is kept in its line", () => {
    // Only the file's first bytes can be a BOM (the driver skips it); a BOM at the start of a later line is text (T9).
    const data = enc("1\n﻿note\nFe 0 0 0\n");
    const result = scan({ name: "b.xyz", data }) as ScanFrames;
    expect(result.frames.map((f) => [f.start, f.end])).toEqual([[0, data.length]]);
  });

  it("a header range runs through the terminator of its counts line", () => {
    // The header is the title through its counts line, the counts line's terminator included (README, XDATCAR).
    const text = "t\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n1 1\nDirect configuration=     1\n0.5 0.5 0.5\n0.5 0.5 0.5\n";
    const result = scan({ name: "XDATCAR", data: enc(text) }) as ScanFrames;
    expect(result.frames).toHaveLength(1);
    expect(result.frames[0].header).toEqual([0, text.indexOf("Direct")]);
  });
});

// T2, T4 and T5 probe the machinery itself: the ring of line records, the error's timing and the row-skip path.
describe("the scanner's internals", () => {
  it("a push keeps no view of the caller's bytes", () => {
    // T2: a consumed or inactive line record holds no view of the bytes the caller pushed (only the carried copy of the
    // unprocessed bytes, which is empty after a complete final push).
    const scanner = createScanner("d.dump") as FrameScanner & { ring: Line[] };
    scanner.push(enc(dumpText(0, ["1 1 1 1 1", "2 1 1 1 1"], 2)));
    scanner.finish();
    expect(scanner.ring.map((slot) => slot.data.length)).toEqual(scanner.ring.map(() => 0));
  });

  it("a complete line that decides an error is decided at once", () => {
    // T4: a dump machine has no lookahead, so the cut-middle error of the TIMESTEP line is raised by the push that holds
    // the line, not by a later line (the extra-line wait is for decisions that need lookahead).
    const data = enc(`${dumpText(0, ["1 1 1 1 1"], 2)}ITEM: TIMESTEP\n`);
    const scanner = createScanner("d.dump");
    let text: string | null = null;
    try {
      scanner.push(data);
    } catch (error) {
      text = (error as { text: string }).text;
    }
    expect(text).toBe("frame 1 is cut short, but only the last frame may be");
  });

  it("the row-skip path consumes the rows of ordinary pushes", () => {
    // T5: the dump's row-skip path takes the plain rows of a whole push, and of the second push of a split scan.
    // Sniffing queues the first row with the header, so the line path decides row 1; the skip then takes rows 2 to 49
    // (row 50, the last declared row, is the line path's).
    const rows = Array.from({ length: 50 }, (_, k) => `${k + 1} 1 0 0 0`);
    const data = enc(dumpText(0, rows, 50));
    const cut = Math.floor(data.length / 2);
    const machine = dumpMachine as unknown as {
      rows: (state: unknown, bytes: Uint8Array, at: number, final: boolean) => { state: DumpStateLike };
    };
    const plain = machine.rows;
    let skipped = 0;
    const counted = (state: DumpStateLike) => state.kind === "ATOMS";
    const atomRows = (state: DumpStateLike) => state.frame.atoms.rows;
    machine.rows = (state, bytes, at, final) => {
      const run = plain.call(dumpMachine, state, bytes, at, final);
      if (counted(state as DumpStateLike)) skipped += atomRows(run.state) - atomRows(state as DumpStateLike);
      return run;
    };
    try {
      const single = createScanner("d.dump");
      single.push(data);
      single.finish();
      const whole = skipped;
      skipped = 0;
      const scanner = createScanner("d.dump");
      scanner.push(data.subarray(0, cut));
      scanner.push(data.subarray(cut));
      scanner.finish();
      expect(whole).toBe(48);
      expect(skipped).toBeGreaterThan(0);
    } finally {
      machine.rows = plain;
    }
  });
});

interface DumpStateLike {
  kind: string;
  frame: { atoms: { rows: number } };
}

// The line rule's comment reader: top-level keys only; quoted, bracketed and bare values.
describe("the comment key-value pairs are read at top level", () => {
  it.each([
    ['Lattice="4 0 0" Properties=species:S:1:pos:R:3', "species:S:1:pos:R:3"],
    ["note='Properties=x' Properties='a:S:1'", "a:S:1"],
    ["{q y} Properties=z", "z"],
    ["x=[1 Properties=no] Properties=b", "b"],
    ['x="a\\"Properties=no" Properties=c', "c"],
    ["myProperties=no", null],
    ["Properties", null],
  ])("%s", (comment, value) => {
    // T6: one tokenizer for the comment: top-level keys only; quoted, bracketed and bare values.
    const line = splitLines(enc(comment), 0, true)[0];
    const found = commentValue(line, "Properties");
    expect(found === null ? null : new TextDecoder().decode(line.data.subarray(found.start, found.end))).toBe(value);
  });
});

// Clipped tails: frame 1 is read and the clipped line is dropped (Rule 24, web/src/read/scan/README.md). Shared with
// tests/scan_clipped.py, which the Python scanner tests use.
const EXT_FRAME = "1\n\nFe 0 0 0\n";
const XDAT_HEADER = "t\n1.0\n4 0 0\n0 4 0\n0 0 4\n";
const XDAT_FRAME = `${XDAT_HEADER}Fe O\n1 1\nDirect configuration=     1\n0.5 0.5 0.5\n0.5 0.5 0.5\n`;
const DUMP_FRAME =
  "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 1\n0 1\n0 1\nITEM: ATOMS id x y z\n1 0 0 0\n";
const CLIPPED_TAILS: [string, string][] = [
  ["extxyz-properties-unreadable", `${EXT_FRAME}1\nProperties=x\nFe 0 0 0`],
  ["extxyz-bare-count-short-row", `${EXT_FRAME}2\n\nFe 0 0 0\n5`],
  ["extxyz-short-row-then-clipped-row", `${EXT_FRAME}3\n\nFe 0 0\nFe 0 0 0 0`],
  [
    "xdatcar-short-row-then-clipped-row",
    `${XDAT_FRAME}t\n1.0\n4 0 0\n0 4 0\n0 0 4\nFe O\n2 1\nDirect configuration=     2\n0.5 0.5\n0.5 0.5 0.5`,
  ],
  ["dump-clipped-timestep-value", `${DUMP_FRAME}ITEM: TIMESTEP\n1x`],
  ["dump-clipped-count-value", `${DUMP_FRAME}ITEM: TIMESTEP\n1\nITEM: NUMBER OF ATOMS\nx`],
  [
    "dump-clipped-block-in-box",
    `${DUMP_FRAME}ITEM: TIMESTEP\n1\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 1\nITEM: ATOMS`,
  ],
  [
    "dump-clipped-wide-row",
    DUMP_FRAME +
      "ITEM: TIMESTEP\n1\nITEM: NUMBER OF ATOMS\n2\nITEM: BOX BOUNDS pp pp pp\n0 1\n0 1\n0 1\nITEM: ATOMS id x y z\n1 0 0 0\n2 0 0 0 0",
  ],
];

describe("a clipped line raises nothing and drops the tail", () => {
  it.each(CLIPPED_TAILS)("%s", (name, text) => {
    const result = scan({ name, data: enc(text) }) as ScanFrames;
    expect(framesOfResult(result).map((frame) => frame.number)).toEqual([1]);
    expect(result.droppedTail).toBe(true);
  });
});
