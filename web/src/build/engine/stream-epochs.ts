// Turns finalized ligand links into hull occurrences. Locked hulls read phased block anchors.
import { type PolyhedronRule } from "@/build/config/config";
import { sameFaces, type Triangle } from "@/build/rules/canonical-faces";
import { MIN_POLYGON_CORNERS } from "@/build/rules/hull";
import { DirtyIds } from "./dirty-ids";
import { blockStart, hullBlockPhase } from "./frame-block";
import { certifiedMotion, type HullMotion, withinMotion } from "./hull-motion";
import { type OccurrenceChange } from "./interval-mirror";
import { compareLigands, frameHull, hullOccurrence, type Ligand, ligandPointsOf, type Occurrence } from "./run-epochs";
import { type RunMeasurement } from "./run-measurement";
import { type FrameBuffer, type StreamFrame } from "./stream-frames";
import { type LinkHold, type StreamMachines } from "./stream-machines";

interface Slot {
  center: number;
  rule: number;
  links: Map<number, Ligand>;
  ligands: Ligand[];
  occurrence: Occurrence | null;
  motion: HullMotion | null;
  frameFaces: Triangle[] | null;
  phase: number;
  anchorBlock: number;
  locked: boolean;
}

export class EpochStream {
  readonly changes = new Map<number, OccurrenceChange[]>();
  done = 0;
  evaluated = 0;
  certified = 0;
  private readonly slots: Slot[] = [];
  private readonly slotsOfAtom: Set<number>[] = [];
  private readonly ligandsByMachine: Ligand[] = [];
  private readonly dirty = new DirtyIds();
  private readonly adaptive = new Set<number>();
  private readonly waiting = new Map<number, number>();
  private readonly anchors = new Map<number, Set<number>>();
  private readonly readNow = new DirtyIds();
  through = 0;

  constructor(
    private readonly rules: readonly PolyhedronRule[],
    private readonly policy: {
      perFrame: boolean;
      stableKeys?: boolean;
      standalone?: boolean;
      window: number;
      origin: number;
      firstHull: number;
      measurement?: RunMeasurement;
    },
  ) {}

  get touched(): number {
    return this.dirty.touched + this.readNow.touched;
  }

  advance(through: number, frames: FrameBuffer, history: { machines: StreamMachines; finishing: boolean }): void {
    for (; this.done < through; this.done++) this.frame(this.done, frames.at(this.done), history.machines);
    if (history.finishing) {
      for (const id of this.waiting.keys()) this.decide(id, null);
    }
    this.through = this.done;
    for (const first of this.waiting.values()) this.through = Math.min(this.through, first);
  }

  private frame(k: number, frame: StreamFrame, machines: StreamMachines): void {
    for (const hold of machines.peek(k)?.links ?? []) {
      const id = this.slotOf(hold);
      const { links } = this.slots[id];
      if (hold.on) links.set(hold.machine, this.ligandsByMachine[hold.machine]);
      else links.delete(hold.machine);
      this.dirty.add(id);
    }
    // The links carry the earlier history. Phased anchors only read the last window.
    if (k < this.policy.firstHull) return;
    for (const { atom } of frame.farChanges) {
      for (const id of this.slotsOfAtom[atom] ?? []) this.dirty.add(id);
    }
    this.dirty.drain((id) => this.updateLigands(id, k, frame));
    if (this.policy.standalone) return;
    for (const id of this.adaptive) this.readNow.add(id);
    for (const id of this.waiting.keys()) this.readNow.add(id);
    for (const id of this.anchors.get((k + this.policy.origin) % this.policy.window) ?? []) this.readNow.add(id);
    this.readNow.drain((id) => this.read(id, k, frame));
  }

  private updateLigands(id: number, k: number, frame: StreamFrame): void {
    const slot = this.slots[id];
    const ligands =
      frame.far[slot.center] === 1
        ? []
        : [...slot.links.values()].filter((link) => frame.far[link.atom] === 0).sort(compareLigands);
    if (sameLigands(ligands, slot.ligands)) return;
    if (this.waiting.has(id)) this.decide(id, null);
    this.policy.measurement?.epoch(k, slot.center, slot.rule, ligands);
    slot.ligands = ligands;
    slot.motion = null;
    slot.anchorBlock = -Infinity;
    if (!this.track(id)) this.changeAt(slot, k, null);
    else if (this.policy.standalone) this.read(id, k, frame);
    else this.readNow.add(id);
  }

  private slotOf({ center, rule, machine, ligand: atom, shift }: LinkHold): number {
    const id = center * this.rules.length + rule;
    if (this.ligandsByMachine[machine] !== undefined) return id;
    this.slots[id] ??= {
      center,
      rule,
      links: new Map(),
      ligands: [],
      occurrence: null,
      motion: null,
      frameFaces: null,
      phase: hullBlockPhase(center, rule, this.policy.window),
      anchorBlock: -Infinity,
      locked: !this.policy.perFrame && this.rules[rule].topology_mode === "topology_locked",
    };
    this.ligandsByMachine[machine] = { atom, shift, machine };
    if (this.policy.standalone) return id;
    this.slotsOfAtom[center] ??= new Set();
    this.slotsOfAtom[center].add(id);
    this.slotsOfAtom[atom] ??= new Set();
    this.slotsOfAtom[atom].add(id);
    return id;
  }

  private track(id: number): boolean {
    const slot = this.slots[id];
    const { min_coordination, max_coordination } = this.rules[slot.rule];
    const count = slot.ligands.length;
    const eligible =
      count >= Math.max(MIN_POLYGON_CORNERS, min_coordination) &&
      (max_coordination === null || count <= max_coordination);
    if (this.policy.standalone) return eligible;
    if (!slot.locked) {
      if (eligible) this.adaptive.add(id);
      else this.adaptive.delete(id);
    } else if (this.policy.window !== Infinity) {
      let atPhase = this.anchors.get(slot.phase);
      if (atPhase === undefined && eligible) {
        atPhase = new Set();
        this.anchors.set(slot.phase, atPhase);
      }
      if (eligible) atPhase!.add(id);
      else atPhase?.delete(id);
    }
    return eligible;
  }

  private read(id: number, k: number, frame: StreamFrame): void {
    const slot = this.slots[id];
    if (!slot.locked) {
      this.changeAt(slot, k, this.facesAt(slot, frame));
      return;
    }
    const { origin, window } = this.policy;
    const block = blockStart(k + origin, window, slot.phase);
    if (block !== slot.anchorBlock) {
      slot.anchorBlock = block;
      this.waiting.set(id, k);
    }
    const faces = this.facesAt(slot, frame);
    if (faces !== null || k + origin + 1 === block + window) this.decide(id, faces);
  }

  // Every frame of this epoch in the block reads the first non-line frame of its own block.
  private decide(id: number, faces: Triangle[] | null): void {
    const first = this.waiting.get(id)!;
    this.waiting.delete(id);
    this.changeAt(this.slots[id], first, faces);
  }

  private changeAt(slot: Slot, k: number, faces: Triangle[] | null): void {
    const { perFrame, stableKeys, measurement } = this.policy;
    const was = slot.occurrence;
    if (faces === null && was === null) return;
    if (
      !perFrame &&
      faces !== null &&
      was !== null &&
      sameLigands(slot.ligands, was.ligands) &&
      sameFaces(was.faces, faces)
    )
      return;
    const now =
      faces === null
        ? null
        : hullOccurrence(slot.ligands, { run: { start: k, end: k + 1 }, faces }, perFrame && !stableKeys);
    if (was !== null && now !== null && exactOccurrence(was, now)) return;
    slot.occurrence = now;
    if (now !== null) measurement?.hull();
    const change = { center: slot.center, rule: slot.rule, occurrence: now };
    const row = this.changes.get(k);
    if (row === undefined) this.changes.set(k, [change]);
    else row.push(change);
  }

  private facesAt(slot: Slot, frame: StreamFrame): Triangle[] | null {
    const points = ligandPointsOf(slot.ligands, slot.center, frame);
    if (withinMotion(points, slot.motion)) {
      this.certified += 1;
      return slot.frameFaces;
    }
    this.evaluated += 1;
    const { faces, kind } = frameHull(points);
    if (this.policy.standalone) return faces.length === 0 ? null : faces;
    // A locked slot builds a hull when its block or ligand set needs an anchor. Keep its
    // identical-position check and reserve motion certificates for adaptive slots.
    slot.motion =
      !slot.locked && !this.policy.perFrame && kind === "space"
        ? certifiedMotion(points, faces)
        : { points, radius: 0 };
    slot.frameFaces = faces.length === 0 ? null : faces;
    return slot.frameFaces;
  }
}

function sameLigands(a: readonly Ligand[], b: readonly Ligand[]): boolean {
  return a === b || (a.length === b.length && a.every((ligand, i) => compareLigands(ligand, b[i]) === 0));
}

function exactOccurrence(a: Occurrence, b: Occurrence): boolean {
  return (
    a.faces.length === b.faces.length &&
    sameLigands(a.ligands, b.ligands) &&
    a.faces.every(([x, y, z], i) => x === b.faces[i][0] && y === b.faces[i][1] && z === b.faces[i][2])
  );
}
