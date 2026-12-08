// Dissociation in a stream (phase-4 contract §3 "Dissociation", R50): the fragments of each molecule on each frame, from the bond
// machines' final starts and ends, and the partition debounce (run-fragments.ts is the whole-run form). The raw partition of a frame
// changes only where a bond edge inside one molecule starts or ends or an atom of it turns far, so only the molecules those name
// are split again. A raw partition decides once its run reaches m or touches a file boundary. Undecided frames hold the last
// decision within W, then use the raw partition.
// An atom's fragment is named by its lowest atom, as in the whole-run form.

import { type FrameBuffer } from "./stream-frames";
import { type StreamMachines } from "./stream-machines";
import { type PlacementContext } from "./types";

// A partition: each atom's fragment id, one list for all atoms. Two runs that give the same ids share one version.
export interface PartitionVersion {
  atoms: Int32Array;
}

interface RawRun {
  start: number;
  atoms: Int32Array;
}

// Whether the version `b` differs from `a` on any member of the group.
export function groupChanged(a: PartitionVersion, b: PartitionVersion, members: Int32Array): boolean {
  if (a === b) return false;
  for (const atom of members) if (a.atoms[atom] !== b.atoms[atom]) return true;
  return false;
}

export class PartitionStream {
  // The debounced partition is known for the frames before this one.
  through = 0;
  touched = 0;
  emitted = 0;
  // The debounced runs: the frame each starts on and its version, in order. Runs before the last that is needed are dropped.
  readonly runs: { start: number; version: PartitionVersion }[] = [];
  private readonly raw: RawRun[] = [];
  private decision: { frame: number; atoms: Int32Array } | null = null;
  private rawDone = 0;
  private readonly atoms: Int32Array;
  private readonly parent: Int32Array;
  private readonly splittable: Uint8Array;
  private readonly members: Int32Array[];
  private readonly edges = new Map<number, Map<number, [number, number]>>();
  private readonly fitting = new Map<number, boolean>();

  constructor(
    private readonly context: Pick<PlacementContext, "group" | "groups" | "offset">,
    private readonly tuning: { debounce: number; window: number; beginsFile?: boolean },
    // Whether the run keeps history: without it nobody splits, and every group keeps its lowest atom as its one id.
    active: boolean,
  ) {
    const { group, groups } = context;
    const lists: number[][] = Array.from({ length: groups.length }, () => []);
    for (let atom = 0; atom < group.length; atom++) lists[group[atom]].push(atom);
    this.members = lists.map((list) => Int32Array.from(list));
    this.splittable = Uint8Array.from(groups, (g, id) =>
      active && !g.infinite && !g.residueOnly && lists[id].length >= 2 ? 1 : 0,
    );
    this.parent = new Int32Array(group.length);
    this.atoms = Int32Array.from(group, (g, atom) => {
      if (!active) return groups[g].lowest;
      return groups[g].residueOnly || groups[g].infinite ? groups[g].lowest : atom;
    });
    if (!this.splittable.includes(1)) {
      this.runs.push({ start: 0, version: { atoms: this.atoms } });
      this.through = Number.POSITIVE_INFINITY;
    }
  }

  // Whether any group can split: a stream with none has one version for every frame and no lookahead.
  get unsplit(): boolean {
    return this.through === Number.POSITIVE_INFINITY;
  }

  // The version of frame k (k < through).
  versionAt(k: number): PartitionVersion {
    let at = this.runs.length - 1;
    while (this.runs[at].start > k) at -= 1;
    return this.runs[at].version;
  }

  // The runs a later frame can still ask about: those from the one that holds `k` on.
  release(k: number): void {
    let at = this.runs.length - 1;
    while (at > 0 && this.runs[at].start > k) at -= 1;
    if (at > 0) this.runs.splice(0, at);
  }

  // Splits again where the frames before `rawThrough` changed it, and decides the debounce as far as it can be.
  advance(rawThrough: number, inputs: { frames: FrameBuffer; machines: StreamMachines; finishing: boolean }): void {
    const { frames, machines, finishing } = inputs;
    if (this.unsplit) return;
    for (; this.rawDone < rawThrough; this.rawDone++) this.rawFrame(this.rawDone, frames, machines);
    this.decide(rawThrough, finishing);
  }

  private rawFrame(k: number, frames: FrameBuffer, machines: StreamMachines): void {
    const { group } = this.context;
    const touched = new Set<number>();
    for (const hold of machines.peek(k)?.bonds ?? []) {
      if (!this.fits(hold)) continue;
      const g = group[hold.i];
      const edges = this.edges.get(g) ?? new Map();
      this.edges.set(g, edges);
      if (hold.on) edges.set(hold.machine, [hold.i, hold.j]);
      else edges.delete(hold.machine);
      touched.add(g);
    }
    const frame = frames.at(k);
    for (const { atom } of frame.farChanges) if (this.splittable[group[atom]] === 1) touched.add(group[atom]);
    this.touched += touched.size;
    let changed = k === 0;
    for (const g of touched) if (this.resplit(g, frame.far)) changed = true;
    if (changed) this.raw.push({ start: k, atoms: this.atoms.slice() });
  }

  // Whether the bond machine's pair can join fragments: inside one group that can split, with the shift the offsets give.
  private fits(pair: { machine: number; i: number; j: number; S: readonly number[] }): boolean {
    const { machine, i, j, S } = pair;
    const known = this.fitting.get(machine);
    if (known !== undefined) return known;
    const { group, offset } = this.context;
    const fits =
      group[i] === group[j] &&
      this.splittable[group[i]] === 1 &&
      [0, 1, 2].every((axis) => offset[3 * j + axis] - offset[3 * i + axis] === S[axis]);
    this.fitting.set(machine, fits);
    return fits;
  }

  // The group's fragments from its live edges (neither end far); returns whether any id changed.
  private resplit(g: number, far: Uint8Array): boolean {
    const { parent } = this;
    const members = this.members[g];
    for (const atom of members) parent[atom] = atom;
    for (const [i, j] of this.edges.get(g)?.values() ?? []) {
      if (far[i] === 0 && far[j] === 0) union(parent, i, j);
    }
    let changed = false;
    for (const atom of members) {
      const id = find(parent, atom);
      if (this.atoms[atom] !== id) {
        this.atoms[atom] = id;
        changed = true;
      }
    }
    return changed;
  }

  private decide(rawThrough: number, finishing: boolean): void {
    let closed = 0;
    for (; closed < this.raw.length; closed++) {
      const run = this.raw[closed];
      const next = this.raw[closed + 1];
      const end = next?.start ?? rawThrough;
      const boundary = (run.start === 0 && this.tuning.beginsFile !== false) || (next === undefined && finishing);
      const decided = boundary || end - run.start >= this.tuning.debounce;
      if (!decided && next === undefined) break;
      if (end > this.through) this.accept(run, end, decided);
      if (next === undefined) break;
    }
    this.raw.splice(0, closed);
  }

  private accept(run: RawRun, end: number, decided: boolean): void {
    if (decided) {
      this.emit(this.through, run.atoms);
      this.decision = { frame: end - 1, atoms: run.atoms };
    } else {
      const cut = this.decision === null ? this.through : Math.min(end, this.decision.frame + this.tuning.window);
      if (this.through < cut) this.emit(this.through, this.decision!.atoms);
      if (cut < end) this.emit(Math.max(cut, this.through), run.atoms);
    }
    this.through = end;
  }

  private emit(start: number, atoms: Int32Array): void {
    const last = this.runs[this.runs.length - 1]?.version.atoms;
    if (last === atoms || last?.every((id, atom) => id === atoms[atom])) return;
    this.runs.push({ start, version: { atoms } });
    this.emitted += 1;
  }
}

function find(parent: Int32Array, atom: number): number {
  let x = atom;
  while (parent[x] !== x) {
    parent[x] = parent[parent[x]];
    x = parent[x];
  }
  return x;
}

// Union by lowest index: a set's root is its lowest atom.
function union(parent: Int32Array, a: number, b: number): void {
  const ra = find(parent, a);
  const rb = find(parent, b);
  if (ra < rb) parent[rb] = ra;
  else if (rb < ra) parent[ra] = rb;
}
