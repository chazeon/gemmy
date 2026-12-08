// Transition change 18, every frame enumerates its own images (phase-4 contract §2, "Folding" and "Cartesian limits"): an atom
// outside a narrow periodic window on frame 1 enters when it reaches the window, and a Cartesian limit cuts an image on exactly
// the frames it is outside the limit. Synthetic: one O atom in a 10 A cube, y and z at 0.5, drifting along x.
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { type RunOptions } from "@/build/engine/run";
import { type Scene } from "@/core/model/scene";
import { compileRun } from "../support/oracle/compile-run";
import { runSourceOf, sampleAt } from "../support/run-frames";

// No band and no debounce: each frame's images are the window's and the limits' alone.
const NO_BAND: RunOptions = { hysteresis: 0, debounce: 0, history: true };

// The atom refs a document draws (its atoms' point refs), sorted.
function atomRefsOf(doc: Scene): string[] {
  const refOf = new Map(doc.points.map((point) => [point.key, point.ref] as const));
  return doc.atoms.map((atom) => refOf.get(atom.point) ?? "").sort();
}

// Whether the atom is drawn on each frame of the run, and its drawn x positions (Å) on the frames it is.
function drawnOn(xs: number[], config: ReturnType<typeof parseSceneConfig>) {
  const positions = xs.map((x) => [[x, 0.5, 0.5] as [number, number, number]]);
  const source = runSourceOf(config, ["O"], positions);
  const run = compileRun(source, NO_BAND);
  return xs.map((_, k) => {
    const doc = sampleAt(run, source.frames, k);
    return atomRefsOf(doc).length > 0 ? doc.points[0].position[0] : null;
  });
}

describe("change 18: every frame enumerates its own images", () => {
  it("an atom outside a narrow periodic window on frame 1 enters when it reaches the window, and leaves again", () => {
    // The window is [0, 0.5) along the a axis (the cube's x). The atom starts outside (0.7), enters at 0.4, leaves at 0.6 and re-enters at 0.3.
    const config = parseSceneConfig({
      cells: { box: { a: [0, 0.5] }, whole_molecules: false },
      motion: { keep_centered: false },
    });
    const [outside, inside, leave, back] = drawnOn([0.7, 0.4, 0.6, 0.3], config);
    expect(outside).toBeNull();
    expect(inside).toBeCloseTo(4, 4);
    expect(leave).toBeNull();
    expect(back).toBeCloseTo(3, 4);
  });

  it("a Cartesian limit cuts an image on exactly the frames it is outside the limit, on every frame", () => {
    // The limit is [-1, 1] A along x (cell origin 0). The atom is at 0.5 A, 1.5 A, 0.5 A and 1.5 A: inside the window [0, 1)
    // on every frame, and outside the limit on frames 1 and 3.
    const config = parseSceneConfig({
      cells: { cartesian_limits: { x: [-1, 1] }, whole_molecules: false },
      motion: { keep_centered: false },
    });
    const drawn = drawnOn([0.05, 0.15, 0.05, 0.15], config);
    expect(drawn[0]).toBeCloseTo(0.5, 4);
    expect(drawn[1]).toBeNull();
    expect(drawn[2]).toBeCloseTo(0.5, 4);
    expect(drawn[3]).toBeNull();
  });

  it("an image placed on frame 1 is cut by a limit on a later frame", () => {
    // The first frame places the atom inside the limit; the third moves it past the limit, and the fourth brings it back inside.
    const config = parseSceneConfig({
      cells: { cartesian_limits: { x: [-1, 1] }, whole_molecules: false },
      motion: { keep_centered: false },
    });
    const drawn = drawnOn([0.05, 0.08, 0.2, 0.09], config);
    expect(drawn[0]).toBeCloseTo(0.5, 4);
    expect(drawn[1]).toBeCloseTo(0.8, 4);
    expect(drawn[2]).toBeNull();
    expect(drawn[3]).toBeCloseTo(0.9, 4);
  });
});
