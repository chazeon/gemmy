// Drawing coordinates are unsigned 16-bit fractions of the per-axis range in each frame.
// The normalized whole-cell image flags are stored separately as sparse changes by atom.
import { type Frame } from "@/core/model/frames";
import { ImageEvents, ImageEventsBuilder, type ImageTable } from "./image-events";

export const WINDOW_RADIUS = 64;
export const DRAWING_BUDGET = 256 * 1024 * 1024;
export const NATIVE_CACHE_BYTES = 32 * 1024 * 1024;
const LEVELS = 65535;

// Native frames retain float64 fractions and a 12-value lattice.
export const nativeFrameBytes = (width: number) => Float64Array.BYTES_PER_ELEMENT * (width + 12);

export interface DrawingPacket {
  first: number;
  last: number;
  positions: Uint16Array;
  // Six values per frame: three lower bounds, then the step per axis.
  ranges: Float64Array;
  lattices: Float64Array;
  origins: Float64Array;
  timesteps: Float64Array;
  // Bits 0, 1, and 2 indicate the file's periodic axes on each frame.
  periodic: Uint8Array;
  images: ImageTable;
}

export type DrawingFractions = Pick<DrawingPacket, "positions" | "ranges">;

// The carry between batches changes whole-cell flags. Wrapped fractions are already final.
export function drawingFractions(frames: readonly Frame[]): DrawingFractions {
  const positions = new Uint16Array(frames.length * frames[0].positions.fractions.length);
  const ranges = new Float64Array(6 * frames.length);
  for (let row = 0; row < frames.length; row++) {
    packFractions({ input: frames[row].positions.fractions, positions, ranges, row });
  }
  return { positions, ranges };
}

export function packFrames(
  frames: readonly Frame[],
  { drawing = drawingFractions(frames), images }: { drawing?: DrawingFractions; images?: ImageTable } = {},
): DrawingPacket {
  const first = frames[0];
  const count = frames.length;
  const lattices = new Float64Array(9 * count);
  const origins = new Float64Array(3 * count);
  const timesteps = new Float64Array(count);
  const periodic = new Uint8Array(count);
  const imageBuilder = images === undefined ? new ImageEventsBuilder(first.positions.fractions.length / 3) : undefined;
  frames.forEach((frame, row) => {
    lattices.set(frame.cell.lattice, 9 * row);
    origins.set(frame.cell.origin, 3 * row);
    timesteps[row] = frame.timestep ?? NaN;
    periodic[row] = Number(frame.rawPbc[0]) | (Number(frame.rawPbc[1]) << 1) | (Number(frame.rawPbc[2]) << 2);
    imageBuilder?.record(frame.index, frame.positions.imageFlags);
  });
  return {
    first: first.index,
    last: first.index + count,
    ...drawing,
    lattices,
    origins,
    timesteps,
    periodic,
    images: images ?? imageBuilder!.finish().table,
  };
}

interface FractionPacking {
  input: Float32Array;
  positions: Uint16Array;
  ranges: Float64Array;
  row: number;
}

function packFractions({ input, positions, ranges, row }: FractionPacking): void {
  for (let axis = 0; axis < 3; axis++) {
    let low = Infinity;
    let high = -Infinity;
    for (let i = axis; i < input.length; i += 3) {
      const value = input[i];
      if (value < low) low = value;
      if (value > high) high = value;
    }
    const step = (high - low) / LEVELS;
    ranges[6 * row + axis] = low;
    ranges[6 * row + axis + 3] = step;
    if (step === 0) continue;
    const scale = LEVELS / (high - low);
    for (let i = axis; i < input.length; i += 3) {
      positions[row * input.length + i] = Math.round((input[i] - low) * scale);
    }
  }
}

export class DrawingBatch {
  private readonly images: ImageEvents;
  readonly width: number;

  constructor(readonly packet: DrawingPacket) {
    const { offsets, frames, cells } = packet.images;
    this.images = new ImageEvents(offsets, frames, cells);
    this.width = packet.positions.length / (packet.last - packet.first);
  }

  decode(index: number, fractions: Float32Array, imageFlags: Int32Array): Frame {
    const { packet, width } = this;
    const row = index - packet.first;
    for (let axis = 0; axis < 3; axis++) {
      const low = packet.ranges[6 * row + axis];
      const step = packet.ranges[6 * row + axis + 3];
      for (let i = axis; i < width; i += 3) fractions[i] = low + step * packet.positions[row * width + i];
    }
    const timestep = packet.timesteps[row];
    const pbc = packet.periodic[row];
    return {
      index,
      rawPbc: [(pbc & 1) !== 0, (pbc & 2) !== 0, (pbc & 4) !== 0],
      timestep: Number.isNaN(timestep) ? null : timestep,
      cell: {
        lattice: packet.lattices.subarray(9 * row, 9 * row + 9),
        origin: packet.origins.subarray(3 * row, 3 * row + 3),
      },
      positions: { fractions, imageFlags: this.images.cellsAt(index, imageFlags) },
    };
  }
}

export function drawingViews({
  positions,
  lattices,
  origins,
  timesteps,
  ranges,
  periodic,
  images,
}: DrawingPacket): ArrayBufferView[] {
  return [positions, lattices, origins, timesteps, ranges, periodic, images.offsets, images.frames, images.cells];
}
