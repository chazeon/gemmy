// Transition change 17, runs are not snapped (phase-4 contract §5.2, R10): only a structure (N = 1) snaps positions to faces;
// a run's frames are drawn as read. An atom 0.00001 (below eps = 1e-4) inside a face is
// snapped onto it by the structure path, and drawn exactly where it is by the run, on every frame it sits there.
import { beforeAll, describe, expect, it } from "vitest";
import { parseSceneConfig, resolvedPeriodic } from "@/build/config/config";
import { compileStructureFrame } from "@/build/engine/assemble-frame";
import { type RunOptions } from "@/build/engine/run";
import { type Scene } from "@/core/model/scene";
import { initStructureReader } from "@/read/structure/fastatoms";
import { neighborSource } from "@/read/structure/neighbors";
import { compileFrame, compileRun } from "../support/oracle/compile-run";
import { readStructure } from "../support/read";
import { runSourceOf, sampleAt } from "../support/run-frames";

const CELL = 10;
const NEAR = 0.99999; // 1e-5 below the x = 1 face, inside eps (1e-4)
const CONFIG = parseSceneConfig({ cells: { whole_molecules: false }, motion: { keep_centered: false } });
const NO_BAND: RunOptions = { hysteresis: 0, debounce: 0, history: true };

// The first frame as a POSCAR: one H at (NEAR, 0.5, 0.5) in a 10 A cube.
const POSCAR = [
  "one H near the face",
  "1.0",
  `${CELL} 0 0`,
  `0 ${CELL} 0`,
  `0 0 ${CELL}`,
  "H",
  "1",
  "Direct",
  `${NEAR} 0.5 0.5`,
  "",
].join("\n");

// The x positions (Å) of a document's drawn atoms, sorted.
function xsOf(doc: Scene): number[] {
  return doc.points.map((point) => point.position[0]).sort((a, b) => a - b);
}

describe("change 17: runs are not snapped", () => {
  beforeAll(async () => {
    await initStructureReader();
  });

  it("draws a run's near-face atom where it is read, on every frame it sits there", () => {
    // Frames 1 and 3 hold the atom 1e-5 inside the x = 1 face; frame 2 is elsewhere.
    const source = runSourceOf(CONFIG, ["H"], [[[NEAR, 0.5, 0.5]], [[0.5, 0.5, 0.5]], [[NEAR, 0.5, 0.5]]]);
    const run = compileRun(source, NO_BAND);

    // Two copies of the atom are drawn: its image in the cell at 9.9999 A, and its low-side copy 1e-5 below the origin. Both
    // are as read; a snap would put them on the faces at 10 A and 0 A.
    for (const k of [0, 2]) {
      const xs = xsOf(sampleAt(run, source.frames, k));
      expect(xs).toHaveLength(2);
      expect(xs[0]).toBeCloseTo(-(1 - NEAR) * CELL, 4);
      expect(xs[1]).toBeCloseTo(NEAR * CELL, 4);
    }
    // The run's frame 1 without history is drawn the same way (compileFrame runs the same unsnapped placement).
    expect(sampleAt(run, source.frames, 0)).toEqual(compileFrame(0, source));
  });

  it("snaps the same positions as a structure (N = 1): the atom is drawn on the face, not at 9.9999 A", async () => {
    const { structure } = await readStructure(POSCAR, { fileName: "POSCAR", configTypes: CONFIG.types });
    const periodic = resolvedPeriodic(CONFIG.cell, structure.pbc);
    const doc = compileStructureFrame(structure, neighborSource(structure, periodic), CONFIG, {
      vectors: undefined,
      labels: {},
    });
    // Snapped onto the face: both copies sit exactly on a cell boundary (0 A and 10 A), not at -0.0001 A and 9.9999 A.
    const xs = xsOf(doc);
    expect(xs).toHaveLength(2);
    expect(xs[0]).toBeCloseTo(0, 6);
    expect(xs[1]).toBeCloseTo(CELL, 6);
  });
});
