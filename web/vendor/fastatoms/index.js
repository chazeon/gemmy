// SPDX-License-Identifier: MIT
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
import { init, native, requireModule } from "./module.js";
export { init, Atoms, io };
export * as symmetry from "./symmetry.js";
export { FrameError, frameText, Scanner, sniff } from "./scan.js";
/** A whole number in [0, 2**31 - 1], as a kind must be. */
function wholeKind(value, what, caller = "neighborListBatch") {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 2147483647) {
        throw new Error(`${caller}: ${what} must be whole numbers in [0, 2**31 - 1], got ${String(value)}`);
    }
    return value;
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
export function neighborListBatch(input) {
    const module = requireModule();
    if (typeof module.neighborListBatch !== "function") {
        throw new Error("neighborListBatch is not compiled into this build (FASTATOMS_WITH_NEIGHBORS=OFF)");
    }
    const n = input.kinds.length;
    const frames = input.cells.length / 9;
    if (!Number.isInteger(frames)) {
        throw new Error("neighborListBatch: cells must hold 9 values per frame");
    }
    if (input.positions.length !== frames * n * 3) {
        throw new Error(`neighborListBatch: positions must hold ${frames} frames of ${n} atoms * 3 values, got ${input.positions.length}`);
    }
    const kinds = Int32Array.from(Array.from(input.kinds, (k) => wholeKind(k, "kinds")));
    const pairKinds = new Int32Array(2 * input.pairs.length);
    const cutoffs = new Float64Array(input.pairs.length);
    input.pairs.forEach((pair, p) => {
        pairKinds[2 * p] = wholeKind(pair.a, "pair kinds");
        pairKinds[2 * p + 1] = wholeKind(pair.b, "pair kinds");
        cutoffs[p] = pair.cutoff;
    });
    const positions = input.positions instanceof Float64Array ? input.positions : Float64Array.from(input.positions);
    const cells = input.cells instanceof Float64Array ? input.cells : Float64Array.from(input.cells);
    const pbc = Array.from(input.pbc, (flag) => Boolean(flag));
    const skin = input.skin ?? 0;
    return native(() => module.neighborListBatch?.(kinds, pbc, pairKinds, cutoffs, positions, cells, frames, skin));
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
export function farAtoms(atoms, cutoff) {
    const module = requireModule();
    if (typeof module.farAtoms !== "function") {
        throw new Error("farAtoms is not compiled into this build (FASTATOMS_WITH_NEIGHBORS=OFF)");
    }
    const handle = atoms.rawHandle();
    return native(() => module.farAtoms?.(handle, cutoff));
}
/**
 * The per-frame far atoms of a batch: the C++ `far_atoms_batch`, with the same
 * input as `neighborListBatch` (the listed kinds come from `pairs`). See
 * `FarAtomsBatchResult`.
 */
export function farAtomsBatch(input) {
    const module = requireModule();
    if (typeof module.farAtomsBatch !== "function") {
        throw new Error("farAtomsBatch is not compiled into this build (FASTATOMS_WITH_NEIGHBORS=OFF)");
    }
    const n = input.kinds.length;
    const frames = input.cells.length / 9;
    if (!Number.isInteger(frames)) {
        throw new Error("farAtomsBatch: cells must hold 9 values per frame");
    }
    if (input.positions.length !== frames * n * 3) {
        throw new Error(`farAtomsBatch: positions must hold ${frames} frames of ${n} atoms * 3 values, got ${input.positions.length}`);
    }
    const kinds = Int32Array.from(Array.from(input.kinds, (k) => wholeKind(k, "kinds", "farAtomsBatch")));
    const pairKinds = new Int32Array(2 * input.pairs.length);
    const cutoffs = new Float64Array(input.pairs.length);
    input.pairs.forEach((pair, p) => {
        pairKinds[2 * p] = wholeKind(pair.a, "pair kinds", "farAtomsBatch");
        pairKinds[2 * p + 1] = wholeKind(pair.b, "pair kinds", "farAtomsBatch");
        cutoffs[p] = pair.cutoff;
    });
    const positions = input.positions instanceof Float64Array ? input.positions : Float64Array.from(input.positions);
    const cells = input.cells instanceof Float64Array ? input.cells : Float64Array.from(input.cells);
    const pbc = Array.from(input.pbc, (flag) => Boolean(flag));
    return native(() => module.farAtomsBatch?.(kinds, pbc, pairKinds, cutoffs, positions, cells, frames));
}
const KNOWN_QUANTITIES = new Set(["i", "j", "S", "d", "D"]);
/** Formats compiled into the loaded module, e.g. ["vasp", "xyz", "extxyz"]. */
export function formats() {
    return requireModule().availableFormats();
}
/** Whether `format` can be written. */
export function canWrite(format) {
    return requireModule().canWrite(format);
}
/** Whether the neighbour-list function is compiled into the module. */
export function hasNeighbors() {
    return typeof requireModule().neighborList === "function";
}
/**
 * The frame at `index` (default -1, the last frame, as in ASE). The format is
 * taken from `format`, else guessed from `filename`, else from the text.
 * Same as `io.read` for text input. `text` may also be UTF-8 bytes (a
 * Uint8Array or ArrayBuffer): they are copied once into the wasm heap and
 * parsed there, with no JS string made; a leading BOM is skipped.
 */
export function read(text, options = {}) {
    return io.read(text, options);
}
/** Every frame in `text` (a string or UTF-8 bytes), in file order. Same rules as `read`. */
export function readAll(text, options = {}) {
    return io.read(text, { ...options, index: ":" });
}
/** Serialise `atoms` in `options.format`. Returns the file contents. Same as `io.write`. */
export function write(atoms, options) {
    return io.write(atoms, options);
}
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
export function neighborList(quantities, atoms, cutoff, options = {}) {
    const module = requireModule();
    if (typeof module.neighborList !== "function") {
        throw new Error("neighborList is not compiled into this build (FASTATOMS_WITH_NEIGHBORS=OFF)");
    }
    if (quantities.length === 0) {
        throw new Error("neighborList: give at least one quantity from i, j, S, d, D");
    }
    for (const letter of quantities) {
        if (!KNOWN_QUANTITIES.has(letter)) {
            throw new Error(`neighborList: unknown quantity '${letter}' (use letters from i, j, S, d, D)`);
        }
    }
    const handle = atoms.rawHandle();
    const full = options.full ?? true;
    return native(() => module.neighborList?.(handle, cutoff, full, quantities));
}
