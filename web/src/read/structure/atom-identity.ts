// Atom identity: the forms an atom has and the conversions between them, in one place.
//
//   file index     the atom's row in the structure file, and its index in the Structure and in every frame: nothing is
//                  renumbered (a far atom stays in the table, only the neighbor search leaves it out). It is also `Site.index`;
//                  a displacement file and a label file are keyed by it
//   ref            "5" or "5+1_0_0": the file index and the image's shift in whole cells from the wrapped atom
//
// Layer 2, so the readers, the compile and the page all convert here and not by hand.

import { type Vec3 } from "@/core/model/ids";

// The select block, a highlight or a displacement refers to an atom that does not exist, or writes its reference wrongly.
export class SelectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SelectionError";
  }
}

// Python int() on a whole string: optional sign, digits (underscores allowed between digits), surrounding space.
const PY_INT = /^\s*[+-]?\d(?:_?\d)*\s*$/;

function pyInt(text: string): number {
  if (!PY_INT.test(text)) throw new SelectionError("not an integer");
  return Number(text.replace(/_/g, ""));
}

// Python repr() of a str, for the error text.
function pyRepr(text: string): string {
  if (text.includes("'") && !text.includes('"')) return `"${text}"`;
  return `'${text.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

// `5` -> [5, null]; `"5+1_0_-1"` -> [5, [1, 0, -1]]: atom 5's image shifted by whole lattice vectors (selection.parse_site_ref).
export function parseSiteRef(ref: number | string): [number, Vec3 | null] {
  if (typeof ref === "number") return [ref, null];
  const plus = ref.indexOf("+");
  const head = plus < 0 ? ref : ref.slice(0, plus);
  try {
    const index = pyInt(head);
    if (plus < 0) return [index, null];
    const parts = ref.slice(plus + 1).split("_");
    if (parts.length !== 3) throw new SelectionError("needs three shifts");
    return [index, [pyInt(parts[0]), pyInt(parts[1]), pyInt(parts[2])]];
  } catch {
    throw new SelectionError(`bad atom reference ${pyRepr(ref)}; use an index like 5 or an image like '5+1_0_0'`);
  }
}

// The atom reference of a site, as parseSiteRef reads it (sites.site_ref). `wrapShift` is the shift that put the atom in
// the cell; references are relative to that wrapped position, not the raw one.
export function siteRef(site: { index: number; shift: Vec3 }, wrapShift: Vec3): string {
  const fromWrapped = [site.shift[0] - wrapShift[0], site.shift[1] - wrapShift[1], site.shift[2] - wrapShift[2]];
  return fromWrapped.some((n) => n !== 0) ? `${site.index}+${fromWrapped.join("_")}` : String(site.index);
}
