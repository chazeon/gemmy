// The checks and the arithmetic of a trajectory's frames (trajectory/coordinator.ts applies them in file order): frame 1's
// facts that every later frame is checked against (R16), the ascending-id order of a frame's atoms, the unwrapping of R17,
// and the error that names what differs. The arrays are checked without building a Structure; the names are built only
// when a check fails.
import { COORDS } from "../geom/axes";
import type { BatchFrame, BatchIdentity } from "./fastatoms-batch";
import type { Structure } from "./structure";

// Frame 1's facts: its periodic axes, atom count, ids and identity, and its Structure (which names the atoms on the error
// path, as the compile reads them).
export interface FirstFacts {
  readonly pbc: readonly boolean[];
  readonly atoms: number;
  readonly ids: Float64Array | null;
  readonly identity: BatchIdentity;
  readonly structure: Structure;
}

// Frame 1's facts from its Structure and its batch frame (sorted by id, as the later frames are).
export function firstFactsOf(structure: Structure, frame: BatchFrame): FirstFacts {
  return {
    pbc: frame.pbc,
    atoms: frame.scaled.length / COORDS,
    ids: frame.ids,
    identity: frame.identity,
    structure,
  };
}

// R16 for a later frame (sorted by id): the same periodic axes, atom count, ids (when frame 1 has them) and identity per
// atom (the atomic numbers, the type numbers, or the labels). A frame that fails any of these is named by differenceError.
export function sameAsFirst(first: FirstFacts, frame: BatchFrame): boolean {
  return (
    frame.pbc.every((periodic, axis) => periodic === first.pbc[axis]) &&
    frame.scaled.length === COORDS * first.atoms &&
    (first.ids === null || sameIds(first.ids, frame.ids)) &&
    sameIdentity(first.identity, frame.identity)
  );
}

// The error for a later frame that fails R16, in the order the checks run. The message counts frames and atoms from 1. The
// atoms are named from `later`, the frame's Structure, which the caller reads for this error only.
export function differenceError(
  first: FirstFacts,
  frame: BatchFrame,
  later: Structure,
  number: number,
  name: string,
): Error {
  if (frame.pbc.some((periodic, axis) => periodic !== first.pbc[axis])) {
    return new Error(
      `${name}: frame ${number} has periodic axes [${pbcText(frame.pbc)}], but frame 1 has [${pbcText(first.pbc)}]`,
    );
  }
  const atoms = frame.scaled.length / COORDS;
  if (atoms !== first.atoms) {
    return new Error(`${name}: frame ${number} has ${atoms} atoms, but frame 1 has ${first.atoms}`);
  }
  if (first.ids !== null && !sameIds(first.ids, frame.ids)) {
    return new Error(`${name}: frame ${number} has atom ids that differ from frame 1`);
  }
  const at = later.atoms.findIndex(
    (atom, k) =>
      atom.element !== first.structure.atoms[k].element || atom.styleKey !== first.structure.atoms[k].styleKey,
  );
  const before = first.structure.atoms[at];
  const after = later.atoms[at];
  return new Error(
    `${name}: frame ${number} differs from frame 1 at atom ${at + 1}: ${before.element} (${before.styleKey}) in frame 1, ` +
      `${after.element} (${after.styleKey}) in frame ${number}`,
  );
}

// Two frames' identities are the same atoms (R16): the same atomic numbers and type numbers, and the same labels. A frame
// whose labels are read is not the same as one whose labels are not.
function sameIdentity(first: BatchIdentity, later: BatchIdentity): boolean {
  return (
    sameOptional(first.numbers, later.numbers, sameValues) &&
    sameOptional(first.types, later.types, sameValues) &&
    sameOptional(first.labels, later.labels, sameValues)
  );
}

// Two optional lists are the same when both are absent, or both are present and equal (`equal` compares present ones).
function sameOptional<T>(first: T | null, later: T | null, equal: (a: T, b: T) => boolean): boolean {
  if (first === null || later === null) return first === later;
  return equal(first, later);
}

// Two lists of numbers or strings are the same when they have the same length and equal entries, in order.
function sameValues<T extends number | string>(first: ArrayLike<T>, later: ArrayLike<T>): boolean {
  if (first.length !== later.length) return false;
  for (let k = 0; k < first.length; k++) if (first[k] !== later[k]) return false;
  return true;
}

// The same ids in the same order (the atoms are in ascending id, so the same set is the same list).
function sameIds(ids: Float64Array, other: Float64Array | null): boolean {
  return other !== null && ids.length === other.length && ids.every((id, k) => id === other[k]);
}

// A batch frame with its atoms in ascending id (R16). Frame 1's are, and a later frame's are put the same way: fastatoms
// reads a dump in id order, but an extended XYZ in file order.
export function sortedFrame(frame: BatchFrame): BatchFrame {
  if (frame.ids === null) return frame;
  const ids = frame.ids;
  const order = ascendingOrder(ids);
  if (order === null) return frame;
  return {
    lattice: frame.lattice,
    pbc: frame.pbc,
    scaled: reorderTriples(frame.scaled, order),
    ids: Float64Array.from(order, (from) => ids[from]),
    identity: reorderIdentity(frame.identity, order),
  };
}

// The frame with only the atoms `kept` (its own indices, in that order): the atoms far atoms were left out of (far-atoms.ts).
export function keptFrame(frame: BatchFrame, kept: readonly number[]): BatchFrame {
  const order = Int32Array.from(kept);
  const ids = frame.ids;
  return {
    lattice: frame.lattice,
    pbc: frame.pbc,
    scaled: reorderTriples(frame.scaled, order),
    ids: ids === null ? null : Float64Array.from(order, (from) => ids[from]),
    identity: reorderIdentity(frame.identity, order),
  };
}

// The order that puts the ids ascending (R16's order), or null when they are ascending already.
export function ascendingOrder(ids: ArrayLike<number>): Int32Array | null {
  if (isAscending(ids)) return null;
  return Int32Array.from({ length: ids.length }, (_, k) => k).sort((a, b) => ids[a] - ids[b]);
}

function isAscending(ids: ArrayLike<number>): boolean {
  for (let k = 1; k < ids.length; k++) if (ids[k - 1] > ids[k]) return false;
  return true;
}

function reorderTriples(values: Float64Array, order: Int32Array): Float64Array {
  const sorted = new Float64Array(COORDS * order.length);
  order.forEach((from, to) => {
    sorted.set(values.subarray(COORDS * from, COORDS * from + COORDS), COORDS * to);
  });
  return sorted;
}

function reorderIdentity(identity: BatchIdentity, order: Int32Array): BatchIdentity {
  const { numbers, types, labels } = identity;
  return {
    numbers: numbers === null ? null : Int32Array.from(order, (from) => numbers[from]),
    types: types === null ? null : Float64Array.from(order, (from) => types[from]),
    labels: labels === null ? null : Array.from(order, (from) => labels[from]),
  };
}

function pbcText(pbc: readonly boolean[]): string {
  return pbc.map((periodic) => (periodic ? "T" : "F")).join(" ");
}

// Every atom's fractional coordinates in one array, COORDS numbers per atom.
export function flatFractional(structure: Structure): Float64Array {
  const flat = new Float64Array(COORDS * structure.atoms.length);
  structure.atoms.forEach((atom, k) => {
    flat.set(atom.fractional, COORDS * k);
  });
  return flat;
}

// R17: a frame's unwrapped coordinates are the previous frame's unwrapped ones plus its step from the previous frame,
// taken as the minimum image on each periodic axis. The steps are in fractional coordinates, so a cell that changes from
// frame to frame still unwraps. A non-periodic axis is as read.
export function unwrapStep(
  previous: Float64Array,
  previousRaw: Float64Array,
  raw: Float64Array,
  pbc: readonly boolean[],
): Float64Array {
  const unwrapped = new Float64Array(raw.length);
  for (let j = 0; j < raw.length; j++) {
    const periodic = pbc[j % COORDS];
    unwrapped[j] = periodic ? previous[j] + minimumImage(raw[j] - previousRaw[j]) : raw[j];
  }
  return unwrapped;
}

// The step moved into [-0.5, 0.5) by a whole number. Math.floor(x + 0.5) is the whole number that does it, and it keeps
// a step of exactly half a cell at -0.5, as R17 says.
function minimumImage(step: number): number {
  return step - Math.floor(step + 0.5);
}
