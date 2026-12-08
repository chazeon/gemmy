// The page's frame of a scene (web/src/view/scene/bounds.ts): the box over the points and both ends of each arrow, as the
// Blender render frames it.
import { describe, expect, it } from "vitest";
import { type Scene } from "@/core/model/scene";
import { sceneBounds } from "@/view/scene/bounds";

const point = (key: string, position: [number, number, number]) => ({ key, position });
const scene = (points: ReturnType<typeof point>[], arrows: unknown[] = []) => ({ points, arrows }) as unknown as Scene;

describe("sceneBounds", () => {
  it("is the box over the points: its center and its diagonal", () => {
    const { center, extent } = sceneBounds(scene([point("0@0,0,0", [0, 0, 0]), point("1@0,0,0", [2, 4, 4])]));
    expect(center).toEqual([1, 2, 2]);
    expect(extent).toBeCloseTo(6, 12);
  });

  it("frames a scene with no points, or a tiny one, at the minimum extent", () => {
    expect(sceneBounds(scene([]))).toEqual({ center: [0, 0, 0], extent: 1 });
    expect(sceneBounds(scene([point("0@0,0,0", [3, 3, 3])]))).toEqual({ center: [3, 3, 3], extent: 1 });
  });

  it("adds both ends of an arrow: its tail on the atom and the tip a vector away, or flipped for a tip anchor", () => {
    const arrow = (anchor: "tail" | "tip") => ({ point: "0@0,0,0", vector: [0, 0, 10], anchor });
    const atom = point("0@0,0,0", [0, 0, 0]);
    expect(sceneBounds(scene([atom], [arrow("tail")])).center).toEqual([0, 0, 5]);
    expect(sceneBounds(scene([atom], [arrow("tip")])).center).toEqual([0, 0, -5]);
  });
});
