// The id hashmap (read/structure/normalize/ids.ts, R16): frame 1's ids in file order, rows in that order placed as they are and
// any other row by one lookup, and the failures a frame can break (a count, a missing id, a repeated id), in frame 1 and in a
// later frame. An id is text: these tests use integers, words and UUIDs, and "7" and "007" are different ids.
import { describe, expect, it } from "vitest";
import { type IdFailure, type IdIndex, idIndexOf, placeRows } from "@/read/structure/normalize/ids";
import { columnOfWords } from "@/read/structure/text-column";

function indexOf(ids: string[]): IdIndex {
  const result = idIndexOf(columnOfWords(ids), ids.length);
  if ("kind" in result) throw new Error(`frame 1 should index: ${result.text}`);
  return result;
}

// The atom of each row (row k is atom k when placeRows finds the rows in frame 1's order), or the failure.
function place(index: IdIndex, ids: string[]): { out: Int32Array; failure: IdFailure | null } {
  const placed = placeRows(index, columnOfWords(ids), 0, ids.length);
  if (placed !== null && "kind" in placed) return { out: new Int32Array(0), failure: placed };
  return { out: placed ?? Int32Array.from(ids, (_, row) => row), failure: null };
}

// A deterministic shuffle, so a failure reproduces the same rows every run.
function shuffled(n: number, seed: number): number[] {
  const values = Array.from({ length: n }, (_, k) => k);
  let state = seed;
  for (let k = n - 1; k > 0; k--) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    const j = state % (k + 1);
    [values[k], values[j]] = [values[j], values[k]];
  }
  return values;
}

const UUID_A = "3f2c9a1e-7b4d-4e8a-9c1f-0a1b2c3d4e5f";
const UUID_B = "a1b2c3d4-0000-4000-8000-00000000000f";
const UUID_C = "0c9d8e7f-1234-4abc-9def-f0e1d2c3b4a5";

describe("idIndexOf", () => {
  it("keeps frame 1's ids in file order and maps each id to its row (nothing is sorted)", () => {
    const index = indexOf(["3", "1", "2"]);
    expect(Array.from(index.ids)).toEqual(["3", "1", "2"]);
    expect(index.map.get("3")).toBe(0);
    expect(index.map.get("1")).toBe(1);
    expect(index.map.get("2")).toBe(2);
  });

  it("fails on a duplicate in frame 1, naming the id", () => {
    const result = idIndexOf(columnOfWords(["4", "4", "7"]), 3);
    expect(result).toEqual({ kind: "duplicate", id: "4", text: "the id 4 appears twice" });
  });

  it('treats "7" and "007" as different ids', () => {
    const index = indexOf(["7", "007"]);
    expect(index.map.get("7")).toBe(0);
    expect(index.map.get("007")).toBe(1);
    expect(place(index, ["007", "7"]).failure).toBeNull();
  });
});

describe("placeRows", () => {
  it("gives null, no lookup, for rows in frame 1's order", () => {
    expect(placeRows(indexOf(["9", "2", "5"]), columnOfWords(["9", "2", "5"]), 0, 3)).toBeNull();
  });

  it("reads one frame's ids from a flat list of frames", () => {
    const index = indexOf(["a", "b", "c"]);
    const frames = columnOfWords(["a", "b", "c", "c", "a", "b"]);
    expect(placeRows(index, frames, 0, 3)).toBeNull();
    expect(Array.from(placeRows(index, frames, 3, 3) as Int32Array)).toEqual([2, 0, 1]);
  });

  it("compares a later frame in a buffer of frames by byte, in frame 1's order and out of it", () => {
    const index = indexOf(["10", "200", "3000"]);
    const buffer = columnOfWords(["5", "5", "5", "10", "200", "3000", "3000", "10", "200"]);
    expect(placeRows(index, buffer, 3, 3)).toBeNull();
    expect(Array.from(placeRows(index, buffer, 6, 3) as Int32Array)).toEqual([2, 0, 1]);
  });

  it("looks up the rows after the first one out of order", () => {
    const { out, failure } = place(indexOf(["1", "2", "3", "4"]), ["1", "2", "4", "3"]);
    expect(failure).toBeNull();
    expect(Array.from(out)).toEqual([0, 1, 3, 2]);
  });

  it("fails on a repeat of an id from the rows in order", () => {
    const { failure } = place(indexOf(["1", "2", "3"]), ["1", "2", "1"]);
    expect(failure).toEqual({ kind: "duplicate", id: "1", text: "the id 1 appears twice" });
  });

  it("places shuffled rows at their canonical atoms", () => {
    const index = indexOf(["5", "2", "9", "1"]);
    const { out, failure } = place(index, ["9", "1", "5", "2"]);
    expect(failure).toBeNull();
    expect(Array.from(out)).toEqual([2, 3, 0, 1]);
  });

  it("places gapped ids 101..200 of 200, shuffled", () => {
    const ids = Array.from({ length: 100 }, (_, k) => String(101 + k));
    const order = shuffled(100, 7);
    const index = indexOf(ids);
    const rowIds = order.map((k) => ids[k]);
    const { out, failure } = place(index, rowIds);
    expect(failure).toBeNull();
    expect(Array.from(out)).toEqual(order);
  });

  it("keeps long integer ids distinct as text and places them", () => {
    const base = "1152921504606846976"; // 2^60, written out
    const index = indexOf([`${base}3`, `${base}1`, `${base}2`]);
    const { out, failure } = place(index, [`${base}2`, `${base}3`, `${base}1`]);
    expect(failure).toBeNull();
    expect(Array.from(out)).toEqual([2, 0, 1]);
  });

  it("places UUID ids by lookup, in a shuffled later frame", () => {
    const index = indexOf([UUID_A, UUID_B, UUID_C]);
    const { out, failure } = place(index, [UUID_C, UUID_A, UUID_B]);
    expect(failure).toBeNull();
    expect(Array.from(out)).toEqual([2, 0, 1]);
  });

  it('places word ids such as "Fe_a" and "O-12" by lookup', () => {
    const index = indexOf(["Fe_a", "O-12", "Fe_b"]);
    const { out, failure } = place(index, ["O-12", "Fe_b", "Fe_a"]);
    expect(failure).toBeNull();
    expect(Array.from(out)).toEqual([1, 2, 0]);
  });

  it("a later frame with the same ids shuffled places every row at its atom", () => {
    const ids = [UUID_A, "Fe_a", "7", "007", "O-12"];
    const index = indexOf(ids);
    const order = [3, 0, 4, 2, 1];
    const { out, failure } = place(
      index,
      order.map((k) => ids[k]),
    );
    expect(failure).toBeNull();
    expect(Array.from(out)).toEqual(order);
  });

  it("places a later frame whose rows come in a different order", () => {
    const index = indexOf(["10", "20", "30"]);
    const { out, failure } = place(index, ["30", "10", "20"]);
    expect(failure).toBeNull();
    expect(Array.from(out)).toEqual([2, 0, 1]);
  });

  it("fails on an id missing from frame 1, naming it", () => {
    const index = indexOf(["10", "20", "30"]);
    const { failure } = place(index, ["10", "20", "205"]);
    expect(failure).toEqual({ kind: "missing", id: "205", text: "frame 1's ids do not include 205" });
  });

  it('fails on "007" when frame 1 has only "7"', () => {
    const index = indexOf(["7", "8"]);
    const { failure } = place(index, ["007", "8"]);
    expect(failure).toEqual({ kind: "missing", id: "007", text: "frame 1's ids do not include 007" });
  });

  it("fails on a duplicate in a later frame, naming the id", () => {
    const index = indexOf(["10", "20", "30"]);
    const { failure } = place(index, ["10", "10", "30"]);
    expect(failure).toEqual({ kind: "duplicate", id: "10", text: "the id 10 appears twice" });
  });

  it("fails on a count that differs from frame 1", () => {
    const index = indexOf(["10", "20", "30"]);
    const { failure } = place(index, ["10", "20"]);
    expect(failure).toEqual({ kind: "count", id: null, text: "it has 2 atoms, not frame 1's 3" });
  });

  it("logs the time for 8192 shuffled ids (no assertion: timing varies by machine)", () => {
    const n = 8192;
    const ids = Array.from({ length: n }, (_, k) => String(k * 3 + 1));
    const index = indexOf(ids);
    const rowIds = columnOfWords(shuffled(n, 42).map((k) => ids[k]));
    const start = performance.now();
    const placed = placeRows(index, rowIds, 0, n);
    const elapsed = performance.now() - start;
    console.log(`placeRows, ${n} shuffled ids: ${elapsed.toFixed(3)} ms`);
    expect(placed).toBeInstanceOf(Int32Array);
  });
});
