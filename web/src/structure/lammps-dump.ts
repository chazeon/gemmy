// LAMMPS dump text, handled before fastatoms reads it: its element column under a map (R8). Each function gives text or a
// flag for the reader; none reads a file. A dump's frames are found by the scanner (web/src/scan), and its ITEM: lines are
// parsed by grammar.ts (dumpHeader). Python's readers/lammps_dump.py holds the same rules.

import { dumpHeader, linesOf } from "./grammar";

const ELEMENT_COLUMN = "element";
const NEUTRAL_ELEMENT = "X";

// Whether a dump text has an element column: some ITEM: ATOMS block names it in its columns (indented or not).
export function hasElementColumn(text: string): boolean {
  if (!text.includes(ELEMENT_COLUMN)) return false;
  return linesOf(text).some((line) => {
    const header = dumpHeader(line);
    return header !== null && header.block === "ATOMS" && header.columns.includes(ELEMENT_COLUMN);
  });
}

// R8: a dump's element column is replaced with the dummy X when a map applies: the map decides the element, so a symbol
// the reader does not know must not fail the read.
export function neutralizedElementColumn(text: string): string {
  // Without an element column the text comes back unchanged, so it is not split.
  if (!hasElementColumn(text)) return text;
  let column = -1;
  return text
    .split("\n")
    .map((line) => {
      const header = dumpHeader(line);
      if (header !== null) {
        column = header.block === "ATOMS" ? header.columns.indexOf(ELEMENT_COLUMN) : -1;
        return line;
      }
      if (column < 0 || line.trim() === "") return line;
      const words = line.trim().split(/\s+/);
      if (words.length <= column) return line;
      words[column] = NEUTRAL_ELEMENT;
      return words.join(" ");
    })
    .join("\n");
}
