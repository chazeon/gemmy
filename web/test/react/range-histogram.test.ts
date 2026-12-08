// The geometry of the range histogram (src/app/react/style-panel/range-histogram-layout.ts): where the bars, the band and the
// handles sit on the strip, the snapping of a value to its step, and the move of one handle past the other.
import { describe, expect, it } from "vitest";
import {
  bandBox,
  barBoxes,
  decimalsOf,
  fractionOf,
  movedWindow,
  snapToStep,
  valueAt,
} from "@/app/react/style-panel/range-histogram-layout";

const DOMAIN = { min: 0.0, max: 4.0 };
const HISTOGRAM = { edges: [1.0, 2.0, 3.0, 4.0], counts: [1, 4, 2] };

describe("the range histogram's geometry", () => {
  it("sets bars at their edges, as tall as their count", () => {
    const boxes = barBoxes(HISTOGRAM, DOMAIN, { min: 0, max: 4 });
    expect(boxes.map((box) => box.left)).toEqual([0.25, 0.5, 0.75]);
    expect(boxes.map((box) => box.width)).toEqual([0.25, 0.25, 0.25]);
    [0.9 / 4, 0.9, 0.45].forEach((height, i) => {
      expect(boxes[i].height).toBeCloseTo(height, 9);
    });
  });

  it("leaves out the bars outside the window", () => {
    const boxes = barBoxes(HISTOGRAM, DOMAIN, { min: 3.5, max: 4 });
    expect(boxes.map((box) => box.inWindow)).toEqual([false, false, true]);
  });

  it("keeps a bar that only touches the window", () => {
    const boxes = barBoxes(HISTOGRAM, DOMAIN, { min: 2.0, max: 2.0 });
    expect(boxes.map((box) => box.inWindow)).toEqual([true, true, false]);
  });

  it("covers the window with the band", () => {
    const band = bandBox({ min: 1, max: 3 }, DOMAIN);
    expect(band.left).toBeCloseTo(0.25, 9);
    expect(band.width).toBeCloseTo(0.5, 9);
  });

  it("snaps a value to the step and keeps it in the domain", () => {
    expect(snapToStep(0.3, DOMAIN, 0.1)).toBe(0.3);
    expect(snapToStep(1.2345, DOMAIN, 0.01)).toBe(1.23);
    expect(snapToStep(-0.4, DOMAIN, 0.01)).toBe(0);
    expect(snapToStep(9, DOMAIN, 0.01)).toBe(4);
  });

  it("gives the decimals the step needs", () => {
    expect([1, 0.1, 0.01].map((step) => decimalsOf(step))).toEqual([0, 1, 2]);
  });

  it("stops a handle moved past the other one at it", () => {
    const window = { min: 1, max: 3 };
    expect(movedWindow(window, "min", 3.5)).toEqual({ min: 3, max: 3 });
    expect(movedWindow(window, "max", 0.5)).toEqual({ min: 1, max: 1 });
    expect(movedWindow(window, "max", 2.5)).toEqual({ min: 1, max: 2.5 });
  });

  it("makes fraction and value inverse and clamped", () => {
    expect(fractionOf(1, DOMAIN)).toBe(0.25);
    expect(fractionOf(9, DOMAIN)).toBe(1);
    expect(valueAt(0.5, DOMAIN)).toBe(2);
  });
});
