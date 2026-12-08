// Frame 1 of a binary trajectory, as the page compiles it: the topology's atoms (their elements, style keys and
// order) with frame 1's positions and cell. The positions come from the file, so the page shows the file's own frame 1,
// as a text trajectory's first frame is the file's.

import { fractionalOf } from "@/core/geom/lattice";
import { boxAround, fractionalIn, hasVolume, noCellError } from "@/core/geom/made-up-box";
import { type Vec3 } from "@/core/model/ids";
import { type AtomRecord, type Structure } from "@/read/structure/structure";
import { type StepFrame, unitLattice } from "./steps";

// Frame 1 of the file: its Cartesian positions (flat, 3 per atom) and its cell rows, as chemfiles gives them.
export type FirstFrame = StepFrame;

// A chemfiles topology (a PDB or GRO) as a Structure: its atoms with their elements, in the file's order. Their positions are
// placeholders until frame 1 replaces them, and their style keys are their atom names (the labels, as written).
export function chemTopology(
  name: string,
  elements: readonly string[],
  labels: readonly string[],
  residues: readonly number[],
): Structure {
  return {
    comment: name,
    lattice: unitLattice(),
    pbc: [true, true, true],
    madeUpCorner: null,
    origin: [0, 0, 0],
    atoms: elements.map(
      (element, k): AtomRecord => ({
        element,
        fractional: [0, 0, 0],
        styleKey: labels[k],
        ...(residues[k] >= 0 ? { residue: residues[k] } : {}),
      }),
    ),
    partial: [],
  };
}

// A PDB or GRO read by chemfiles (read/binary/chemfiles.ts readChemFile): each atom's element and its name (its label) in the
// file's order, its residue (the index of the residue's first atom, or -1 for an atom in none), the Cartesian positions
// (Å, flat) and the cell rows. `frames` is how many frames the file holds (one for most files).
export interface ChemFile {
  frames: number;
  elements: string[];
  labels: string[];
  residues: number[];
  // Per atom, its residue's name ("" for an atom in none), for the decoder's residue records.
  residueNames: string[];
  positions: Float64Array;
  lattice: [Vec3, Vec3, Vec3];
}

// A PDB or GRO opened on its own: its atoms at the file's positions, in the file's cell (made up around them when the file
// has none, R27).
export function chemFileStructure(name: string, file: ChemFile): Structure {
  return firstStructure(name, chemTopology(name, file.elements, file.labels, file.residues), file);
}

// The first structure of a binary trajectory: the topology's atoms at frame 1's positions in frame 1's cell. A count that
// differs from the topology's is named, with both counts.
export function firstStructure(fileName: string, topology: Structure, frame: FirstFrame): Structure {
  const count = frame.positions.length / 3;
  if (count !== topology.atoms.length) {
    throw new Error(`${fileName} has ${count} atoms, but its topology has ${topology.atoms.length}`);
  }
  // A frame with no cell gets a box made up around its atoms, periodic on no axis (R27); with no atom it is refused.
  const own = hasVolume(frame.lattice.flat());
  if (!own && count === 0) throw noCellError(fileName);
  const box = own ? null : boxAround(frame.positions);
  const scaled = box === null ? fractionalOf(frame.positions, frame.lattice) : fractionalIn(box, frame.positions);
  return {
    comment: fileName,
    lattice: box?.lattice ?? frame.lattice,
    pbc: own ? [true, true, true] : [false, false, false],
    madeUpCorner: box?.corner ?? null,
    origin: [0, 0, 0],
    atoms: topology.atoms.map(
      (atom, k): AtomRecord => ({
        element: atom.element,
        styleKey: atom.styleKey,
        ...(atom.residue === undefined ? {} : { residue: atom.residue }),
        fractional: [scaled[3 * k], scaled[3 * k + 1], scaled[3 * k + 2]],
      }),
    ),
    partial: [],
  };
}
