// The unit cell the compile stages read: its atoms and cell, and the neighbor pairs within a cutoff, on wasm atoms built here
// from the structure. With fastatoms.ts (the single read) and fastatoms-batch.ts, one of the three modules that import the
// vendored package.
import {
  Atoms,
  farAtoms,
  type NeighborBatchInput,
  type NeighborBatchResult,
  neighborList,
  neighborListBatch,
} from "../../vendor/fastatoms/index.js";
import type { NeighborPairs, NeighborSource, Structure } from "./structure";
import { COORDS } from "../geom/axes";
import { cartesianInto, flatLattice } from "../geom/lattice";
import { triple } from "./read-prep";
import type { Vec3 } from "../types";

// The unit cell's atoms and cell for the compile stages, plus the neighbor pairs within a cutoff (pair indices i and j,
// cell offsets S and distances d). The structure and periodic flags are copied here, so every call refers to the same
// cell as the positions and symbols. Each neighbors() call builds its own wasm atoms and frees them.
export function neighborSource(structure: Structure, periodic: readonly [boolean, boolean, boolean]): NeighborSource {
  const own = copyStructure(structure);
  const flags: [boolean, boolean, boolean] = [periodic[0], periodic[1], periodic[2]];
  const cellAtoms = withCellAtoms(cellBase(own), flags, readCellAtoms);
  return {
    ...cellAtoms,
    labels: own.atoms.map((atom) => atom.styleKey || atom.element),
    neighbors(cutoff: number): NeighborPairs {
      // A cutoff that reaches nothing has no pairs, so no search runs.
      if (cutoff <= 0) {
        return { i: new Int32Array(0), j: new Int32Array(0), S: new Int32Array(0), d: new Float64Array(0) };
      }
      return withCellAtoms(cellBase(own), flags, (atoms) => neighborList("ijSd", atoms, cutoff));
    },
  };
}

// The atoms of a structure's unit cell that the neighbor search refuses at this cutoff (fastatoms' farAtoms), in the atoms'
// order. The same cell and periodic flags as neighborSource, so the indices name the structure's atoms.
export function farAtomsOf(
  structure: Structure,
  periodic: readonly [boolean, boolean, boolean],
  cutoff: number,
): number[] {
  if (cutoff <= 0) return [];
  return withCellAtoms(cellBase(copyStructure(structure)), periodic, (atoms) => Array.from(farAtoms(atoms, cutoff)));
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
function readCellAtoms(atoms: Atoms): Omit<NeighborSource, "neighbors" | "labels"> {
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

// The neighbor pairs of a batch of frames in one call (fastatoms' neighborListBatch): the kind pairs with their own cutoffs
// and the Verlet skin, the frames' positions and cells flat (frame-major). The pairs are those of neighborList, filtered to
// the kind pairs and cutoffs, frame by frame. The bake's pass 1 (motion/bake.ts) is its caller.
export function neighborPairsBatch(input: NeighborBatchInput): NeighborBatchResult {
  return neighborListBatch(input);
}
