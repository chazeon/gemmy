// Transition change 8, folding (phase-4 contract §2, "Folding"): a drifting atom and a drifting molecule are shown at the image
// inside the window on every frame, since every frame enumerates its own images. Synthetic: an O atom moves 0.2 of a cell per
// frame across the x = 1 face of the default window [0, 1] (10 A cell), and an H-H pair (0.74 A, bonded) moves the same way.
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { type RunOptions } from "@/build/engine/run";
import { type Scene, validateScene } from "@/core/model/scene";
import { compileRun } from "../support/oracle/compile-run";
import { runSourceOf, sampleAt } from "../support/run-frames";

const FRAMES = 10;
const STEP = 0.2;
const START = 0.5;
// No band and no debounce: the window alone decides each frame's image, so the shown fraction is exactly the window's.
const NO_BAND: RunOptions = { hysteresis: 0, debounce: 0, history: true };

// The drifting atom's sampled points, by atom ref (the atom's index in the structure).
function pointsOf(doc: Scene, ref: string) {
  return doc.points.filter((point) => point.ref === ref || point.ref.startsWith(`${ref}+`));
}

describe("change 8: folding", () => {
  it("shows a drifting atom at its image inside the window on every frame", () => {
    const config = parseSceneConfig({ cells: { whole_molecules: false }, motion: { keep_centered: false } });
    const positions = Array.from({ length: FRAMES }, (_, k) => [
      [START + STEP * k, 0.5, 0.5] as [number, number, number],
    ]);
    const source = runSourceOf(config, ["O"], positions);
    const run = compileRun(source, NO_BAND);

    for (let k = 0; k < FRAMES; k++) {
      const doc = sampleAt(run, source.frames, k);
      expect(validateScene(doc)).toEqual([]);
      const [point] = pointsOf(doc, "0");
      expect(doc.points.filter((p) => p.ref.startsWith("0"))).toHaveLength(1);
      const folded = (START + STEP * k) % 1;
      expect(point.fractional[0]).toBeGreaterThanOrEqual(0);
      expect(point.fractional[0]).toBeLessThanOrEqual(1);
      expect(point.position[0]).toBeCloseTo(folded * 10, 5);
    }
  });

  it("shows a drifting molecule whole, its center inside the window, on every frame", () => {
    // whole_molecules on: the H-H pair is placed by its center, so it straddles the face as one molecule on the frames it does.
    const config = parseSceneConfig({
      cells: { whole_molecules: true },
      motion: { keep_centered: false },
      bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 0.9 }],
    });
    const positions = Array.from({ length: FRAMES }, (_, k) => {
      const x = START + STEP * k;
      return [
        [x, 0.5, 0.5],
        [x + 0.074, 0.5, 0.5],
      ] as [number, number, number][];
    });
    const source = runSourceOf(config, ["H", "H"], positions);
    const run = compileRun(source, NO_BAND);

    for (let k = 0; k < FRAMES; k++) {
      const doc = sampleAt(run, source.frames, k);
      expect(validateScene(doc)).toEqual([]);
      expect(doc.atoms).toHaveLength(2);
      const [a, b] = doc.points.map((point) => point.position);
      // The two atoms stay 0.74 A apart: the molecule is drawn whole, on one image of each atom.
      // (Fractions are Float32 in a frame, so positions agree to about 1e-5 A.)
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeCloseTo(0.74, 5);
      // Its center sits inside the window [0, 10) A along x.
      const centerX = (a[0] + b[0]) / 2;
      expect(centerX).toBeGreaterThanOrEqual(0);
      expect(centerX).toBeLessThan(10);
      expect(centerX).toBeCloseTo(10 * (((START + STEP * k + 0.037) % 1) as number), 5);
    }
  });
});
