// The coordinator (design §1 L3): the frames of a read, in file order, are checked against frame 1 (R16) and unwrapped
// (R17), and come out as TrajectoryFrames (Float64, unwrapped). It owns frame 1's facts, and the previous frame's raw and
// unwrapped coordinates. A batch is all or nothing: a frame that fails a check refuses the batch and nothing is kept, so
// the caller can name the frame (differenceOf) from its own read of that frame.
import { COORDS } from "../geom/axes";
import {
  differenceError,
  type FirstFacts,
  firstFactsOf,
  flatFractional,
  keptFrame,
  sameAsFirst,
  sortedFrame,
  unwrapStep,
} from "../structure/batch-frames";
import type { BatchFrame } from "../structure/fastatoms-batch";
import { pickAtoms } from "../structure/far-atoms";
import type { Structure } from "../structure/structure";
import type { Vec3 } from "../types";
import type { RawFrame } from "./frame-source";

// One frame: its cell, and every atom's unwrapped fractional coordinates (COORDS numbers per atom, in frame 1's atom order).
export interface TrajectoryFrame {
  lattice: [Vec3, Vec3, Vec3];
  fractional: Float64Array;
  // The dump's ITEM: TIMESTEP value; null for an extended XYZ frame (R18).
  timestep: number | null;
}

// What the motion code reads from a frame: its cell and its fractional coordinates, in either precision. The worker's
// frames are Float64 (the bake and the candidates need it); the page's are Float32 (motion.md §11.7 step 2).
export interface FrameArrays {
  lattice: [Vec3, Vec3, Vec3];
  fractional: ArrayLike<number>;
}

// A batch's outcome: its frames when every one passes, else the first frame that does not.
export type Accepted = { readonly frames: TrajectoryFrame[] } | { readonly refused: RawFrame };

export class Coordinator {
  private readonly name: string;
  // Frame 1 as the compile reads it (after far atoms are left out).
  readonly first: Structure;
  // The axes the frames are unwrapped along (R17): the config's periodic axes, which may differ from the file's pbc.
  private readonly periodic: readonly boolean[];
  // The atoms the frames keep, by their index in the file's frame 1 (null: all); far atoms were left out (far-atoms.ts).
  private readonly kept: readonly number[] | null;
  // Frame 1's facts, set by frame 1 (the first frame accepted).
  private facts: FirstFacts | null = null;
  // The atoms of the file's frame 1, far ones included: R16 compares every frame's whole count to it.
  private fileAtoms = 0;
  // The previous frame's raw and unwrapped coordinates (R17).
  private raw: Float64Array;
  private unwrapped: Float64Array;

  // `first` is frame 1 as the compile reads it: its coordinates are as read, so they are also its unwrapped ones. `periodic` is
  // the axes the config makes periodic (the file's pbc when it leaves them out): an axis it makes open is not unwrapped.
  constructor(name: string, first: Structure, periodic: readonly boolean[], kept: readonly number[] | null = null) {
    this.name = name;
    this.first = first;
    this.periodic = periodic;
    this.kept = kept;
    this.raw = flatFractional(first);
    this.unwrapped = this.raw.slice();
  }

  // The frames of a run of the file, in file order (frame 1 first). Nothing is kept unless every frame passes.
  accept(frames: readonly RawFrame[]): Accepted {
    const out: TrajectoryFrame[] = [];
    let facts = this.facts;
    let raw = this.raw;
    let unwrapped = this.unwrapped;
    for (const frame of frames) {
      if (facts !== null && frame.scaled.length !== COORDS * this.fileAtoms) return { refused: frame };
      const sorted = this.keep(sortedFrame(frame));
      if (facts === null) {
        this.fileAtoms = frame.scaled.length / COORDS;
        // Frame 1 is valid on its own, so it is kept even when a later frame of its batch is refused: the refusal's error
        // names atoms against it.
        facts = firstFactsOf(this.first, sorted);
        this.facts = facts;
        out.push({ lattice: this.first.lattice, fractional: raw.slice(), timestep: frame.timestep });
        continue;
      }
      if (!sameAsFirst(facts, sorted) || (frame.timestep !== null && !Number.isFinite(frame.timestep))) {
        return { refused: frame };
      }
      const fractional = unwrapStep(unwrapped, raw, sorted.scaled, this.periodic);
      out.push({ lattice: sorted.lattice, fractional, timestep: frame.timestep });
      raw = sorted.scaled;
      unwrapped = fractional.slice();
    }
    this.facts = facts;
    this.raw = raw;
    this.unwrapped = unwrapped;
    return { frames: out };
  }

  // The error for a refused binary frame, which carries frame 1's identity, so only its atom count can differ (R16).
  stepsDifferenceOf(frame: RawFrame): Error {
    if (this.facts === null) throw new Error(`${this.name}: frame 1 must be read before a frame can differ from it`);
    const atoms = frame.scaled.length / COORDS;
    return atoms === this.fileAtoms
      ? new Error(`${this.name}: frame ${frame.number} differs from frame 1`)
      : new Error(`${this.name}: frame ${frame.number} has ${atoms} atoms, but frame 1 has ${this.fileAtoms}`);
  }

  // The error for a refused frame, naming its atoms from `later`, its Structure (read by the caller for this error only),
  // less the far atoms, as frame 1's are.
  differenceOf(frame: RawFrame, later: Structure): Error {
    if (this.facts === null) throw new Error(`${this.name}: frame 1 must be read before a frame can differ from it`);
    if (frame.timestep !== null && !Number.isFinite(frame.timestep)) {
      return new Error(`${this.name}: frame ${frame.number} has a TIMESTEP that is too large to read`);
    }
    const atoms = frame.scaled.length / COORDS;
    if (atoms !== this.fileAtoms) {
      return new Error(`${this.name}: frame ${frame.number} has ${atoms} atoms, but frame 1 has ${this.fileAtoms}`);
    }
    const kept = this.kept === null ? later : pickAtoms(later, this.kept);
    return differenceError(this.facts, this.keep(sortedFrame(frame)), kept, frame.number, this.name);
  }

  // A frame's atoms with the far ones left out (its atoms are in frame 1's order, as sortedFrame puts them).
  private keep<T extends Parameters<typeof keptFrame>[0]>(frame: T): T {
    return this.kept === null ? frame : (keptFrame(frame, this.kept) as T);
  }
}

// A batch's frames unwrapped from its own first frame (R17 with the first frame taken as it is read): the same steps as
// Coordinator.accept (unwrapStep), without the frame before the batch. The coordinator's unwrap is this plus whole cells per
// atom, the same on every frame of the batch (candidates.ts batchOffset). Pass 1 runs on these in a parse worker (motion.md
// §11.9). The frames must be sorted by id (sortedFrame), as the coordinator sorts them.
export function batchUnwrapped(frames: BatchFrame[], pbc: readonly boolean[]): TrajectoryFrame[] {
  const out: TrajectoryFrame[] = [{ lattice: frames[0].lattice, fractional: frames[0].scaled.slice(), timestep: null }];
  let raw = frames[0].scaled;
  let unwrapped = raw.slice();
  for (const frame of frames.slice(1)) {
    unwrapped = unwrapStep(unwrapped, raw, frame.scaled, pbc);
    raw = frame.scaled;
    out.push({ lattice: frame.lattice, fractional: unwrapped, timestep: null });
  }
  return out;
}
