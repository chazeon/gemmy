// The cluster and ring row of the review's table (phase-4 contract R47). A cluster is a connected group of matching atoms through
// the cluster machines' live edges, a ring a shortest cycle of them, placed in the display box by its centroid (compile/
// clusters.ts). What a frame can change is not only the graph: a new chord removes a square from the shortest cycles with all
// four sides alive, a ring can pucker out of flatness, and a centroid can cross the box. So the clusters are on the geometry
// watch: they are found again, through the rule book, on every frame whose inputs are not the last evaluated frame's
// (the live edges, the far atoms, the shown set under a selection, the positions of the atoms the rules name, the cell).
// The clusters are then compared by key with the ones drawn, and only the differences are emitted.

import { findClusters } from "@/build/compile/clusters";
import { selectIsActive } from "@/build/config/config";
import { type NeighborGraph } from "@/build/rules/bonds";
import { type PairRule } from "@/build/rules/pair-test";
import { isExcepted, ruleNames, type Site } from "@/build/rules/sites";
import { sameValue } from "@/core/lib/same-value";
import { type Face } from "@/core/model/scene";
import { shiftIdentity } from "./interval-ids";
import { type SiteKey } from "./interval-mirror";
import { type Model } from "./interval-model";
import { keysOfMembers, orderedCluster, orderedRing, topologyKey } from "./keys";
import { type ClusterFacts } from "./style-facts";
import { paintCluster } from "./style-paint";
import { type AtomImage } from "./types";

interface Drawn {
  sites: SiteKey[];
  facts: unknown;
  topologyBase: unknown;
}

export class ClusterKind {
  readonly active: boolean;
  private readonly drawn: (Drawn | undefined)[] = [];
  private liveRecords: number[] = [];
  private readonly ids = new Map<bigint, number>();
  private readonly records: { rule: number; sites: number[] }[] = [];
  private readonly relevant: number[];
  private seen: Float64Array | null = null;
  private seenLattice = new Float64Array(0);
  private seenTranslation: readonly number[] = [];

  constructor(private readonly model: Model) {
    const { config, prepared } = model;
    this.active = config.clusters.some((rule) => rule.visible);
    const rules = config.clusters.filter((rule) => rule.visible);
    this.relevant = prepared.sites.flatMap((site, atom) =>
      rules.some((rule) => ruleNames(rule.match, rule.atoms, site) && !isExcepted(rule.except, site)) ? [atom] : [],
    );
  }

  // Whether the clusters need finding again: an edge or far flip, a shown flip under a selection, or a change of the positions,
  // the cell or the translation since the last evaluation.
  stale(inputsFlipped: boolean): boolean {
    if (!this.active) return false;
    if (inputsFlipped || this.seen === null) return true;
    const { geo } = this.model;
    if (!sameValue(geo.translation, this.seenTranslation) || !sameValue(geo.lattice, this.seenLattice)) return true;
    return this.relevant.some((atom) =>
      [0, 1, 2].some((axis) => geo.fractions[3 * atom + axis] !== (this.seen as Float64Array)[3 * atom + axis]),
    );
  }

  // Finds the clusters on this frame and emits the differences. Returns the messages the search raised.
  evaluate(): string[] {
    const { model } = this;
    const { config, geo, mirror } = model;
    const warnings: string[] = [];
    this.remember();
    const byIndex = new Map<number, Site>();
    for (const atom of this.relevant) if (mirror.far[atom] === 0) byIndex.set(atom, geo.siteOf(atom, [0, 0, 0]));
    const graph: NeighborGraph = new Map();
    for (const atom of byIndex.keys()) {
      const entries = new Map<number | bigint, { index: number; shift: [number, number, number]; distance: number }>();
      for (const { atom: other, shift } of mirror.clusters.neighborsOf(atom)) {
        entries.set(shiftIdentity(shift, other), { index: other, shift, distance: 0 });
      }
      if (entries.size === 0) continue;
      graph.set(
        atom,
        [...entries.values()].sort(
          (a, b) => a.index - b.index || a.shift[0] - b.shift[0] || a.shift[1] - b.shift[1] || a.shift[2] - b.shift[2],
        ),
      );
    }
    const test = (...pair: [PairRule, Site, Site, readonly number[]]): boolean => {
      const [rule, a, b, shift] = pair;
      const index = config.clusters.indexOf(rule as never);
      return mirror.clusters
        .neighborsOf(a.index)
        .some(
          ({ edge, atom, shift: S }) =>
            edge.rule === index && atom === b.index && S[0] === shift[0] && S[1] === shift[1] && S[2] === shift[2],
        );
    };
    let specs = findClusters(
      [],
      byIndex,
      graph,
      config.clusters,
      geo.cell,
      test as never,
      config.cell.box,
      model.prepared.periodic,
      config.cell.eps,
      warnings,
    );
    if (selectIsActive(config.select)) {
      specs = specs.filter((spec) =>
        spec.members.every((site) => model.isShown(model.images.intern(site.index, site.shift))),
      );
    }
    const now = new Set<number>();
    for (const spec of specs) now.add(this.emitCluster(spec));
    for (const id of this.liveRecords) {
      if (now.has(id)) continue;
      const drawn = this.drawn[id] as Drawn;
      model.sites.replace(drawn.sites, []);
      this.drawn[id] = undefined;
      model.emit({ collection: "clusters", id, value: null });
      model.emit({ collection: "points", id: 2 * id + 1, value: null });
      model.emit({ collection: "topologies", id: 2 * id + 1, value: null });
    }
    this.liveRecords = [...now];
    return warnings;
  }

  private remember(): void {
    const { geo } = this.model;
    const seen = this.seen ?? new Float64Array(geo.fractions.length);
    for (const atom of this.relevant)
      for (let axis = 0; axis < 3; axis++) seen[3 * atom + axis] = geo.fractions[3 * atom + axis];
    this.seen = seen;
    this.seenLattice = Float64Array.from(geo.lattice);
    this.seenTranslation = [...geo.translation];
  }

  finish(): void {
    this.ids.clear();
    this.drawn.length = 0;
    this.liveRecords.length = 0;
    this.seen = null;
  }

  describe(id: number) {
    const { rule, sites } = this.records[id];
    const keyed = keysOfMembers(
      rule,
      sites.map((site) => this.model.images.at(site)),
    );
    return { key: keyed.key, statics: { entity: keyed.entity, rule } };
  }

  describeCentroid(id: number) {
    const { key } = this.describe(id);
    const { sites } = this.records[id];
    return { key: `c:${key}`, statics: { image: null, members: sites.map((site) => this.model.images.key(site)) } };
  }

  describeTopology(id: number) {
    return { key: topologyKey(this.describe(id).key), statics: {} };
  }

  wireTopology(payload: object): object {
    const { memberIds, ring, id, faces } = payload as { memberIds: number[]; ring: boolean; id: number; faces: Face[] };
    const points = memberIds.map((site) => this.model.images.key(site));
    if (ring) points.push(this.describeCentroid(id).key);
    return { kind: ring ? "ring" : "hull", points, faces };
  }

  wire(payload: object): object {
    const { memberIds, id, ...look } = payload as { memberIds: number[]; id: number };
    const { key } = this.describe(id);
    return {
      ...look,
      members: memberIds.map((site) => this.model.images.key(site)),
      centroid: `c:${key}`,
      topology: topologyKey(key),
    };
  }

  private recordOf(rule: number, sites: number[]): number {
    let packed = BigInt(rule + 1);
    for (const site of sites) packed = (packed << 32n) | BigInt(site);
    const known = this.ids.get(packed);
    if (known !== undefined) return known;
    const id = this.records.length;
    this.records.push({ rule, sites });
    this.ids.set(packed, id);
    return id;
  }

  private emitCluster(spec: ReturnType<typeof findClusters>[number]): number {
    const { model } = this;
    const { config } = model;
    const rule = config.clusters.indexOf(spec.rule);
    const ring = spec.rule.kind === "ring";
    const images = spec.members.map((member): AtomImage => ({ atom: member.index, n: member.shift }));
    const ordered = ring ? orderedRing(images) : orderedCluster(images);
    const originalIds = images.map(({ atom, n }) => model.images.intern(atom, n));
    const members = ordered.map(({ atom, n }) => model.images.intern(atom, n));
    const id = this.recordOf(rule, members);
    const memberIds = this.records[id].sites;
    const order = originalIds.map((site) => memberIds.indexOf(site));
    const faces = spec.faces.map((face): Face => face.map((i) => (i < order.length ? order[i] : i)) as Face);
    const ends: ClusterFacts["members"] = [];
    order.forEach((at, i) => {
      ends[at] = model.ends[spec.members[i].index];
    });
    const name = spec.rule.atoms[0];
    const facts: ClusterFacts = {
      rule,
      members: ends,
      fallback: spec.rule.match === "elements" ? name : model.fallbackOf(name),
      ghost: model.marked.size > 0 && !memberIds.some((site) => model.marked.has(site)),
    };
    const topologyBase = { memberIds, ring, id, faces };
    const base = { memberIds, id };
    const before = this.drawn[id];
    model.sites.replace(before?.sites ?? [], memberIds);
    if (before !== undefined && sameValue(before.facts, facts) && sameValue(before.topologyBase, topologyBase))
      return id;
    this.drawn[id] = { sites: memberIds, facts, topologyBase };
    model.emit({
      collection: "points",
      id: 2 * id + 1,
      value: { base: { element: "", ref: "" }, facts: undefined, paint: null },
    });
    model.emit({
      collection: "topologies",
      id: 2 * id + 1,
      value: { base: topologyBase, facts: undefined, paint: null },
    });
    model.emit({
      collection: "clusters",
      id,
      value: { base, facts, paint: paintCluster as never },
    });
    return id;
  }
}
