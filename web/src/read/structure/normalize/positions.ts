// The positions of a decoded run, frame by frame: the cell a frame has or
// the box made up for it, the fractions its coordinate triplet gives, whether those fractions are exact or must be
// unwrapped, and the split into a wrapped fraction and image flags. Work is in the decoder's row order; placing rows by id
// is ids.ts's job.
import { inverse3 } from "@/core/geom/lattice";
import { boxAround, hasVolume } from "@/core/geom/made-up-box";
import { type InputConvention } from "@/core/model/config";
import { type Cell, type CellKind, type FramePositions } from "@/core/model/frames";
import { type Bool3 } from "@/core/model/ids";
import { type BatchHeader, type DecodedFrames } from "../read-types";

// Frame f's own cell, or null when its lattice encloses no volume.
export function cellOf(frames: DecodedFrames, f: number): Cell | null {
  const lattice = frames.lattice.slice(9 * f, 9 * f + 9);
  if (!hasVolume(lattice)) return null;
  return { lattice, origin: frames.origin.slice(3 * f, 3 * f + 3) };
}

// R27: the box around frame f's Cartesian positions (a cell-less file's coordinates are Cartesian from the origin 0), with
// its corner as the cell origin. The corner may be negative; no position is moved.
export function madeUpCell(frames: DecodedFrames, f = 0, atomCount = frames.coords.length / (3 * frames.count)): Cell {
  const box = boxAround(frames.coords.subarray(3 * atomCount * f, 3 * atomCount * (f + 1)));
  return { lattice: Float64Array.from(box.lattice.flat()), origin: Float64Array.from(box.corner) };
}

// What R29 does with frame f's own cell, given the kind frame 1 had: "missing" fails the read, "ignored" keeps the made-up
// box and notes it, "use" takes the cell as it is.
export function cellRule(firstFrameKind: CellKind, cell: Cell | null): "use" | "ignored" | "missing" {
  if (firstFrameKind === "file" && cell === null) return "missing";
  if (firstFrameKind === "made-up" && cell !== null) return "ignored";
  return "use";
}

// Frame f's fractions of `cell` from the cell's origin, into `out` (3 per atom). Scaled columns are copied. Cartesian
// columns are measured from the frame's own origin (as both adapters give them), so a made-up box, whose corner differs
// from that origin, shifts them by the difference; then they are multiplied by the inverse lattice. R2: a wrapped triplet
// with image flags gains the flags on the file's periodic axes.
export function sourceFractions(
  frames: DecodedFrames,
  header: BatchHeader,
  f: number,
  cell: Cell,
  out: Float64Array,
): void {
  const n = header.atomCount;
  const coords = frames.coords.subarray(3 * n * f, 3 * n * (f + 1));
  if (header.triplet.scaled) {
    out.set(coords);
  } else {
    const inverse = inverse3(cell.lattice);
    const shift = [0, 1, 2].map((k) => cell.origin[k] - frames.origin[3 * f + k]);
    for (let atom = 0; atom < n; atom++) {
      const x = coords[3 * atom] - shift[0];
      const y = coords[3 * atom + 1] - shift[1];
      const z = coords[3 * atom + 2] - shift[2];
      for (let k = 0; k < 3; k++) out[3 * atom + k] = x * inverse[k] + y * inverse[3 + k] + z * inverse[6 + k];
    }
  }
  if (header.fields.imageFlags && header.triplet.wrapping === "wrapped" && frames.imageFlags !== null) {
    const flags = frames.imageFlags.subarray(3 * n * f, 3 * n * (f + 1));
    for (let atom = 0; atom < n; atom++) {
      for (let k = 0; k < 3; k++) if (frames.pbc[3 * f + k]) out[3 * atom + k] += flags[3 * atom + k];
    }
  }
}

// Whether the frame's fractions are exact as read (an anchor, R17) or wrapped and left to the unwrap: an unwrapped triplet
// and a wrapped one with image flags are exact; a triplet that cannot say (extended XYZ) is exact only under the
// "unwrapped" convention (R30).
export function isExact(header: BatchHeader, convention: InputConvention | null): boolean {
  const { wrapping } = header.triplet;
  if (wrapping === "unwrapped") return true;
  if (wrapping === "wrapped") return header.fields.imageFlags;
  return convention === "unwrapped";
}

// Splits a frame's base fractions into the stored form. The base is the frame's own fractions, moved to its cell, before any
// unwrap; `cells` are the whole cells the unwrap moved each atom by (3 per atom, Int32, 0 on an open axis). On an axis of the
// resolved periodic triple the stored fraction is the base less its own whole cells, and the flag is those whole cells plus
// `cells`. So the stored fraction does not depend on the unwrap's rounding, and a frame's stored form follows from its bytes
// and its cells alone (cellsOfStored inverts it). On an open axis the fraction is the base itself and the flag 0, so a
// config-opened axis loses nothing. A fraction that rounds up to 1 in Float32 becomes 0 of the next cell.
export function storedPositions(base: Float64Array, cells: Int32Array, periodic: Bool3): FramePositions {
  const stored = { fractions: new Float32Array(base.length), imageFlags: new Int32Array(base.length) };
  for (let k = 0; k < base.length; k++) {
    if (!periodic[k % 3]) {
      stored.fractions[k] = base[k];
      stored.imageFlags[k] = 0;
      continue;
    }
    const whole = Math.floor(base[k]);
    let flag = whole + cells[k];
    let fraction = Math.fround(base[k] - whole);
    if (fraction >= 1) {
      fraction = 0;
      flag += 1;
    }
    stored.fractions[k] = fraction;
    stored.imageFlags[k] = flag;
  }
  return stored;
}
