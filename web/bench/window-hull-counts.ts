import { type RecordDelta, type RunDelta, type RunPolyhedron, type RunTopology } from "@/build/engine/run-types";
import { writesOf } from "../test/support/segment-writes";

type FaceSet = ReadonlySet<string>;
type HullRecord = RunPolyhedron | RunTopology;

interface Changes<Payload> {
  removed: string[];
  added: [string, Payload][];
}

class FrameChanges<Payload> {
  readonly events = new Map<number, Changes<Payload>>();

  private at(frame: number): Changes<Payload> {
    let changes = this.events.get(frame);
    if (changes === undefined) {
      changes = { removed: [], added: [] };
      this.events.set(frame, changes);
    }
    return changes;
  }

  append<R extends HullRecord>(
    updates: RecordDelta<R>[],
    from: number,
    decode: (record: Omit<R, "segments">, payload: R["segments"][number]["payload"]) => [string, Payload] | null,
  ): void {
    for (const { record, writes } of updates) {
      for (const { start, end, payload } of writesOf(writes)) {
        const entry = decode(record, payload);
        if (entry === null) continue;
        if (end !== null) this.at(end).removed.push(entry[0]);
        if (start >= from) this.at(start).added.push(entry);
      }
    }
  }
}

class DrawingChanges {
  readonly hulls = new FrameChanges<string>();
  readonly topologies = new FrameChanges<FaceSet>();
}

class Drawing {
  readonly hulls = new Map<string, string>();
  readonly topologies = new Map<string, FaceSet>();

  step(changes: DrawingChanges, frame: number): void {
    apply(this.hulls, changes.hulls.events.get(frame));
    apply(this.topologies, changes.topologies.events.get(frame));
  }
}

function apply<Payload>(state: Map<string, Payload>, changes?: Changes<Payload>): void {
  if (changes === undefined) return;
  for (const key of changes.removed) state.delete(key);
  for (const [key, value] of changes.added) state.set(key, value);
}

type Topology = RunTopology["segments"][number]["payload"];

function facesOf({ points, faces }: Topology): FaceSet {
  return new Set(faces.map((face) => orientedFace(face.map((i) => points[i]))));
}

function orientedFace(points: string[]): string {
  let first = 0;
  for (let i = 1; i < points.length; i++) if (points[i] < points[first]) first = i;
  return [...points.slice(first), ...points.slice(0, first)].join("|");
}

// Compare drawn oriented faces by center image and rule. The external record key does not enter the drawing comparison.
function sameDrawing(before: Drawing, after: Drawing): boolean {
  if (before.hulls.size !== after.hulls.size) return false;
  for (const [owner, topology] of after.hulls) {
    const previousTopology = before.hulls.get(owner);
    if (previousTopology === undefined) return false;
    const previous = before.topologies.get(previousTopology)!;
    const faces = after.topologies.get(topology)!;
    if (faces.size !== previous.size) return false;
    for (const face of faces) if (!previous.has(face)) return false;
  }
  return true;
}

// Keep baseline transitions and compare subsequent passes as their hulls are published.
export class HullCounts {
  readonly changes = new DrawingChanges();
  private readonly before = new Drawing();
  private readonly after = new Drawing();
  frames = 0;
  different = 0;

  constructor(private readonly baseline?: DrawingChanges) {}

  apply(delta: RunDelta): void {
    this.changes.topologies.append<RunTopology>(delta.topologies, this.frames, ({ key }, payload) =>
      payload.kind === "hull" ? [key, facesOf(payload)] : null,
    );
    this.changes.hulls.append<RunPolyhedron>(delta.polyhedra, this.frames, ({ rule }, { center, topology }) => [
      `${center}|${rule}`,
      topology,
    ]);

    if (this.baseline !== undefined) {
      for (let k = this.frames; k < delta.frameCount; k++) {
        this.before.step(this.baseline, k);
        this.after.step(this.changes, k);
        this.changes.hulls.events.delete(k);
        this.changes.topologies.events.delete(k);
        this.different += Number(!sameDrawing(this.before, this.after));
      }
    }
    this.frames = delta.frameCount;
  }
}
