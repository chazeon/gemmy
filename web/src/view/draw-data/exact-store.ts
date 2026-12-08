import { type DrawingStore } from "@/build/engine/drawing-store";
import { type RunScene, type RunSegment, type RunStreamHeader, runOf } from "@/build/engine/run-types";
import { RANGE_COLLECTIONS, type RangeCollection, type RangePayload, type RunRange } from "@/build/motion/run-protocol";
import { ExactColumns, RangeDefinitions } from "./exact-columns";
import { type ExactNames } from "./exact-names";

type Pickable = "atoms" | "bonds" | "polyhedra" | "clusters";
type RecordOf<K extends RangeCollection> = RunScene[K][number];
export type ExactTables = { [K in RangeCollection]: ExactColumns<K> };
type Books = { [K in RangeCollection]: RangeDefinitions<K> };

export interface PublicationStore {
  readonly frames: DrawingStore;
  readonly metadata: RunScene;
  record<K extends Pickable | "points">(collection: K, key: string, frame: number): RecordOf<K> | undefined;
  copies<K extends Pickable>(collection: K, entity: string, frame: number): readonly RecordOf<K>[];
  segment<K extends RangeCollection>(collection: K, key: string, frame: number): RunSegment<RangePayload<K>> | null;
  spans<K extends RangeCollection>(
    collection: K,
    key: string,
    interval: { from: number; to: number },
  ): Iterable<RunSegment<RangePayload<K>>>;
  hostKeys(point: string, frame: number): Iterable<string>;
  bondKeys?(point: string, frame: number): Iterable<string>;
  sampled(frame: number): RunScene;
}

// Owns the installed blocks, frame index, and definition lifetimes for one exact revision.
export class ExactStore implements PublicationStore {
  readonly metadata: RunScene;
  private readonly warningsByRange: (readonly string[] | undefined)[] = [];
  private readonly publishers = new Map<number, Books>();
  readonly blocks = new Map<number, ExactTables>();
  private readonly byFrame: (ExactTables | undefined)[] = [];
  private pointLinks?: {
    block: ExactTables;
    hosts: Map<string, Set<string>>;
    bonds: Map<string, Set<string>>;
  };

  constructor(
    header: Omit<RunStreamHeader, "kind">,
    readonly frames: DrawingStore,
    private readonly names?: ExactNames,
  ) {
    this.metadata = runOf(header);
  }

  // Stage new paint spans and materials while the installed layout keeps reading its original store.
  forkPaint(tables: Iterable<ExactTables>): { store: ExactStore; replacements: Map<ExactTables, ExactTables> } {
    const store = new ExactStore(this.metadata, this.frames, this.names);
    Object.assign(store.metadata, this.metadata, { materials: { ...this.metadata.materials } });
    for (const [publisher, books] of this.publishers) store.publishers.set(publisher, books);
    const replacements = new Map<ExactTables, ExactTables>();
    for (const block of tables) {
      const copy = Object.fromEntries(RANGE_COLLECTIONS.map((name) => [name, block[name].forkPaint()])) as ExactTables;
      replacements.set(block, copy);
    }
    for (const [first, block] of this.blocks) {
      store.blocks.set(first, replacements.get(block)!);
      store.warningsByRange[first] = this.warningsByRange[first];
    }
    this.byFrame.forEach((block, frame) => {
      if (block !== undefined) store.byFrame[frame] = replacements.get(block)!;
    });
    return { store, replacements };
  }

  // A block takes ownership of the transferred columns and points its frames at them.
  adopt({ from, to, delta, publisher }: Pick<RunRange, "from" | "to" | "delta" | "publisher">): ExactTables {
    let books = this.publishers.get(publisher);
    if (books === undefined) {
      books = Object.fromEntries(RANGE_COLLECTIONS.map((name) => [name, new RangeDefinitions(this.names)])) as Books;
      this.publishers.set(publisher, books);
    }
    const block = Object.fromEntries(
      RANGE_COLLECTIONS.map((name) => [name, new ExactColumns(delta[name], books[name])]),
    ) as ExactTables;
    const run = this.metadata;
    run.frameCount = Math.max(run.frameCount, to);
    run.lattice = putFrames(run.lattice, delta.lattice, { offset: from * 9, count: run.frameCount * 9 });
    const vectors = { offset: from * 3, count: run.frameCount * 3 };
    run.origin = putFrames(run.origin, delta.origin, vectors);
    run.translation = putFrames(run.translation, delta.translation, vectors);
    Object.assign(run.materials, delta.materials);
    this.warningsByRange[from] = delta.warnings;
    for (let frame = from; frame < to; frame++) this.byFrame[frame] = block;
    this.blocks.set(from, block);
    return block;
  }

  // A layout may outlive replacement. Release this block without clearing a successor's frame entries.
  drop({ from, to }: { from: number; to: number }, block: ExactTables): void {
    for (const columns of Object.values(block)) columns.release();
    if (this.blocks.get(from) === block) {
      this.blocks.delete(from);
      this.warningsByRange[from] = undefined;
    }
    if (this.pointLinks?.block === block) this.pointLinks = undefined;
    for (let frame = from; frame < to; frame++) if (this.byFrame[frame] === block) this.byFrame[frame] = undefined;
  }

  orderWarnings(): void {
    this.metadata.warnings = [...new Set(this.warningsByRange.flatMap((warnings) => warnings ?? []))];
  }

  segment<K extends RangeCollection>(collection: K, key: string, frame: number): RunSegment<RangePayload<K>> | null {
    const table = this.byFrame[frame]?.[collection] as ExactColumns<K> | undefined;
    const index = table?.index(key);
    return index === undefined ? null : table!.at(index, frame);
  }

  spans<K extends RangeCollection>(
    collection: K,
    key: string,
    { from }: { from: number; to: number },
  ): Iterable<RunSegment<RangePayload<K>>> {
    const table = this.byFrame[from]?.[collection] as ExactColumns<K> | undefined;
    const index = table?.index(key);
    return index === undefined ? [] : table!.spans(index);
  }

  record<K extends Pickable | "points">(collection: K, key: string, frame: number): RecordOf<K> | undefined {
    const table = this.byFrame[frame]?.[collection] as ExactColumns<K> | undefined;
    const index = table?.index(key);
    return index === undefined ? undefined : sampled(table!, index, frame);
  }

  copies<K extends Pickable>(collection: K, entity: string, frame: number): RecordOf<K>[] {
    const table = this.byFrame[frame]?.[collection] as ExactColumns<K> | undefined;
    if (table === undefined) return [];
    const out: RecordOf<K>[] = [];
    for (let index = 0; index < table.length; index++) {
      const record = table.record(index);
      if (entityOf(record) === entity) out.push(sampled(table, index, frame));
    }
    return out;
  }

  hostKeys(point: string, frame: number): Iterable<string> {
    return this.linksAt(frame)?.hosts.get(point) ?? [];
  }

  bondKeys(point: string, frame: number): Iterable<string> {
    return this.linksAt(frame)?.bonds.get(point) ?? [];
  }

  private linksAt(frame: number) {
    const block = this.byFrame[frame];
    if (block === undefined) return;
    if (this.pointLinks?.block === block) return this.pointLinks;
    this.pointLinks = {
      block,
      hosts: links(block.polyhedra, (payload) => payload.ligands),
      bonds: links(block.bonds, (payload) => payload.points),
    };
    return this.pointLinks;
  }

  sampled(frame: number): RunScene {
    const run = { ...this.metadata };
    const block = this.byFrame[frame];
    if (block === undefined) return run;
    for (const name of RANGE_COLLECTIONS) {
      const table = block[name] as ExactColumns<RangeCollection>;
      const records: RecordOf<RangeCollection>[] = [];
      for (let index = 0; index < table.length; index++) {
        const record = sampled(table, index, frame);
        if (record.segments.length > 0) records.push(record);
      }
      Object.assign(run, { [name]: records });
    }
    return run;
  }
}

function links<K extends RangeCollection>(
  table: ExactColumns<K>,
  pointsOf: (payload: RangePayload<K>) => readonly string[],
) {
  const links = new Map<string, Set<string>>();
  for (let index = 0; index < table.length; index++) {
    const { key } = table.record(index);
    for (const { payload } of table.spans(index)) {
      for (const point of pointsOf(payload)) {
        const keys = links.get(point);
        if (keys === undefined) links.set(point, new Set([key]));
        else keys.add(key);
      }
    }
  }
  return links;
}

function sampled<K extends RangeCollection>(table: ExactColumns<K>, index: number, frame: number): RecordOf<K> {
  const span = table.at(index, frame);
  return { ...table.record(index), segments: span === null ? [] : [span] } as RecordOf<K>;
}

function entityOf(record: { key: string }): string {
  return "entity" in record ? (record.entity as string) : record.key.slice(0, record.key.indexOf("@"));
}

function putFrames(
  previous: Float64Array,
  frames: Float64Array,
  { offset, count }: { offset: number; count: number },
): Float64Array {
  let backing = new Float64Array(previous.buffer);
  if (count > backing.length) {
    backing = new Float64Array(Math.max(count, backing.length * 2));
    backing.set(previous);
  }
  backing.set(frames, offset);
  return backing.subarray(0, count);
}
