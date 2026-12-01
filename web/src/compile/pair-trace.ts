// The pair trace: the candidate pairs of a whole trajectory (docs/plans/motion.md §4, §5.2), kept as one row per distinct pair
// and one distance per pair and frame. The bake keeps it so that retune can run pass 2 again (compile/connectivity.ts). It
// replaces a list of CandidatePairs per frame, which repeated every pair on every frame it was a candidate on.
//
// Pairs. A pair's row is its index p, numbered in the order the pair is first seen (frame by frame, in each frame's own
// order). Row p holds the canonical atoms (pairs.ts) in two Int32 arrays and its shift in a third, three numbers a row. A
// candidate is put in canonical order before the lookup (the same bond may come written either way). The atoms make a
// number, i * PAIR_SCALE + j, that a Map takes to the newest row of that atom pair. Rows of the same atom pair with other
// shifts are chained through nextRow, so the lookup compares the three shift numbers of each row in the chain. No string
// is made per entry.
//
// Distances. Frames are grouped in blocks of FRAME_BLOCK frames. A block is one Float32Array laid out pair-major: the
// distance of pair p on the frame at position k in its block is at p * FRAME_BLOCK + k. A pair that is not a candidate
// on a frame has NaN there, and a pair that appears twice in one frame keeps its first distance. A new block starts with
// a row for each pair seen so far. The newest block grows (by half, filled with NaN) when a new pair needs a row past its
// end, and the older blocks stay as they were: a row past the end of an older block reads as NaN, since that block was
// closed before the pair was seen.
//
// Float32 distances are the storage the bake's memory budget was measured with. A distance is stored to float32 precision,
// so the pass-2 thresholds are rounded to float32 the same way (connectivity.ts).
import { COORDS, vec3At } from "../geom/axes";
import type { CandidatePairs, CanonicalPair } from "./pairs";

// The number of frames in one distance block.
export const FRAME_BLOCK = 256;

// The atom pair's key is i * PAIR_SCALE + j: unique and below 2^53 while the atom indices stay under 2^26 (67 M atoms).
const PAIR_SCALE = 2 ** 26;

// The rows a trace starts with, and the factor a full array grows by.
const FIRST_ROWS = 64;
const GROWTH = 1.5;

// Growable pair rows and distance blocks. Frames are added in order with addFrame; the readers take a pair index and a
// frame index below the counts.
export class PairTrace {
  private atomI = new Int32Array(FIRST_ROWS);
  private atomJ = new Int32Array(FIRST_ROWS);
  private shifts = new Int32Array(COORDS * FIRST_ROWS);
  private nextRow = new Int32Array(FIRST_ROWS);
  // The canonical pair and shift of the candidate being looked up or added (addFrame).
  private readonly canonical = { i: 0, j: 0 };
  private readonly scratch = new Int32Array(COORDS);
  private pairs = 0;
  // The newest row of each atom pair; -1 ends a chain.
  private readonly heads = new Map<number, number>();
  private readonly blocks: Float32Array[] = [];
  private frames = 0;

  get frameCount(): number {
    return this.frames;
  }

  get pairCount(): number {
    return this.pairs;
  }

  // Appends the next frame: its pairs are new rows where first seen, and each one's distance goes into the newest block.
  // The candidates are read here, so the caller may drop them once this returns.
  addFrame(candidates: CandidatePairs): void {
    const slot = this.frames % FRAME_BLOCK;
    if (slot === 0) this.blocks.push(new Float32Array(this.pairs * FRAME_BLOCK).fill(NaN));
    let block = this.blocks[this.blocks.length - 1];
    for (let k = 0; k < candidates.i.length; k++) {
      this.canonicalOf(candidates, k);
      const i = this.canonical.i;
      const j = this.canonical.j;
      let p = this.findRow(i, j);
      if (p === -1) p = this.addPair(i, j);
      const at = p * FRAME_BLOCK + slot;
      if (at >= block.length) {
        block = grownBlock(block, p + 1);
        this.blocks[this.blocks.length - 1] = block;
      }
      // Only this frame writes this cell, so a value already there is the pair's earlier entry in this frame.
      if (Number.isNaN(block[at])) block[at] = candidates.distance[k];
    }
    this.frames += 1;
  }

  // The canonical pair (pairs.ts) of row p.
  pairAt(p: number): CanonicalPair {
    return { i: this.atomI[p], j: this.atomJ[p], shift: vec3At(this.shifts, p) };
  }

  // Pair p's distance on frame f, or NaN when the pair is not a candidate on that frame.
  distance(p: number, frame: number): number {
    const block = this.blocks[Math.floor(frame / FRAME_BLOCK)];
    const at = p * FRAME_BLOCK + (frame % FRAME_BLOCK);
    return at < block.length ? block[at] : NaN;
  }

  // Writes candidate k of a frame, in canonical order, into this.canonical and this.scratch.
  private canonicalOf(candidates: CandidatePairs, k: number): void {
    const at = COORDS * k;
    const flip = !isCanonical(candidates.i[k], candidates.j[k], candidates.shift, at);
    this.canonical.i = flip ? candidates.j[k] : candidates.i[k];
    this.canonical.j = flip ? candidates.i[k] : candidates.j[k];
    for (let axis = 0; axis < COORDS; axis++) {
      this.scratch[axis] = flip ? -candidates.shift[at + axis] : candidates.shift[at + axis];
    }
  }

  // The row of the canonical pair (i, j, scratch shift), or -1 when no row has it.
  private findRow(i: number, j: number): number {
    for (let p = this.heads.get(i * PAIR_SCALE + j) ?? -1; p !== -1; p = this.nextRow[p]) {
      if (sameShift(this.shifts, COORDS * p, this.scratch, 0)) return p;
    }
    return -1;
  }

  // Makes the row of a canonical pair first seen now, at the head of its atom pair's chain, and returns its index.
  private addPair(i: number, j: number): number {
    if (this.pairs === this.atomI.length) this.growRows();
    const p = this.pairs;
    this.pairs += 1;
    this.atomI[p] = i;
    this.atomJ[p] = j;
    this.shifts.set(this.scratch, COORDS * p);
    const key = i * PAIR_SCALE + j;
    this.nextRow[p] = this.heads.get(key) ?? -1;
    this.heads.set(key, p);
    return p;
  }

  private growRows(): void {
    const rows = Math.ceil(this.atomI.length * GROWTH);
    this.atomI = grownInt32(this.atomI, rows);
    this.atomJ = grownInt32(this.atomJ, rows);
    this.shifts = grownInt32(this.shifts, COORDS * rows);
    this.nextRow = grownInt32(this.nextRow, rows);
  }
}

// Whether a candidate's pair is in canonical order (pairs.ts): the larger atom second, and for a self pair a shift whose first
// non-zero number is positive (or none).
function isCanonical(i: number, j: number, shifts: Int32Array, at: number): boolean {
  if (j !== i) return j > i;
  for (let axis = 0; axis < COORDS; axis++) {
    if (shifts[at + axis] !== 0) return shifts[at + axis] > 0;
  }
  return true;
}

// Whether the COORDS shift numbers at a in one array equal those at b in another.
function sameShift(a: Int32Array, atA: number, b: Int32Array, atB: number): boolean {
  for (let axis = 0; axis < COORDS; axis++) {
    if (a[atA + axis] !== b[atB + axis]) return false;
  }
  return true;
}

// A copy of an Int32 array, longer, with the old values first.
function grownInt32(array: Int32Array, length: number): Int32Array {
  const out = new Int32Array(length);
  out.set(array);
  return out;
}

// A copy of a block with room for at least `rows` pairs, filled with NaN past the old values.
function grownBlock(block: Float32Array, rows: number): Float32Array {
  const have = block.length / FRAME_BLOCK;
  const out = new Float32Array(Math.max(rows, Math.ceil(have * GROWTH), FIRST_ROWS) * FRAME_BLOCK).fill(NaN);
  out.set(block);
  return out;
}
