// The byte-level dump reads (read/structure/dump-bytes.ts, phase-1 contract §7.2) checked against a line-by-line reading of the text on every
// dump fixture, and on focused cases: CRLF, a lone trailing line, a line with a CR lead, the two in-place edits, the frames'
// cover, and the origin of each box form (R1).
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fieldCount } from "@/read/scan/classify";
import { splitLines } from "@/read/scan/lines";
import {
  columnIn,
  columnNamesIn,
  type FrameItems,
  frameItems,
  hideAtomsColumns,
  type ItemSpan,
  itemSpans,
  neutralizeColumn,
  originIn,
} from "@/read/structure/dump-bytes";
import { wordCount, wordsOf } from "@/read/structure/text-column";

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
const ENCODER = new TextEncoder();
// BOM kept, so the decoded text has the same offsets as the file's string.
const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });

// Every dump fixture under tests/fixtures, by path.
function dumpFixtures(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = `${dir}${entry.name}`;
      if (entry.isDirectory()) return dumpFixtures(`${path}/`);
      return /\.(dump|lammpstrj)$/.test(entry.name) ? [path] : [];
    })
    .sort();
}

// The reference reads, made on the decoded text line by line (no byte offsets): the ITEM: lines, and a column of a frame's rows.
interface ItemLine {
  start: number;
  end: number;
  header: { block: string | null; columns: string[] };
}

const BLOCKS = ["NUMBER OF ATOMS", "BOX BOUNDS", "TIMESTEP", "ATOMS", "TIME", "UNITS"];

// The reference's separators are the scanner's (S5): spaces and tabs.
function fieldWords(text: string): string[] {
  return text
    .replace(/^[ \t]+|[ \t]+$/g, "")
    .split(/[ \t]+/)
    .filter((word) => word !== "");
}

// The block an ITEM: line names, and its column words, read from the text after "ITEM:". An unknown block is named null.
function headerOf(rest: string): { block: string | null; columns: string[] } {
  const text = rest.replace(/^[ \t]+/, "");
  for (const name of BLOCKS) {
    const match = text.match(new RegExp(`^${name.replace(/ /g, "[ \\t]+")}(?=[ \\t]|$)`));
    if (match !== null) return { block: name, columns: fieldWords(text.slice(match[0].length)) };
  }
  return { block: null, columns: fieldWords(text.slice(fieldWords(text)[0].length)) };
}

// The lines of a text by the scanner's line rule (LF, CRLF or a lone CR), each with its string offsets: start, and content end.
function linesOf(text: string): { start: number; end: number }[] {
  const lines: { start: number; end: number }[] = [];
  let start = 0;
  for (const match of text.matchAll(/\r\n|\r|\n/g)) {
    lines.push({ start, end: match.index });
    start = match.index + match[0].length;
  }
  if (start < text.length) lines.push({ start, end: text.length });
  return lines;
}

// A line is an ITEM: line when "ITEM:" follows only blanks on it.
function itemLines(text: string): ItemLine[] {
  const items: ItemLine[] = [];
  for (const { start, end } of linesOf(text)) {
    const line = text.slice(start, end);
    const mark = line.indexOf("ITEM:");
    if (mark >= 0 && /^[ \t﻿]*$/.test(line.slice(0, mark))) {
      items.push({ start, end, header: headerOf(line.slice(mark + "ITEM:".length)) });
    }
  }
  return items;
}

// The word at `column` of each row of a frame's first ATOMS block (up to the next ITEM: line); a blank row or a row with fewer
// words has none.
function columnOf(frame: string, column: number): string[] {
  const items = itemLines(frame);
  const at = items.findIndex((item) => item.header.block === "ATOMS");
  if (at < 0) return [];
  const end = at + 1 < items.length ? items[at + 1].start : frame.length;
  return linesOf(frame.slice(0, end))
    .filter((line) => line.start > items[at].start)
    .flatMap((line) => {
      const words = fieldWords(frame.slice(line.start, line.end));
      return words.length > column ? [words[column]] : [];
    });
}

// A text as its bytes and its string, and the string offset -> byte offset map (the identity for an ASCII text).
function loaded(bytes: Uint8Array): { text: string; at: (k: number) => number } {
  const text = DECODER.decode(bytes);
  const at = (k: number): number => (text.length === bytes.length ? k : ENCODER.encode(text.slice(0, k)).length);
  return { text, at };
}

function slices(bytes: Uint8Array, spans: readonly { start: number; end: number }[]): string[] {
  return spans.map((span) => DECODER.decode(bytes.subarray(span.start, span.end)));
}

// The origins of a text's frames, each read from its bytes.
function originsOf(text: string): number[][] {
  const bytes = ENCODER.encode(text);
  return frameItems(bytes).map((frame) => originIn(bytes, frame));
}

// The element column's index, when the first ATOMS header has an element column.
function elementColumnOf(text: string): number | null {
  const header = itemLines(text).find((item) => item.header.block === "ATOMS")?.header;
  if (header === undefined) return null;
  const index = header.columns.indexOf("element");
  return index >= 0 ? index : null;
}

// The spans with each header as the reference reads it: its block and its column names.
function namedSpans(bytes: Uint8Array, spans: readonly ItemSpan[]) {
  return spans.map((span) => ({
    start: span.start,
    end: span.end,
    header: { block: span.header.block, columns: columnNamesIn(bytes, span) },
  }));
}

// The frames cover [0, length) in order, and each frame after the first starts at its ITEM: TIMESTEP line.
function checkFrames(bytes: Uint8Array, frames: readonly FrameItems[]): void {
  if (bytes.length === 0) {
    expect(frames).toEqual([]);
    return;
  }
  expect(frames[0].start).toBe(0);
  expect(frames[frames.length - 1].end).toBe(bytes.length);
  frames.forEach((frame, k) => {
    if (k + 1 < frames.length) expect(frame.end).toBe(frames[k + 1].start);
    if (k > 0) {
      expect(frame.items[0].header.block).toBe("TIMESTEP");
      expect(frame.items[0].start).toBe(frame.start);
    }
  });
}

// The fixture checks: the ITEM: lines, the frames, and the columns against the string versions.
function checkFixture(bytes: Uint8Array): void {
  const { text, at } = loaded(bytes);
  const items = itemLines(text);
  const spans = itemSpans(bytes);
  const named = namedSpans(bytes, spans);
  expect(named.map((span) => span.start)).toEqual(items.map((item) => at(item.start)));
  expect(named.map((span) => span.end)).toEqual(items.map((item) => at(item.end)));
  expect(named.map((span) => span.header)).toEqual(items.map((item) => item.header));

  const frames = frameItems(bytes);
  checkFrames(bytes, frames);
  // Each ITEM: line is in exactly one frame.
  expect(frames.flatMap((frame) => frame.items)).toEqual(spans);

  const columns = [0];
  const element = elementColumnOf(text);
  if (element !== null) columns.push(element);
  for (const column of columns) {
    const words = columnIn(bytes, frames, column);
    let from = 0;
    for (const frame of frames) {
      const expected = columnOf(DECODER.decode(bytes.subarray(frame.start, frame.end)), column);
      expect(wordsOf(words, from, expected.length)).toEqual(expected);
      from += expected.length;
    }
    expect(wordCount(words)).toBe(from);
  }
}

describe("dump fixtures: the byte reads equal the string versions", () => {
  it.each(dumpFixtures(FIXTURES).map((path) => path.slice(FIXTURES.length)))("%s", (name) => {
    checkFixture(new Uint8Array(readFileSync(`${FIXTURES}${name}`)));
  });
});

describe("dump bytes: focused cases", () => {
  it("ends a CRLF row before its CR, which is a terminator and no word", () => {
    const text =
      "ITEM: TIMESTEP\r\n0\r\nITEM: NUMBER OF ATOMS\r\n2\r\nITEM: BOX BOUNDS pp pp pp\r\n0 1\r\n0 1\r\n0 1\r\n" +
      "ITEM: ATOMS id type x y z\r\n1 1 0.5 0 0\r\n2 2 0.1 0.2 0.3\r\n";
    const bytes = ENCODER.encode(text);
    const atoms = itemSpans(bytes).find((item) => item.header.block === "ATOMS");
    expect(DECODER.decode(bytes.subarray(atoms?.start ?? 0, atoms?.end))).toBe("ITEM: ATOMS id type x y z");
    const frames = frameItems(bytes);
    expect(frames).toHaveLength(1);
    expect(wordsOf(columnIn(bytes, frames, 4), 0, 2)).toEqual(["0", "0.3"]);
    expect(wordsOf(columnIn(bytes, frames, 0), 0, 2)).toEqual(["1", "2"]);
    checkFixture(bytes);
  });

  it("reads a last line with no LF, both a row and an ITEM: line", () => {
    const text = "ITEM: TIMESTEP\n0\nITEM: ATOMS id x\n1 0.5\n2 0.25\nITEM: TIMESTEP";
    const bytes = ENCODER.encode(text);
    const frames = frameItems(bytes);
    expect(slices(bytes, frames)).toEqual(["ITEM: TIMESTEP\n0\nITEM: ATOMS id x\n1 0.5\n2 0.25\n", "ITEM: TIMESTEP"]);
    expect(wordsOf(columnIn(bytes, frames, 1), 0, 2)).toEqual(["0.5", "0.25"]);
    checkFixture(bytes);
  });

  it("gives a block before the first TIMESTEP to the first frame", () => {
    const text =
      "ITEM: UNITS\nlj\nITEM: TIMESTEP\n0\nITEM: ATOMS id x\n1 0.5\nITEM: TIMESTEP\n1\nITEM: ATOMS id x\n1 0.25\n";
    const bytes = ENCODER.encode(text);
    const frames = frameItems(bytes);
    expect(slices(bytes, frames)).toEqual([
      "ITEM: UNITS\nlj\nITEM: TIMESTEP\n0\nITEM: ATOMS id x\n1 0.5\n",
      "ITEM: TIMESTEP\n1\nITEM: ATOMS id x\n1 0.25\n",
    ]);
    expect(frames[0].items).toHaveLength(3);
    checkFixture(bytes);
  });

  it("a lone CR ends a line, so an ITEM: after it starts a line, and an indented ITEM: line is taken", () => {
    // "\r" is an empty line; "ITEM: TIMESTEP" starts at 1; the indented one starts at 16, after the first line's LF.
    const text = "\rITEM: TIMESTEP\n  ITEM: TIMESTEP\n";
    const bytes = ENCODER.encode(text);
    const spans = itemSpans(bytes);
    expect(spans.map((span) => span.start)).toEqual([1, 16]);
    expect(namedSpans(bytes, spans)).toEqual(itemLines(text));
  });

  it("hides the id and image columns in place, keeping the length and the rows", () => {
    const text = "ITEM: ATOMS id type xs ys zs ix iy iz\n1 1 0.5 0.5 0.5 0 0 0\n";
    const bytes = ENCODER.encode(text);
    hideAtomsColumns(bytes, frameItems(bytes), new Set(["id", "ix", "iy", "iz"]));
    expect(DECODER.decode(bytes)).toBe("ITEM: ATOMS ID type xs ys zs IX IY IZ\n1 1 0.5 0.5 0.5 0 0 0\n");
    expect(bytes.length).toBe(ENCODER.encode(text).length);
  });

  it("splits a row on spaces and tabs only, so columnIn agrees with the scanner's field count", () => {
    // Line 3 of the text is "1\v2 3\f4 5": a vertical tab and a form feed are word bytes, so it has three fields.
    const text = "ITEM: TIMESTEP\n0\nITEM: ATOMS id x y\n1\v2 3\f4 5\n";
    const bytes = ENCODER.encode(text);
    const frames = frameItems(bytes);
    expect(fieldCount(splitLines(bytes, 0, true)[3])).toBe(3);
    expect(wordsOf(columnIn(bytes, frames, 0), 0, 1)).toEqual(["1\v2"]);
    expect(wordsOf(columnIn(bytes, frames, 1), 0, 1)).toEqual(["3\f4"]);
    expect(wordsOf(columnIn(bytes, frames, 2), 0, 1)).toEqual(["5"]);
    expect(wordCount(columnIn(bytes, frames, 3))).toBe(0);
  });

  it("neutralizes a column's words to X and keeps the header", () => {
    const text = "ITEM: ATOMS id element x\n1 Al 0\n2 O 1\n";
    const bytes = ENCODER.encode(text);
    neutralizeColumn(bytes, frameItems(bytes), 1);
    expect(DECODER.decode(bytes)).toBe("ITEM: ATOMS id element x\n1 X  0\n2 X 1\n");
  });
});

describe("originIn: R1's origin on each box form", () => {
  it("the R1 dump fixture's origin is its tilted box's lower corner", () => {
    const bytes = new Uint8Array(readFileSync(`${FIXTURES}reader-contract/R1-dump-origin/origin-tilted.dump`));
    expect(frameItems(bytes)).toHaveLength(1);
    expect(frameItems(bytes).map((frame) => originIn(bytes, frame))).toEqual([[-1, 2, 0.5]]);
  });

  it("a plain box's origin is its lower bounds", () => {
    expect(
      originsOf("ITEM: TIMESTEP\n0\nITEM: BOX BOUNDS pp pp pp\n-1 4\n2 5\n0 3\nITEM: ATOMS id x y z\n1 0 0 0\n"),
    ).toEqual([[-1, 2, 0]]);
  });

  it("a negative xy tilt moves the origin's x by the tilt", () => {
    // xlo = 0 - min(0, xy = -1, xz = 0, xy + xz = -1) = 1.
    expect(
      originsOf(
        "ITEM: TIMESTEP\n0\nITEM: BOX BOUNDS xy xz yz pp pp pp\n0 5 -1\n0 5 0\n0 5 0\nITEM: ATOMS id x y z\n1 0 0 0\n",
      ),
    ).toEqual([[1, 0, 0]]);
  });

  it("a negative yz tilt moves the origin's y by the tilt", () => {
    // xlo = -2 (xy = xz = 0 contribute nothing), ylo = 1 - min(0, yz = -1) = 2, zlo = 0.5.
    expect(
      originsOf(
        "ITEM: TIMESTEP\n0\nITEM: BOX BOUNDS xy xz yz pp pp pp\n-2 3 0\n1 6 2\n0.5 4 -1\nITEM: ATOMS id x y z\n1 0 0 0\n",
      ),
    ).toEqual([[-2, 2, 0.5]]);
  });

  it("an abc origin is the fourth word of each vector line", () => {
    expect(
      originsOf(
        "ITEM: TIMESTEP\n0\nITEM: BOX BOUNDS abc origin pp pp pp\n10 0 0 1\n0 10 0 2\n0 0 10 3\nITEM: ATOMS id x y z\n1 0 0 0\n",
      ),
    ).toEqual([[1, 2, 3]]);
  });

  it("a frame with no BOX BOUNDS block has the origin zero", () => {
    expect(originsOf("ITEM: TIMESTEP\n0\nITEM: ATOMS id x y z\n1 0 0 0\n")).toEqual([[0, 0, 0]]);
  });
});
