// The interval producer's parts (engine/intervals.ts, contributions.ts, interval-segments.ts) on small cases.
import { describe, expect, it } from "vitest";
import { Contributions } from "@/build/engine/contributions";
import { SegmentStore } from "@/build/engine/interval-segments";
import { boundaries, contains, fromRuns, intersect, subtract, toRuns, union } from "../support/oracle/intervals";
import { drain, openKeys } from "../support/segment-history";

const runs = (values: number[][]) => values.map(([start, end]) => ({ start, end }));

describe("intervals", () => {
  const a = fromRuns(
    runs([
      [0, 3],
      [5, 9],
    ]),
  );
  const b = fromRuns(
    runs([
      [2, 6],
      [8, 12],
    ]),
  );

  it("intersects, unites and subtracts frame runs", () => {
    expect(toRuns(intersect(a, b))).toEqual(
      runs([
        [2, 3],
        [5, 6],
        [8, 9],
      ]),
    );
    expect(toRuns(union(a, b))).toEqual(runs([[0, 12]]));
    expect(toRuns(subtract(a, b))).toEqual(
      runs([
        [0, 2],
        [6, 8],
      ]),
    );
  });

  it("says whether a frame is inside and where the runs start and end", () => {
    expect([0, 2, 3, 4, 5, 8, 9].map((frame) => contains(a, frame))).toEqual([
      true,
      true,
      false,
      false,
      true,
      true,
      false,
    ]);
    expect(boundaries(a)).toEqual([0, 3, 5, 9]);
  });
});

describe("contributions", () => {
  it("is live while any owner holds a key, and reports net flips only", () => {
    const sites = new Contributions();
    sites.replace([], [1, 2]);
    sites.step(2, 1);
    expect(sites.take()).toEqual({ born: [1, 2], died: [] });
    sites.replace([1, 2], [1]);
    expect(sites.isLive(2)).toBe(true);
    sites.step(2, -1);
    sites.step(2, 1);
    expect(sites.take()).toEqual({ born: [], died: [] });
    sites.step(2, -1);
    expect(sites.take()).toEqual({ born: [], died: [2] });
  });
});

describe("segment store", () => {
  const store = new SegmentStore<{ rule: number }, { v: number }, undefined>({
    describe: (id) => ({ key: id === 0 ? "a" : "b", statics: { rule: 0 } }),
  });
  const at = (frame: number, key: string, v: number | null) =>
    store.write(frame, {
      id: key === "a" ? 0 : 1,
      value: v === null ? null : { base: { v }, facts: undefined, paint: null },
      paint: () => null,
    });

  it("writes only what started or ended, an open segment with no end, and joins equal payloads", () => {
    at(0, "b", 1);
    at(0, "a", 1);
    const first = drain(store);
    expect(first.map((delta) => [delta.record.key, delta.isNew]).sort()).toEqual([
      ["a", true],
      ["b", true],
    ]);
    expect(first[0].writes).toEqual([{ start: 0, end: null, payload: { v: 1 } }]);
    at(1, "a", 1);
    at(1, "b", 2);
    const second = drain(store);
    expect(second.map((delta) => delta.record.key)).toEqual(["b"]);
    expect(second[0].writes).toEqual([
      { start: 0, end: 1, payload: { v: 1 } },
      { start: 1, end: null, payload: { v: 2 } },
    ]);
    at(2, "a", null);
    const third = drain(store);
    expect(third.map((delta) => [delta.record.key, delta.writes])).toEqual([
      ["a", [{ start: 0, end: 2, payload: { v: 1 } }]],
    ]);
    expect(openKeys(store).has("a")).toBe(false);
  });
});

it("packs only a piece's spans and picks up a record that restarts beyond a gap", () => {
  const store = new SegmentStore<object, { value: number }, undefined>({
    describe: (id) => ({ key: String(id), statics: {} }),
  });
  const write = (frame: number, value: number | null) =>
    store.write(frame, {
      id: 0,
      value: value === null ? null : { base: { value }, facts: undefined, paint: null },
      paint: () => null,
    });
  for (let frame = 0; frame < 32; frame++) write(frame, frame);
  write(32, null);
  const first = store.takeRange({ from: 30, to: 32, origin: 0, paint: false });
  expect(first.starts.length).toBe(2);
  expect(store.takeRange({ from: 32, to: 40, origin: 0, paint: false }).owners).toEqual(new Int32Array());
  write(42, 3);
  const later = store.takeRange({ from: 40, to: 45, origin: 0, paint: false });
  expect([...later.starts]).toEqual([42]);
  expect([...later.ends]).toEqual([45]);
  expect(later.definitions.values[later.variants[0] - later.definitions.first]).toEqual({ value: 3 });
});
