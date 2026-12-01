// The text rules the readers and the page share, apart from framing (the frames are the scanner's, web/src/scan): lines,
// the count, scale and lattice lines, a dump's ITEM: header, the counts of an XDATCAR line, and an extended XYZ comment's
// Properties key.
export const LINE_BREAK = /\r\n|\r|\n/;

// The lines of a text, split at any line break.
export function linesOf(text: string): string[] {
  return text.split(LINE_BREAK);
}

// A count line: an integer alone on its line, the atom count that opens an extended XYZ frame.
export function isCountLine(line: string): boolean {
  return /^\d+$/.test(line.trim());
}

// One number, as a POSCAR writes it (a scale factor, a lattice entry).
const NUMBER = "[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?";

// A POSCAR's scale factor: one number alone on its line, which is an XDATCAR's second line.
const SCALE_LINE = new RegExp(`^\\s*${NUMBER}\\s*$`);

export function isScaleLine(line: string): boolean {
  return SCALE_LINE.test(line);
}

// A POSCAR's lattice row: three numbers alone on their line (lines 3 to 5 of a POSCAR).
const LATTICE_LINE = new RegExp(`^\\s*${NUMBER}\\s+${NUMBER}\\s+${NUMBER}\\s*$`);

export function isLatticeLine(line: string): boolean {
  return LATTICE_LINE.test(line);
}

// A POSCAR's layout (R5): a scale number on line 2 and three numbers on each of lines 3 to 5.
export function isPoscarText(text: string): boolean {
  const lines = linesOf(text);
  return lines.length >= 7 && isScaleLine(lines[1]) && [2, 3, 4].every((at) => isLatticeLine(lines[at]));
}

// ---- LAMMPS dump: an ITEM: line is a block (indented or not). ----

// The blocks of a dump frame. A block's columns are the words after its name: the ATOMS column names, the BOX BOUNDS
// codes, or none.
export interface DumpHeader {
  block: string;
  columns: string[];
}

const DUMP_BLOCKS = ["NUMBER OF ATOMS", "BOX BOUNDS", "TIMESTEP", "ATOMS", "TIME", "UNITS"];

// Each block's words, with any whitespace between them, on a token boundary (R-e): `ITEM: BOX BOUNDS<TAB>pp` is a BOX BOUNDS.
const DUMP_BLOCK_PATTERNS = DUMP_BLOCKS.map((name) => ({
  name,
  pattern: new RegExp(`^${name.split(" ").join("\\s+")}(?=\\s|$)`),
}));

// The block an ITEM: line starts, with its columns, or null when the line is not an ITEM: line. Leading blanks are allowed.
export function dumpHeader(line: string): DumpHeader | null {
  const text = line.trim();
  if (!text.startsWith("ITEM:")) return null;
  const rest = text.slice("ITEM:".length).trim();
  const found = DUMP_BLOCK_PATTERNS.map(({ name, pattern }) => ({ name, match: rest.match(pattern) })).find(
    ({ match }) => match !== null,
  );
  const block = found === undefined ? rest.split(/\s+/)[0] : found.name;
  const named = found?.match?.[0] ?? block;
  const columns = rest
    .slice(named.length)
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  return { block, columns };
}

// ---- XDATCAR ----

// The atom count a counts line gives (the sum of its integers), or NaN when it is not a counts line.
export function countsOf(text: string): number {
  const words = text.trim().split(/\s+/);
  if (!words.every((word) => /^\d+$/.test(word))) return Number.NaN;
  return words.reduce((sum, word) => sum + Number(word), 0);
}

// The Properties value of an extended XYZ's comment line: one word, or quoted (as ASE writes it), or null when there is none.
const PROPERTIES = /\bProperties=(?:"([^"]*)"|(\S+))/;

export function propertiesOf(comment: string): string | null {
  const match = PROPERTIES.exec(comment);
  return match === null ? null : (match[1] ?? match[2]);
}

// An extended XYZ frame with no Properties key has an element and three coordinates per row (extended XYZ's default).
const EXTXYZ_DEFAULT_COLUMNS = 4;

// The columns each atom row of an extended XYZ frame has, from its comment line's Properties key (name:type:count triples).
// A row with fewer fields is cut short, as the reader needs every declared column (R15).
export function extxyzColumns(comment: string): number {
  const properties = propertiesOf(comment);
  if (properties === null) return EXTXYZ_DEFAULT_COLUMNS;
  const parts = properties.split(":");
  let columns = 0;
  for (let k = 2; k < parts.length; k += 3) columns += Number(parts[k]);
  return columns;
}

// ---- The row a text is (R5) ----
