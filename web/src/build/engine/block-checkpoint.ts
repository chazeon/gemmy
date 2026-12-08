// One exact block owns its held decisions. After the far-clear header comes an anchor row
// followed by nonempty transitions. Each row has a frame index and counts for placements,
// bonds, clusters and hulls, then the four batches of decisions in that order.
// The common words are signed 32-bit integers. Large values widen the packet to float64.
import { type Vec3 } from "@/core/model/ids";
import { type ImageIds } from "./interval-ids";
import { type HoldChange, type StageChanges } from "./interval-mirror";
import { grown } from "./machines/grow";
import { hullOccurrence } from "./run-epochs";
import { StageSnapshot } from "./stream-snapshot";

const CHECKPOINT_WORDS = 2 * 1024 * 1024; // At most 8 MiB packed, or 16 MiB for large shifts.
const HEADER_WORDS = 1;
const ROW_WORDS = { counts: 5, widePlacement: 5, edge: 8, hull: 3, ligand: 4, face: 3 };
const STATE_BITS = 2;
const STATE_MASK = (1 << STATE_BITS) - 1;
const SHIFT_BITS = 4;
const SHIFT_BIAS = 1 << (SHIFT_BITS - 1);
const SHIFT_MASK = (1 << SHIFT_BITS) - 1;
const ATOM_LIMIT = 1 << (31 - 3 * SHIFT_BITS - STATE_BITS);

export type CheckpointData = Int32Array | Float64Array;
type Packet = { data: CheckpointData; used: number; overflowed?: true };
export class BlockCheckpoint {
  private readonly sites: number[] = [];
  private readonly blocks = new Map<number, Packet>();
  private packed?: Packet;
  constructor(private readonly stream: { images: ImageIds; farClear: () => boolean }) {}
  take(from: number): CheckpointData | undefined {
    const packed = this.blocks.get(from)!;
    this.blocks.delete(from);
    if (this.packed === packed) this.packed = undefined;
    // Header bit: no raw input to this checkpoint, including the file head, has a far atom.
    packed.data[0] = Number(this.stream.farClear());
    if (!packed.overflowed) return packed.data.slice(0, packed.used);
  }

  add(frame: number, changes: StageChanges, anchor: boolean): void {
    if (anchor) {
      this.packed = { data: new Int32Array(64), used: HEADER_WORDS };
      this.blocks.set(frame, this.packed);
    }
    const packed = this.packed;
    const { placed, bonds, clusters, occurrences } = changes;
    const entries = placed.length + bonds.length + clusters.length + occurrences.length;
    if (packed === undefined || packed.overflowed || (!anchor && entries === 0)) return;
    let limit =
      packed.used +
      ROW_WORDS.counts +
      ROW_WORDS.widePlacement * placed.length +
      ROW_WORDS.edge * (bonds.length + clusters.length) +
      ROW_WORDS.hull * occurrences.length;
    for (const { occurrence } of occurrences)
      if (occurrence !== null)
        limit += 1 + ROW_WORDS.ligand * occurrence.ligands.length + ROW_WORDS.face * occurrence.faces.length;
    if (limit > CHECKPOINT_WORDS) {
      packed.overflowed = true;
      return;
    }
    if (limit > packed.data.length) packed.data = grown(packed.data, 2 ** Math.ceil(Math.log2(limit)));
    const push = (row: number[]) => {
      for (const word of row) {
        if ((word | 0) !== word && packed.data instanceof Int32Array) packed.data = new Float64Array(packed.data);
        packed.data[packed.used++] = word;
      }
    };
    // Each frame starts with its index and a count for each of the four record kinds.
    push([frame, placed.length, bonds.length, clusters.length, occurrences.length]);
    const { images } = this.stream;
    for (const { site, copy } of placed) {
      const flag = copy === null ? 0 : Number(copy) + 1;
      this.sites[site] ??= siteCode(images.at(site));
      const code = this.sites[site];
      // A nonnegative word carries the site code and two low bits of state. Negative state introduces a wide site.
      if (code >= 0) packed.data[packed.used++] = (code << STATE_BITS) | flag;
      else {
        const { atom, n } = images.at(site);
        push([-flag - 1, atom, n[0], n[1], n[2]]);
      }
    }
    // Edge rows are [machine, atom i, atom j, shift x/y/z, rule, on flag].
    for (const family of [bonds, clusters])
      for (const { machine, i, j, S, rule, on } of family) push([machine, i, j, S[0], S[1], S[2], rule, Number(on)]);
    for (const { center, rule, occurrence } of occurrences) {
      // A zero ligand count removes the hull. Present hulls carry atom/shift tuples and triangle indices.
      push([center, rule, occurrence?.ligands.length ?? 0]);
      if (occurrence === null) continue;
      for (const { atom, shift } of occurrence.ligands) push([atom, shift[0], shift[1], shift[2]]);
      packed.data[packed.used++] = occurrence.faces.length;
      for (const face of occurrence.faces) push(face);
    }
  }
}

// The atom occupies the high bits above three four-bit shifts biased by eight.
function siteCode({ atom, n: [x, y, z] }: ReturnType<ImageIds["at"]>): number {
  return atom < ATOM_LIMIT && compactShift(x) && compactShift(y) && compactShift(z)
    ? (atom << (3 * SHIFT_BITS)) |
        ((x + SHIFT_BIAS) << (2 * SHIFT_BITS)) |
        ((y + SHIFT_BIAS) << SHIFT_BITS) |
        (z + SHIFT_BIAS)
    : -1;
}
const compactShift = (shift: number) => -SHIFT_BIAS <= shift && shift < SHIFT_BIAS;

function unpackSite(code: number, images: ImageIds): number {
  const shift = (axis: number) => ((code >> (axis * SHIFT_BITS)) & SHIFT_MASK) - SHIFT_BIAS;
  return images.intern(code >> (3 * SHIFT_BITS), [shift(2), shift(1), shift(0)]);
}

type HeldFrame = { frame: number; ruleCount: number; images: ImageIds; keepHulls?: readonly boolean[] };
export function heldAt(data: CheckpointData, { frame, ruleCount, images, keepHulls }: HeldFrame): StageChanges {
  const state = new StageSnapshot(ruleCount);
  let at = HEADER_WORDS;
  const read = () => data[at++];
  const vec = (): Vec3 => [read(), read(), read()];
  const edge = (): HoldChange => ({ machine: read(), i: read(), j: read(), S: vec(), rule: read(), on: read() === 1 });
  while (at < data.length && read() <= frame) {
    const [points, pairCount, clusterCount, hulls] = [read(), read(), read(), read()];
    const placed = Array.from({ length: points }, () => {
      const word = read();
      const flag = word < 0 ? -word - 1 : word & STATE_MASK;
      const site = word < 0 ? images.intern(read(), vec()) : unpackSite(word >> STATE_BITS, images);
      return { site, copy: flag === 0 ? null : flag === 2 };
    });
    const bonds = Array.from({ length: pairCount }, edge);
    const clusters = Array.from({ length: clusterCount }, edge);
    const occurrences = Array.from({ length: hulls }, () => {
      const center = read();
      const rule = read();
      const length = read();
      if (length === 0 || (keepHulls !== undefined && !keepHulls[rule])) {
        if (length !== 0) at += ROW_WORDS.ligand * length + 1 + ROW_WORDS.face * data[at + ROW_WORDS.ligand * length];
        return { center, rule, occurrence: null };
      }
      const ligands = Array.from({ length }, () => ({ atom: read(), shift: vec() }));
      const faces = Array.from({ length: read() }, vec);
      return { center, rule, occurrence: hullOccurrence(ligands, { run: { start: 0, end: 1 }, faces }, false) };
    });
    state.take({ far: [], placed, bonds, clusters, occurrences });
  }
  return state.current();
}
