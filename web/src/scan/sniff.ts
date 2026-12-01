// Format by content (README, "Format by content"): the first decision of the driver. It reads the first non-blank line
// and up to 8 lines after it, and names the row layout, or null when the file is not a multi-frame row.

import { isConfigurationPrefix, isCountLine, isItemLine, isLatticeLine, isScaleLine, matchHeader } from "./classify";
import { isUnterminated, type Line } from "./lines";
import type { Row } from "./types";

/** The layout of the window, whose first line is the first non-blank line of the file. */
export function sniffRow(window: readonly Line[], atEnd: boolean): Row | null {
  const first = window[0];
  if (isItemLine(first)) return "lammps-dump";
  const header = matchHeader(window, atEnd);
  if (header.kind === "yes" || (header.kind === "prefix" && !endsInCompleteDirect(window, atEnd))) return "xdatcar";
  if (!isCountLine(first) || window.length < 2) return null;
  return isPoscarLike(window) ? null : "extxyz";
}

// Decided 28: a terminated last line that reads as a configuration prefix (a bare "Direct") is a POSCAR's coordinate-mode
// line, a complete line, so a header prefix that ends in it is no XDATCAR evidence. Only an unterminated last line can be
// a cut configuration line when sniffing.
export function endsInCompleteDirect(window: readonly Line[], atEnd: boolean): boolean {
  const last = window[window.length - 1];
  return atEnd && !isUnterminated(last) && isConfigurationPrefix(last);
}

// A first line (a count, or a blank title), a scale number on the next line, and three lattice rows: a POSCAR, not an
// extended XYZ.
export function isPoscarLike(window: readonly Line[]): boolean {
  return window.length >= 5 && isScaleLine(window[1]) && [2, 3, 4].every((at) => isLatticeLine(window[at]));
}
