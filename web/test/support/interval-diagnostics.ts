// biome-ignore-all lint/complexity/useLiteralKeys: Diagnostics inspect the producer without exporting its internals.
// Ordered interval diagnostics used by the oracle and the developer benchmarks.
import { type SceneConfig } from "@/build/config/config";
import { IntervalStream as IntervalProducer, type openIntervalStream as open } from "@/build/engine/interval-run";
import { type IntervalCore } from "@/build/engine/interval-step";
import { type RunScene, type RunStreamHeader } from "@/build/engine/run-types";
import { frameOneContext, seedStream } from "@/build/engine/stream-seed";
import { type StageStream } from "@/build/engine/stream-stages";
import { type PaintContext, paintContextOf } from "@/build/engine/style-paint";
import { type UnstyledRun } from "@/build/engine/style-run";
import { elementTableOf } from "@/build/schemes/color-schemes";
import { schemeOfKind, structureKindOf } from "@/build/schemes/structure-kind";
import { bufferBytes } from "./buffer-bytes";
import { includePublishedReach } from "./published-reach";
import { reopened } from "./reopened-run";
import { maskRuleDelta } from "./rule-visibility";
import { type RunDelta } from "./run-delta";
import { drain as drainSegments, openKeys, records, repaint } from "./segment-history";
import { joinRun, paintRun } from "./whole-run-style";

type RunParts = Pick<UnstyledRun, "bondWindow" | "warnings" | "lattice" | "origin" | "translation"> &
  Pick<RunStreamHeader, "rules" | "bondReach" | "made_up_box" | "source_comment" | "window"> & {
    count: number;
  };

// Build the fact segments read by paint and compared by the oracle.
export function unstyledOf(core: IntervalCore, parts: RunParts): UnstyledRun {
  const { stores } = core;
  const plain = (name: keyof typeof stores) =>
    records(stores[name], parts.count).map((record) => ({
      key: record.key,
      ...record.statics,
      segments: record.segments.map(({ run, payload }) => ({ run, payload })),
    }));
  const styled = (name: keyof typeof stores) =>
    records(stores[name], parts.count).map((record) => ({
      key: record.key,
      ...record.statics,
      segments: record.segments,
    }));
  const { count, ...header } = parts;
  const run = {
    ...header,
    frameCount: count,
    kind: structureKindOf(core.prepared.structure),
    materials: Object.fromEntries(core.paint.materials.materials),
    ...recordTables(stores, (_, name) => (name === "points" || name === "topologies" ? plain(name) : styled(name))),
  } as unknown as UnstyledRun;
  core.releaseWire();
  return run;
}

type Stores = IntervalCore["stores"];

function recordTables<T>(stores: Stores, read: (store: Stores[keyof Stores], name: keyof Stores) => T) {
  return Object.fromEntries((Object.keys(stores) as (keyof Stores)[]).map((name) => [name, read(stores[name], name)]));
}

function emptyDelta(frameCount: number, stores: Stores): RunDelta {
  const empty = new Float64Array(0);
  return {
    frameCount,
    lattice: empty,
    origin: empty,
    translation: empty,
    warnings: [],
    materials: {},
    ...recordTables(stores, () => []),
  } as unknown as RunDelta;
}

function concat(parts: readonly Float64Array[]): Float64Array {
  const out = new Float64Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export type IntervalStream = ReturnType<typeof openIntervalStream>["stream"];

export function openIntervalStream(...[source, firstFrame, options]: Parameters<typeof open>) {
  const started = performance.now();
  const seed = seedStream(source, firstFrame, options);
  const stream = new IntervalProducer(seed, options);
  const timings = { stream: 0, step: 0, drain: 0 };
  const step = stream["step"].bind(stream);
  stream["step"] = (stages) => {
    const started = performance.now();
    step(stages);
    timings.step += performance.now() - started;
  };
  stream.push([]);
  timings.stream = performance.now() - started;
  let masksRules = false;
  const sentMaterials = new Set<string>();
  let finalStats:
    | {
        metrics: Record<string, { touched: number; emitted: number; bytes: number }>;
        emitted: StageStream["emitted"];
        hullChecks: { evaluated: number; certified: number };
      }
    | undefined;
  function drain(first: number): RunDelta {
    const started = performance.now();
    const warnings = stream["warnings"].messages({ from: first, to: stream["count"] });
    const { stores } = stream["core"];
    const count = stream["count"];
    if (stream["clip"] !== undefined) return emptyDelta(count, stores);
    const delta = {
      frameCount: count,
      lattice: concat(stream["lattices"].slice(first)),
      origin: concat(stream["origins"].slice(first)),
      translation: Float64Array.from(stream["translations"].slice(first * 3)),
      warnings,
      materials: {},
      ...recordTables(stores, (store) => drainSegments(store)),
    } as unknown as RunDelta;
    if (masksRules) {
      maskRuleDelta(delta, stream["core"].paint, {
        sentMaterials,
        drawing: stream["core"].model.drawing,
      });
    } else {
      for (const [id, material] of stream["core"].paint.materials.materials) {
        if (sentMaterials.has(id)) continue;
        sentMaterials.add(id);
        delta.materials[id] = material;
      }
    }
    includePublishedReach(stream.header.bondReach, delta.bonds);
    stream["core"].releaseWire();
    timings.drain += performance.now() - started;
    return delta;
  }
  return {
    header: stream.header,
    frameOne: frameOneContext(seed),
    delta: drain(0),
    stream: {
      // Measure the interval engine and bench-only draining separately.
      get timings(): Record<string, number> {
        return { ...timings };
      },

      // What the stages emitted, by kind (the bench reports it beside the times).
      get emitted(): Record<string, number> {
        return { ...(stream["stages"]?.emitted ?? finalStats?.emitted) };
      },

      get metrics() {
        const stats = stream["stages"] === null ? finalStats : stageDiagnostics(stream["stages"]);
        return {
          ...stats?.metrics,
          step: metricsOf(stream["core"]),
          hullChecks: stats?.hullChecks,
        };
      },

      // A paint edit: nothing is searched or evaluated, the painted run's payloads replace the records' and the folds start over.
      restyle(config: SceneConfig): RunScene {
        const original = stream["core"].prepared.config;
        masksRules = (["bonds", "polyhedra", "clusters"] as const).some((kind) =>
          config[kind].some((rule, i) => !rule.visible && original[kind][i].visible),
        );
        const painted = paintRun(this.unstyledRun(), config, stream["core"].model.drawing);
        const ctx = paintContextOf(
          config,
          elementTableOf(schemeOfKind(config.scheme.atoms, structureKindOf(stream["core"].prepared.structure))),
        );
        repaintCore(stream["core"], ctx);
        sentMaterials.clear();
        for (const id of Object.keys(painted.materials)) sentMaterials.add(id);
        const { stores } = stream["core"];
        const keys = {
          atoms: openKeys(stores.atoms),
          bonds: openKeys(stores.bonds),
          polyhedra: openKeys(stores.polyhedra),
          clusters: openKeys(stores.clusters),
          arrows: openKeys(stores.arrows),
        };
        return reopened(joinRun(painted), {
          atoms: (key) => keys.atoms.has(key),
          bonds: (key) => keys.bonds.has(key),
          polyhedra: (key) => keys.polyhedra.has(key),
          clusters: (key) => keys.clusters.has(key),
          arrows: (key) => keys.arrows.has(key),
        });
      },

      unstyledRun(): UnstyledRun {
        return unstyledOf(stream["core"], {
          count: stream["count"],
          bondWindow: stream["bondWindow"],
          ...stream.header,
          warnings: stream["warnings"].messages(),
          lattice: concat(stream["lattices"]),
          origin: concat(stream["origins"]),
          translation: Float64Array.from(stream["translations"]),
        });
      },

      get through() {
        return stream.through;
      },
      push(frames: Parameters<typeof stream.push>[0]) {
        const first = stream["count"];
        const start = performance.now();
        stream.push(frames);
        timings.stream += performance.now() - start;
        return drain(first);
      },
      finish() {
        const first = stream["count"];
        const stages = stream["stages"]!;
        let delta!: RunDelta;
        const start = performance.now();
        stream.finish(() => {
          timings.stream += performance.now() - start;
          delta = drain(first);
          const { metrics, emitted, hullChecks } = stageDiagnostics(stages);
          finalStats = {
            metrics: Object.fromEntries(
              Object.entries(metrics).map(([name, counts]) => [name, { ...counts, bytes: 0 }]),
            ),
            emitted,
            hullChecks,
          };
        });
        return delta;
      },
      range(...parameters: Parameters<typeof stream.range>) {
        return stream.range(...parameters);
      },
    },
  };
}

function stageDiagnostics(stages: StageStream) {
  const skin = stages["skin"];
  const machines = stages["machines"];
  const partition = stages["partition"];
  const translation = stages["translation"];
  const { runs, units, placement } = stages["images"]!;
  const epochs = stages["epochs"];
  const { frames, emitted, stepped } = stages;
  const { evaluated, certified } = epochs;
  const partitionVersions = [
    ...partition["raw"].map((run) => run.atoms),
    ...partition.runs.map(({ version }) => version.atoms),
  ];
  const partitionBytes =
    partitionVersions.reduce(
      (bytes, atoms) => (atoms === partition["atoms"] ? bytes : bytes + atoms.byteLength),
      bufferBytes(partition),
    ) + partition["members"].reduce((bytes, atoms) => bytes + atoms.byteLength, 0);
  const frameBytes = frames["items"].reduce((bytes, frame) => bytes + bufferBytes(frame), 0);
  return {
    metrics: {
      search: { touched: skin.measured, emitted: skin.rebuilds, bytes: skin.bytesHeld },
      machines: {
        touched: machines.touched,
        emitted: machines.emitted,
        bytes: bufferBytes(machines["set"]) + bufferBytes(machines["set"].bank) + bufferBytes(machines["set"].pairs),
      },
      partition: { touched: partition.touched, emitted: partition.emitted, bytes: partitionBytes },
      translation: {
        touched: translation.translated,
        emitted: translation.translated,
        bytes: translation["reference"].members.byteLength,
      },
      images: { touched: units.tested, emitted: runs.emitted, bytes: bufferBytes(units) },
      placement: {
        touched: placement.touched,
        emitted: emitted.placed,
        bytes: bufferBytes(placement) + bufferBytes(placement["moved"]) + bufferBytes(placement["todo"]),
      },
      epochs: {
        touched: epochs.touched,
        emitted: emitted.occurrences,
        bytes: bufferBytes(epochs["dirty"]) + bufferBytes(epochs["readNow"]),
      },
      frameBuffer: { touched: frames.count, emitted: stepped, bytes: frameBytes },
    },
    emitted,
    hullChecks: { evaluated, certified },
  };
}

function metricsOf(core: IntervalCore) {
  let emitted = 0;
  let segments = 0;
  const { model } = core;
  const { bonds, arrows } = { bonds: core["bonds"], arrows: core["arrows"] };
  let bytes = [
    model.sites,
    model.coveredPairs,
    model.coveredCenters,
    model.faces,
    core["shownSites"],
    core["atomSites"],
    core["hullOwners"],
    core["hulls"]["table"],
    bonds,
    bonds.pulls,
    bonds.bonds,
    arrows,
    arrows["dirty"],
  ].reduce((bytes, owner) => bytes + bufferBytes(owner), 0);
  for (const store of Object.values(core["stores"])) {
    emitted += store.transitions;
    segments += store.segmentCount;
    bytes += bufferBytes(store);
  }
  return {
    touched:
      core["shownSites"].touched +
      core["atomSites"].touched +
      core["hullOwners"].touched +
      core["bonds"].pulls.touched +
      core["bonds"].bonds.touched +
      core["arrows"].touched,
    emitted,
    bytes,
    segments,
  };
}

function repaintCore(core: IntervalCore, paint: PaintContext): void {
  core.paint = paint;
  const { atoms, bonds, polyhedra, clusters, arrows } = core.stores;
  for (const store of [atoms, bonds, clusters, arrows]) repaint(store, core["resolve"]);
  repaint(polyhedra, core["resolveHull"]);
}
