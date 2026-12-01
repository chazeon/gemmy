/**
 * fastatoms: structure IO, symmetry and neighbour lists, compiled to WebAssembly.
 *
 *   import { init, read, neighborList, io, symmetry } from "fastatoms";
 *   await init();
 *   const atoms = read(poscarText, { filename: "POSCAR" });
 *   const nl = neighborList("ijd", atoms, 3.0);
 *   const frames = io.read(trajectory, { filename: "traj.xyz", index: ":" });
 *
 * `init()` must resolve before any other call. Everything else is synchronous,
 * except `io.read` on a Blob or File, which returns a Promise.
 */
import { Atoms } from "./atoms.js";
import * as io from "./io.js";
import { init } from "./module.js";
import type { EmscriptenFactory, NeighborKey } from "./raw.js";
export { init, Atoms, io };
export type { EmscriptenFactory };
export * as symmetry from "./symmetry.js";
export { FrameError, frameText, Scanner, sniff } from "./scan.js";
export type { ByteRange, FrameRef, Layout, ScanEnd, ScanOptions } from "./scan.js";
export type { ArrayInfo, ArrayKind, FromArraysOptions, Vec3 } from "./atoms.js";
export type { IndexResult, IOInput, IOOptions, TextInput, WriteOptions as IOWriteOptions } from "./io.js";
/** Options that are not forwarded to the format reader. */
export interface ReadOptions {
    /** Format name ("vasp", "xyz", "extxyz", "cif", "lammps-data", "lammps-dump"). */
    format?: string;
    /** File name, used to guess the format when `format` is omitted. */
    filename?: string;
    /** Frame to return (`read` only). Default -1: the last frame, like ASE. */
    index?: number;
    /** Format-specific options, e.g. `{ species: ["Fe", "O"] }` for VASP 4. */
    [option: string]: unknown;
}
export interface WriteOptions {
    /** Output format. Required. */
    format: string;
    /** Format-specific options, e.g. `{ labels: false }` for POSCAR. */
    [option: string]: unknown;
}
export interface NeighborOptions {
    /** Both (i, j, S) and (j, i, -S). Default true, as in ASE's full lists. */
    full?: boolean;
}
export interface NeighborArrays {
    /** Central atom index. */
    i: Int32Array;
    /** Neighbour atom index. */
    j: Int32Array;
    /** Cell offsets, 3 per pair. */
    S: Int32Array;
    /** Distances. */
    d: Float64Array;
    /** Vectors r[j] - r[i] + S @ cell, 3 per pair. */
    D: Float64Array;
}
type CharsOf<Q extends string> = Q extends `${infer C}${infer R}` ? C | CharsOf<R> : never;
/** The arrays named in a quantities string: `NeighborResult<"ijd">` has i, j and d. */
export type NeighborResult<Q extends string> = {
    [K in NeighborKey as K extends CharsOf<Q> ? K : never]: NeighborArrays[K];
};
/**
 * One kind pair of `neighborListBatch`, searched up to `cutoff` (Angstrom).
 * `a` and `b` are kinds (whole numbers in [0, 2**31 - 1]); they may be equal.
 * The pair is normalised so that `i` in the result is the atom of the smaller
 * kind: `{ a: 2, b: 1 }` gives `i` of kind 1 and `j` of kind 2.
 */
export interface KindPairCutoff {
    a: number;
    b: number;
    cutoff: number;
}
export interface NeighborBatchInput {
    /** Kind of each atom (N values, whole numbers in [0, 2**31 - 1]), fixed across the batch. */
    kinds: ArrayLike<number>;
    /** Periodic flags along the three cell vectors. */
    pbc: ArrayLike<boolean>;
    /**
     * Kind pairs to search, each with its own cutoff. Kinds not listed are never
     * searched. The cell list keeps one bin table per listed kind, so list only
     * the kinds the pairs need.
     */
    pairs: readonly KindPairCutoff[];
    /** Cartesian positions of every frame, frame-major: F * N * 3 values. */
    positions: ArrayLike<number>;
    /** Cell of every frame, row-major, rows are lattice vectors: F * 9 values. */
    cells: ArrayLike<number>;
    /**
     * Verlet skin (Angstrom, default 0). With a skin the search runs at cutoff +
     * skin and later frames re-measure its pairs, until an atom has moved far
     * enough (or the cell has strained enough) for the list to be unsafe. The
     * pairs are the same as with skin 0.
     */
    skin?: number;
}
/**
 * The pairs of a batch. Frame f holds entries `offsets[f]` to `offsets[f + 1]`
 * (offsets has F + 1 values). Each unordered pair of atoms appears once: for a
 * kind pair (a, b) with a < b, `i` has kind a and `j` has kind b; for a == b,
 * `i <= j`, and a self image (i, i, S) is kept only when S is positive in the
 * lexicographic order. Order within a frame is unspecified.
 */
export interface NeighborBatchResult {
    offsets: Uint32Array;
    i: Int32Array;
    j: Int32Array;
    /** Cell shifts, 3 per pair. */
    S: Int32Array;
    /** Distances, the same as `neighborList` gives for the pair. */
    d: Float64Array;
    /** Full searches run: every frame with skin 0, else the first frame and each rebuild. */
    rebuilds: number;
}
/**
 * Neighbour pairs of many frames at once, for a few kind pairs with their own
 * cutoffs (the C++ `neighbor_pairs_batch`). Atoms keep their kinds across the
 * trajectory, and each frame has its own positions and cell, so the call takes
 * flat arrays and returns flat arrays: no `Atoms` per frame and one set of
 * arrays per batch. The distances and the set of pairs match `neighborList`
 * filtered to the listed kind pairs and cutoffs, frame by frame.
 *
 * @example
 *   const batch = neighborListBatch({
 *     kinds, pbc: [true, true, true],
 *     pairs: [{ a: 0, b: 1, cutoff: 2.64 }, { a: 2, b: 1, cutoff: 2.64 }],
 *     positions, cells,
 *   });
 *   const first = batch.offsets[0], last = batch.offsets[1];  // frame 0
 */
export declare function neighborListBatch(input: NeighborBatchInput): NeighborBatchResult;
/** The input of `farAtomsBatch`: the `neighborListBatch` input without the skin. */
export type FarAtomsBatchInput = Omit<NeighborBatchInput, "skin">;
/**
 * The atoms `neighborListBatch` refuses per atom, frame by frame (the C++
 * `far_atoms_batch`). Frame f owns `indices[offsets[f]]` to
 * `indices[offsets[f + 1]]`; indices are sorted within a frame. An atom is far
 * when it has a non-finite coordinate, or when its kind is listed in `pairs` and
 * its fractional coordinate is beyond 1e6 cells. Removing those atoms from a
 * frame leaves that frame without a per-atom refusal. Whole-frame refusals (a
 * singular cell, a cutoff over 8 cell widths, predicted output over 5e7 pairs)
 * still throw from `neighborListBatch`.
 */
export interface FarAtomsBatchResult {
    offsets: Uint32Array;
    indices: Int32Array;
}
/**
 * The atoms `neighborList` refuses per atom (the C++ `far_atoms`), sorted: a
 * non-finite coordinate, a rounding error at or above 1e-3 of the cutoff, a
 * fractional coordinate beyond 1e6 cells (periodic) or 2^28 (free), or an atom
 * outside the best window of 1e6 cutoffs along a free axis. Removing them makes
 * `neighborList` accept the rest. Whole-input limits (a cutoff over 16 cell
 * heights, predicted output over 5e7 pairs, a non-finite or singular cell) still
 * throw from `neighborList`.
 *
 * @example
 *   const bad = farAtoms(atoms, 3.0);
 */
export declare function farAtoms(atoms: Atoms, cutoff: number): Int32Array;
/**
 * The per-frame far atoms of a batch: the C++ `far_atoms_batch`, with the same
 * input as `neighborListBatch` (the listed kinds come from `pairs`). See
 * `FarAtomsBatchResult`.
 */
export declare function farAtomsBatch(input: FarAtomsBatchInput): FarAtomsBatchResult;
/** Formats compiled into the loaded module, e.g. ["vasp", "xyz", "extxyz"]. */
export declare function formats(): string[];
/** Whether `format` can be written. */
export declare function canWrite(format: string): boolean;
/** Whether the neighbour-list function is compiled into the module. */
export declare function hasNeighbors(): boolean;
/** Options of `readAll`: `read` without the frame index. */
export interface ReadAllOptions {
    format?: string;
    filename?: string;
    [option: string]: unknown;
}
/**
 * The frame at `index` (default -1, the last frame, as in ASE). The format is
 * taken from `format`, else guessed from `filename`, else from the text.
 * Same as `io.read` for text input. `text` may also be UTF-8 bytes (a
 * Uint8Array or ArrayBuffer): they are copied once into the wasm heap and
 * parsed there, with no JS string made; a leading BOM is skipped.
 */
export declare function read(text: io.TextInput, options?: ReadOptions): Atoms;
/** Every frame in `text` (a string or UTF-8 bytes), in file order. Same rules as `read`. */
export declare function readAll(text: io.TextInput, options?: ReadAllOptions): Atoms[];
/** Serialise `atoms` in `options.format`. Returns the file contents. Same as `io.write`. */
export declare function write(atoms: Atoms, options: WriteOptions): string;
/**
 * Neighbour pairs with ASE semantics (see the C++ header): sorted by (i, j, S),
 * no self pair at S = 0, periodic images included.
 *
 * `quantities` picks the arrays to return, letters from "ijSdD"; the result
 * holds only those keys.
 *
 * @example
 *   const { i, j, d } = neighborList("ijd", atoms, 3.0);
 */
export declare function neighborList<Q extends string>(quantities: Q, atoms: Atoms, cutoff: number, options?: NeighborOptions): NeighborResult<Q>;
