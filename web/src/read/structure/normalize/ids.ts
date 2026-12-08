// Atom ids: one hashmap places every row of every frame, and nothing is sorted. Frame 1's rows,
// in file order, are the canonical atom order (R0): the map takes each of frame 1's ids to its row. A frame whose rows are
// in frame 1's order is placed as it is; any other places each row by one lookup. An id is a name, not a number: it is the
// text the file writes (an integer, a word or a UUID), compared as text and never parsed, so "7" and "007" are different
// ids. Gapped ids, shuffled rows and ids of any text all take that one path.

import { type AtomId } from "@/core/model/ids";
import { sameWord, type TextColumn, wordAt, wordCount } from "../text-column";

// The canonical index of frame 1's atoms: the map from id to atom, frame 1's ids in row order (the strings the map keys are,
// read by the head's order check), and frame 1's ids as bytes (the column). A later frame's ids are compared with the column
// byte for byte, so the in-order check makes no string of its own.
export interface IdIndex {
  readonly map: Map<string, AtomId>;
  readonly ids: readonly string[];
  readonly column: TextColumn;
}

// A frame that breaks R16. The caller adds the frame's name; `text` reads after it.
export interface IdFailure {
  readonly kind: "count" | "missing" | "duplicate";
  readonly id: string | null;
  readonly text: string;
}

// Frame 1's index: the first `count` words of the decoder's ids, which hold frame 1's atoms in file order.
export function idIndexOf(words: TextColumn, count: number): IdIndex | IdFailure {
  const column: TextColumn = {
    bytes: words.bytes,
    start: words.start.subarray(0, count),
    end: words.end.subarray(0, count),
  };
  const ids: string[] = [];
  const map = new Map<string, AtomId>();
  for (let atom = 0; atom < wordCount(column); atom++) {
    const id = wordAt(column, atom);
    if (map.has(id)) return { kind: "duplicate", id, text: `the id ${id} appears twice` };
    ids.push(id);
    map.set(id, atom);
  }
  return { map, ids, column };
}

// The atom of each row of one frame, whose ids are words [from, from + count) of the column, in row order: null when the rows
// are in frame 1's order (row k is atom k, as in most files: each id is compared in place, and no row is looked up), else
// the atoms, one lookup per row from the first row out of order. `claimed` marks the atoms the frame has already taken, so a
// repeated id shows as a second row landing on an atom that is taken.
export function placeRows(index: IdIndex, ids: TextColumn, from: number, count: number): Int32Array | null | IdFailure {
  const atoms = index.ids.length;
  if (count !== atoms) {
    return { kind: "count", id: null, text: `it has ${count} atoms, not frame 1's ${atoms}` };
  }
  let inOrder = 0;
  while (inOrder < count && sameWord(ids, from + inOrder, index.column, inOrder)) inOrder++;
  if (inOrder === count) return null;
  const placed = new Int32Array(count);
  const claimed = new Uint8Array(atoms);
  for (let row = 0; row < inOrder; row++) {
    placed[row] = row;
    claimed[row] = 1;
  }
  for (let row = inOrder; row < count; row++) {
    const id = wordAt(ids, from + row);
    const atom = index.map.get(id);
    if (atom === undefined) {
      return { kind: "missing", id, text: `frame 1's ids do not include ${id}` };
    }
    if (claimed[atom] === 1) {
      return { kind: "duplicate", id, text: `the id ${id} appears twice` };
    }
    claimed[atom] = 1;
    placed[row] = atom;
  }
  return placed;
}
