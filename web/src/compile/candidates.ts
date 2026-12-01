// Candidate pairs per frame (docs/plans/motion.md §5.2): the pairs within each kind pair's cutoff on every frame of a batch
// of frames, in the unwrapped frame (pairs.ts). One batched neighbor call (fastatoms' neighborListBatch, through
// structure/neighbors.ts) searches all the frames of a batch for the kind pairs a rule names, each with its own cutoff.
// The call keeps a Verlet skin inside the batch: its search runs at cutoff + skin, and a later frame of the batch
// re-measures the pairs it kept until an atom has moved too far for the list. This module only puts the pairs back
// into the unwrapped frame.
//
// Wrapping. A search reads positions inside the cell, so it is given each frame wrapped: f_w = f_u − n, with n the floor
// of f_u on each periodic axis (0 on the others). A pair (i, j, S_w) that the search finds has the pair vector
// f_j,w + S_w − f_i,w = f_j,u − f_i,u + (S_w + n_i − n_j). So the unwrapped shift is S_u = S_w + n_i − n_j, and the pair
// keeps S_u: a pair keeps one shift on every frame, across the faces. (The search's own S is per frame, the pair's is not.)
import { COORDS } from "../geom/axes";
import type { TrajectoryFrame } from "../trajectory/coordinator";
import { cartesian, flatLattice } from "../geom/lattice";
import { type CandidatePairs, canonicalPair } from "./pairs";
import type { Shift } from "./sites";

const LATTICE_VALUES = COORDS * COORDS; // one flat cell: nine numbers

// One kind pair of a batch: atoms of kinds a and b are paired up to cutoff (Å). a may equal b.
export interface KindCutoff {
  a: number;
  b: number;
  cutoff: number;
}

// What a batch search takes: each atom's kind (an atom of a kind no pair names is never searched), the periodic axes, the
// kind pairs, every frame's Cartesian positions (frame-major, COORDS per atom) and cell (flat, nine values per frame), and
// the Verlet skin.
export interface BatchInput {
  kinds: Int32Array;
  pbc: [boolean, boolean, boolean];
  pairs: KindCutoff[];
  positions: Float64Array;
  cells: Float64Array;
  skin: number;
}

// What a batch search gives: frame f's pairs are the entries offsets[f] to offsets[f + 1]. Each unordered pair is given
// once, with i of the smaller kind and S the cell shift of j from i on the positions given; d is its distance.
// rebuilds counts the full searches the batch ran (its first frame and each rebuild of the skin).
export interface BatchOutput {
  offsets: Uint32Array;
  i: Int32Array;
  j: Int32Array;
  S: Int32Array;
  d: Float64Array;
  rebuilds: number;
}

export type BatchSearch = (input: BatchInput) => BatchOutput;

// The Verlet skin of a bake's search, in Å. The list's reference is the batch's first frame, so an atom that vibrates can
// move about twice its amplitude before the list is rebuilt. Measured on a real NPT dump with H (docs/plans/motion.md §5.4):
// 1 Å still rebuilt on 15% of frames, 1.5 Å once in 1 000 (4x faster than a full search per frame), and 2 Å was slower again.
export const DEFAULT_SKIN = 1.5;

// What a bake asks of a batch: the atoms' kinds, the periodic axes, the kind pairs and the skin. `kept` gives the file's
// frame atoms that `kinds` is for (far atoms were left out, far-atoms.ts), in `kinds` order; null when `kinds` is for every
// atom. The frames given to batchCandidates have exactly those atoms.
export interface BatchSpec {
  kinds: Int32Array;
  kept: readonly number[] | null;
  pbc: [boolean, boolean, boolean];
  pairs: KindCutoff[];
  skin: number;
}

// What pass 1 gives a batch: the candidate pairs of each frame in frame order (frames[f] holds frame f's pairs, unwrapped,
// canonical, with their distances), the batch's count of full searches (rebuilds), the time the batch took (ms), and the
// periodic axes the search wrapped on (the spec's; shiftCandidates needs them).
export interface BatchCandidates {
  frames: CandidatePairs[];
  rebuilds: number;
  milliseconds: number;
  pbc: [boolean, boolean, boolean];
}

// The candidates of a batch that names no kind pair (an atoms-only bake, with no bond or link rule): no frame has a
// candidate, so pass 1 runs nothing (no wrap, no positions, no search). The frames are not read here.
// Each frame's arrays are their own: the parse worker transfers their buffers, and a transfer may not repeat one.
export function noCandidates(frameCount: number, pbc: [boolean, boolean, boolean]): BatchCandidates {
  const frames = Array.from(
    { length: frameCount },
    (): CandidatePairs => ({
      i: new Int32Array(0),
      j: new Int32Array(0),
      shift: new Int32Array(0),
      distance: new Float64Array(0),
    }),
  );
  return { frames, rebuilds: 0, milliseconds: 0, pbc };
}

// The candidate pairs of each frame of a batch (BatchCandidates). The frames are unwrapped as the coordinator unwraps them.
export function batchCandidates(
  frames: readonly TrajectoryFrame[],
  spec: BatchSpec,
  search: BatchSearch,
): BatchCandidates {
  if (spec.pairs.length === 0) return noCandidates(frames.length, spec.pbc);
  const started = performance.now();
  const stride = spec.kinds.length * COORDS;
  const positions = new Float64Array(frames.length * stride);
  const cells = new Float64Array(frames.length * LATTICE_VALUES);
  const wraps = frames.map((frame, f) => fillFrame(frame, spec.pbc, f, stride, positions, cells));
  const out = search({ kinds: spec.kinds, pbc: spec.pbc, pairs: spec.pairs, positions, cells, skin: spec.skin });
  const found = frames.map((_, f) => pairsOfFrame(out, f, wraps[f]));
  return { frames: found, rebuilds: out.rebuilds, milliseconds: performance.now() - started, pbc: spec.pbc };
}

// Frame f's Cartesian positions and flat cell go into the batch's buffers (stride numbers of positions per frame); returns
// the frame's whole-cell wraps.
function fillFrame(
  frame: TrajectoryFrame,
  pbc: [boolean, boolean, boolean],
  f: number,
  stride: number,
  positions: Float64Array,
  cells: Float64Array,
): Int32Array {
  const wrapped = wrapFrame(frame, pbc);
  const lattice = flatLattice(frame.lattice);
  cartesian(wrapped.frame.fractional, lattice, positions.subarray(f * stride, (f + 1) * stride));
  cells.set(lattice, f * LATTICE_VALUES);
  return wrapped.wraps;
}

// The whole cells the coordinator's unwrap is ahead of a batch's own unwrap, per atom and axis: the batch's first frame's
// unwrapped fractional coordinates less its raw ones, rounded (both are the raw plus whole cells, so the rounding is exact).
// Every frame of the batch is ahead by the same whole cells, because a batch's unwrap steps are the same either way.
export function batchOffset(unwrapped: ArrayLike<number>, raw: ArrayLike<number>): Int32Array {
  const offset = new Int32Array(raw.length);
  for (let k = 0; k < raw.length; k++) offset[k] = Math.round(unwrapped[k] - raw[k]);
  return offset;
}

// Moves a batch's candidate pairs to the coordinator's unwrap. A pair (i, j, S) of the batch's own unwrap is (i, j,
// S + offset_i − offset_j) of the coordinator's: the wrapped positions and the distances are the same, and the shift is
// taken from the whole cells. A pair of one atom (i = j) keeps its shift, and i < j keeps the pair canonical. That holds
// on a periodic axis, where the search wraps. On an axis the search does not wrap, a whole-cell offset moves an atom
// relative to its partners, so the distances differ: then nothing is moved, and false says the batch's candidates
// cannot be used (the bake runs pass 1 on the coordinator's frames instead).
export function shiftCandidates(batch: BatchCandidates, offset: Int32Array): boolean {
  if (offset.every((cells) => cells === 0)) return true;
  for (let k = 0; k < offset.length; k++) {
    if (offset[k] !== 0 && !batch.pbc[k % COORDS]) return false;
  }
  for (const pairs of batch.frames) {
    for (let k = 0; k < pairs.i.length; k++) {
      const i = pairs.i[k];
      const j = pairs.j[k];
      const at = COORDS * k;
      for (let axis = 0; axis < COORDS; axis++) {
        pairs.shift[at + axis] += offset[COORDS * i + axis] - offset[COORDS * j + axis];
      }
    }
  }
  return true;
}

// Frame f's pairs out of a batch's output: unwrapped, canonical, with the batch's distances.
function pairsOfFrame(out: BatchOutput, f: number, wraps: Int32Array): CandidatePairs {
  const from = out.offsets[f];
  const count = out.offsets[f + 1] - from;
  const pairs: CandidatePairs = {
    i: new Int32Array(count),
    j: new Int32Array(count),
    shift: new Int32Array(COORDS * count),
    distance: new Float64Array(count),
  };
  const step: Shift = [0, 0, 0];
  for (let k = 0; k < count; k++) {
    const p = from + k;
    unwrappedShift(out, p, wraps, step);
    const pair = canonicalPair(out.i[p], out.j[p], step);
    pairs.i[k] = pair.i;
    pairs.j[k] = pair.j;
    pairs.shift.set(pair.shift, COORDS * k);
    pairs.distance[k] = out.d[p];
  }
  return pairs;
}

// The unwrapped shift of pair p of a batch on the wrapped positions, written into shift: S_u = S_w + n_i − n_j (the header's
// derivation).
function unwrappedShift(out: BatchOutput, p: number, wraps: Int32Array, shift: Shift): void {
  const i = out.i[p];
  const j = out.j[p];
  for (let axis = 0; axis < COORDS; axis++) {
    shift[axis] = out.S[COORDS * p + axis] + wraps[COORDS * i + axis] - wraps[COORDS * j + axis];
  }
}

// The search's view of a frame: fractional coordinates wrapped into [0, 1) on the periodic axes, and the whole cells each
// atom was wrapped by (wraps: COORDS per atom, 0 on a non-periodic axis, which is never wrapped).
function wrapFrame(
  frame: TrajectoryFrame,
  periodic: readonly boolean[],
): { frame: TrajectoryFrame; wraps: Int32Array } {
  const count = frame.fractional.length;
  const fractional = new Float64Array(count);
  const wraps = new Int32Array(count);
  for (let k = 0; k < count; k++) {
    const f = frame.fractional[k];
    const whole = periodic[k % COORDS] ? Math.floor(f) : 0;
    fractional[k] = f - whole;
    wraps[k] = whole;
  }
  return { frame: { lattice: frame.lattice, fractional, timestep: frame.timestep }, wraps };
}
