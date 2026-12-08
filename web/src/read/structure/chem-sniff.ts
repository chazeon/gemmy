// Which chemfiles format (read/structure/readers.ts, CHEMFILES_READERS) a file's text is, by its layout, so a PDB or GRO is known
// whatever its file is named. A PDB is told by its record names at the start of a line; a GRO by its layout: a title line, an
// atom count, atom lines in fixed columns, and a box line.

// How many lines a PDB's record names are looked for in: a header block is short, and a real file's atoms come soon after.
const PDB_LINES = 60;
const PDB_RECORDS = ["CRYST1", "ATOM  ", "HETATM", "HEADER"];

// Atom lines of a GRO: residue number, residue name, atom name and atom number take 20 columns, then three coordinates.
const GRO_ATOM = /^.{20}(\s*-?\d*\.\d+){3}/;
// The box line: three numbers (an orthogonal box) or nine (a triclinic one).
const GRO_BOX = /^(\s*-?\d*\.\d+){3}(\s*-?\d*\.\d+){0,6}\s*$/;

function isPdb(lines: readonly string[]): boolean {
  return lines.slice(0, PDB_LINES).some((line) => PDB_RECORDS.some((record) => line.startsWith(record)));
}

// The count on the second line must be a whole number, and the line after it an atom line; when the text holds the
// last atom line, the line after that is the box line.
function isGro(lines: readonly string[]): boolean {
  if (lines.length < 3 || !/^\s*\d+\s*$/.test(lines[1])) return false;
  const count = Number(lines[1]);
  if (count === 0) return GRO_BOX.test(lines[2]);
  if (!GRO_ATOM.test(lines[2])) return false;
  const box = lines[count + 2];
  return box === undefined || GRO_BOX.test(box);
}

// The gemmy name of the chemfiles format the text is ("pdb" or "gro"), or null when it is neither.
export function chemfilesRowOf(text: string): string | null {
  const lines = text.split("\n").map((line) => line.replace(/\r$/, ""));
  if (isPdb(lines)) return "pdb";
  return isGro(lines) ? "gro" : null;
}

// A TPR is binary, so its first bytes say what it is: an XDR string that starts "VERSION " (GROMACS writes the version
// string's length, 15 here, and then its 14 characters). Only the first 16 bytes are read.
const TPR_HEAD = [0x00, 0x00, 0x00, 0x0f, 0x00, 0x00, 0x00, 0x0e, 0x56, 0x45, 0x52, 0x53, 0x49, 0x4f, 0x4e, 0x20];
export const TPR_HEAD_BYTES = TPR_HEAD.length;

// Whether the first bytes of a file are a TPR's.
export function isTpr(head: Uint8Array): boolean {
  return head.length >= TPR_HEAD.length && TPR_HEAD.every((byte, k) => head[k] === byte);
}
