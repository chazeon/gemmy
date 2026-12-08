import { parseImageKey } from "../image-key";
// The merge of per-frame documents into the unstyled run (phase-4 contract §5.2, R11.4, R13.1 and 2, R27.3): each key's
// records become one run record whose segments are the maximal frame runs with an equal payload and equal style facts, so a
// segment splits where either changes. The records are added frame by frame (RunBuilder), so the streaming compile and the
// whole run share this one merge; style-run.ts joins the segments by resolved payload. Pure.

import { BondAnchors } from "@/build/engine/bond-anchors";
import { pairDistance } from "@/build/engine/run-graph";
import { type RunFrame } from "@/build/engine/run-images";
import {
  type PointPayload,
  type RunFrames,
  type RunHeader,
  type RunPoint,
  type RunTopology,
} from "@/build/engine/run-types";
import {
  type ArrowFacts,
  type AtomFacts,
  type BondFacts,
  type ClusterFacts,
  type FrameDraft,
  type HullFacts,
} from "@/build/engine/style-facts";
import { type FactSegment, type UnstyledRun } from "@/build/engine/style-run";
import { type AtomImage } from "@/build/engine/types";
import { type StructureKind } from "@/build/schemes/structure-kind";
import { sameValue } from "@/core/lib/same-value";
import { type Frame } from "@/core/model/frames";
import {
  type Arrow,
  type Atom,
  type Bond,
  type Cluster,
  type Polyhedron,
  type Scene,
  type Topology,
} from "@/core/model/scene";
import { type Material } from "@/core/model/scene-shapes";

// The header inputs the documents do not carry (§5.2): the run's rules, boxes, comment and window, t(k) (flat, 3 per frame) and
// the structure kind the repaint reads.
export type RunInputs = Pick<
  RunHeader,
  "rules" | "bondReach" | "made_up_box" | "source_comment" | "window" | "warnings"
> & {
  translation: Float64Array;
  kind: StructureKind;
  bondGeometry?: { window: number; frames: readonly RunFrame[] };
};

// A key's merged record: its static fields and its segments in frame order, each with the facts it was resolved from (a record
// with no look has none: `undefined`).
export interface Merged<Statics, Payload, Facts> {
  key: string;
  statics: Statics;
  segments: FactSegment<Payload, Facts>[];
}

// The record without the named fields, typed as what remains.
function without<T extends object, K extends keyof T>(record: T, ...keys: K[]): Omit<T, K> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => !keys.includes(name as K))) as Omit<T, K>;
}

// A point's static fields: an atom image's atom and shift (parsed from its key), or a computed point's members, the members
// of its cluster (the key after "c:" is the cluster's key: its rule, then its members).
interface PointStatics {
  image: AtomImage | null;
  members: string[];
}

function pointStatics(key: string): PointStatics {
  if (key.startsWith("c:")) return { image: null, members: key.slice(2).split("|").slice(1) };
  return { image: parseImageKey(key), members: [] };
}

// One collection of the run being merged: the records by key in first-appearance order, and the records frames touched since
// the last `takeTouched` (the streaming compile reads them).
export class Collection<Statics, Payload, Facts> {
  readonly records = new Map<string, Merged<Statics, Payload, Facts>>();
  private touched = new Set<Merged<Statics, Payload, Facts>>();

  constructor(private readonly name: string) {}

  // Adds a record of frame k. Static fields must agree on every frame; a key appearing twice on a frame is an error. A segment
  // extends while the payload and the facts stay equal, and a key absent on a frame starts a new segment when it returns.
  add(
    k: number,
    key: string,
    {
      statics,
      payload,
      facts,
      measure,
      firstLength,
    }: { statics: Statics; payload: Payload; facts: Facts; measure?: () => number; firstLength?: number },
  ): void {
    const span = () =>
      measure === undefined
        ? { start: k, end: k + 1 }
        : { start: k, end: k + 1, firstLength: firstLength ?? measure() };
    const entry = this.records.get(key);
    if (entry === undefined) {
      const created = { key, statics, segments: [{ run: span(), payload, facts }] };
      this.records.set(key, created);
      this.touched.add(created);
      return;
    }
    const last = entry.segments[entry.segments.length - 1];
    // The builder's segments are all closed (the delta form with open ends is made from them: run-stream.ts).
    const end = last.run.end as number;
    if (end > k) throw new Error(`${this.name} "${key}" appears twice on frame ${k}`);
    if (!sameValue(entry.statics, statics))
      throw new Error(`${this.name} "${key}": a static field differs on frame ${k}`);
    if (
      end === k &&
      (firstLength === undefined || firstLength === last.run.firstLength) &&
      sameValue(last.payload, payload) &&
      sameValue(last.facts, facts)
    )
      last.run.end = k + 1;
    else entry.segments.push({ run: span(), payload, facts });
    this.touched.add(entry);
  }

  // The records touched since the last call, in the order they were first touched.
  takeTouched(): Merged<Statics, Payload, Facts>[] {
    const taken = [...this.touched];
    this.touched = new Set();
    return taken;
  }

  all(): Merged<Statics, Payload, Facts>[] {
    return [...this.records.values()];
  }
}

// The payload types of the records, which sample.ts and run-types.ts name.
type AtomPayload = Omit<Atom, "key">;
type BondPayload = DistributiveOmit<Bond, "key" | "entity" | "rule">;
type PolyhedronPayload = Omit<Polyhedron, "key" | "entity" | "rule">;
type ClusterPayload = Omit<Cluster, "key" | "entity" | "rule">;
type ArrowPayload = Omit<Arrow, "key" | "entity">;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

// The run's records frame by frame. A frame's document and its facts go in with `addFrame`; `toRun` reads the merge.
export class RunBuilder {
  readonly points = new Collection<PointStatics, PointPayload, undefined>("point");
  readonly topologies = new Collection<Record<string, never>, Omit<Topology, "key">, undefined>("topology");
  readonly atoms = new Collection<Record<string, never>, AtomPayload, AtomFacts>("atom");
  readonly bonds = new Collection<{ entity: string; rule: number }, BondPayload, BondFacts>("bond");
  readonly polyhedra = new Collection<{ entity: string; rule: number }, PolyhedronPayload, HullFacts>("polyhedron");
  readonly clusters = new Collection<{ entity: string; rule: number }, ClusterPayload, ClusterFacts>("cluster");
  readonly arrows = new Collection<{ entity: string }, ArrowPayload, ArrowFacts>("arrow");
  // The materials the frames used, united: an id names its definition (R13.1), so a repeated id must repeat it.
  readonly materials: Record<string, Material> = {};

  private readonly anchors: BondAnchors<string>;

  constructor(private readonly geometry?: RunInputs["bondGeometry"]) {
    this.anchors = new BondAnchors(geometry?.window);
  }

  // Adds frame k (the frames come in order, each once).
  addFrame(k: number, { doc, facts }: FrameDraft): void {
    for (const point of doc.points) {
      const payload = without(point, "key", "position", "fractional") as PointPayload;
      this.points.add(k, point.key, { statics: pointStatics(point.key), payload, facts: undefined });
    }
    for (const topology of doc.topologies) {
      this.topologies.add(k, topology.key, { statics: {}, payload: without(topology, "key"), facts: undefined });
    }
    for (const atom of doc.atoms) {
      this.atoms.add(k, atom.key, {
        statics: {},
        payload: without(atom, "key"),
        facts: factsOf(facts.atoms, atom.key),
      });
    }
    const byKey = new Map(doc.points.map((point) => [point.key, point.position]));
    this.anchors.start(k);
    for (const bond of doc.bonds) {
      const payload = without(bond as Bond, "key", "entity", "rule") as BondPayload;
      const measure = () => {
        if (this.geometry !== undefined) {
          const [a, b] = bond.points.map(parseImageKey);
          return pairDistance(this.geometry.frames[k], {
            i: a.atom,
            j: b.atom,
            S: [b.n[0] - a.n[0], b.n[1] - a.n[1], b.n[2] - a.n[2]],
          });
        }
        const a = byKey.get(bond.points[0])!;
        const b = byKey.get(bond.points[1])!;
        return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      };
      this.bonds.add(k, bond.key, {
        statics: { entity: bond.entity, rule: bond.rule },
        payload,
        facts: factsOf(facts.bonds, bond.key),
        measure,
        firstLength: this.anchors.window === undefined ? undefined : this.anchors.length(bond.key, measure),
      });
    }
    for (const polyhedron of doc.polyhedra) {
      const payload = without(polyhedron, "key", "entity", "rule");
      const statics = { entity: polyhedron.entity, rule: polyhedron.rule };
      this.polyhedra.add(k, polyhedron.key, { statics, payload, facts: factsOf(facts.polyhedra, polyhedron.key) });
    }
    for (const cluster of doc.clusters) {
      const payload = without(cluster, "key", "entity", "rule");
      const statics = { entity: cluster.entity, rule: cluster.rule };
      this.clusters.add(k, cluster.key, { statics, payload, facts: factsOf(facts.clusters, cluster.key) });
    }
    for (const arrow of doc.arrows) {
      const payload = without(arrow, "key", "entity");
      this.arrows.add(k, arrow.key, {
        statics: { entity: arrow.entity },
        payload,
        facts: factsOf(facts.arrows, arrow.key),
      });
    }
    this.addMaterials(doc);
  }

  private addMaterials(doc: Scene): void {
    for (const [id, material] of Object.entries(doc.materials)) {
      if (Object.hasOwn(this.materials, id) && !sameValue(this.materials[id], material)) {
        throw new Error(`material "${id}" names two definitions`);
      }
      this.materials[id] = material;
    }
  }

  // The unstyled run of the frames added so far: `frames` are those frames, `inputs` the header and t(k) for them.
  toRun(frames: RunFrames, inputs: RunInputs): UnstyledRun {
    const record = <S extends object, P, F>(entry: Merged<S, P, F>) => ({
      key: entry.key,
      ...entry.statics,
      segments: entry.segments,
    });
    return {
      frameCount: frames.length,
      rules: inputs.rules,
      bondReach: inputs.bondReach,
      materials: this.materials,
      made_up_box: inputs.made_up_box,
      source_comment: inputs.source_comment,
      window: inputs.window,
      warnings: inputs.warnings,
      kind: inputs.kind,
      bondWindow: inputs.bondGeometry?.window,
      lattice: perFrame(frames, 9, (frame) => frame.cell.lattice),
      origin: perFrame(frames, 3, (frame) => frame.cell.origin),
      translation: inputs.translation,
      points: this.points
        .all()
        .map((entry): RunPoint => ({ key: entry.key, ...entry.statics, segments: plainSegments(entry) })),
      topologies: this.topologies
        .all()
        .map((entry): RunTopology => ({ key: entry.key, segments: plainSegments(entry) })),
      atoms: this.atoms.all().map(record),
      bonds: this.bonds.all().map(record),
      polyhedra: this.polyhedra.all().map(record),
      clusters: this.clusters.all().map(record),
      arrows: this.arrows.all().map(record),
    };
  }
}

// A record with no look: its segments without the (absent) facts.
function plainSegments<S, P>(entry: Merged<S, P, undefined>): { run: FactSegment<P, undefined>["run"]; payload: P }[] {
  return entry.segments.map(({ run, payload }) => ({ run, payload }));
}

// The facts of the record a frame's document holds under a key.
function factsOf<F>(facts: ReadonlyMap<string, F>, key: string): F {
  const found = facts.get(key);
  if (found === undefined) throw new Error(`no style facts for "${key}"`);
  return found;
}

// A flat per-frame array: `width` numbers a frame, read from each frame.
function perFrame(frames: RunFrames, width: number, read: (frame: Frame) => ArrayLike<number>): Float64Array {
  const out = new Float64Array(frames.length * width);
  frames.forEach((frame, k) => {
    out.set(read(frame), k * width);
  });
  return out;
}

// The unstyled run of N per-frame drafts (drafts[k] is frame k's): the records of each collection merged by key, the materials
// united, and the cell and origin read from the frames. Positions are not kept: sampling computes them.
export function mergeFrames(drafts: readonly FrameDraft[], frames: RunFrames, inputs: RunInputs): UnstyledRun {
  const builder = new RunBuilder(inputs.bondGeometry);
  drafts.forEach((draft, k) => {
    builder.addFrame(k, draft);
  });
  return builder.toRun(frames, inputs);
}
