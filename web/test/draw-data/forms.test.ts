// The cylinder form (view/draw-data/forms.ts): the matrix writeForm writes for a cylinder between two points puts the unit cylinder
// between them.
import { describe, expect, it } from "vitest";
import { writeForm } from "@/view/draw-data/forms";

// Column-major 4x4 times a point.
function apply(m: ArrayLike<number>, p: [number, number, number]): number[] {
  return [0, 1, 2].map((i) => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]);
}

function expectNear(actual: number[], expected: number[], tolerance = 1e-9) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((value, k) => {
    expect(Math.abs(value - expected[k])).toBeLessThanOrEqual(tolerance);
  });
}

// The matrix of a cylinder of `length` and `radius` centered on `center` along the unit vector d, as writeForm writes a
// cylinder between two points (its ends at center -/+ length / 2 along d).
function alongMatrix(center: readonly number[], d: readonly number[], radius: number, length: number): number[] {
  const half = length / 2;
  const start = center.map((c, k) => c - half * d[k]);
  const end = center.map((c, k) => c + half * d[k]);
  const out = new Array<number>(16).fill(0);
  writeForm(
    {
      kind: "cylinder",
      a: { point: 0, offset: [0, 0, 0] },
      b: { point: 1, offset: [0, 0, 0] },
      radius,
      stretch: { from: 0, to: 1 },
    },
    [...start, ...end],
    out,
    0,
  );
  return out;
}

describe("the cylinder form", () => {
  it("the along matrix puts the unit cylinder between the ends", () => {
    const dirs = [
      [0, 1, 0],
      [0, -1, 0],
      [1, 0, 0],
      [0, 0, -1],
      [0.6, 0.0, 0.8],
      [-0.3, -0.5, Math.sqrt(1 - 0.34)],
    ];
    for (const d of dirs) {
      const m = alongMatrix([1, 2, 3], d, 0.5, 4);
      const top = apply(m, [0, 0.5, 0]);
      const bottom = apply(m, [0, -0.5, 0]);
      expectNear(
        top.map((t, k) => t - bottom[k]),
        d.map((x) => 4 * x),
      );
      expectNear(
        top.map((t, k) => (t + bottom[k]) / 2),
        [1, 2, 3],
      );
      // The radial axes are perpendicular to the axis and 0.5 long.
      for (const column of [m.slice(0, 3), m.slice(8, 11)]) {
        expect(Math.hypot(...column)).toBeCloseTo(0.5, 9);
        expect(column.reduce((sum, c, k) => sum + c * d[k], 0)).toBeCloseTo(0, 9);
      }
    }
  });
});
