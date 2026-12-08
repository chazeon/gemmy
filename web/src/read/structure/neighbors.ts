// The unit cell the compile stages read: its atoms and cell, and the neighbor pairs within a cutoff, on wasm atoms built here
// from the structure. With fastatoms.ts (the wasm setup) and decode/fastatoms.ts, one of the three modules that import the
// vendored package.

import { COORDS } from "@/core/geom/axes";
import { cartesianInto, determinant, flatLattice } from "@/core/geom/lattice";
import { type FarMask } from "@/core/model/atoms";
import { type Vec3 } from "@/core/model/ids";
import {
  Atoms,
  farAtoms,
  type NeighborBatchInput,
  type NeighborBatchResult,
  neighborList,
  neighborListBatch,
} from "../../../vendor/fastatoms/index.js";
import { triple } from "./read-prep";
import { type NeighborPairs, type NeighborSource, type Structure } from "./structure";

// The most neighbor pairs one search builds. fastatoms refuses a search of more than 5e7 pairs, but a search of about 2.6e7
// pairs (a 0.1 A grid of 50,000 atoms at 0.5 A) already runs the page out of memory (std::bad_alloc), so a search past this
// is refused before it starts. A realistic structure stays well under it: 2,000 atoms at 4 A give about 1e5 pairs.
export const MAX_NEIGHBOR_PAIRS = 10_000_000;

// The unit cell's atoms and cell for the compile stages, the atoms the neighbor search leaves out at a cutoff (far), and the
// neighbor pairs within a cutoff (pair indices i and j, cell offsets S and distances d). The structure and periodic flags are
// copied here, so every call refers to the same cell as the positions and symbols. Each neighbors() call builds its own wasm
// atoms and frees them.
//
// The search and the far atoms read the folded positions: wrapped into [0, 1) on a periodic axis, exact on an open one (the
// basis the compile draws them on), so only an open axis or a cell-less structure has far atoms. A far atom is not searched;
// the pairs of the rest are returned in the structure's atom indices, with the cell offsets of the unfolded positions.
export function neighborSource(structure: Structure, periodic: readonly [boolean, boolean, boolean]): NeighborSource {
  const own = copyStructure(structure);
  const flags: [boolean, boolean, boolean] = [periodic[0], periodic[1], periodic[2]];
  const cellAtoms = withCellAtoms(cellBase(own), flags, readCellAtoms);
  const folded = foldedPositions(own, flags);
  const masks = new Map<number, FarMask>();
  const far = (cutoff: number): FarMask => {
    let mask = masks.get(cutoff);
    if (mask === undefined) {
      mask = { cutoff, atoms: cutoff <= 0 ? new Int32Array(0) : farAtomsFolded(own, folded.positions, flags, cutoff) };
      masks.set(cutoff, mask);
    }
    return mask;
  };
  return {
    ...cellAtoms,
    labels: own.atoms.map((atom) => atom.styleKey || atom.element),
    far,
    neighbors(cutoff: number): NeighborPairs {
      // A cutoff that reaches nothing has no pairs, so no search runs.
      if (cutoff <= 0) {
        return { i: new Int32Array(0), j: new Int32Array(0), S: new Int32Array(0), d: new Float64Array(0) };
      }
      const searched = searchedAtoms(own.atoms.length, far(cutoff));
      const base = {
        lattice: own.lattice,
        symbols: searched.map((atom) => own.atoms[atom].element),
        positions: searched.flatMap((atom) => [
          folded.positions[COORDS * atom],
          folded.positions[COORDS * atom + 1],
          folded.positions[COORDS * atom + 2],
        ]),
      };
      refuseIfTooDense(
        cellAtoms.cell,
        searched.map((atom) => cellAtoms.positions[atom]),
        cutoff,
      );
      const pairs = withCellAtoms(base, flags, (atoms) => neighborList("ijSd", atoms, cutoff));
      return inFileIndices(pairs, searched, folded.wraps);
    },
  };
}

// The structure's atoms the search covers: all but the far ones, in order.
function searchedAtoms(count: number, far: FarMask): number[] {
  const masked = new Set(far.atoms);
  return Array.from({ length: count }, (_, atom) => atom).filter((atom) => !masked.has(atom));
}

// Pairs found among the searched atoms (their indices in `searched`, on folded positions) as pairs of the structure: the
// atoms' own indices, and the cell offsets of the unfolded positions: the pair that reaches atom j's folded image at offset S
// reaches its unfolded image at S + wrap(i) - wrap(j), where wrap is the whole cells the fold removed.
function inFileIndices(pairs: NeighborPairs, searched: readonly number[], wraps: Int32Array): NeighborPairs {
  const i = pairs.i.map((at) => searched[at]);
  const j = pairs.j.map((at) => searched[at]);
  const S = pairs.S.slice();
  for (let n = 0; n < i.length; n++) {
    for (let axis = 0; axis < COORDS; axis++) {
      S[COORDS * n + axis] += wraps[COORDS * i[n] + axis] - wraps[COORDS * j[n] + axis];
    }
  }
  return { i, j, S, d: pairs.d };
}

// The neighbor pairs within a cutoff, estimated from the cell's density: every atom sees the atoms of its density in a
// sphere of the cutoff, so the pairs are N^2 * (4/3) pi c^3 / V. A cell with no volume (a molecule with no cell) takes the
// volume of its atoms' bounding box, each side at least the cutoff thick. The distances' budget (pair-distances.ts) uses it too.
export function estimatedNeighborPairs(cell: readonly Vec3[], positions: readonly Vec3[], cutoff: number): number {
  const atoms = positions.length;
  return (atoms * atoms * (4 / 3) * Math.PI * cutoff ** 3) / cellVolume(cell, positions, cutoff);
}

function cellVolume(cell: readonly Vec3[], positions: readonly Vec3[], cutoff: number): number {
  return Math.abs(determinant(cell.flat())) || boundingVolume(positions, cutoff);
}

function boundingVolume(positions: readonly Vec3[], minimumSide: number): number {
  let volume = 1;
  for (let axis = 0; axis < 3; axis++) {
    let low = Infinity;
    let high = -Infinity;
    for (const point of positions) {
      low = Math.min(low, point[axis]);
      high = Math.max(high, point[axis]);
    }
    volume *= Math.max(high - low, minimumSide);
  }
  return volume;
}

// The one check before a search builds its pairs: a cell so dense that its pairs at this cutoff pass MAX_NEIGHBOR_PAIRS is
// refused, with what to check, and nothing is allocated. The usual cause is a unit mistake that packs the atoms together.
function refuseIfTooDense(cell: readonly Vec3[], positions: readonly Vec3[], cutoff: number): void {
  const pairs = estimatedNeighborPairs(cell, positions, cutoff);
  if (pairs <= MAX_NEIGHBOR_PAIRS) return;
  const spacing = Math.cbrt(cellVolume(cell, positions, cutoff) / positions.length);
  throw new Error(
    `the structure is too dense to find its neighbors: its ${positions.length} atoms are about ${spacing.toPrecision(1)} Å apart on average, so a search at ${cutoff.toPrecision(2)} Å would need about ${pairs.toExponential(1)} pairs (at most ${MAX_NEIGHBOR_PAIRS.toExponential(0)} are read). Check the file's units: atoms this close usually mean its coordinates are in another unit (GRO is in nm).`,
  );
}

// The atoms whose folded positions the neighbor search refuses at this cutoff (fastatoms' farAtoms), sorted. The same cell and
// periodic flags as neighborSource, so the indices name the structure's atoms.
function farAtomsFolded(
  structure: CellAtoms,
  positions: number[],
  periodic: readonly boolean[],
  cutoff: number,
): Int32Array {
  const base = { lattice: structure.lattice, symbols: structure.atoms.map((atom) => atom.element), positions };
  return withCellAtoms(base, periodic, (atoms) => farAtoms(atoms, cutoff));
}

// The base cell of a structure for the wasm builder: its lattice, its symbols and its Cartesian positions (flat).
function cellBase(structure: CellAtoms): CellBase {
  return {
    lattice: structure.lattice,
    symbols: structure.atoms.map((atom) => atom.element),
    positions: cartesianPositions(structure),
  };
}

// The atoms' Cartesian positions, flat (the row-vector product of each fraction and the cell's rows, as ASE does it).
function cartesianPositions(structure: CellAtoms): number[] {
  const rows = flatLattice(structure.lattice);
  const positions = new Float64Array(COORDS * structure.atoms.length);
  for (let k = 0; k < structure.atoms.length; k++) {
    cartesianInto(structure.atoms[k].fractional, 0, rows, positions, COORDS * k);
  }
  return Array.from(positions);
}

// The atoms' Cartesian positions folded into [0, 1) on the periodic axes (an open axis stays exact), flat, and the whole
// cells each atom's fold removed, three integers per atom (zero on an open axis and for an atom already in the cell).
function foldedPositions(
  structure: CellAtoms,
  periodic: readonly boolean[],
): { positions: number[]; wraps: Int32Array } {
  const rows = flatLattice(structure.lattice);
  const positions = new Float64Array(COORDS * structure.atoms.length);
  const wraps = new Int32Array(COORDS * structure.atoms.length);
  structure.atoms.forEach((atom, k) => {
    const fractional = atom.fractional.map((f, axis) => (periodic[axis] ? f - Math.floor(f) : f));
    atom.fractional.forEach((f, axis) => {
      if (periodic[axis]) wraps[COORDS * k + axis] = Math.floor(f);
    });
    cartesianInto(fractional, 0, rows, positions, COORDS * k);
  });
  return { positions: Array.from(positions), wraps };
}

// The part of a structure the cell is built from: its cell and its atoms.
type CellAtoms = Pick<Structure, "lattice" | "atoms">;

// A deep copy, so the source never reads the caller's objects again.
function copyStructure(structure: Structure): CellAtoms {
  const copyVec = (v: Vec3): Vec3 => [v[0], v[1], v[2]];
  return {
    lattice: [copyVec(structure.lattice[0]), copyVec(structure.lattice[1]), copyVec(structure.lattice[2])],
    atoms: structure.atoms.map((atom) => ({
      element: atom.element,
      fractional: copyVec(atom.fractional),
      styleKey: atom.styleKey,
    })),
  };
}

// The base of a cell for withCellAtoms: the lattice rows, the element symbols, and the Cartesian positions (flat, three
// numbers per atom).
interface CellBase {
  lattice: [Vec3, Vec3, Vec3];
  symbols: string[];
  positions: number[];
}

// Builds the cell's wasm atoms from a base, with the periodic flags set, hands them to `use`, and frees them after
// (when `use` returns or throws).
function withCellAtoms<T>(base: CellBase, periodic: readonly boolean[], use: (atoms: Atoms) => T): T {
  const pbc: [boolean, boolean, boolean] = [periodic[0], periodic[1], periodic[2]];
  const atoms = Atoms.fromArrays({ symbols: base.symbols, positions: base.positions, cell: base.lattice, pbc });
  try {
    return use(atoms);
  } finally {
    atoms.dispose();
  }
}

// The cell, the positions, the scaled positions and the symbols of the cell's atoms, as plain rows (the labels are added
// by neighbors.ts, which knows the structure's labels).
function readCellAtoms(atoms: Atoms): Omit<NeighborSource, "neighbors" | "labels" | "far"> {
  const count = atoms.length;
  const cell = atoms.cell;
  const positions = atoms.getPositions();
  const scaled = atoms.getScaledPositions({ wrap: false });
  return {
    cell: [triple(cell, 0), triple(cell, 3), triple(cell, 6)],
    positions: Array.from({ length: count }, (_, k) => triple(positions, 3 * k)),
    scaled: Array.from({ length: count }, (_, k) => triple(scaled, 3 * k)),
    symbols: atoms.getChemicalSymbols(),
  };
}

// Points in a cell, for a search that has no structure behind it (the run's, build/motion/pair-search.ts): Cartesian positions
// (flat, folded into the cell on a periodic axis), the lattice rows (flat, 9 numbers) and the periodic flags.
export interface CellPoints {
  points: Float64Array;
  lattice: Float64Array;
  pbc: readonly boolean[];
}

// The search reads no element, so every point is given the same one.
const SEARCH_SYMBOL = "H";

function searchBase({ points, lattice }: CellPoints): CellBase {
  return {
    lattice: [triple(lattice, 0), triple(lattice, 3), triple(lattice, 6)],
    symbols: Array.from({ length: points.length / COORDS }, () => SEARCH_SYMBOL),
    positions: Array.from(points),
  };
}

// The neighbor pairs among points within a cutoff (the pairs neighborSource's `neighbors` gives, on the points' own indices):
// both directions, cell offsets on the points as given, distances at Float64. A cell too dense for the cutoff is refused first.
export function pairsAmong(cell: CellPoints, cutoff: number): NeighborPairs {
  const base = searchBase(cell);
  refuseIfTooDense(
    base.lattice,
    Array.from({ length: base.symbols.length }, (_, atom) => triple(cell.points, COORDS * atom)),
    cutoff,
  );
  return withCellAtoms(base, cell.pbc, (atoms) => neighborList("ijSd", atoms, cutoff));
}

// The points the neighbor search refuses at a cutoff (fastatoms' farAtoms), sorted.
export function farAmong(cell: CellPoints, cutoff: number): Int32Array {
  return withCellAtoms(searchBase(cell), cell.pbc, (atoms) => farAtoms(atoms, cutoff));
}

// The batched kind-pair search keeps its Verlet skin inside fastatoms.
export function neighborPairsBatch(input: NeighborBatchInput): NeighborBatchResult {
  return neighborListBatch(input);
}
