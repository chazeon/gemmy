// The traced SVG's pure parts (web/src/view/trace: candidates.ts curves and their snapping, curves.ts fitting, stretch.ts splitting
// and path data). Each case hands a boundary to ringPaths or stretchesOf and reads back the path data: a shape on an exact
// curve is written with its arcs or line, and anything else falls back to a fitted Bézier.
import { describe, expect, it } from "vitest";
import { idOf, Passes } from "@/view/trace/buffers";
import { type Curve, coneCurves } from "@/view/trace/candidates";
import { ellipseRms, local, pointAt } from "@/view/trace/ellipse";
import { regionRings } from "@/view/trace/field";
import { intersectCurves } from "@/view/trace/intersect";
import { ringPaths, stretchesOf } from "@/view/trace/stretch";

// An ellipse as the candidates write it (cx, cy, rx, ry and the angle phi).
type Ellipse = { cx: number; cy: number; rx: number; ry: number; phi: number };

// n points on a circle, closed by repeating the first one (a boundary ring as the field traces it).
function circle(cx: number, cy: number, r: number, n: number): number[][] {
  const points = Array.from({ length: n }, (_, i) => [
    cx + r * Math.cos((2 * Math.PI * i) / n),
    cy + r * Math.sin((2 * Math.PI * i) / n),
  ]);
  return [...points, points[0]];
}

const ellipseCurve = (e: Ellipse): Curve => ({ kind: "ellipse", e }) as unknown as Curve;
const lineCurve = (a: number[], b: number[]): Curve => ({ kind: "line", a, b }) as unknown as Curve;
const arcCount = (path: string) => path.split("A").length - 1;

describe("traced SVG", () => {
  it("a full circle snaps to one ellipse", () => {
    // The sample points of a circle lie exactly on the circle from the scene: the ring is written as four quarter arcs.
    const pts = circle(100, 80, 40, 96);
    const stretch = { pts, label: 0, outlined: true };
    const curve = ellipseCurve({ cx: 100, cy: 80, rx: 40, ry: 40, phi: 0 } as Ellipse);
    const out = ringPaths([stretch] as never, true, () => [curve], 2);
    expect(out.fill.startsWith("M140 80A")).toBe(true); // the start on the circle, at parameter 0
    expect(arcCount(out.fill)).toBe(4);
    expect(/[CL]/.test(out.fill)).toBe(false);
    expect(out.outline).toBe(out.fill); // outlined: the same closed path
  });

  it("a straight run snaps to its line", () => {
    const pts = Array.from({ length: 21 }, (_, i) => [2.5 * i, 1.0 * i]);
    const stretch = { pts, label: 0, outlined: false };
    const out = ringPaths([stretch] as never, false, () => [lineCurve([0, 0], [50, 20])], 2);
    expect(out.fill).toBe("M0 0L50 20Z");
    expect(out.outline).toBe("");
  });

  it("a wavy run falls back to a Bézier", () => {
    // A wave of amplitude 10 px is neither the line it is laid along nor an ellipse: no candidate is within tolerance.
    const pts = Array.from({ length: 61 }, (_, i) => [i, 10 * Math.sin(i / 5)]);
    const stretch = { pts, label: 0, outlined: false };
    const out = ringPaths([stretch] as never, false, () => [lineCurve([0, 0], [60, 0])], 2);
    expect(out.fill).toContain("C");
    expect(out.fill).not.toMatch(/[AL]/);
  });

  it("stretches on single-point runs split and join without stalling", () => {
    // A 4x4 grid whose region has a one-point stretch between two longer ones (the case that once looped forever).
    const width = 4;
    const height = 4;
    const keys = new Uint32Array([2, 2, 2, 0, 2, 4, 2, 0, 2, 0, 0, 0, 0, 0, 0, 0]);
    const box = { x0: 0, y0: 0, x1: width - 1, y1: height - 1 };
    const n = width * height;
    const passes = new Passes(width, height, keys, new Float32Array(n), new Uint8Array(n), new Uint32Array(n));
    const rings = regionRings(passes, box, (k) => idOf(k) === 1);
    const results = rings.map((ring) => {
      const { stretches, whole } = stretchesOf(ring, 1, passes, 1);
      const paths = ringPaths(stretches, whole, () => [], 1);
      return { lengths: stretches.map((s) => s.pts.length), fill: paths.fill };
    });
    const lengths = results.flatMap((result) => result.lengths);
    expect(lengths).toContain(1); // a one-point stretch, next to longer ones
    expect(Math.max(...lengths)).toBeGreaterThan(1);
    for (const result of results) {
      expect(result.fill.startsWith("M")).toBe(true);
      expect(result.fill.endsWith("Z")).toBe(true);
    }
  });

  it("a cone seen from the side has two tangents to its base, and the base", () => {
    // A cone along +y whose base is tilted 60 degrees toward the viewer: the base is an ellipse the apex projects outside of,
    // so the outline is the two tangents from the apex to that ellipse (on opposite sides), and the base.
    const radius = 0.3;
    const height = 1.0;
    const tilt = (60 * Math.PI) / 180;
    const matrix = [radius, 0, 0, 0, 0, height, 0, 0, 0, 0, radius, 0, 0, 0, 0, 1];
    const screen = (p: { x: number; y: number; z: number }) => [
      200 + 100 * p.x,
      200 - 100 * (p.y * Math.cos(tilt) + p.z * Math.sin(tilt)),
    ];
    const curves = coneCurves(matrix, screen as never);
    const lines = curves.filter((c) => c.kind === "line");
    const samples = Array.from({ length: 120 }, (_, i) =>
      pointAt((curves[0] as { e: Ellipse }).e, (2 * Math.PI * i) / 120),
    );
    expect(curves.map((c) => c.kind)).toEqual(["ellipse", "line", "line"]);
    const apex = (lines[0] as unknown as { a: number[] }).a;
    expect(apex[0]).toBeCloseTo(200, 9);
    expect(apex[1]).toBeCloseTo(175, 9);
    const tangents = lines.map((c) => (c as unknown as { b: number[] }).b);
    for (const tangent of tangents)
      expect(ellipseRms((curves[0] as { e: Ellipse }).e, [tangent as [number, number]])).toBeLessThan(1e-6); // on the base ellipse
    expect(tangents[0][0]).toBeLessThan(200); // the two sides of the cone
    expect(tangents[1][0]).toBeGreaterThan(200);
    for (const tangent of tangents) {
      // The base lies on one side of each tangent line: the line touches it.
      const sides = samples.map(
        (p) => (tangent[0] - apex[0]) * (p[1] - apex[1]) - (tangent[1] - apex[1]) * (p[0] - apex[0]),
      );
      expect(Math.min(...sides) > -1e-6 || Math.max(...sides) < 1e-6).toBe(true);
    }
  });

  it("a cone seen tip on is its base ellipse alone", () => {
    // The axis points at the viewer: the apex projects to the middle of the base, so the outline is the base circle.
    const radius = 0.3;
    const height = 1.0;
    const matrix = [radius, 0, 0, 0, 0, 0, height, 0, 0, radius, 0, 0, 0, 0, 0, 1];
    const curves = coneCurves(matrix, ((p: { x: number; y: number }) => [200 + 100 * p.x, 200 - 100 * p.y]) as never);
    expect(curves.map((c) => c.kind)).toEqual(["ellipse"]);
    expect((curves[0] as { e: Ellipse }).e.cx).toBeCloseTo(200, 9);
    expect((curves[0] as { e: Ellipse }).e.cy).toBeCloseTo(200, 9);
    expect((curves[0] as { e: Ellipse }).e.rx).toBeCloseTo(30, 9);
    expect((curves[0] as { e: Ellipse }).e.ry).toBeCloseTo(30, 9);
  });

  it("lines cross at their intersection", () => {
    const p = intersectCurves(lineCurve([0, 0], [10, 10]), lineCurve([0, 10], [10, 0]), [0, 0]);
    const parallel = intersectCurves(lineCurve([0, 0], [1, 0]), lineCurve([0, 1], [5, 1]), [0, 0]);
    expect(p?.[0]).toBeCloseTo(5, 9);
    expect(p?.[1]).toBeCloseTo(5, 9);
    expect(parallel).toBeNull(); // parallel lines have no crossing
  });

  it("a line through a circle has two crossings and the hint picks one", () => {
    const e: Ellipse = { cx: 0, cy: 0, rx: 10, ry: 10, phi: 0 } as Ellipse;
    const c = ellipseCurve(e);
    const l = lineCurve([-20, 0], [20, 0]);
    const right = intersectCurves(l, c, [9, 1]);
    const left = intersectCurves(l, c, [-9, -1]);
    const swapped = intersectCurves(c, l, [9, -1]);
    expect(right?.[0]).toBeCloseTo(10, 6);
    expect(right?.[1]).toBeCloseTo(0, 6);
    expect(left?.[0]).toBeCloseTo(-10, 6);
    expect(left?.[1]).toBeCloseTo(0, 6);
    expect(swapped?.[0]).toBeCloseTo(10, 6);
    expect(swapped?.[1]).toBeCloseTo(0, 6);
  });

  it("a line tangent to a circle has no crossing", () => {
    const p = intersectCurves(
      lineCurve([-20, 10], [20, 10]),
      ellipseCurve({ cx: 0, cy: 0, rx: 10, ry: 10, phi: 0 } as Ellipse),
      [0, 10],
    );
    expect(p).toBeNull();
  });

  it("two overlapping circles cross at two points and the hint picks one", () => {
    const circleAt = (cx: number) => ellipseCurve({ cx, cy: 0, rx: 1, ry: 1, phi: 0 } as Ellipse);
    const c1 = circleAt(0);
    const c2 = circleAt(1);
    const upper = intersectCurves(c1, c2, [0.5, 0.8]);
    const lower = intersectCurves(c1, c2, [0.5, -0.8]);
    const root = Math.sqrt(3) / 2;
    expect(upper?.[0]).toBeCloseTo(0.5, 9);
    expect(upper?.[1]).toBeCloseTo(root, 9);
    expect(lower?.[0]).toBeCloseTo(0.5, 9);
    expect(lower?.[1]).toBeCloseTo(-root, 9);
  });

  it("tangent circles have no crossing", () => {
    const p = intersectCurves(
      ellipseCurve({ cx: 0, cy: 0, rx: 1, ry: 1, phi: 0 } as Ellipse),
      ellipseCurve({ cx: 2, cy: 0, rx: 1, ry: 1, phi: 0 } as Ellipse),
      [1, 0],
    );
    expect(p).toBeNull();
  });

  it("Newton finds each crossing of two ellipses from a nearby hint", () => {
    // The reference crossings come from a dense scan of the first ellipse for sign changes of the second's implicit function,
    // refined by bisection. Each is then found by Newton from a hint 1.5 px away from it.
    const e1: Ellipse = { cx: 0, cy: 0, rx: 40, ry: 25, phi: 0.3 } as Ellipse;
    const e2: Ellipse = { cx: 30, cy: 10, rx: 35, ry: 18, phi: -0.6 } as Ellipse;
    const G = (e: Ellipse, p: number[]) => {
      const [u, w] = local(e, p as never);
      return (u / e.rx) ** 2 + (w / e.ry) ** 2 - 1;
    };
    const onE1 = (t: number) => pointAt(e1, t);
    const f = (t: number) => G(e2, onE1(t));
    const N = 20000;
    const refs: number[][] = [];
    for (let i = 0; i < N; i++) {
      const t0 = (2 * Math.PI * i) / N;
      const t1 = (2 * Math.PI * (i + 1)) / N;
      if (Math.sign(f(t0)) === Math.sign(f(t1))) continue;
      let lo = t0;
      let hi = t1;
      for (let k = 0; k < 80; k++) {
        const mid = (lo + hi) / 2;
        if (Math.sign(f(mid)) === Math.sign(f(lo))) lo = mid;
        else hi = mid;
      }
      refs.push(onE1((lo + hi) / 2));
    }
    expect(refs.length).toBeGreaterThanOrEqual(2); // two ellipses like these cross in (up to) four points
    for (const ref of refs) {
      const hint = [ref[0] + 1.5, ref[1] - 1.0];
      const found = intersectCurves(ellipseCurve(e1), ellipseCurve(e2), hint as [number, number]);
      expect(found?.[0]).toBeCloseTo(ref[0], 6);
      expect(found?.[1]).toBeCloseTo(ref[1], 6);
      const residual = Math.max(Math.abs(G(e1, found as number[])), Math.abs(G(e2, found as number[])));
      expect(residual).toBeLessThan(1e-9);
    }
  });

  it("two snapped neighbors share their exact junction", () => {
    // Two stretches on the lines y = 0 and x = 50, joined at the corner (50, 0). The first one's traced points end 0.3 px past
    // the corner, so its projected end is off the corner; the exact corner is the one point both write.
    const a = Array.from({ length: 21 }, (_, i) => [2.515 * i, 0.2 * Math.sin(i)]);
    const b = Array.from({ length: 21 }, (_, j) => [50 + 0.2 * Math.sin(j), 2.0 * j]);
    const sa = { pts: a, label: 1, outlined: true };
    const sb = { pts: b, label: 2, outlined: true };
    const lineA = lineCurve([0, 0], [50, 0]);
    const lineB = lineCurve([50, 0], [50, 40]);
    const cands = (st: { label: number }) => (st.label === 1 ? [lineA] : [lineB]);
    const paths = ringPaths([sa, sb] as never, false, cands as never, 1);
    // The corner is written once, as the end of the first line and the start of the second: M, corner, far end, Z.
    expect(paths.fill).toBe("M0 0L50 0L50 40Z");
  });
});
