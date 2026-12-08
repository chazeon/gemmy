// Apply stage changes in dependency order. Only changed records and active geometry watches enter the segment stores.

import { type Vec3 } from "@/core/model/ids";
import { DirtyIds } from "./dirty-ids";
import { ArrowKind } from "./interval-arrows";
import { AtomKind } from "./interval-atoms";
import { BondKind } from "./interval-bonds";
import { ClusterKind } from "./interval-clusters";
import { type CompactHullFacts, HullKind, shellOf } from "./interval-hulls";
import { type ImageIds } from "./interval-ids";
import { type Flips, type SiteKey, type StageChanges } from "./interval-mirror";
import { addSite, type Collection, Model } from "./interval-model";
import { SegmentStore, type SegmentValue } from "./interval-segments";
import { type PreparedRun } from "./run-facts";
import { type PaintContext, paintContextOf, paintHull } from "./style-paint";

// Even point IDs belong to atoms and even topology IDs to hulls. Odd IDs belong to clusters.
const isDirectId = (id: number) => id % 2 === 0;
const recordOfId = (id: number) => Math.floor(id / 2);

export class IntervalCore {
  readonly model: Model;
  paint: PaintContext;
  readonly stores: Record<Collection, SegmentStore<object, object, unknown>>;
  private readonly atoms: AtomKind;
  private readonly bonds: BondKind;
  private readonly hulls: HullKind;
  private readonly clusters: ClusterKind;
  private readonly arrows: ArrowKind;
  private readonly hullOwners = new DirtyIds();
  private readonly shownSites = new DirtyIds();
  private readonly atomSites = new DirtyIds();
  private readonly selectCenter: SiteKey | null;
  private started = false;
  constructor(
    readonly prepared: PreparedRun,
    images?: ImageIds,
    {
      drawing = false,
      bondWindow,
      bondLengths = true,
      restoredBondLengths,
      origin,
      pageMasks = false,
    }: {
      drawing?: boolean;
      bondWindow?: number;
      bondLengths?: boolean;
      restoredBondLengths?: ReadonlyMap<string, number>;
      origin?: number;
      pageMasks?: boolean;
    } = {},
  ) {
    this.model = new Model(prepared, images, { drawing, pageMasks });
    const { model } = this;
    this.paint = paintContextOf(prepared.config, model.table);
    this.atoms = new AtomKind(model);
    this.bonds = new BondKind(model, { window: bondWindow, origin, restoredBondLengths });
    this.hulls = new HullKind(model);
    this.clusters = new ClusterKind(model);
    this.arrows = new ArrowKind(model);
    const select = prepared.refs.select;
    this.selectCenter = select === null ? null : model.refKey(select);
    this.stores = {
      points: new SegmentStore<object, object, unknown>({
        describe: (id) =>
          isDirectId(id) ? this.atoms.describePoint(recordOfId(id)) : this.clusters.describeCentroid(recordOfId(id)),
        wire: (payload, id) => (isDirectId(id) ? this.atoms.wirePoint(recordOfId(id)) : payload),
      }),
      topologies: new SegmentStore({
        describe: (id) =>
          isDirectId(id) ? this.hulls.describeTopology(recordOfId(id)) : this.clusters.describeTopology(recordOfId(id)),
        wire: (payload) =>
          "faceRange" in payload ? this.hulls.wireTopology(payload) : this.clusters.wireTopology(payload),
      }),
      atoms: new SegmentStore({
        describe: (id) => this.atoms.describeAtom(id),
        wire: (payload, id) => this.atoms.wireAtom(payload, id),
      }),
      bonds: new SegmentStore({
        describe: (id) => this.bonds.describe(id),
        measure: bondLengths ? (id) => this.bonds.firstLength(id) : undefined,
        preserveLength: bondWindow !== undefined,
        wire: (payload, id) => this.bonds.wire(payload, id),
      }),
      polyhedra: new SegmentStore({
        describe: (id) => this.hulls.describeHull(id),
        wire: (payload, id) => this.hulls.wirePolyhedron(payload, id),
        wireFacts: (facts) => this.hulls.wireFacts(facts as CompactHullFacts),
      }),
      clusters: new SegmentStore({
        describe: (id) => this.clusters.describe(id),
        wire: (payload) => this.clusters.wire(payload),
      }),
      arrows: new SegmentStore({
        describe: (id) => this.arrows.describe(id),
        wire: (payload) => this.arrows.wire(payload),
      }),
    };
  }

  // One frame: its geometry, its t(k) and what the stages changed. Returns the messages the cluster search raised.
  step(input: {
    k: number;
    lattice: Float64Array;
    fractions: Float64Array;
    translation: Vec3;
    changes: StageChanges;
    warm?: boolean;
  }): string[] {
    const { model } = this;
    model.k = input.k;
    model.geo.set(input, input.translation);
    const flips = model.mirror.apply(input.changes);
    if (flips.far.length > 0) model.farChanged();
    this.bonds.startFrame(input.k);
    const warnings = this.cascade(flips, input.warm === true);
    if (!input.warm) this.commit(input.k);
    this.started = true;
    return warnings;
  }

  private cascade(flips: Flips, warm: boolean): string[] {
    const { atoms, bonds, hulls, arrows, clusters, atomSites } = this;
    const warnings: string[] = [];
    const first = !this.started;
    this.markShellSites(flips, first);
    const shown = atoms.update(this.shownSites, atomSites);
    if (clusters.stale(flips.clusters.length > 0 || flips.far.length > 0 || (atoms.strict && shown.length > 0))) {
      warnings.push(...clusters.evaluate());
    }
    this.markHulls(flips, shown, first);
    this.hullOwners.drain((owner) => hulls.evaluate(owner));
    if (arrows.enabled && arrows.hasRefs) {
      const groups = new Set<number>();
      if (first) for (const group of arrows.centers.keys()) groups.add(group);
      for (const { center } of flips.occurrences) for (const group of arrows.groupsOfAtom(center)) groups.add(group);
      for (const group of groups) arrows.evaluateShell(group);
    }
    bonds.pulls.drain((id) => bonds.evaluatePull(id));
    this.settleDrawnSites();
    this.settleCoverage();
    atomSites.drain((site) => atoms.evaluate(site));
    bonds.bonds.drain((id) => bonds.evaluateBond(id, warm));
    arrows.flush();
    return warnings;
  }

  private markShellSites(flips: Flips, first: boolean): void {
    const { model, atoms } = this;
    // The shell of the select's ref (its center and the corners of the center's hulls) is shown too.
    for (const site of flips.placed) this.shownSites.add(site);
    const shellCenter = this.selectCenter;
    if (
      shellCenter !== null &&
      (first || flips.occurrences.some((flip) => flip.center === model.images.at(shellCenter).atom))
    ) {
      for (const site of atoms.shell) this.shownSites.add(site);
      atoms.shell = new Set([shellCenter, ...shellOf(model, shellCenter)]);
      for (const site of atoms.shell) this.shownSites.add(site);
    }
  }

  private markHulls(flips: Flips, shown: readonly SiteKey[], first: boolean): void {
    const { hullOwners, model, hulls, bonds } = this;
    hulls.markSwapped(hullOwners);
    for (const site of shown) {
      hulls.markSite(site, hullOwners);
      bonds.markSite(site, bonds.pulls);
    }
    for (const site of flips.placed) hulls.markSite(site, hullOwners);
    if (first) for (const site of model.marked) hulls.markSite(site, hullOwners);
    for (const { center, rule } of flips.occurrences) hulls.markOccurrence(center, rule, hullOwners);
    if (flips.far.length > 0) hulls.markAll(hullOwners);
    for (const edge of flips.bonds) {
      bonds.markEdge(edge);
      if (hulls.completes(edge.rule)) {
        hulls.markLigandAtom(edge.i, hullOwners);
        hulls.markLigandAtom(edge.j, hullOwners);
      }
    }
  }

  private settleDrawnSites(): void {
    const { model, atomSites, bonds, arrows } = this;
    const { born, died } = model.sites.take();
    for (const site of born) addSite(model.drawnByAtom, model.images.at(site).atom, site);
    for (const site of died) model.drawnByAtom[model.images.at(site).atom]?.delete(site);
    for (const site of [...born, ...died]) {
      atomSites.add(site);
      bonds.markSite(site, bonds.bonds);
      arrows.markSite(site);
    }
  }

  private settleCoverage(): void {
    const { model, atomSites, bonds, atoms, arrows } = this;
    const centers = model.coveredCenters.take();
    for (const site of [...centers.born, ...centers.died]) {
      if (!model.drawing) atomSites.add(site);
      arrows.markSite(site);
    }
    const pairs = model.coveredPairs.take();
    for (const pair of [...pairs.born, ...pairs.died]) bonds.markPair(pair);
    model.bringers?.changed.drain((site) => {
      if (atoms.needsBringers(site)) atomSites.add(site);
    });
  }

  // Each producer pairs its facts with a paint resolver before the shared segment store erases the fact type.
  private readonly resolve = (value: SegmentValue<unknown>): object | null =>
    value.paint?.(value.facts as never, this.paint as never) ?? null;

  private readonly resolveHull = (value: SegmentValue<unknown>): object | null =>
    paintHull(this.hulls.wireFacts(value.facts as CompactHullFacts), this.paint);

  finish(): void {
    this.bonds.finish();
    this.hulls.finish();
    this.clusters.finish();
    this.hullOwners.release();
    this.shownSites.release();
    this.atomSites.release();
    for (const store of Object.values(this.stores)) store.finish();
    this.model.finish();
  }

  releaseWire(): void {
    this.model.faces.releaseWire();
    this.hulls.releaseWire();
  }

  private commit(k: number): void {
    this.model.drainPending((collection, id, value) => {
      this.stores[collection].write(k, {
        id,
        value,
        paint: collection === "polyhedra" ? this.resolveHull : this.resolve,
      });
    });
  }
}
