// The text side of a LAMMPS data file's decode (decode/fastatoms.ts): its box origin from the header (R1). fastatoms gives no
// origin; it measures positions from this one. Pure text rules, no wasm.
import { type Vec3 } from "@/core/model/ids";
import { linesOf } from "../grammar";

// R1: a data file's origin is its header's `xlo ylo zlo`: the first word of its `xlo xhi`, `ylo yhi` and `zlo zhi` lines (a
// tilt line does not move it). A general triclinic box gives its origin as the three words before `abc origin`. A missing
// line leaves that coordinate zero. The header ends at the first section (a line of words that is not a header line).
export function dataOriginOf(text: string): Vec3 {
  const origin: Vec3 = [0, 0, 0];
  for (const line of linesOf(text).slice(1)) {
    const words = line.split("#")[0].trim().split(/\s+/);
    if (words.length === 5 && words[3] === "abc" && words[4] === "origin") {
      return [Number(words[0]), Number(words[1]), Number(words[2])];
    }
    const axis = words.length === 4 ? ["xlo", "ylo", "zlo"].indexOf(words[2]) : -1;
    if (axis >= 0 && words[3] === ["xhi", "yhi", "zhi"][axis]) origin[axis] = Number(words[0]);
  }
  return origin;
}
