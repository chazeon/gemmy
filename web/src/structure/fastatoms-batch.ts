// The frames of a batch read with one readAll call (fastatoms' readAll), for a trajectory: each frame's cell, scaled positions and
// identity. Imports fastatoms, like fastatoms.ts, whose reader rules it shares (read-prep.ts).
import { type Atoms, readAll } from "../../vendor/fastatoms/index.js";
import type { Vec3 } from "../types";
import { idsOf, type ReadStructureOptions } from "./fastatoms";
import { hasElementColumn } from "./lammps-dump";
import { fractionalIn, hasVolume, type MadeUpBox } from "./made-up-box";
import { elementMap, preparedText, triple, typeChoice, vaspSpecies } from "./read-prep";
import type { ReaderEntry } from "./readers";
import type { TypeMap } from "./types";

// Each atom's identity (R16): what the exact read resolves it to, as arrays so a later frame is compared without building
// strings. A text batch gives the labels (the style keys, which name the element), or, for a LAMMPS dump whose element and
// key are functions of its type numbers, the type numbers; a map's labels are looked up per atom, so two types the map gives
// one label are one atom. A binary file's identity is its structure's: the atomic numbers (`numbers`) and the labels. Two
// frames are the same atoms when all of these match (batch-frames.ts).
export interface BatchIdentity {
  numbers: Int32Array | null;
  types: Float64Array | null;
  labels: string[] | null;
}

// What a trajectory keeps of one frame of a batch (fastatoms' readAll): its cell and periodic axes, its scaled positions
// (not wrapped), its ids in the order the reader gives (null when the file has none), and its identity.
export interface BatchFrame {
  lattice: [Vec3, Vec3, Vec3];
  pbc: [boolean, boolean, boolean];
  scaled: Float64Array;
  ids: Float64Array | null;
  identity: BatchIdentity;
}

// The frames of a text of whole frames, read with one readAll call under the reader's rules (the same map and text
// preparation as readStructure). A frame fastatoms refuses makes the whole call throw: the caller then reads the frames
// one at a time, which names the frame.
export function readFrameBatch(text: string, options: ReadStructureOptions, reader: ReaderEntry): BatchFrame[] {
  const choice = typeChoice(options);
  const atoms = readAll(preparedText(text, reader, choice), {
    format: reader.fastatomsFormat,
    types: reader.typeNumbers ? elementMap(choice?.map) : undefined,
    ...vaspSpecies(text, reader),
  });
  const elementColumn = hasElementColumn(text);
  return atoms.map((frame) => {
    try {
      return batchFrame(frame, reader, elementColumn, choice?.map, options.box);
    } finally {
      frame.dispose();
    }
  });
}

function batchFrame(
  atoms: Atoms,
  reader: ReaderEntry,
  elementColumn: boolean,
  map: TypeMap | undefined,
  box: MadeUpBox | undefined,
): BatchFrame {
  const cell = atoms.cell;
  // A frame with no cell is in frame 1's made-up box (R27), periodic on no axis.
  const made = box !== undefined && !hasVolume(cell) ? box : null;
  return {
    lattice: made?.lattice ?? [triple(cell, 0), triple(cell, 3), triple(cell, 6)],
    pbc: made === null ? [atoms.pbc[0], atoms.pbc[1], atoms.pbc[2]] : [false, false, false],
    scaled: made === null ? atoms.getScaledPositions({ wrap: false }) : fractionalIn(made, atoms.getPositions()),
    ids: idsOf(atoms),
    identity: identityOf(atoms, reader, elementColumn, map),
  };
}

// Each atom's identity (BatchIdentity), as the exact read resolves it (R16): the label is the style key, and it names the
// element (R11 an extended XYZ's species, R10 a POSCAR's, R13 a dump's element column), so the labels are the identity. A
// map decides a LAMMPS atom's label by its type (R8): the map's label, or the type number for a type the map leaves out. A
// LAMMPS file with no map and no element column has its element and label set by its type numbers, so the type numbers are
// the identity then and no label is read.
function identityOf(
  atoms: Atoms,
  reader: ReaderEntry,
  elementColumn: boolean,
  map: TypeMap | undefined,
): BatchIdentity {
  const types = reader.typeNumbers && atoms.arrays.includes("type") ? (atoms.getArray("type") as Float64Array) : null;
  if (types !== null && map !== undefined) {
    return { numbers: null, types: null, labels: Array.from(types, (type) => map[type] ?? String(type)) };
  }
  const fromTypes = types !== null && !elementColumn;
  return { numbers: null, types: fromTypes ? types : null, labels: fromTypes ? null : atoms.getLabels() };
}
