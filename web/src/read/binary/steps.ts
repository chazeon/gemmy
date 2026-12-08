// The open file of a binary trajectory. A StepReader is one open file: its frame count, and frame k's Cartesian positions
// and cell as chemfiles gives them (read/binary/chemfiles.ts). A StepsRuntime is the binary side of one read in one worker: its
// setup, and the reader opened once for the setup. The frames' atoms are the decoder's (read/structure/decode/chemfiles.ts).
import { type Vec3 } from "@/core/model/ids";

// A frame of a binary trajectory: its number in the file (from 1) and its share of the file's bytes, which the batch cutter
// weighs a batch by. A binary frame is not a byte range: the reader finds it by its number.
export interface StepRef {
  readonly number: number;
  readonly bytes: number;
}

// What a binary read is given. It is posted to the parse workers, so it holds only cloneable values.
export interface BinarySetup {
  readonly file: Blob;
  // The file's name, for the messages.
  readonly name: string;
  // The format name chemfiles reads the file with (DCD, XTC or TRR).
  readonly chemfiles: string;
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
  // The frame's simulation step, when chemfiles gives one (the decoder adapter reads it; the path here does not).
  readonly timestep?: number | null;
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
