// Machine transitions name an edge. Each edge remembers its image instances, and site transitions reach existing
// instances from either endpoint. Pulls contribute two sites. Drawn bonds follow the resulting sites and pair coverage.

import { selectIsActive } from "@/build/config/config";
import { styledBond } from "@/build/rules/rule-styles";
import { BondAnchors } from "./bond-anchors";
import { DirtyIds } from "./dirty-ids";
import { type Edge, type SiteKey } from "./interval-mirror";
import { type Model } from "./interval-model";
import { type SegmentValue } from "./interval-segments";
import { grown } from "./machines/grow";
import { type BondFacts, type End } from "./style-facts";
import { paintBond } from "./style-paint";

interface BondPaint {
  value: SegmentValue<BondFacts>;
  visible: boolean;
}

interface EdgeImages extends BondPaint {
  slots: number[];
}

export class BondKind {
  private count = 0;
  private readonly active = new Set<number>();
  private readonly anchors: BondAnchors<number>;
  private readonly restoredBondLengths: ReadonlyMap<string, number> | undefined;
  private refreshing = false;
  private a = new Int32Array(64);
  private b = new Int32Array(64);
  private edgeOf = new Int32Array(64);
  private coverage = new Int32Array(64);
  private rules = new Int32Array(64);
  private readonly edges: EdgeImages[] = [];
  private readonly styles: Map<End, Map<End, BondPaint>>[];
  private readonly byPair: number[][] = [];
  private readonly completes: boolean[];
  private readonly needsCoverage: boolean;
  private pulling = new Uint8Array(64);
  private drawn = new Uint8Array(64);
  readonly pulls = new DirtyIds();
  readonly bonds = new DirtyIds();

  constructor(
    private readonly model: Model,
    {
      window,
      origin,
      restoredBondLengths,
    }: { window?: number; origin?: number; restoredBondLengths?: ReadonlyMap<string, number> },
  ) {
    this.anchors = new BondAnchors(window, origin);
    this.restoredBondLengths = restoredBondLengths;
    const { config } = model;
    const strict = selectIsActive(config.select);
    this.needsCoverage =
      !model.drawing &&
      (config.polyhedra.some((rule) => rule.hide_covered_bonds) ||
        config.polyhedron_styles.some((rule) => rule.hide_covered_bonds));
    this.completes = config.bonds.map((rule) => !strict && rule.complete !== "none");
    this.styles = config.bonds.map(() => new Map());
  }

  describe(id: number) {
    const { images } = this.model;
    const a = this.a[id];
    const b = this.b[id];
    const rule = this.rules[id];
    const first = images.at(a);
    const second = images.at(b);
    const x = second.n[0] - first.n[0];
    const y = second.n[1] - first.n[1];
    const z = second.n[2] - first.n[2];
    return {
      key: `${images.key(a)}|${images.key(b)}|${rule}`,
      statics: { entity: `${first.atom}|${second.atom}|${x},${y},${z}|${rule}`, rule },
    };
  }

  startFrame(k: number): void {
    this.refreshing = this.anchors.start(k);
    if (this.refreshing) for (const id of this.active) this.bonds.add(id);
  }

  firstLength(id: number): number {
    return this.anchors.length(id, () => this.restoredBondLengths?.get(this.describe(id).key) ?? this.lengthOf(id));
  }

  private lengthOf(id: number): number {
    const { images, geo } = this.model;
    const a = images.at(this.a[id]);
    const b = images.at(this.b[id]);
    return geo.distance({ i: a.atom, j: b.atom, S: [b.n[0] - a.n[0], b.n[1] - a.n[1], b.n[2] - a.n[2]] });
  }

  wire(look: object, bond: number): object {
    return { ...look, points: [this.model.images.key(this.a[bond]), this.model.images.key(this.b[bond])] };
  }

  finish(): void {
    this.edges.length = 0;
    this.byPair.length = 0;
    this.edgeOf = new Int32Array(0);
    this.coverage = new Int32Array(0);
    this.pulling = new Uint8Array(0);
    this.drawn = new Uint8Array(0);
    this.active.clear();
    this.pulls.release();
    this.bonds.release();
  }

  private imagesOf(edge: Edge): EdgeImages {
    let images = this.edges[edge.machine];
    if (images === undefined) {
      images = { slots: [], ...this.styleOf(edge) };
      this.edges[edge.machine] = images;
    }
    return images;
  }

  private styleOf({ i, j, rule }: Edge): BondPaint {
    const { config, ends, drawing } = this.model;
    const a = ends[i];
    const b = ends[j];
    const byFirst = this.styles[rule];
    const bySecond = byFirst.get(a) ?? new Map<End, BondPaint>();
    const known = bySecond.get(b);
    if (known !== undefined) return known;
    const visible = styledBond(config.bonds[rule], config.bond_styles, a, b).visible;
    const value: SegmentValue<BondFacts> = {
      base: drawing && !visible ? { hidden: true } : {},
      facts: { rule, ends: [a, b] },
      paint: paintBond as never,
    };
    const style: BondPaint = { visible, value };
    bySecond.set(b, style);
    byFirst.set(a, bySecond);
    return style;
  }

  private instanceOf(edge: Edge, site: SiteKey, first: boolean): number {
    const images = this.imagesOf(edge);
    const { images: sites, pairs } = this.model;
    const known = images.slots[2 * sites.local(site) + Number(!first)];
    if (known !== undefined) return known;
    const { n } = sites.at(site);
    const [x, y, z] = edge.S;
    const other = first
      ? sites.intern(edge.j, [n[0] + x, n[1] + y, n[2] + z])
      : sites.intern(edge.i, [n[0] - x, n[1] - y, n[2] - z]);
    const a = first ? site : other;
    const b = first ? other : site;
    const id = this.count++;
    const coverage = this.needsCoverage ? pairs.intern(a, b) : -1;
    images.slots[2 * sites.local(a)] = id;
    images.slots[2 * sites.local(b) + 1] = id;
    if (coverage >= 0) {
      this.byPair[coverage] ??= [];
      this.byPair[coverage].push(id);
    }
    if (id >= this.drawn.length) {
      this.a = grown(this.a, id + 1);
      this.b = grown(this.b, id + 1);
      this.edgeOf = grown(this.edgeOf, id + 1);
      this.coverage = grown(this.coverage, id + 1);
      this.rules = grown(this.rules, id + 1);
      this.drawn = grown(this.drawn, id + 1);
      this.pulling = grown(this.pulling, id + 1);
    }
    this.a[id] = a;
    this.b[id] = b;
    this.edgeOf[id] = edge.machine;
    this.coverage[id] = coverage;
    this.rules[id] = edge.rule;
    return id;
  }

  markSite(site: SiteKey, queue: DirtyIds): void {
    const { atom } = this.model.images.at(site);
    const at = { site, atom };
    for (const edge of this.model.mirror.bonds.liveEdgesAt(atom)) this.markAtEdge(edge, at, queue);
  }

  private markAtEdge(edge: Edge, { site, atom }: { site: SiteKey; atom: number }, queue: DirtyIds): void {
    if (edge.i === atom) queue.add(this.instanceOf(edge, site, true));
    if (edge.j === atom) queue.add(this.instanceOf(edge, site, false));
  }

  markEdge(edge: Edge): void {
    // Existing instances need closing even when no endpoint remains drawn or shown.
    const known = this.edges[edge.machine]?.slots ?? [];
    for (let at = 0; at < known.length; at += 2) {
      const id = known[at];
      if (this.pulling[id] || this.drawn[id]) this.pulls.add(id);
    }
    if (!edge.live) return;
    this.markEdgeAtAtom(edge, edge.i);
    if (edge.j !== edge.i) this.markEdgeAtAtom(edge, edge.j);
  }

  private markEdgeAtAtom(edge: Edge, atom: number): void {
    const { shownByAtom, drawnByAtom } = this.model;
    const drawn = drawnByAtom[atom];
    for (const site of drawn ?? []) this.markAtEdge(edge, { site, atom }, this.pulls);
    for (const site of shownByAtom[atom] ?? [])
      if (!drawn?.has(site)) this.markAtEdge(edge, { site, atom }, this.pulls);
  }

  markPair(pair: number): void {
    for (const id of this.byPair[pair] ?? []) this.bonds.add(id);
  }

  evaluatePull(id: number): void {
    const { model } = this;
    const edge = this.model.mirror.bonds.edges[this.edgeOf[id]];
    const a = this.a[id];
    const b = this.b[id];
    const shownA = model.isShown(a);
    const shownB = model.isShown(b);
    const active = edge.live && ((shownA && shownB) || (this.completes[edge.rule] && (shownA || shownB)));
    if (active !== (this.pulling[id] === 1)) {
      this.pulling[id] = active ? 1 : 0;
      model.sites.step(a, active ? 1 : -1);
      model.sites.step(b, active ? 1 : -1);
      const contribution = { rule: edge.rule, amount: active ? (1 as const) : (-1 as const) };
      model.bringers?.step(a, "bonds", contribution);
      model.bringers?.step(b, "bonds", contribution);
    }
    this.bonds.add(id);
  }

  evaluateBond(id: number, warm: boolean): void {
    const { model } = this;
    const edge = model.mirror.bonds.edges[this.edgeOf[id]];
    const a = this.a[id];
    const b = this.b[id];
    const coverage = this.coverage[id];
    const images = this.edges[edge.machine];
    const live =
      edge.live &&
      (images.visible || model.drawing) &&
      model.sites.isLive(a) &&
      model.sites.isLive(b) &&
      (model.drawing || !model.coveredPairs.isLive(coverage));
    if (live === (this.drawn[id] === 1) && !(live && this.refreshing)) return;
    if (live) {
      this.active.add(id);
      if (warm) this.firstLength(id);
    } else this.active.delete(id);
    this.drawn[id] = live ? 1 : 0;
    model.emit({
      collection: "bonds",
      id,
      value: live ? images.value : null,
    });
  }
}
