// The run's pairs as integer ids (phase-4 contract §5): a pair (i, j, S), canonical, takes the next id the first time a frame
// lists it, and every later frame finds the same id. The machines run on the ids, so no frame builds a string key. The table is
// open addressing over typed arrays; the key fields of each id are kept in arrays beside it.

import { grown } from "./grow";

const EMPTY = -1;
const MIN_SLOTS = 64;

export class PairTable {
  size = 0;
  i = new Int32Array(MIN_SLOTS);
  j = new Int32Array(MIN_SLOTS);
  // Three shift numbers per id.
  shift = new Int32Array(3 * MIN_SLOTS);
  private slots = new Int32Array(2 * MIN_SLOTS).fill(EMPTY);

  // The id of pair p of a frame's list, new when this call made it (the id is then size - 1).
  intern(list: { i: Int32Array; j: Int32Array; shift: Int32Array }, p: number): number {
    const i = list.i[p];
    const j = list.j[p];
    const s0 = list.shift[3 * p];
    const s1 = list.shift[3 * p + 1];
    const s2 = list.shift[3 * p + 2];
    const mask = this.slots.length - 1;
    let at = hashOf(list, p) & mask;
    for (;;) {
      const id = this.slots[at];
      if (id === EMPTY) break;
      if (this.i[id] === i && this.j[id] === j) {
        const base = 3 * id;
        if (this.shift[base] === s0 && this.shift[base + 1] === s1 && this.shift[base + 2] === s2) return id;
      }
      at = (at + 1) & mask;
    }
    const id = this.size++;
    if (id >= this.i.length) {
      this.i = grown(this.i, id + 1);
      this.j = grown(this.j, id + 1);
      this.shift = grown(this.shift, 3 * (id + 1));
    }
    this.i[id] = i;
    this.j[id] = j;
    this.shift[3 * id] = s0;
    this.shift[3 * id + 1] = s1;
    this.shift[3 * id + 2] = s2;
    this.slots[at] = id;
    if (2 * this.size > this.slots.length) this.rehash();
    return id;
  }

  private rehash(): void {
    this.slots = new Int32Array(2 * this.slots.length).fill(EMPTY);
    const mask = this.slots.length - 1;
    for (let id = 0; id < this.size; id++) {
      let at = hashOf(this, id) & mask;
      while (this.slots[at] !== EMPTY) at = (at + 1) & mask;
      this.slots[at] = id;
    }
  }
}

function hashOf(list: { i: Int32Array; j: Int32Array; shift: Int32Array }, p: number): number {
  let h = Math.imul(list.i[p], 0x9e3779b1) ^ Math.imul(list.j[p], 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul(list.shift[3 * p] + 0x1000, 0x297a2d39);
  h = Math.imul(h ^ (h >>> 13), 0x165667b1) ^ Math.imul(list.shift[3 * p + 1] + 0x1000, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 16), 0x9e3779b1) ^ Math.imul(list.shift[3 * p + 2] + 0x1000, 0x85ebca6b);
  return h ^ (h >>> 15);
}
