import { type SceneConfig } from "@/build/config/config";
import { type RunScene, type RunSegment } from "@/build/engine/run-types";
import { type FactSegment, runPainter, type UnstyledRun } from "@/build/engine/style-run";
import { sameValue } from "@/core/lib/same-value";

// The record with each segment's payload made again from the segment.
function remade<R extends { segments: FactSegment<unknown, unknown>[] }, Q>(
  record: R,
  payload: (segment: R["segments"][number]) => Q,
): Omit<R, "segments"> & { segments: FactSegment<Q, R["segments"][number]["facts"]>[] } {
  return { ...record, segments: record.segments.map((segment) => ({ ...segment, payload: payload(segment) })) };
}

// The run with its look resolved under a config (the paint pass): every record's payload from its facts through the rule book,
// the materials those payloads use, and nothing else changed. The scheme table is the config's scheme for the run's kind.
export function paintRun(run: UnstyledRun, config: SceneConfig, drawing = false): UnstyledRun {
  const paint = runPainter(config, run.kind);
  return {
    ...run,
    atoms: run.atoms.map((record) => remade(record, paint.atoms)),
    bonds: run.bonds
      .filter((record) => drawing || config.bonds[record.rule].visible)
      .map((record) => remade(record, paint.bonds)),
    polyhedra: run.polyhedra
      .filter((record) => config.polyhedra[record.rule].visible)
      .map((record) => remade(record, paint.polyhedra)),
    clusters: run.clusters
      .filter((record) => config.clusters[record.rule].visible)
      .map((record) => remade(record, paint.clusters)),
    arrows: run.arrows.map((record) => remade(record, paint.arrows)),
    materials: Object.fromEntries(paint.materials),
  };
}

// The record's segments with adjacent frame runs of an equal payload joined, and the facts dropped.
export function joinSegments<P>(segments: Iterable<RunSegment<P>>, preserveLength: boolean): RunSegment<P>[] {
  const out: RunSegment<P>[] = [];
  for (const { run, payload } of segments) {
    const last = out[out.length - 1];
    if (
      last !== undefined &&
      last.run.end === run.start &&
      (!preserveLength || last.run.firstLength === run.firstLength) &&
      sameValue(last.payload, payload)
    ) {
      last.run = { ...last.run, end: run.end };
    } else {
      out.push({ run: { ...run }, payload });
    }
  }
  return out;
}

function withJoined<R extends { segments: readonly RunSegment<unknown>[] }>(
  records: readonly R[],
  preserveLength = false,
) {
  return records.map((record) => ({ ...record, segments: joinSegments(record.segments, preserveLength) }));
}

// The run the page reads: the unstyled run with segments joined by resolved payload, so a record's segments are the maximal
// frame runs of one look and the facts no longer split them.
export function joinRun(run: UnstyledRun): RunScene {
  const { kind: _kind, bondWindow, ...scene } = run;
  return {
    ...scene,
    atoms: withJoined(run.atoms),
    bonds: withJoined(run.bonds, bondWindow !== undefined),
    polyhedra: withJoined(run.polyhedra),
    clusters: withJoined(run.clusters),
    arrows: withJoined(run.arrows),
  } as RunScene;
}
