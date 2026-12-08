import { writesOf } from "./segment-writes";

// The reference append store for interval producer tests (phase-4 contract R37.1, R38.2): what the page installs from the worker's publications. A delta is
// applied in place, with the per-frame arrays in amortized-append buffers and the records appended or extended where they are,
// so a push costs time in its own frames and the records it touches. `view()` is the run as a `RunScene` that `sampleRun` and
// the slot layout read, with no copy of the records. `applyDelta` (run-types.ts) stays the pure reference: after every push the
// store's view equals it.

import { type FrameWindowPort } from "@/build/engine/frame-window";
import { type RunHeader, type RunScene, type RunSegment, segmentAt } from "@/build/engine/run-types";
import { warningKey } from "@/build/engine/run-warnings";
import { type RangePayload as Payload, type RangeCollection as StoreCollection } from "@/build/motion/run-protocol";
import { type DrawingPacket } from "@/build/trajectory/drawing-frames";
import { Growable } from "@/core/lib/growable";
import { type Material } from "@/core/model/scene-shapes";
import { DrawingStore } from "./drawing-store";
import { includePublishedReach } from "./published-reach";
import { recordWithHistory, storedHistory } from "./record-history";
import { type RecordDelta, type RunDelta } from "./run-delta";

type Restyle = Pick<RunScene, "materials" | "atoms" | "bonds" | "polyhedra" | "clusters" | "arrows">;

// What a run's header fixes for all its frames (the materials and warnings grow with the run).
export type StoreHeader = Pick<RunHeader, "rules" | "bondReach" | "made_up_box" | "source_comment" | "window">;

type Keyed = { key: string; segments: RunSegment<unknown>[] };

type Pickable = "atoms" | "bonds" | "polyhedra" | "clusters";
type RecordOf<K extends Pickable | "points"> = RunScene[K][number];

// Atom instance keys end in @ followed by the image shift. Their entity is the atom index.
function entityOf(record: Keyed): string {
  return "entity" in record ? (record.entity as string) : record.key.slice(0, record.key.indexOf("@"));
}

// One collection's records in first-appearance order, and where each key is.
class Records<R extends Keyed> {
  list: R[] = [];
  private at = new Map<string, number>();
  private byEntity = new Map<string, number[]>();

  constructor(private readonly entity?: (record: R) => string) {}

  get(key: string): R | undefined {
    const index = this.at.get(key);
    return index === undefined ? undefined : this.list[index];
  }

  // Entity indices are appended in the same order as the collection used by sampleRun.
  copies(entity: string): readonly R[] {
    return this.byEntity.get(entity)?.map((index) => this.list[index]) ?? [];
  }

  private remember(record: R, index: number): void {
    if (this.entity === undefined) return;
    const entity = this.entity(record);
    const copies = this.byEntity.get(entity);
    if (copies === undefined) this.byEntity.set(entity, [index]);
    else copies.push(index);
  }

  // Takes the delta's writes: a new record is appended, a known one is extended or replaced at its last segment, in place.
  write(deltas: readonly RecordDelta<R>[], join: boolean): void {
    for (const { record, isNew, writes } of deltas) {
      const key = (record as { key: string }).key;
      const index = this.at.get(key);
      const made = index === undefined || isNew ? recordWithHistory<R>(record) : this.list[index];
      const history = storedHistory(made);
      if (join) for (const write of writesOf(writes)) history.join(write, write.payload);
      else if (Array.isArray(writes)) for (const write of writes) history.write(write, write.payload);
      else history.writeColumns(writes);
      if (index === undefined) {
        this.at.set(key, this.list.length);
        this.remember(made, this.list.length);
        this.list.push(made);
      } else {
        this.list[index] = made;
      }
    }
  }

  // The collection made again from records, each with its own segment columns.
  take(records: readonly R[]): void {
    this.list = records.map(({ segments, ...fields }) => {
      const record = recordWithHistory<R>(fields);
      const history = storedHistory(record);
      for (const { run, payload } of segments) history.write(run, payload);
      return record;
    });
    this.at.clear();
    this.byEntity.clear();
    this.list.forEach((record, index) => {
      this.at.set(record.key, index);
      this.remember(record, index);
    });
  }
}

export class RunStore {
  // The page's frames, in file order: what a sample reads (sample.ts `RunFrames`).
  frames: DrawingStore;
  private header: StoreHeader;
  private frameCount = 0;
  private readonly lattice = new Growable(Float64Array);
  private readonly origin = new Growable(Float64Array);
  private readonly translation = new Growable(Float64Array);
  private readonly materials: Record<string, Material> = {};
  private warnings: string[] = [];
  private readonly warningKeys = new Set<string>();
  private readonly hosts = new Map<string, Set<string>>();
  private readonly points = new Records<RunScene["points"][number]>();
  private readonly topologies = new Records<RunScene["topologies"][number]>();
  private readonly atoms = new Records<RunScene["atoms"][number]>(entityOf);
  private readonly bonds = new Records<RunScene["bonds"][number]>(entityOf);
  private readonly polyhedra = new Records<RunScene["polyhedra"][number]>(entityOf);
  private readonly clusters = new Records<RunScene["clusters"][number]>(entityOf);
  private readonly arrows = new Records<RunScene["arrows"][number]>();

  constructor(header: StoreHeader, windowPort?: FrameWindowPort) {
    this.header = headerFields(header);
    this.frames = new DrawingStore(windowPort);
  }

  get metadata(): RunScene {
    return this.view();
  }

  sampled(): RunScene {
    return this.view();
  }

  segment<K extends StoreCollection>(collection: K, key: string, frame: number): RunSegment<Payload<K>> | null {
    const spans = this.spans(collection, key);
    return segmentAt(spans, frame);
  }

  spans<K extends StoreCollection>(collection: K, key: string): RunSegment<Payload<K>>[] {
    return this[collection].get(key)!.segments as RunSegment<Payload<K>>[];
  }

  canonical(_collection: StoreCollection, payload: object): object {
    return payload;
  }

  record<K extends Pickable | "points">(collection: K, key: string): RecordOf<K> | undefined {
    return this[collection].get(key) as RecordOf<K> | undefined;
  }

  copies<K extends Pickable>(collection: K, entity: string): readonly RecordOf<K>[] {
    return this[collection].copies(entity) as readonly RecordOf<K>[];
  }

  hostKeys(point: string): Iterable<string> {
    return this.hosts.get(point) ?? [];
  }

  private recordHosts(polyhedron: string, ligands: readonly string[]): void {
    for (const point of ligands) {
      const found = this.hosts.get(point);
      if (found === undefined) this.hosts.set(point, new Set([polyhedron]));
      else found.add(polyhedron);
    }
  }

  // A push: the delta's records and arrays are added in place, and the frames it was made from are kept beside them.
  apply(delta: RunDelta, frames: DrawingPacket | null = null, join = false): void {
    this.frames.add(frames);
    this.frameCount = delta.frameCount;
    this.lattice.append(delta.lattice);
    this.origin.append(delta.origin);
    this.translation.append(delta.translation);
    for (const warning of delta.warnings) {
      const key = warningKey(warning);
      if (!join || !this.warningKeys.has(key)) this.warnings.push(warning);
      this.warningKeys.add(key);
    }
    Object.assign(this.materials, delta.materials);
    this.points.write(delta.points, join);
    this.topologies.write(delta.topologies, join);
    this.atoms.write(delta.atoms, join);
    includePublishedReach(this.header.bondReach, delta.bonds);
    this.bonds.write(delta.bonds, join);
    this.polyhedra.write(delta.polyhedra, join);
    for (const { record, writes } of delta.polyhedra) {
      for (const { payload } of writesOf(writes)) this.recordHosts(record.key, payload.ligands);
    }
    this.clusters.write(delta.clusters, join);
    this.arrows.write(delta.arrows, join);
  }

  // A whole run over the same frames (a replaced or settled run): everything the store holds but the frames is taken from it.
  replace(run: RunScene): void {
    this.header = headerFields(run);
    this.frameCount = run.frameCount;
    this.lattice.replace(run.lattice);
    this.origin.replace(run.origin);
    this.translation.replace(run.translation);
    this.warnings = [...run.warnings];
    this.warningKeys.clear();
    for (const warning of run.warnings) this.warningKeys.add(warningKey(warning));
    this.setMaterials(run.materials);
    this.points.take(run.points);
    this.topologies.take(run.topologies);
    this.atoms.take(run.atoms);
    this.bonds.take(run.bonds);
    this.setPolyhedra(run.polyhedra);
    this.clusters.take(run.clusters);
    this.arrows.take(run.arrows);
  }

  // A paint edit: the look of every record and its materials, with the topology and the frames as they were.
  restyle(restyled: Restyle): void {
    this.setMaterials(restyled.materials);
    this.atoms.take(restyled.atoms);
    this.bonds.take(restyled.bonds);
    this.setPolyhedra(restyled.polyhedra);
    this.clusters.take(restyled.clusters);
    this.arrows.take(restyled.arrows);
  }

  private setPolyhedra(polyhedra: RunScene["polyhedra"]): void {
    this.polyhedra.take(polyhedra);
    this.hosts.clear();
    for (const polyhedron of polyhedra) {
      for (const { payload } of polyhedron.segments) this.recordHosts(polyhedron.key, payload.ligands);
    }
  }

  // The run as it stands, without copying its records. The per-frame arrays are views of the buffers, valid until the next apply.
  view(): RunScene {
    const { rules, bondReach, made_up_box, source_comment, window } = this.header;
    return {
      rules,
      bondReach,
      made_up_box,
      source_comment,
      window,
      frameCount: this.frameCount,
      materials: this.materials,
      warnings: this.warnings,
      lattice: this.lattice.view(),
      origin: this.origin.view(),
      translation: this.translation.view(),
      points: this.points.list,
      topologies: this.topologies.list,
      atoms: this.atoms.list,
      bonds: this.bonds.list,
      polyhedra: this.polyhedra.list,
      clusters: this.clusters.list,
      arrows: this.arrows.list,
    };
  }

  // The materials, kept as one object so a reader that holds it sees the change.
  private setMaterials(materials: Record<string, Material>): void {
    for (const id of Object.keys(this.materials)) delete this.materials[id];
    Object.assign(this.materials, materials);
  }
}

function headerFields({ rules, bondReach, made_up_box, source_comment, window }: StoreHeader): StoreHeader {
  return { rules, bondReach, made_up_box, source_comment, window };
}
