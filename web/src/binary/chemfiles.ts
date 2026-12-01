// The chemfiles side of a binary read: the module, loaded on first use from chemfiles.mjs beside the viewer's
// script, and the StepReader over a chemfiles trajectory. The reader's errors become messages here, and nowhere else.
import { errorText } from "../errors";
import type { Vec3 } from "../types";
import { guessElement, pdbElementColumns } from "../structure/element-guess";
import { CHEMICAL_SYMBOLS } from "../structure/elements";
import type { ChemFile } from "./first";
import type { BinarySetup, StepFrame, StepReader, StepsRuntime } from "./steps";

// The part of chemfiles.js this reader uses (its typings are vendor/chemfiles/chemfiles.d.mts).
export interface ChemFrame {
  readonly size: number;
  readonly positions: { asFloat64Array(): Float64Array };
  // A new UnitCell each call: it is ref-counted, so it is deleted once its matrix is copied out.
  cell(): { readonly matrix: ArrayLike<ArrayLike<number>>; delete(): void };
  atom(index: number): { readonly name: string; readonly atomicNumber: number; delete(): void };
  topology(): {
    residueForAtom(
      index: number,
    ): { readonly name: string; readonly atoms: ReadonlyArray<number>; delete(): void } | undefined;
    delete(): void;
  };
  delete(): void;
}

export interface ChemTrajectory {
  readonly size: number;
  read(frame: ChemFrame): void;
  readAt(index: number, frame: ChemFrame): void;
  close(): void;
}

export interface ChemModule {
  ready(): Promise<void>;
  setWarningCallback(callback: (message: string) => void): void;
  Frame: new () => ChemFrame;
  BlobReader: new (file: Blob, format: string) => ChemTrajectory;
  MemoryReader: new (data: Uint8Array, format: string, name: string) => ChemTrajectory;
}

// The viewer's copy of the module, beside its script (build.mjs copies it). Loaded when a binary file is first read.
const CHEMFILES_URL = new URL("chemfiles.mjs", import.meta.url).href;

let loaded: Promise<ChemModule> | null = null;

export function chemfilesModule(): Promise<ChemModule> {
  loaded ??= import(/* @vite-ignore */ CHEMFILES_URL).then(async (module: ChemModule) => {
    await module.ready();
    return module;
  });
  return loaded;
}

// The StepReader of an open trajectory. `warnings` collects the warnings chemfiles gave while it was opened.
export function stepReaderOf(
  name: string,
  chem: ChemModule,
  trajectory: ChemTrajectory,
  warnings: string[],
): StepReader {
  const frame = new chem.Frame();
  return {
    // Read when asked: opening the reader is what counts the frames (BlobReader scans an XTC's headers in its constructor),
    // so a parse worker, which is handed frame ranges, never asks.
    get size() {
      return trajectory.size;
    },
    // chemfiles' DCD reader warns that its header claims more frames than the file holds: the last frame was cut short.
    droppedTail: warnings.some((message) => message.includes("header claims")),
    frame: (index) => readFrame(name, trajectory, frame, index),
    close: () => {
      frame.delete();
      trajectory.close();
    },
  };
}

// Reads frame `index` (from 0) into `frame`, and copies out its positions and cell. The one place a chemfiles error becomes
// the message of a read: frame 1 is named as the file having no complete frame, any other frame by its number.
function readFrame(name: string, trajectory: ChemTrajectory, frame: ChemFrame, index: number): StepFrame {
  try {
    trajectory.readAt(index, frame);
  } catch (error) {
    const reason = errorText(error);
    throw new Error(
      index === 0 ? `${name} has no complete frame: ${reason}` : `${name}: frame ${index + 1}: ${reason}`,
    );
  }
  const lattice = cellRows(frame);
  // A view into the reader's memory: the caller reads it before the next frame is read.
  return { positions: frame.positions.asFloat64Array(), lattice };
}

// The frame's cell as lattice rows, copied out of the cell, which is deleted at once.
function cellRows(frame: ChemFrame): [Vec3, Vec3, Vec3] {
  const cell = frame.cell();
  const matrix = cell.matrix;
  const rows = [0, 1, 2].map((row): Vec3 => [matrix[row][0], matrix[row][1], matrix[row][2]]) as [Vec3, Vec3, Vec3];
  cell.delete();
  return rows;
}

// Opens a file's reader on its Blob, in a worker (BlobReader reads the Blob on demand; the main thread has no such reader).
// This is the read's one count: the motion worker opens it, takes the frame count and hands frame ranges to the parse workers.
export async function openBlobSteps(setup: BinarySetup): Promise<StepReader> {
  return checked(setup, await openBlobFrames(setup));
}

// A parse worker's reader: the same file, but its frame count is not read or checked (the motion worker's count made the ranges).
export async function openBlobFrames(setup: BinarySetup): Promise<StepReader> {
  const chem = await chemfilesModule();
  const warnings: string[] = [];
  chem.setWarningCallback((message) => warnings.push(message));
  const trajectory = new chem.BlobReader(setup.file, setup.chemfiles);
  return stepReaderOf(setup.name, chem, trajectory, warnings);
}

// A file with no frame has no first frame to read (the reader is closed); its message is the same as a file cut inside its first frame.
export function checked(setup: BinarySetup, reader: StepReader): StepReader {
  if (reader.size === 0) {
    reader.close();
    throw new Error(`${setup.name} has no complete frame`);
  }
  return reader;
}

// The residue number of an atom that is in no residue (ChemFile.residues).
const NO_RESIDUE = -1;

// The format whose atoms chemfiles gives with their atomic numbers (the topology of a GROMACS run).
const TPR = "TPR";

// A PDB, GRO or TPR read in memory (chemfiles' first frame). The labels are the atom names as written. The elements are the
// file's element column when it has one, else guessed from the atom and residue names (structure/element-guess.ts); a TPR
// has the atomic numbers.
export async function readChemFile(
  chem: ChemModule,
  name: string,
  bytes: Uint8Array,
  format: string,
): Promise<ChemFile> {
  // chemfiles warns about each protein residue that lacks a standard atom, which says nothing about a structure to look at.
  chem.setWarningCallback(() => {});
  // The PDB element column is read from the text: chemfiles keeps the atom name as the type when the column is blank.
  const columns = format === "PDB" ? pdbElementColumns(new TextDecoder().decode(bytes)) : [];
  const trajectory = new chem.MemoryReader(bytes, format, name);
  const frame = new chem.Frame();
  try {
    trajectory.read(frame);
    const topology = frame.topology();
    const labels: string[] = [];
    const residues: number[] = [];
    const elements = Array.from({ length: frame.size }, (_, index) => {
      const atom = frame.atom(index);
      const residue = topology.residueForAtom(index);
      const element =
        format === TPR && atom.atomicNumber > 0
          ? CHEMICAL_SYMBOLS[atom.atomicNumber]
          : guessElement(atom.name, residue?.name ?? "", columns[index] ?? "");
      labels.push(atom.name);
      residues.push(residue === undefined ? NO_RESIDUE : Math.min(...residue.atoms));
      atom.delete();
      residue?.delete();
      return element;
    });
    topology.delete();
    return {
      frames: trajectory.size,
      elements,
      labels,
      residues,
      positions: frame.positions.asFloat64Array().slice(),
      lattice: cellRows(frame),
    };
  } finally {
    frame.delete();
    trajectory.close();
  }
}

// Frame 1 of a binary trajectory with its topology's atoms (a PDB or GRO's bytes, as the file has them, or none): the positions
// are a view into the reader's memory, and reading the topology can grow that memory, which detaches the view; they are
// copied out first.
export async function readFirstFrame(
  chem: ChemModule,
  steps: StepsRuntime,
  topology: { bytes: Uint8Array; name: string; chemfiles: string } | null,
): Promise<{
  positions: Float64Array;
  lattice: [Vec3, Vec3, Vec3];
  elements: string[];
  labels: string[];
  residues: number[];
}> {
  const frame = (await steps.open()).frame(0);
  const positions = frame.positions.slice();
  const atoms =
    topology === null
      ? { elements: [], labels: [], residues: [] }
      : await readChemFile(chem, topology.name, topology.bytes, topology.chemfiles);
  return {
    positions,
    lattice: frame.lattice,
    elements: atoms.elements,
    labels: atoms.labels,
    residues: atoms.residues,
  };
}
