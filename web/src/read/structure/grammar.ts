// The text rules the readers share for a whole single-structure file (a POSCAR, a CIF, a LAMMPS data file): its lines, and
// the lone CRs a text read turns into LFs. Frames, and every rule the scanner decides (a POSCAR's layout among them), are
// the scanner's (web/src/read/scan), on bytes.
const LINE_BREAK = /\r\n|\r|\n/;

// A lone CR: a CR not followed by LF. It ends a line, so the text is read with it as LF (same length, so byte offsets hold).
export const LONE_CR = /\r(?!\n)/g;

// The lines of a text, split at any line break.
export function linesOf(text: string): string[] {
  return text.split(LINE_BREAK);
}
