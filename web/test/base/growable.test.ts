// The dirty spans of a growable store (core/lib/growable.ts): what a GPU buffer over it is told to upload.
import { describe, expect, it } from "vitest";
import { Growable } from "@/core/lib/growable";

const CHUNK = 1024;
const MOST_SPANS = 64;

function filled(chunks: number): Growable<Float32Array> {
  const growable = new Growable(Float32Array);
  growable.append(new Float32Array(chunks * CHUNK));
  growable.takeDirty();
  return growable;
}

describe("the dirty spans of a growable", () => {
  it("names the chunks an append and a touch wrote, runs of adjacent chunks as one span", () => {
    const growable = filled(8);
    growable.touch(5, 10);
    growable.touch(3 * CHUNK + 1, 4 * CHUNK + 1);
    expect(growable.takeDirty()).toEqual([
      { from: 0, to: CHUNK },
      { from: 3 * CHUNK, to: 5 * CHUNK },
    ]);
    expect(growable.takeDirty()).toEqual([]);
  });

  it("cuts the last span at the end of the store", () => {
    const growable = new Growable(Float32Array);
    growable.append(new Float32Array(10));
    expect(growable.takeDirty()).toEqual([{ from: 0, to: growable.storage().length }]);
  });

  it("joins the closest spans when a scatter of writes would make more than the most", () => {
    const growable = filled(4 * MOST_SPANS);
    for (let chunk = 0; chunk < 4 * MOST_SPANS; chunk += 2) growable.touch(chunk * CHUNK, chunk * CHUNK + 1);
    const spans = growable.takeDirty();
    expect(spans.length).toBeLessThanOrEqual(MOST_SPANS);
    expect(spans[0].from).toBe(0);
    for (const written of [0, 2 * MOST_SPANS * CHUNK, (4 * MOST_SPANS - 2) * CHUNK]) {
      expect(spans.some((span) => span.from <= written && written < span.to)).toBe(true);
    }
  });
});
