// The frames of a binary trajectory. A StepReader is one open file: its frame count, and frame k's Cartesian
// positions and cell as chemfiles gives them (binary/chemfiles.ts). Here a frame becomes a RawFrame: its fractional
// coordinates in the cell, the cell's rows, and the atoms' identity, which the file's topology gives. A StepsRuntime is the
// binary side of one read in one worker: its setup, and the reader opened once for the setup.
import { fractionalOf } from "../geom/lattice";
import { atomicNumber } from "../structure/elements";
import { fractionalIn, hasVolume, type MadeUpBox } from "../structure/made-up-box";
import type { BatchIdentity } from "../structure/fastatoms-batch";
import type { Structure } from "../structure/structure";
import type { Vec3 } from "../types";
import type { RawFrame, StepsBatch } from "../trajectory/frame-source";

// What a binary read is given. It is posted to the parse workers, so it holds only cloneable values. The identity is the
// topology's atoms (their atomic numbers and style keys), the same for every frame.
export interface BinarySetup {
  readonly file: Blob;
  // The file's name, for the messages.
  readonly name: string;
  // The format name chemfiles reads the file with (DCD, XTC or TRR).
  readonly chemfiles: string;
  readonly pbc: [boolean, boolean, boolean];
  // Frame 1's cell, with its corner (zero for a cell the file has, the made-up box's for a file with no cell, R27): a
  // frame with no cell is read in it.
  readonly box: MadeUpBox;
  readonly identity: BatchIdentity;
}

// The unit cell, for a lattice that stands in for none: a topology's placeholder cell, and the cell of a setup that needs
// none (frame 1 alone). A new array each call, since a Structure's lattice may be written to.
export function unitLattice(): [Vec3, Vec3, Vec3] {
  return [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
}

// One frame as chemfiles gives it: Cartesian positions (Å) and the cell's rows.
export interface StepFrame {
  // Valid until the reader's next frame() call (it is a view into the reader's memory).
  readonly positions: Float64Array;
  readonly lattice: [Vec3, Vec3, Vec3];
}

// One open file. `droppedTail` is true when the file's header names more frames than it holds (a cut last frame).
export interface StepReader {
  readonly size: number;
  readonly droppedTail: boolean;
  // Frame `index` (from 0).
  frame(index: number): StepFrame;
  close(): void;
}

// The binary side of a read in one place (a parse worker, or the motion worker): the reader is opened on first use, once.
// close ends the reader only if it opened: a file cut inside frame 1 fails the open, and nothing is left to close then.
export class StepsRuntime {
  readonly setup: BinarySetup;
  private readonly openReader: (setup: BinarySetup) => Promise<StepReader>;
  private pending: Promise<StepReader> | null = null;
  private opened: StepReader | null = null;
  private closed = false;

  constructor(setup: BinarySetup, openReader: (setup: BinarySetup) => Promise<StepReader>) {
    this.setup = setup;
    this.openReader = openReader;
  }

  open(): Promise<StepReader> {
    this.pending ??= this.openReader(this.setup).then((reader) => {
      // A close that came while the file was opening ends the reader as it arrives.
      if (this.closed) reader.close();
      else this.opened = reader;
      return reader;
    });
    return this.pending;
  }

  close(): void {
    this.closed = true;
    this.opened?.close();
    this.opened = null;
  }
}

// The frames numbered [from, to) of the file, as RawFrames (numbers from 1). Each frame gets its own copy of the identity,
// because a parse worker transfers its arrays with the reply.
export function stepsOfBatch(reader: StepReader, batch: StepsBatch, setup: BinarySetup): RawFrame[] {
  const out: RawFrame[] = [];
  for (let number = batch.steps.from; number < batch.steps.to; number++) {
    out.push(rawFrameOf(reader.frame(number - 1), number, setup));
  }
  return out;
}

// One frame as a RawFrame: its positions in fractional coordinates (not wrapped), its cell, and the setup's identity.
export function rawFrameOf(frame: StepFrame, number: number, setup: BinarySetup): RawFrame {
  const own = hasVolume(frame.lattice.flat());
  return {
    number,
    timestep: null,
    lattice: own ? frame.lattice : setup.box.lattice,
    pbc: setup.pbc,
    scaled: own ? fractionalOf(frame.positions, frame.lattice) : fractionalIn(setup.box, frame.positions),
    ids: null,
    identity: {
      numbers: setup.identity.numbers?.slice() ?? null,
      types: setup.identity.types?.slice() ?? null,
      labels: setup.identity.labels,
    },
  };
}

// The identity of a structure's atoms, as the parse compares frames (BatchIdentity): atomic numbers and style keys.
export function identityOf(structure: Structure): BatchIdentity {
  return {
    numbers: Int32Array.from(structure.atoms, (atom) => atomicNumber(atom.element)),
    types: null,
    labels: structure.atoms.map((atom) => atom.styleKey),
  };
}
