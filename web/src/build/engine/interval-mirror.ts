// The interval producer's mirror of the discrete inputs (phase-4 contract R47): what the stages say holds on the current frame,
// kept between frames and changed only by the stage changes of a frame. It holds the placed images (with their copy flag), the
// far mask, the held bond and cluster edges with the atoms' incident lists, and the hull occurrence of each (center atom, rule).
// `apply` returns what flipped, so the kinds mark only the records those flips can change.

import { type Vec3 } from "@/core/model/ids";
import { type ImageIds } from "./interval-ids";
import { grown } from "./machines/grow";
import { type Occurrence } from "./run-epochs";

export type SiteKey = number;

// An edge the machines hold or have held: the pair (i, j, S) joins atom i to the image of j at S cells from i, under one rule
// of its list. It is live on a frame when the machine holds it and neither atom is far (run-graph.ts).
export interface Edge extends HoldChange {
  live: boolean;
}

// One end of an edge seen from an atom: the other atom and the shift to it.
export interface Neighbor {
  edge: Edge;
  atom: number;
  shift: Vec3;
}

export interface PlacedChange {
  site: SiteKey;
  // The image's copy flag, or null when the image is gone.
  copy: boolean | null;
}

export interface HoldChange {
  machine: number;
  i: number;
  j: number;
  S: Vec3;
  rule: number;
  on: boolean;
}

export interface OccurrenceChange {
  center: number;
  rule: number;
  occurrence: Occurrence | null;
}

// What the stages change on a frame. Nothing here says what a record does: that is the kinds' work.
export interface StageChanges {
  placed: PlacedChange[];
  bonds: HoldChange[];
  clusters: HoldChange[];
  far: { atom: number; far: boolean }[];
  occurrences: OccurrenceChange[];
}

// What flipped in a frame's changes.
export interface Flips {
  placed: SiteKey[];
  bonds: Edge[];
  clusters: Edge[];
  far: number[];
  occurrences: { center: number; rule: number }[];
}

// The edges of one family (bonds or clusters) and the incident list of each atom.
class EdgeSet {
  readonly edges: Edge[] = [];
  private readonly incident: Edge[][] = [];
  // The live edges at each atom: what a neighbor query walks, so a dead edge costs nothing there.
  private readonly liveAt: Set<Edge>[] = [];
  // The neighbor list of an atom as last asked, kept until a live edge at the atom flips.
  private readonly listed: (Neighbor[] | undefined)[] = [];

  finish(): void {
    this.edges.length = 0;
    this.incident.length = 0;
    this.liveAt.length = 0;
    this.listed.length = 0;
  }

  // The edge of a hold change, made on first use.
  edgeOf(change: HoldChange): Edge {
    const { machine, i, j, S, rule } = change;
    let edge = this.edges[machine];
    if (edge === undefined) {
      edge = { machine, i, j, S, rule, on: false, live: false };
      this.edges[machine] = edge;
      this.incident[i] ??= [];
      this.incident[i].push(edge);
      if (j !== i) {
        this.incident[j] ??= [];
        this.incident[j].push(edge);
      }
    }
    return edge;
  }

  liveEdgesAt(atom: number): Iterable<Edge> {
    return this.liveAt[atom] ?? [];
  }

  incidentTo(atom: number): Iterable<Edge> {
    return this.incident[atom] ?? [];
  }

  // The edge is live or not now.
  setLive(edge: Edge, live: boolean): void {
    edge.live = live;
    this.setLiveAt(edge.i, edge);
    if (edge.i !== edge.j) this.setLiveAt(edge.j, edge);
  }

  private setLiveAt(atom: number, edge: Edge): void {
    this.listed[atom] = undefined;
    this.liveAt[atom] ??= new Set();
    const set = this.liveAt[atom];
    if (edge.live) set.add(edge);
    else set.delete(edge);
  }

  // The live edges at an atom as seen from it, each end once: an edge from i leads to (j, +S), from j to (i, -S) (a pair of
  // an atom with itself has both).
  neighborsOf(atom: number): Neighbor[] {
    const kept = this.listed[atom];
    if (kept !== undefined) return kept;
    const out: Neighbor[] = [];
    for (const edge of this.liveAt[atom] ?? []) {
      if (edge.i === atom) out.push({ edge, atom: edge.j, shift: edge.S });
      if (edge.j === atom) out.push({ edge, atom: edge.i, shift: [-edge.S[0], -edge.S[1], -edge.S[2]] });
    }
    this.listed[atom] = out;
    return out;
  }
}

export class InputMirror {
  readonly far: Uint8Array;
  private placed = new Uint8Array(64);
  readonly placedByAtom: Set<SiteKey>[] = [];
  readonly bonds = new EdgeSet();
  readonly clusters = new EdgeSet();
  private readonly occurrences: (OccurrenceChange | undefined)[] = [];

  constructor(
    atomCount: number,
    private readonly ruleCount: number,
    private readonly images: ImageIds,
  ) {
    this.far = new Uint8Array(atomCount);
  }

  finish(): void {
    this.placed = new Uint8Array(0);
    this.placedByAtom.length = 0;
    this.occurrences.length = 0;
    this.bonds.finish();
    this.clusters.finish();
  }

  isPlaced(site: SiteKey): boolean {
    return this.placed[site] > 0;
  }

  isCopy(site: SiteKey): boolean {
    return this.placed[site] === 2;
  }

  occurrenceOf(center: number, rule: number): Occurrence | undefined {
    return this.occurrences[center * this.ruleCount + rule]?.occurrence ?? undefined;
  }

  // Checkpoints need the raw holds, including edges hidden by the far mask.
  held(): StageChanges {
    const placed: PlacedChange[] = [];
    for (let site = 0; site < this.placed.length; site++)
      if (this.placed[site] !== 0) placed.push({ site, copy: this.isCopy(site) });
    return {
      far: [],
      placed,
      bonds: Object.values(this.bonds.edges).filter((edge) => edge.on),
      clusters: Object.values(this.clusters.edges).filter((edge) => edge.on),
      occurrences: Object.values(this.occurrences).filter((change) => change !== undefined),
    };
  }

  // Applies a frame's changes (far first, then the holds) and says what flipped.
  apply(changes: StageChanges): Flips {
    const flips: Flips = { placed: [], bonds: [], clusters: [], far: [], occurrences: [] };
    for (const { atom, far } of changes.far) {
      if ((this.far[atom] === 1) === far) continue;
      this.far[atom] = far ? 1 : 0;
      flips.far.push(atom);
    }
    for (const change of changes.placed) this.place(change, flips);
    this.holds(changes.bonds, this.bonds, flips.bonds);
    this.holds(changes.clusters, this.clusters, flips.clusters);
    for (const atom of flips.far) {
      this.refresh(this.bonds, atom, flips.bonds);
      this.refresh(this.clusters, atom, flips.clusters);
    }
    for (const change of changes.occurrences) {
      const { center, rule, occurrence } = change;
      this.occurrences[center * this.ruleCount + rule] = occurrence === null ? undefined : change;
      flips.occurrences.push({ center, rule });
    }
    return flips;
  }

  private place({ site, copy }: PlacedChange, flips: Flips): void {
    if (site >= this.placed.length) this.placed = grown(this.placed, site + 1);
    const before = this.placed[site];
    const next = copy === null ? 0 : copy ? 2 : 1;
    if (before === next) return;
    this.placed[site] = next;
    const { atom } = this.images.at(site);
    if (next === 0) this.placedByAtom[atom]?.delete(site);
    else if (before === 0) {
      this.placedByAtom[atom] ??= new Set();
      this.placedByAtom[atom].add(site);
    }
    flips.placed.push(site);
  }

  private holds(changes: readonly HoldChange[], set: EdgeSet, flipped: Edge[]): void {
    for (const change of changes) {
      const edge = set.edgeOf(change);
      edge.on = change.on;
      this.settle(set, edge, flipped);
    }
  }

  private refresh(set: EdgeSet, atom: number, flipped: Edge[]): void {
    for (const edge of set.incidentTo(atom)) this.settle(set, edge, flipped);
  }

  private settle(set: EdgeSet, edge: Edge, flipped: Edge[]): void {
    const live = edge.on && this.far[edge.i] === 0 && this.far[edge.j] === 0;
    if (live === edge.live) return;
    set.setLive(edge, live);
    flipped.push(edge);
  }
}
