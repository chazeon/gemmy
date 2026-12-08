// The decode of a LAMMPS dump batch: the batch's bytes are split into header runs, and each run is read
// with one readAll call over its edited bytes, with the id column hidden and the element column neutral under a type map.

import { type FrameIndex } from "@/core/model/ids";
import { type ReadAllOptions } from "../../../../vendor/fastatoms/index.js";
import {
  columnIn,
  columnNamesIn,
  type FrameItems,
  frameItems,
  hideAtomsColumns,
  neutralizeColumn,
  originIn,
} from "../dump-bytes";
import { elementMap, type TypeChoice } from "../read-prep";
import { type DecodedRun, type DecodeResult } from "../read-types";
import { type ReaderEntry } from "../readers";
import { ownColumn, wordCount, wordsOf } from "../text-column";
import { chooseTriplet, hiddenColumnsOf } from "../triplet";
import { loneCrsToLf } from "./batch-bytes";
import { resultOf, runOf, typeLabelsOf } from "./fill";
import { type DecodeOptions, timestepsFrom } from "./options";
import { type DecodeInput, readFrames } from "./read-frames";

const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });
const LF = 10;
const NEUTRAL_ELEMENT = "X";

// One header run of a dump batch: its frames, contiguous from `start` to `end` in the batch's bytes, with the ATOMS columns
// and atom count they share (a run ends where either changes).
interface DumpRun {
  start: number;
  end: number;
  readonly frames: FrameItems[];
  readonly columns: string[];
  readonly atoms: number;
}

// The runs of a dump batch, read from its bytes. The batch's copy is edited in place: a lone CR becomes LF first, so the
// lines end as the scanner ends them (CRLF is kept). A run whose columns name no complete triplet ends the result with the
// failure text.
export function decodeDumpBatch(bytes: Uint8Array, options: DecodeOptions): DecodeResult {
  loneCrsToLf(bytes);
  const runs: DecodedRun[] = [];
  let first = options.first;
  for (const run of dumpRunsOf(bytes, frameItems(bytes))) {
    const decoded = decodeDumpRun(bytes, run, first, options);
    if (decoded === null) {
      return {
        runs,
        failure: {
          frame: first,
          stage: "decode",
          text: `frame ${first + 1}: no complete coordinate triplet was found in its ATOMS columns`,
        },
      };
    }
    runs.push(decoded);
    if (decoded.frames.failure !== null) break;
    first += decoded.frames.count;
  }
  return resultOf(runs);
}

// The header runs of the frames: consecutive frames with the same ATOMS columns and atom count form one run.
function dumpRunsOf(bytes: Uint8Array, frames: readonly FrameItems[]): DumpRun[] {
  const runs: DumpRun[] = [];
  for (const frame of frames) {
    const columns = atomColumnsOf(bytes, frame);
    const atoms = declaredAtomCount(bytes, frame);
    const last = runs[runs.length - 1];
    if (last !== undefined && last.atoms === atoms && last.columns.join(" ") === columns.join(" ")) {
      last.frames.push(frame);
      last.end = frame.end;
    } else {
      runs.push({ start: frame.start, end: frame.end, frames: [frame], columns, atoms });
    }
  }
  return runs;
}

// The columns of a frame's last ATOMS header (none when it has no ATOMS block).
function atomColumnsOf(bytes: Uint8Array, frame: FrameItems): string[] {
  const headers = frame.items.filter((item) => item.header.block === "ATOMS");
  const last = headers[headers.length - 1];
  return last === undefined ? [] : columnNamesIn(bytes, last);
}

// The atom count a frame's NUMBER OF ATOMS block gives: its first non-blank line, or 0 when the block has none or an ITEM:
// line comes first.
function declaredAtomCount(bytes: Uint8Array, frame: FrameItems): number {
  const block = frame.items.find((item) => item.header.block === "NUMBER OF ATOMS");
  if (block === undefined) return 0;
  const view = bytes.subarray(0, frame.end);
  for (let start = block.end + 1; start < frame.end; ) {
    const lf = view.indexOf(LF, start);
    const end = lf < 0 ? frame.end : lf;
    const line = DECODER.decode(bytes.subarray(start, end)).trim();
    if (line.startsWith("ITEM:")) return 0;
    if (line !== "") return Number(line);
    start = end + 1;
  }
  return 0;
}

// A dump run, read from the batch's bytes. Before any edit, the origins, the ids and the element symbols are read: the ids
// stay as words in the bytes (the edits never change them), and the element symbols are strings, because the element column
// is made neutral under a type map. Then the ATOMS headers hide the id column and the triplets fastatoms must not read, and
// the run is read with one readAll call. A run whose columns name no complete triplet is null: it has no header to return.
function decodeDumpRun(bytes: Uint8Array, run: DumpRun, first: FrameIndex, options: DecodeOptions): DecodedRun | null {
  const chosen = chooseTriplet(run.columns);
  if (chosen === null) return null;
  const { triplet, flags } = chosen;
  const idAt = run.columns.indexOf("id");
  const elementAt = run.columns.indexOf("element");
  const typeAt = run.columns.indexOf("type");
  // The ids are read in file order, as fastatoms reads the rows (the id column is hidden from it): nothing is sorted, and the
  // normalizer places every row by its id.
  const origins = run.frames.map((frame) => originIn(bytes, frame));
  const ids = idAt < 0 ? null : ownColumn(columnIn(bytes, run.frames, idAt));
  const elements =
    elementAt < 0
      ? null
      : run.frames.map((frame) => elementsUnderMap(bytes, frame, elementAt, typeAt, options.typeChoice));
  const hidden = hiddenColumnsOf(triplet);
  hidden.add("id");
  hideAtomsColumns(bytes, run.frames, hidden);
  // R8: under a type map the element column is neutral, as the map decides the element.
  if (elementAt >= 0 && options.typeChoice !== undefined) neutralizeColumn(bytes, run.frames, elementAt);
  const read = readFrames(dumpSource(bytes, run), dumpReadOptions(options.reader, options.typeChoice));
  return runOf(
    read,
    {
      triplet,
      flags,
      origins,
      ids,
      elements,
      timesteps: timestepsFrom(options, first),
      name: options.name,
      typeLabels: typeLabelsOf(null, options.typeChoice, read.atoms),
      massComments: null,
      names: null,
      named: !options.lean || first === 0 || elementAt >= 0 || typeAt < 0,
      cif: false,
    },
    first,
    options.format,
    run.columns,
  );
}

// One frame's words in a column of its ATOMS rows.
function wordsIn(bytes: Uint8Array, frame: FrameItems, column: number): string[] {
  const words = columnIn(bytes, [frame], column);
  return wordsOf(words, 0, wordCount(words));
}

// A frame's element symbols under the type map (R8): a type the map names keeps its symbol, any other type is neutral (X),
// and every atom is neutral when the dump has no type column.
function elementsUnderMap(
  bytes: Uint8Array,
  frame: FrameItems,
  elementAt: number,
  typeAt: number,
  choice: TypeChoice | undefined,
): string[] {
  const symbols = wordsIn(bytes, frame, elementAt);
  if (choice === undefined) return symbols;
  const types = typeAt < 0 ? null : wordsIn(bytes, frame, typeAt);
  return symbols.map((symbol, row) =>
    types !== null && choice.map[Number(types[row])] !== undefined ? symbol : NEUTRAL_ELEMENT,
  );
}

// The options a dump is read with: its format and, under a type map, the element each label names (a dump has no POSCAR
// species and no CIF rule).
function dumpReadOptions(reader: ReaderEntry, choice: TypeChoice | undefined): ReadAllOptions {
  return { format: reader.fastatomsFormat, types: reader.typeNumbers ? elementMap(choice?.map) : undefined };
}

// The bytes of a run's frames as DecodeInput: the run, one frame alone, or the run up to the first `count` frames.
function dumpSource(bytes: Uint8Array, run: DumpRun): DecodeInput<Uint8Array> {
  return {
    frames: run.frames.length,
    whole: () => bytes.subarray(run.start, run.end),
    alone: (k) => bytes.subarray(run.frames[k].start, run.frames[k].end),
    prefix: (count) => bytes.subarray(run.start, run.frames[count - 1].end),
  };
}
