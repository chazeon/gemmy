// A hull is the occurrence of a (center atom, rule) at a shown
// center image: it is drawn while its occurrence exists (the stage's hull occurrences: run-epochs.ts), the center image is shown
// (or highlighted) and not a copy the rule leaves out, and the style rules do not hide it. A drawn hull contributes its center,
// its ligands and, for each ligand and each rule that completes polyhedra, the nearest bonded partner at Float64 distance with
// the graph's tie order: two partners can swap rank inside unchanged cutoffs, so a ligand with two candidates for one rule is
// on the geometry watch. A hull with hide_covered_bonds covers its center and the bonds between the center and its ligands.

import { namesCenter, polyhedronName } from "@/build/rules/polyhedra";
import { styledPolyhedron } from "@/build/rules/rule-styles";
import { type Vec3 } from "@/core/model/ids";
import { type DirtyIds } from "./dirty-ids";
import { type Neighbor, type SiteKey } from "./interval-mirror";
import { type Model } from "./interval-model";
import { polyhedronKeys, topologyKey } from "./keys";
import { type LigandRange, LigandTable } from "./ligand-table";
import { type Occurrence } from "./run-epochs";
import { type HullFacts } from "./style-facts";

// The corners of a ref's polyhedra: the center and the ligands of every hull the center has, in rule order, each once
// (assemble-frame.ts shellOf).
export function shellOf(model: Model, center: SiteKey): SiteKey[] {
  const { atom } = model.images.at(center);
  const seen = new Set<SiteKey>();
  const corners: SiteKey[] = [];
  model.config.polyhedra.forEach((rule, r) => {
    if (!rule.visible || !namesCenter(rule, model.prepared.sites[atom])) return;
    const occurrence = model.mirror.occurrenceOf(atom, r);
    if (occurrence === undefined) return;
    for (const ligand of occurrence.ligands) {
      const key = model.ligandSite(center, ligand);
      if (seen.has(key)) continue;
      seen.add(key);
      corners.push(key);
    }
  });
  return corners;
}

interface Drawn {
  occurrence: Occurrence;
  record: number;
  ligands: number[];
  fallback: string;
  ligandRange: LigandRange;
  factRange: LigandRange;
  // The atoms of the ligands, whose bonds the completion reads.
  ligandAtoms: number[];
  sites: number[];
  partners: Map<number, SiteKey[]>;
  coverage: number[];
  coversCenter: boolean;
}

export interface CompactHullFacts extends Omit<HullFacts, "ligands"> {
  ligandAtoms: LigandRange;
}

// Hulls use even topology IDs. Clusters use the odd IDs in the same collection.
const topologyId = (record: number) => 2 * record;

export class HullKind {
  // The owners that must be evaluated again every frame: a ligand has two partners to choose between.
  private readonly ties = new Map<number, Tie[]>();
  private readonly drawn: (Drawn | undefined)[] = [];
  private readonly active = new Set<number>();
  private readonly recordIds = new Map<string, number>();
  private readonly records: { site: number; rule: number; key: string; entity: string }[] = [];
  private wirePoints = new WeakMap<LigandRange, string[]>();
  private readonly byLigandAtom = new Map<number, Set<number>>();
  // Visible rules that name a source atom as their center.
  private readonly rulesOfAtom = new Map<number, number[]>();
  private readonly completing: number[];
  private readonly ligandFacts = new WeakMap<Occurrence, LigandRange>();
  private readonly table = new LigandTable();

  constructor(private readonly model: Model) {
    const { config, prepared } = model;
    this.completing = config.bonds.flatMap((rule, r) => (rule.visible && rule.complete === "polyhedra" ? [r] : []));
    prepared.sites.forEach((site, atom) => {
      const rules = config.polyhedra.flatMap((rule, r) => (rule.visible && namesCenter(rule, site) ? [r] : []));
      if (rules.length > 0) this.rulesOfAtom.set(atom, rules);
    });
  }

  // The owners whose completion winner changed on this frame: the geometry watch's per-frame check of the ties, which looks at
  // the distances of the tied candidates and writes nothing.
  markSwapped(into: DirtyIds): void {
    const { model } = this;
    for (const [owner, ties] of this.ties) {
      if (ties.some((tie) => nearestOf(model, tie.own) !== tie.best)) into.add(owner);
    }
  }

  // Pack a site and a rule into one owner ID. The number of rules is fixed for this compile.
  private ownerOf(site: SiteKey, rule: number): number {
    return site * this.model.config.polyhedra.length + rule;
  }

  markSite(site: SiteKey, into: DirtyIds): void {
    for (const rule of this.rulesOfAtom.get(this.model.images.at(site).atom) ?? []) into.add(this.ownerOf(site, rule));
  }

  // Every hull owner an occurrence change of (atom, rule) can change: at the shown and highlighted images of the atom.
  markOccurrence(atom: number, rule: number, into: DirtyIds): void {
    const { model } = this;
    for (const site of model.shownByAtom[atom] ?? []) into.add(this.ownerOf(site, rule));
    for (const site of model.markedByAtom[atom] ?? []) into.add(this.ownerOf(site, rule));
    for (const site of model.mirror.placedByAtom[atom] ?? []) into.add(this.ownerOf(site, rule));
  }

  // Whether a bond rule completes polyhedra: only its edges change what a hull draws (the nearest bonded partner of a ligand).
  completes(rule: number): boolean {
    return this.completing.includes(rule);
  }

  markLigandAtom(atom: number, into: DirtyIds): void {
    for (const owner of this.byLigandAtom.get(atom) ?? []) into.add(owner);
  }

  markAll(into: DirtyIds): void {
    for (const owner of this.active) into.add(owner);
  }

  // Evaluates an owner on this frame: sets what it contributes and covers, and emits its polyhedron and topology.
  evaluate(owner: number): void {
    const { model } = this;
    const count = model.config.polyhedra.length;
    const site = Math.floor(owner / count);
    const ruleIndex = owner % count;
    const { atom } = model.images.at(site);
    const rule = model.config.polyhedra[ruleIndex];
    const occurrence = model.mirror.occurrenceOf(atom, ruleIndex);
    const copy = model.mirror.isCopy(site);
    const wanted = (model.isShown(site) && !(copy && !rule.image_centers)) || model.marked.has(site);
    const before = this.drawn[owner];
    if (occurrence === undefined || !wanted) {
      this.release(owner, site, before);
      return;
    }
    const changed = before?.occurrence !== occurrence;
    const center = model.prepared.sites[atom];
    let ligands: number[];
    let coversCenter: boolean;
    let coverage: number[];
    let ligandAtoms: number[];
    let ligandRange: LigandRange;
    if (changed) {
      const styled = this.styleHull(rule, center, occurrence);
      if (!styled.visible) {
        this.release(owner, site, before);
        return;
      }
      ligands = occurrence.ligands.map((ligand) => model.ligandSite(site, ligand));
      coversCenter = styled.hide_covered_bonds;
      ligandRange =
        before !== undefined &&
        before.ligands.length === ligands.length &&
        ligands.every((ligand, i) => ligand === before.ligands[i])
          ? before.ligandRange
          : this.table.append(ligands);
      coverage = coversCenter && !model.drawing ? ligands.map((ligand) => model.pairs.intern(site, ligand)) : [];
      ligandAtoms = this.completing.length === 0 ? [] : occurrence.ligands.map((ligand) => ligand.atom);
      model.coveredPairs.replace(before?.coverage ?? [], coverage);
      if (coversCenter !== (before?.coversCenter ?? false)) model.coveredCenters.step(site, coversCenter ? 1 : -1);
      this.index(owner, before?.ligandAtoms ?? [], ligandAtoms);
    } else {
      ({ ligands, coverage, ligandAtoms, coversCenter, ligandRange } = before);
    }
    const fallback = model.fallbackForAtom(atom);
    if (!changed && fallback === before.fallback && this.completing.length === 0) return;
    const partners = this.partnersOf(owner, ligands);
    const sites = [site, ...ligands];
    for (const group of partners.values()) sites.push(...group);
    this.contribute(site, ruleIndex, { before, next: { ligands, partners } });
    model.sites.replace(before?.sites ?? [], sites);
    const record = changed ? this.recordOf(site, ruleIndex, occurrence) : before.record;
    let factRange = ligandRange === before?.ligandRange ? before.factRange : this.ligandFacts.get(occurrence);
    if (factRange === undefined) {
      factRange = this.table.append(occurrence.ligands.map((ligand) => ligand.atom));
      this.ligandFacts.set(occurrence, factRange);
    }
    const after: Drawn = {
      occurrence,
      record,
      ligands,
      fallback,
      ligandRange,
      factRange,
      ligandAtoms,
      sites,
      partners,
      coverage,
      coversCenter,
    };
    this.drawn[owner] = after;
    this.active.add(owner);
    if (before !== undefined && before.record !== record) this.retire(before.record);
    this.emitHull(after, before?.fallback, changed);
  }

  private emitHull(after: Drawn, previousFallback: string | undefined, changed: boolean): void {
    const { model } = this;
    const { record, occurrence, ligandRange, factRange, coversCenter, fallback } = after;
    const { site, rule } = this.records[record];
    if (changed) {
      model.emit({
        collection: "topologies",
        id: topologyId(record),
        value: {
          base: { faceRange: model.faces.of(occurrence), ligandRange },
          facts: undefined,
          paint: null,
        },
      });
    }
    if (!changed && fallback === previousFallback) return;
    const facts: CompactHullFacts = {
      rule,
      center: model.ends[model.images.at(site).atom],
      ligandAtoms: factRange,
      fallback,
      ghost: model.marked.size > 0 && !model.marked.has(site),
    };
    model.emit({
      collection: "polyhedra",
      id: record,
      value: {
        base: { ligandRange, ...(model.drawing && (coversCenter || model.bringers !== null) && { covers: true }) },
        facts,
        paint: null,
      },
    });
  }

  private styleHull(
    rule: Model["config"]["polyhedra"][number],
    center: Model["prepared"]["sites"][number],
    occurrence: Occurrence,
  ) {
    const { config, prepared } = this.model;
    return config.polyhedron_styles.length === 0
      ? rule
      : styledPolyhedron(
          rule,
          config.polyhedron_styles,
          center,
          occurrence.ligands.map(({ atom }) => prepared.sites[atom]),
        );
  }

  private recordOf(site: number, rule: number, occurrence: Occurrence): number {
    const keys = polyhedronKeys(this.model.images.at(site), rule, occurrence.epoch, occurrence.hull);
    const known = this.recordIds.get(keys.key);
    if (known !== undefined) return known;
    const id = this.records.length;
    this.records.push({ site, rule, ...keys });
    this.recordIds.set(keys.key, id);
    return id;
  }

  describeHull(id: number): { key: string; statics: object } {
    const { key, entity } = this.records[id];
    return { key, statics: { entity, rule: this.records[id].rule } };
  }

  describeTopology(id: number): { key: string; statics: object } {
    return { key: topologyKey(this.records[id].key), statics: {} };
  }

  finish(): void {
    this.drawn.length = 0;
    this.active.clear();
    this.ties.clear();
    this.byLigandAtom.clear();
    this.recordIds.clear();
  }

  releaseWire(): void {
    this.wirePoints = new WeakMap();
  }

  private pointsOf(range: LigandRange): string[] {
    let points = this.wirePoints.get(range);
    if (points === undefined) {
      points = this.table.map(range, (id) => this.model.images.key(id));
      this.wirePoints.set(range, points);
    }
    return points;
  }

  wireFacts({ ligandAtoms, ...facts }: CompactHullFacts): HullFacts {
    return { ...facts, ligands: this.table.map(ligandAtoms, (atom) => this.model.ends[atom]) };
  }

  wireTopology(payload: object): object {
    const { ligandRange, faceRange } = payload as { ligandRange: LigandRange; faceRange: unknown };
    return this.model.faces.wire({ kind: "hull", faceRange, points: this.pointsOf(ligandRange) });
  }

  wirePolyhedron(payload: object, id: number): object {
    const { ligandRange, ...look } = payload as { ligandRange: LigandRange };
    const { site, rule } = this.records[id];
    const config = this.model.config.polyhedra[rule];
    return {
      ...look,
      name: polyhedronName(config, ligandRange.count),
      center: this.model.images.key(site),
      ligands: this.pointsOf(ligandRange),
      topology: topologyKey(this.records[id].key),
      mode: config.topology_mode,
    };
  }

  // The owner draws no hull now.
  private release(owner: number, site: SiteKey, before: Drawn | undefined): void {
    const { model } = this;
    this.ties.delete(owner);
    if (before === undefined) return;
    model.sites.replace(before.sites, []);
    this.contribute(site, this.records[before.record].rule, { before, next: { ligands: [], partners: new Map() } });
    model.coveredPairs.replace(before.coverage, []);
    if (before.coversCenter) model.coveredCenters.step(site, -1);
    this.index(owner, before.ligandAtoms, []);
    this.retire(before.record);
    this.drawn[owner] = undefined;
    this.active.delete(owner);
  }

  private retire(id: number): void {
    const { model } = this;
    model.emit({ collection: "polyhedra", id, value: null });
    model.emit({ collection: "topologies", id: topologyId(id), value: null });
  }

  private index(owner: number, before: readonly number[], now: readonly number[]): void {
    for (const atom of before) this.byLigandAtom.get(atom)?.delete(owner);
    for (const atom of now) {
      const set = this.byLigandAtom.get(atom) ?? new Set();
      set.add(owner);
      this.byLigandAtom.set(atom, set);
    }
  }

  private contribute(
    site: SiteKey,
    rule: number,
    { before, next }: { before: Drawn | undefined; next: Pick<Drawn, "ligands" | "partners"> },
  ): void {
    const { bringers } = this.model;
    if (bringers === null) return;
    const oldHull = before === undefined ? [] : [site, ...before.ligands];
    const newHull = next.ligands.length === 0 ? [] : [site, ...next.ligands];
    bringers.replace("polyhedra", rule, { before: oldHull, after: newHull });
    for (const bond of this.completing)
      bringers.replace("bonds", bond, {
        before: before?.partners.get(bond) ?? [],
        after: next.partners.get(bond) ?? [],
      });
  }

  // The nearest bonded partner of each ligand for each completing rule (completeLigand): the live edges of that rule at the
  // ligand's atom in the graph's order (partner atom, then shift), the first of the least Float64 distance.
  private partnersOf(owner: number, ligandKeys: readonly SiteKey[]): Map<number, SiteKey[]> {
    const partners = new Map<number, SiteKey[]>();
    if (this.completing.length === 0) return partners;
    const { model } = this;
    const ties: Tie[] = [];
    for (const ligand of ligandKeys) {
      const { atom, n } = model.images.at(ligand);
      const entries = model.mirror.bonds.neighborsOf(atom);
      for (const rule of this.completing) {
        const own = entries.filter((entry) => entry.edge.rule === rule).sort(compareEntries);
        const best = nearestOf(model, own);
        if (own.length > 1 && best !== null) ties.push({ own, best });
        if (best !== null) {
          const { atom, shift } = best;
          let sites = partners.get(rule);
          if (sites === undefined) {
            sites = [];
            partners.set(rule, sites);
          }
          sites.push(model.images.intern(atom, [n[0] + shift[0], n[1] + shift[1], n[2] + shift[2]]));
        }
      }
    }
    if (ties.length > 0) this.ties.set(owner, ties);
    else this.ties.delete(owner);
    return partners;
  }
}

// A ligand's candidates for one completing rule at the ligand's image n, and the partner chosen between them.
interface Tie {
  own: Neighbor[];
  best: Neighbor;
}

function nearestOf(model: Model, own: readonly Neighbor[]): Neighbor | null {
  let best: Neighbor | null = null;
  let distance = Infinity;
  for (const entry of own) {
    const next = model.geo.distance(entry.edge);
    if (best === null || next < distance) {
      distance = next;
      best = entry;
    }
  }
  return best;
}

function compareEntries(a: { atom: number; shift: Vec3 }, b: { atom: number; shift: Vec3 }): number {
  if (a.atom !== b.atom) return a.atom - b.atom;
  for (let axis = 0; axis < 3; axis++) if (a.shift[axis] !== b.shift[axis]) return a.shift[axis] - b.shift[axis];
  return 0;
}
