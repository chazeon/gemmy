// Test-only (the interval engine's oracle tests): the comparisons. Each one returns the first difference it finds, naming the
// record key and the frame (or null when the two are the same), in a fixed order: the header, the per-frame arrays, the
// warnings, the materials, then the collections by canonical key, static fields and segments.
// Numbers compare with Object.is, so the payloads and the arrays are exact, -0 and NaN included.

// The stable order every comparison sorts both sides by (R52.1): the producers emit in any order, the tests sort.
export function compareId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareKey(a: { key: string }, b: { key: string }): number {
  return compareId(a.key, b.key);
}

import { type RunScene, type RunSegment } from "@/build/engine/run-types";
import { type Scene } from "@/core/model/scene";

export interface Difference {
  // What differs: a header field, a per-frame array, `warnings[i]`, a material id, or `<collection>[<key>]`.
  where: string;
  // The record's key, or null for the header, the arrays, the warnings and the materials.
  key: string | null;
  // The first frame the difference shows on, or null when it is on no frame in particular.
  frame: number | null;
  detail: string;
}

// The collections of a run, in the order the comparison walks them.
export const COLLECTIONS = ["points", "topologies", "atoms", "bonds", "polyhedra", "clusters", "arrows"] as const;
export type CollectionName = (typeof COLLECTIONS)[number];

interface KeyedRecord {
  key: string;
  segments: RunSegment<unknown>[];
}

// What diffRuns reads of a run: the run's own fields, or an unstyled run's (the same, with fact segments).
export type RunLike = Pick<
  RunScene,
  "rules" | "made_up_box" | "source_comment" | "window" | "bondReach" | "warnings" | "materials" | "frameCount"
> &
  Pick<RunScene, "lattice" | "origin" | "translation"> & { [name in CollectionName]: readonly KeyedRecord[] };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !ArrayBuffer.isView(value);
}

// The path of the first difference between two plain values (objects, arrays, numbers, strings, booleans, null, typed
// arrays), or null. A path reads `.field`, `[3]`; the empty string is the value itself.
export function firstPathDifference(actual: unknown, expected: unknown, path = ""): string | null {
  if (Object.is(actual, expected)) return null;
  if (ArrayBuffer.isView(actual) && ArrayBuffer.isView(expected)) {
    const a = actual as unknown as ArrayLike<number>;
    const b = expected as unknown as ArrayLike<number>;
    const length = Math.min(a.length, b.length);
    for (let i = 0; i < length; i++) if (!Object.is(a[i], b[i])) return `${path}[${i}]`;
    return a.length === b.length ? null : `${path}.length`;
  }
  if (Array.isArray(actual) && Array.isArray(expected)) {
    const length = Math.min(actual.length, expected.length);
    for (let i = 0; i < length; i++) {
      const inner = firstPathDifference(actual[i], expected[i], `${path}[${i}]`);
      if (inner !== null) return inner;
    }
    return actual.length === expected.length ? null : `${path}.length`;
  }
  if (isObject(actual) && isObject(expected) && !Array.isArray(actual) && !Array.isArray(expected)) {
    const names = [...new Set([...Object.keys(actual), ...Object.keys(expected)])];
    for (const name of names) {
      if (!(name in actual) || !(name in expected)) return `${path}.${name}`;
      const inner = firstPathDifference(actual[name], expected[name], `${path}.${name}`);
      if (inner !== null) return inner;
    }
    return null;
  }
  return path;
}

function valueAt(value: unknown, path: string): unknown {
  let at: unknown = value;
  for (const part of path.match(/\.[^.[\]]+|\[\d+\]/g) ?? []) {
    if (at === undefined || at === null) return at;
    at = (at as Record<string, unknown>)[part.startsWith("[") ? part.slice(1, -1) : part.slice(1)];
  }
  return at;
}

function show(value: unknown): string {
  if (ArrayBuffer.isView(value))
    return `${(value as { constructor: { name: string } }).constructor.name}(${(value as unknown as ArrayLike<number>).length})`;
  const text = JSON.stringify(value);
  return text === undefined ? String(value) : text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function detailOf(actual: unknown, expected: unknown, path: string): string {
  return `at ${path === "" ? "the value" : path}: ${show(valueAt(actual, path))} but expected ${show(valueAt(expected, path))}`;
}

// A difference between two values of a header field or a per-record field.
function plain(where: string, actual: unknown, expected: unknown): Difference | null {
  const path = firstPathDifference(actual, expected);
  return path === null ? null : { where, key: null, frame: null, detail: detailOf(actual, expected, path) };
}

// The first frame a per-frame array differs on (`width` numbers a frame), or a length difference at the shorter end.
function arrayDifference(name: string, actual: Float64Array, expected: Float64Array, width: number): Difference | null {
  const length = Math.min(actual.length, expected.length);
  for (let i = 0; i < length; i++) {
    if (Object.is(actual[i], expected[i])) continue;
    const frame = Math.floor(i / width);
    return {
      where: `${name}[frame ${frame}][${i % width}]`,
      key: null,
      frame,
      detail: `${actual[i]} but expected ${expected[i]}`,
    };
  }
  if (actual.length === expected.length) return null;
  const frame = Math.floor(length / width);
  return {
    where: `${name}.length`,
    key: null,
    frame,
    detail: `${actual.length / width} frames but expected ${expected.length / width}`,
  };
}

// The first frame two segment lists differ on: the first pair of segments whose run or payload differs (the earlier of the two
// starts, or of the two ends when only the end differs), or the start of the first segment one list has and the other has not.
function segmentDifference(
  actual: readonly RunSegment<unknown>[],
  expected: readonly RunSegment<unknown>[],
): { frame: number; detail: string } | null {
  const length = Math.min(actual.length, expected.length);
  for (let i = 0; i < length; i++) {
    const a = actual[i];
    const b = expected[i];
    if (a.run.start !== b.run.start || a.run.end !== b.run.end) {
      const frame =
        a.run.start !== b.run.start
          ? Math.min(a.run.start, b.run.start)
          : Math.min(a.run.end ?? b.run.start, b.run.end ?? a.run.start);
      return {
        frame,
        detail: `segment ${i} runs [${a.run.start}, ${a.run.end}) but expected [${b.run.start}, ${b.run.end})`,
      };
    }
    const firstLength = a.run.firstLength;
    const expectedLength = b.run.firstLength;
    // The oracle measures between Cartesian document points. The producer measures the fractional delta before conversion.
    if (
      firstLength !== expectedLength &&
      (firstLength === undefined || expectedLength === undefined || Math.abs(firstLength - expectedLength) > 1e-9)
    ) {
      return { frame: a.run.start, detail: `segment ${i} firstLength ${firstLength} but expected ${expectedLength}` };
    }
    const path = firstPathDifference(a.payload, b.payload);
    if (path !== null)
      return { frame: a.run.start, detail: `segment ${i} payload ${detailOf(a.payload, b.payload, path)}` };
  }
  if (actual.length === expected.length) return null;
  const extra = actual.length > expected.length ? actual[length] : expected[length];
  return {
    frame: extra.run.start,
    detail: `${actual.length} segments but expected ${expected.length} (the first extra starts at frame ${extra.run.start})`,
  };
}

function firstStart(record: KeyedRecord | undefined): number | null {
  return record === undefined || record.segments.length === 0 ? null : record.segments[0].run.start;
}

// One collection: the ordered keys, then each record's static fields and segments.
function collectionDifference(
  name: CollectionName,
  actual: readonly KeyedRecord[],
  expected: readonly KeyedRecord[],
): Difference | null {
  actual = [...actual].sort(compareKey);
  expected = [...expected].sort(compareKey);
  const length = Math.max(actual.length, expected.length);
  for (let i = 0; i < length; i++) {
    const a = actual[i];
    const b = expected[i];
    if (a?.key === b?.key) continue;
    const first = a === undefined || (b !== undefined && compareKey(a, b) > 0) ? b : a;
    return {
      where: `${name}[${i}]`,
      key: first.key,
      frame: firstStart(first),
      detail: `order: ${a === undefined ? "no record" : `"${a.key}"`} at ${i} but expected ${b === undefined ? "no record" : `"${b.key}"`}`,
    };
  }
  for (let i = 0; i < actual.length; i++) {
    const { segments: actualSegments, ...actualStatic } = actual[i];
    const { segments: expectedSegments, ...expectedStatic } = expected[i];
    const path = firstPathDifference(actualStatic, expectedStatic);
    if (path !== null) {
      return {
        where: `${name}[${actual[i].key}]`,
        key: actual[i].key,
        frame: firstStart(actual[i]),
        detail: `static field ${detailOf(actualStatic, expectedStatic, path)}`,
      };
    }
    const found = segmentDifference(actualSegments, expectedSegments);
    if (found !== null)
      return { where: `${name}[${actual[i].key}]`, key: actual[i].key, frame: found.frame, detail: found.detail };
  }
  return null;
}

// The first difference between two runs (header fields, per-frame arrays, warnings, materials, then the collections), or null.
export function diffRuns(actual: RunLike, expected: RunLike): Difference | null {
  if (actual.frameCount !== expected.frameCount) {
    return {
      where: "frameCount",
      key: null,
      frame: Math.min(actual.frameCount, expected.frameCount),
      detail: `${actual.frameCount} frames but expected ${expected.frameCount}`,
    };
  }
  for (const field of ["rules", "made_up_box", "source_comment", "window", "bondReach"] as const) {
    const found = plain(field, actual[field], expected[field]);
    if (found !== null) return found;
  }
  for (const [name, width] of [
    ["lattice", 9],
    ["origin", 3],
    ["translation", 3],
  ] as const) {
    const found = arrayDifference(name, actual[name], expected[name], width);
    if (found !== null) return found;
  }
  const actualWarnings = [...actual.warnings].sort(compareId);
  const expectedWarnings = [...expected.warnings].sort(compareId);
  const warnings = Math.max(actualWarnings.length, expectedWarnings.length);
  for (let i = 0; i < warnings; i++) {
    if (actualWarnings[i] !== expectedWarnings[i]) {
      return {
        where: `warnings[${i}]`,
        key: null,
        frame: null,
        detail: `${JSON.stringify(actualWarnings[i])} but expected ${JSON.stringify(expectedWarnings[i])}`,
      };
    }
  }
  const ids = Object.keys(actual.materials).sort(compareId);
  const expectedIds = Object.keys(expected.materials).sort(compareId);
  const materials = Math.max(ids.length, expectedIds.length);
  for (let i = 0; i < materials; i++) {
    if (ids[i] !== expectedIds[i]) {
      return {
        where: `materials order [${i}]`,
        key: ids[i] ?? expectedIds[i],
        frame: null,
        detail: `${ids[i]} but expected ${expectedIds[i]}`,
      };
    }
    const found = plain(`materials[${ids[i]}]`, actual.materials[ids[i]], expected.materials[ids[i]]);
    if (found !== null) return { ...found, key: ids[i] };
  }
  for (const name of COLLECTIONS) {
    const found = collectionDifference(name, actual[name], expected[name]);
    if (found !== null) return found;
  }
  return null;
}

const SCENE_COLLECTIONS = ["points", "topologies", "atoms", "bonds", "polyhedra", "clusters", "arrows"] as const;

// The first difference between two documents of one frame `k`: the fields, the ordered materials, then each collection's
// ordered keys and payloads. The frame named is `k`.
export function diffScenes(actual: Scene, expected: Scene, k: number): Difference | null {
  for (const field of Object.keys(actual) as (keyof Scene)[]) {
    if ((SCENE_COLLECTIONS as readonly string[]).includes(field) || field === "materials") continue;
    const found = plain(`scene.${field}`, actual[field], expected[field]);
    if (found !== null) return { ...found, frame: k };
  }
  const ids = Object.keys(actual.materials).sort(compareId);
  const expectedIds = Object.keys(expected.materials).sort(compareId);
  if (firstPathDifference(ids, expectedIds) !== null) {
    return {
      where: "scene.materials order",
      key: null,
      frame: k,
      detail: `${show(ids)} but expected ${show(expectedIds)}`,
    };
  }
  for (const id of ids) {
    const found = plain(`scene.materials[${id}]`, actual.materials[id], expected.materials[id]);
    if (found !== null) return { ...found, key: id, frame: k };
  }
  for (const name of SCENE_COLLECTIONS) {
    const a = [...actual[name]].sort(compareKey);
    const b = [...expected[name]].sort(compareKey);
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i++) {
      if (a[i]?.key !== b[i]?.key) {
        return {
          where: `scene.${name}[${i}]`,
          key: (a[i] ?? b[i]).key,
          frame: k,
          detail: `order: ${a[i] === undefined ? "no record" : `"${a[i].key}"`} but expected ${b[i] === undefined ? "no record" : `"${b[i].key}"`}`,
        };
      }
      const path = firstPathDifference(a[i], b[i]);
      if (path !== null)
        return { where: `scene.${name}[${a[i].key}]`, key: a[i].key, frame: k, detail: detailOf(a[i], b[i], path) };
    }
  }
  return null;
}

export function describeDifference(difference: Difference): string {
  const at = difference.frame === null ? "no frame" : `frame ${difference.frame + 1} (index ${difference.frame})`;
  return `first difference in ${difference.where}${difference.key === null ? "" : ` (key ${JSON.stringify(difference.key)})`}, ${at}: ${difference.detail}`;
}
