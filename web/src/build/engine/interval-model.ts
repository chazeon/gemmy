// The interval assembler shares one frame's images and live contributions across all record kinds.
// The input mirror supplies the settled decisions. Record kinds update the shown sites and
// coverage, then publish their pending records together after the frame's cascade.

import { type SceneConfig } from "@/build/config/config";
import { schemeTableOf } from "@/build/config/config-kind";
import { type LatticeRows } from "@/build/rules/lattice";
import { image, type Site } from "@/build/rules/sites";
import { isHidden, type SchemeTable, styleOf } from "@/build/rules/style-resolve";
import { type Vec3 } from "@/core/model/ids";
import { nFromRef } from "./context";
import { Contributions } from "./contributions";
import { DirtyIds } from "./dirty-ids";
import { FaceTables } from "./interval-faces";
import { ImageIds, ImagePairs } from "./interval-ids";
import { InputMirror, type SiteKey } from "./interval-mirror";
import { type SegmentValue } from "./interval-segments";
import { grown } from "./machines/grow";
import { type Ligand } from "./run-epochs";
import { type PreparedRun } from "./run-facts";
import { pairDistance } from "./run-graph";
import { rowsOf } from "./sample";
import { BringerTable } from "./site-bringers";
import { type End, endOf } from "./style-facts";
import { placedPosition } from "./transform";

// The collections a record belongs to.
const COLLECTIONS = ["points", "topologies", "atoms", "bonds", "polyhedra", "clusters", "arrows"] as const;
export type Collection = (typeof COLLECTIONS)[number];

// A record evaluated on this frame, or null when it is absent.
export interface Pending {
  collection: Collection;
  id: number;
  value: SegmentValue<unknown> | null;
}

// The frame the producer is on: its lattice, the atoms' unwrapped fractions and t(k). Sites are made as runFacts makes them.
export class FrameGeo {
  lattice: Float64Array = new Float64Array(9);
  fractions: Float64Array = new Float64Array(0);
  translation: Vec3 = [0, 0, 0];
  cell: LatticeRows = rowsOf(this.lattice);
  private readonly bases: Site[] = [];

  constructor(private readonly sites: readonly Site[]) {}

  set(frame: { lattice: Float64Array; fractions: Float64Array }, translation: Vec3): void {
    this.lattice = frame.lattice;
    this.fractions = frame.fractions;
    this.translation = translation;
    this.cell = rowsOf(frame.lattice);
    this.bases.length = 0;
  }

  // Atom `atom` at image n on the frame (the site runFacts and the placed images give).
  siteOf(atom: number, n: Vec3, copy = false): Site {
    let base = this.bases[atom];
    if (base === undefined) {
      const fractional = [0, 1, 2].map((axis) => this.fractions[3 * atom + axis] + this.translation[axis]) as Vec3;
      const position = placedPosition(fractional, [0, 0, 0], { lattice: this.lattice, translation: [0, 0, 0] });
      base = { ...this.sites[atom], fractional, position, shift: [0, 0, 0], copy: false };
      this.bases[atom] = base;
    }
    return { ...image(base, n, this.cell), copy };
  }

  // The distance of atom i to the image of atom j at S, at Float64 from the frame's fractions (run-graph.ts distanceOn).
  distance(edge: { i: number; j: number; S: Vec3 }): number {
    return pairDistance(this, edge);
  }

  release(): void {
    this.fractions = new Float64Array(0);
    this.bases.length = 0;
  }
}

// The sparse image sets are indexed by source atom and share the same add rule.
export function addSite(sets: Set<SiteKey>[], atom: number, site: SiteKey): void {
  sets[atom] ??= new Set();
  sets[atom].add(site);
}

export class Model {
  readonly config: SceneConfig;
  readonly drawing: boolean;
  readonly geo: FrameGeo;
  readonly images: ImageIds;
  private readonly ligandImages: number[][] = [];
  readonly faces = new FaceTables();
  readonly ends: End[];
  readonly pairs = new ImagePairs();
  readonly mirror: InputMirror;
  readonly table: SchemeTable;
  // Whether each atom's style hides it (no sphere).
  readonly hidden: boolean[];
  // The shown set (stage 5 of the assembler: the placed images the selection keeps, and its shell).
  private shown = new Uint8Array(64);
  readonly shownByAtom: Set<SiteKey>[] = [];
  // The sites some record draws, by what holds them (their owners), and the same by atom.
  readonly sites = new Contributions();
  readonly bringers: BringerTable | null;
  readonly drawnByAtom: Set<SiteKey>[] = [];
  // Active coverage for exact compile and for displacement arrows.
  readonly coveredCenters = new Contributions();
  readonly coveredPairs = new Contributions();
  // The highlighted centers, resolved through frame 1's wrap.
  readonly marked: ReadonlySet<SiteKey>;
  readonly markedByAtom: Set<SiteKey>[] = [];
  // Last value per dirty record. Multiple producers can name a record on the same boundary.
  private readonly pending = Object.fromEntries(
    COLLECTIONS.map((name) => [
      name,
      {
        queue: new DirtyIds(),
        values: [] as (Pending["value"] | undefined)[],
      },
    ]),
  ) as Record<Collection, { queue: DirtyIds; values: (Pending["value"] | undefined)[] }>;
  k = 0;
  private labels: Map<string, string> | null = null;
  private fallbackByAtom: string[] | null = null;

  constructor(
    readonly prepared: PreparedRun,
    images = new ImageIds(),
    options: { drawing: boolean; pageMasks: boolean } = { drawing: false, pageMasks: false },
  ) {
    this.drawing = options.drawing;
    this.bringers = options.pageMasks ? new BringerTable() : null;
    this.config = prepared.config;
    this.ends = prepared.sites.map(endOf);
    this.geo = new FrameGeo(prepared.sites);
    this.images = images;
    this.mirror = new InputMirror(prepared.sites.length, this.config.polyhedra.length, images);
    this.table = schemeTableOf(prepared.structure, prepared.config);
    const hidden = new Map<End, boolean>();
    this.hidden = this.ends.map((end) => {
      const known = hidden.get(end);
      if (known !== undefined) return known;
      const value = isHidden(styleOf(this.config, end.label, end.element, this.table));
      hidden.set(end, value);
      return value;
    });
    const marked = new Set<SiteKey>();
    for (const ref of prepared.refs.highlight) {
      const key = this.refKey(ref);
      marked.add(key);
      addSite(this.markedByAtom, ref.index, key);
    }
    this.marked = marked;
  }

  finish(): void {
    this.mirror.finish();
    for (const { queue, values } of Object.values(this.pending)) {
      queue.release();
      values.length = 0;
    }
    this.geo.release();
    this.images.finish();
    this.ligandImages.length = 0;
    this.pairs.finish();
    this.drawnByAtom.length = 0;
    this.shownByAtom.length = 0;
    this.shown = new Uint8Array(0);
    this.sites.finish();
    this.coveredCenters.finish();
    this.coveredPairs.finish();
  }

  isShown(site: SiteKey): boolean {
    return this.shown[site] === 1;
  }

  setShown(site: SiteKey, shown: boolean): void {
    if (site >= this.shown.length) this.shown = grown(this.shown, site + 1);
    this.shown[site] = shown ? 1 : 0;
    const { atom } = this.images.at(site);
    if (shown) addSite(this.shownByAtom, atom, site);
    else this.shownByAtom[atom]?.delete(site);
  }

  ligandSite(center: SiteKey, { atom, shift, machine }: Ligand): SiteKey {
    const { images } = this;
    const { n } = images.at(center);
    const local = images.local(center);
    if (machine !== undefined) this.ligandImages[machine] ??= [];
    const bound = machine === undefined ? undefined : this.ligandImages[machine];
    const seen = bound?.[local];
    if (seen !== undefined) return seen;
    const site = images.intern(atom, [n[0] + shift[0], n[1] + shift[1], n[2] + shift[2]]);
    if (bound !== undefined) bound[local] = site;
    return site;
  }

  // The site a checked ref names, through frame 1's wrap.
  refKey(ref: { index: number; shift: Vec3 | null }): SiteKey {
    return this.images.intern(ref.index, nFromRef(ref.shift ?? [0, 0, 0], this.wrapOf(ref.index)));
  }

  wrapOf(atom: number): Vec3 {
    const { wrapShift } = this.prepared.context;
    return [wrapShift[3 * atom], wrapShift[3 * atom + 1], wrapShift[3 * atom + 2]];
  }

  // The element the fallback color of a label reads on this frame: the lookup over the present atoms (the last of a label's
  // atoms wins), else the label itself (assemble.ts fallbackOf).
  fallbackOf(label: string): string {
    if (this.labels === null) {
      const labels = new Map<string, string>();
      this.prepared.sites.forEach((site, atom) => {
        if (this.mirror.far[atom] === 0) labels.set(site.label, site.element);
      });
      this.labels = labels;
    }
    return this.labels.get(label) ?? label;
  }

  fallbackForAtom(atom: number): string {
    this.fallbackByAtom ??= this.prepared.sites.map((site) => this.fallbackOf(site.label));
    return this.fallbackByAtom[atom];
  }

  // The far atoms changed: the lookup is made again on next use.
  farChanged(): void {
    this.labels = null;
    this.fallbackByAtom = null;
  }

  emit({ collection, id, value }: Pending): void {
    const { queue, values } = this.pending[collection];
    values[id] = value;
    queue.add(id);
  }

  drainPending(write: (collection: Collection, id: number, value: Pending["value"]) => void): void {
    for (const collection of COLLECTIONS) {
      const { queue, values } = this.pending[collection];
      queue.drain((id) => {
        write(collection, id, values[id] as Pending["value"]);
        values[id] = undefined;
      });
    }
  }
}
