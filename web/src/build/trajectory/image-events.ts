// The image events of a trajectory run: for each atom, the frames where its whole-cell counts change, and the counts they change
// to. An atom's counts at a frame are those of its last event at or before the frame (zero before its first). An atom crosses
// a cell face a few times in a run, so the events are few: each one is 16 bytes (a frame and three counts). They are kept as
// one compressed-row table, per atom in frame order, so a frame's counts are a binary search per atom.
import { type FrameIndex } from "@/core/model/ids";

export interface ImageTable {
  offsets: Uint32Array;
  frames: Int32Array;
  cells: Int32Array;
}

export class ImageEvents {
  // Atom a's events are the rows offsets[a] to offsets[a + 1] (frames), and their counts are cells[3 r .. 3 r + 3) for row r.
  private readonly offsets: Uint32Array;
  private readonly frames: Int32Array;
  private readonly cells: Int32Array;

  constructor(offsets: Uint32Array, frames: Int32Array, cells: Int32Array) {
    this.offsets = offsets;
    this.frames = frames;
    this.cells = cells;
  }

  get table(): ImageTable {
    return { offsets: this.offsets, frames: this.frames, cells: this.cells };
  }

  slice(first: FrameIndex, last: FrameIndex): ImageTable {
    return sliceEvents(this.atomCount, first, {
      last,
      rows: (atom) => {
        const start = this.offsets[atom];
        return {
          frames: this.frames.subarray(start, this.offsets[atom + 1]),
          cell: (row, axis) => this.cells[3 * (start + row) + axis],
          stride: 1,
        };
      },
    });
  }

  get atomCount(): number {
    return this.offsets.length - 1;
  }

  // Fills `out` (3 per atom) with every atom's whole-cell counts at frame `frame`, and returns it.
  cellsAt(frame: FrameIndex, out: Int32Array): Int32Array {
    for (let atom = 0; atom < this.atomCount; atom++) {
      const start = this.offsets[atom];
      // The first event after the frame; the one before it, if any, holds.
      let low = start;
      let high = this.offsets[atom + 1];
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (this.frames[middle] <= frame) low = middle + 1;
        else high = middle;
      }
      for (let k = 0; k < 3; k++) out[3 * atom + k] = low === start ? 0 : this.cells[3 * (low - 1) + k];
    }
    return out;
  }
}

// Each event is four signed 32-bit numbers: frame index followed by three whole-cell flags.
const EVENT_WIDTH = 4;
const EMPTY_HISTORY = new Int32Array();

// Collects image changes as frames arrive. Only atoms that change image acquire a history.
export class ImageEventsBuilder {
  private readonly last: Int32Array;
  private readonly histories: Int32Array[];
  private readonly used: Uint32Array;

  constructor(atomCount: number) {
    this.last = new Int32Array(3 * atomCount);
    this.histories = Array(atomCount).fill(EMPTY_HISTORY);
    this.used = new Uint32Array(atomCount);
  }

  record(frame: FrameIndex, cells: Int32Array): void {
    for (let atom = 0; atom < this.histories.length; atom++) {
      const at = 3 * atom;
      const x = cells[at];
      const y = cells[at + 1];
      const z = cells[at + 2];
      if (x === this.last[at] && y === this.last[at + 1] && z === this.last[at + 2]) continue;
      this.last[at] = x;
      this.last[at + 1] = y;
      this.last[at + 2] = z;
      const row = this.used[atom]++;
      const index = EVENT_WIDTH * row;
      let history = this.histories[atom];
      if (index === history.length) {
        const grown = new Int32Array(Math.max(EVENT_WIDTH, 2 * history.length));
        grown.set(history);
        this.histories[atom] = history = grown;
      }
      history[index] = frame;
      history[index + 1] = x;
      history[index + 2] = y;
      history[index + 3] = z;
    }
  }

  // The seek index can answer immediately, while later frames are still being read.
  cellsAt(frame: FrameIndex, out: Int32Array): Int32Array {
    for (let atom = 0; atom < this.histories.length; atom++) {
      const history = this.histories[atom];
      let low = 0;
      let high = this.used[atom];
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (history[EVENT_WIDTH * middle] <= frame) low = middle + 1;
        else high = middle;
      }
      const index = EVENT_WIDTH * (low - 1) + 1;
      for (let axis = 0; axis < 3; axis++) out[3 * atom + axis] = low === 0 ? 0 : history[index + axis];
    }
    return out;
  }

  slice(first: FrameIndex, last: FrameIndex): ImageTable {
    return sliceEvents(this.histories.length, first, {
      last,
      rows: (atom) => {
        const history = this.histories[atom];
        return {
          frames: history.subarray(0, EVENT_WIDTH * this.used[atom]),
          cell: (row, axis) => history[EVENT_WIDTH * row + 1 + axis],
          stride: EVENT_WIDTH,
        };
      },
    });
  }

  // Pack a transferable packet's events into one table.
  finish(): ImageEvents {
    const offsets = new Uint32Array(this.histories.length + 1);
    for (let atom = 0; atom < this.histories.length; atom++) offsets[atom + 1] = offsets[atom] + this.used[atom];
    const frames = new Int32Array(offsets[this.histories.length]);
    const cells = new Int32Array(3 * frames.length);
    for (let atom = 0; atom < this.histories.length; atom++) {
      const history = this.histories[atom];
      const base = offsets[atom];
      for (let row = 0; row < this.used[atom]; row++) {
        const index = row * EVENT_WIDTH;
        frames[base + row] = history[index];
        for (let axis = 0; axis < 3; axis++) cells[3 * (base + row) + axis] = history[index + axis + 1];
      }
    }
    return new ImageEvents(offsets, frames, cells);
  }
}

interface EventRows {
  frames: Int32Array;
  cell(row: number, axis: number): number;
  stride: number;
}

// Keep the latest state through the first frame and the changes inside the requested range.
function sliceEvents(
  atoms: number,
  first: FrameIndex,
  input: { last: FrameIndex; rows(atom: number): EventRows },
): ImageTable {
  const offsets = new Uint32Array(atoms + 1);
  const frames: number[] = [];
  const cells: number[] = [];
  for (let atom = 0; atom < atoms; atom++) {
    const { frames: source, cell, stride } = input.rows(atom);
    let low = 0;
    let high = source.length / stride;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (source[mid * stride] <= first) low = mid + 1;
      else high = mid;
    }
    for (let row = Math.max(0, low - 1); row < source.length / stride && source[row * stride] < input.last; row++) {
      frames.push(source[row * stride]);
      cells.push(cell(row, 0), cell(row, 1), cell(row, 2));
    }
    offsets[atom + 1] = frames.length;
  }
  return { offsets, frames: Int32Array.from(frames), cells: Int32Array.from(cells) };
}
