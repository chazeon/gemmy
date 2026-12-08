import { type Bool3, type FrameIndex, type Vec3 } from "./ids";

// The cell of a frame: lattice rows and origin, in Å. A made-up box is a cell the file did not give (R27).
export interface Cell {
  readonly lattice: Float64Array; // 9: rows a, b, c in Å (on an open axis, the file's or the made-up box's)
  readonly origin: Float64Array; // 3, Å
}
export type CellKind = "file" | "made-up";

// Positions are fractions of `cell.lattice` measured from `cell.origin` on every axis.
export interface FramePositions {
  readonly fractions: Float32Array; // 3 per atom: in [0, 1) on periodic axes; unwrapped (any value) on open axes
  readonly imageFlags: Int32Array; // 3 per atom: whole cells on periodic axes; 0 on open axes
}

export interface Frame {
  readonly index: FrameIndex;
  readonly cell: Cell;
  readonly rawPbc: Bool3; // as the file says
  readonly timestep: number | null;
  readonly positions: FramePositions;
}

// One frame as the consumers read it (the bake, the store and the motion code): a cell and every atom's unwrapped fractional
// coordinates in Float64, in the canonical atom order (3 numbers per atom). The read makes them from the normalizer's frames at
// the store boundary (`trajectoryFrame`); the projection is the consumers' input until they read the model's frames themselves.
export interface TrajectoryFrame {
  lattice: [Vec3, Vec3, Vec3];
  fractional: Float64Array;
  // The dump's ITEM: TIMESTEP value, or null for a frame that has none (R18).
  timestep: number | null;
}

// A normalized frame as the consumers read it: the cell's rows, and each atom's fraction plus its image flag. Every atom of
// the file is in it, far ones too.
export function trajectoryFrame(frame: Frame): TrajectoryFrame {
  const { lattice } = frame.cell;
  const { fractions, imageFlags } = frame.positions;
  const fractional = new Float64Array(fractions.length);
  for (let k = 0; k < fractional.length; k++) fractional[k] = fractions[k] + imageFlags[k];
  return {
    lattice: [
      [lattice[0], lattice[1], lattice[2]],
      [lattice[3], lattice[4], lattice[5]],
      [lattice[6], lattice[7], lattice[8]],
    ],
    fractional,
    timestep: frame.timestep,
  };
}

// A batch normalized apart from the read (the parse pool's work) and carried on by the read. A parse
// normalizes its batch from the batch's own first frame, taken as read; the read's unwrap of the same batch differs by whole
// cells per atom, the same for every frame of it: an unwrap step is a minimum image, molecule by molecule, so adding whole
// cells to the frame before a step adds the same to the step's result, as long as the cell is the same. So the read unwraps
// the first frame of a batch against the frame before it (one frame in a batch), finds the cells it is ahead by, and adds them
// to the others, instead of unwrapping every frame in series. `frames` are the batch's frames as the consumers read them, `last`
// the batch's last frame whole (the state the next batch carries on from), and `exact` says the frames are anchors (R17), which
// no earlier frame moves. Otherwise `moved` is the first frame as it came to the unwrap, which the read unwraps against the
// frame before the batch to find the cells.
export interface NativeBatch {
  frames: Frame[];
  last: Frame;
  exact: boolean;
  moved: Float64Array | null;
}

// The transfer copy of a native frame whose byte ranges or positions must remain available to the producer.
export function copyFrame(frame: Frame): Frame {
  const { cell, positions } = frame;
  return {
    ...frame,
    cell: { lattice: cell.lattice.slice(), origin: cell.origin.slice() },
    positions: { fractions: positions.fractions.slice(), imageFlags: positions.imageFlags.slice() },
  };
}
