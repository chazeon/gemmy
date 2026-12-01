// Keep molecules whole, in a trajectory (cells.whole_molecules; docs/ui.md, "Style panel: the window model"). The window scans
// (motion-wander.ts) test a molecule's atoms by the molecule's center, so a molecule is inside the window or outside it as one:
// on frame k its center is the frame-0 center moved by the mean displacement of its atoms since frame 0. An atom in no
// molecule is its own center, so the scans test it by its own position.
import { COORDS } from "../geom/axes";
import type { Vec3 } from "../types";
import type { Molecules } from "./molecules";
import type { Shift } from "./sites";

const NO_GROUP = -1;

export class MoleculeScan {
  // Per atom: the index of its molecule in molecules.groups, or NO_GROUP.
  private readonly groupOfAtom: Int32Array;
  // The molecules' atoms, each as the offset of its coordinates in a frame, one molecule after another; molecule g's are
  // offsets[first[g] .. first[g + 1]).
  private readonly offsets: Int32Array;
  private readonly first: Int32Array;
  private readonly unwrap: Int32Array;
  readonly count: number;

  constructor(molecules: Molecules | null, atomCount: number) {
    const groups = molecules?.groups ?? [];
    this.count = groups.length;
    this.unwrap = molecules?.unwrap ?? new Int32Array(0);
    this.groupOfAtom = new Int32Array(atomCount).fill(NO_GROUP);
    this.first = new Int32Array(groups.length + 1);
    const offsets: number[] = [];
    groups.forEach((atoms, g) => {
      for (const atom of atoms) {
        this.groupOfAtom[atom] = g;
        offsets.push(atom * COORDS);
      }
      this.first[g + 1] = offsets.length;
    });
    this.offsets = Int32Array.from(offsets);
  }

  // The molecule of an atom, or -1.
  groupOf(atom: number): number {
    return atom < 0 ? NO_GROUP : this.groupOfAtom[atom];
  }

  // The whole cells the atom is moved by to make its molecule contiguous (zero for an atom in no molecule).
  unwrapOf(atom: number): Shift {
    return this.groupOf(atom) === NO_GROUP
      ? [0, 0, 0]
      : ([0, 1, 2].map((axis) => this.unwrap[atom * COORDS + axis]) as Shift);
  }

  // Each molecule's center on frame 0 in absolute fractions of the cell (COORDS numbers per molecule): the mean of its atoms'
  // frame-0 fractions, each moved by its unwrap shift. `zero` is frame 0's fractions kept less `base`.
  centersOnFrameZero(zero: ArrayLike<number>, base: ArrayLike<number>): Float64Array {
    const centers = new Float64Array(this.count * COORDS);
    for (let g = 0; g < this.count; g++) {
      const size = this.first[g + 1] - this.first[g];
      for (let m = this.first[g]; m < this.first[g + 1]; m++) {
        for (let axis = 0; axis < COORDS; axis++) {
          const at = this.offsets[m] + axis;
          centers[g * COORDS + axis] += (zero[at] + base[at] + this.unwrap[at]) / size;
        }
      }
    }
    return centers;
  }

  // Writes into `out` each molecule's mean displacement from frame 0 on the frame whose fractions are `current`
  // (COORDS numbers per molecule). Nothing is written for a trajectory with no molecule.
  displacementsInto(current: ArrayLike<number>, zero: ArrayLike<number>, out: Float64Array): void {
    for (let g = 0; g < this.count; g++) {
      const size = this.first[g + 1] - this.first[g];
      const at = g * COORDS;
      out[at] = out[at + 1] = out[at + 2] = 0;
      for (let m = this.first[g]; m < this.first[g + 1]; m++) {
        const o = this.offsets[m];
        out[at] += (current[o] - zero[o]) / size;
        out[at + 1] += (current[o + 1] - zero[o + 1]) / size;
        out[at + 2] += (current[o + 2] - zero[o + 2]) / size;
      }
    }
  }

  // A scratch array for displacementsInto.
  scratch(): Float64Array {
    return new Float64Array(this.count * COORDS);
  }
}

// The frame-0 fraction a scan tests a point by: its molecule's center moved by the point's image from the molecule's own
// place (the image less the atom's unwrap shift), or the point's own fraction when its atom is in no molecule.
export function testStart(own: Vec3, center: Vec3 | null, image: Shift, unwrap: Shift): Vec3 {
  return center === null ? own : ([0, 1, 2].map((axis) => center[axis] + image[axis] - unwrap[axis]) as Vec3);
}
