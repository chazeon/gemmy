// A Scene as a one-frame run (phase-4 contract decision 5, R24): sampling the one-frame run gives the document back (points,
// records and the display box), and the layout drawn from it equals the document at its sample.
import { describe, expect, it } from "vitest";
import { type RunOptions } from "@/build/engine/run";
import { sampleRun } from "@/build/engine/sample";
import { type Scene, validateScene } from "@/core/model/scene";
import { oneFrameRunOf } from "@/view/draw-data/slot-from-scene";
import { layoutOfRun } from "@/view/draw-data/slot-layout";
import { compileRun } from "../support/oracle/compile-run";
import { driftSource } from "../support/run-drift";
import { expectDrawnAs } from "./slot-check";

const RUN: RunOptions = { hysteresis: 0.2, debounce: 0, history: true };
const SAMPLE = { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0 };

// The drift run's document at frame 2: a polyhedron, the H-H bond and the atoms.
function driftDocument(): Scene {
  const source = driftSource([0, 1, 2, 3, 4, 5]);
  const run = compileRun(source, RUN);
  return sampleRun(run, source.frames, { ...SAMPLE, k: 2 });
}

describe("a Scene as a one-frame run", () => {
  const doc = driftDocument();
  const one = oneFrameRunOf(doc);

  it("samples back to the document: the same records, positions and display box", () => {
    const back = sampleRun(one.run, one.frames, SAMPLE);
    expect(validateScene(back)).toEqual([]);
    for (const collection of ["points", "atoms", "bonds", "polyhedra", "clusters", "arrows", "topologies"] as const) {
      expect(back[collection].map((record) => record.key)).toEqual(doc[collection].map((record) => record.key));
    }
    back.points.forEach((point, index) => {
      point.position.forEach((value, axis) => {
        expect(value).toBeCloseTo(doc.points[index].position[axis], 6);
      });
    });
    back.display_box.vectors.forEach((vector, row) => {
      vector.forEach((value, axis) => {
        expect(value).toBeCloseTo(doc.display_box.vectors[row][axis], 6);
      });
    });
    back.display_box.origin.forEach((value, axis) => {
      expect(value).toBeCloseTo(doc.display_box.origin[axis], 6);
    });
  });

  it("gives one segment per record, on the one frame", () => {
    const layout = layoutOfRun(one.run, 0);
    expect(layout.run.frameCount).toBe(1);
    expect(layout.slots.length).toBeGreaterThan(0);
    expect(layout.slots.some((slot) => slot.kind === "solid")).toBe(true);
  });

  it("draws the document's positions, solids and outlines at its frame", () => {
    const layout = layoutOfRun(one.run, 0);
    expectDrawnAs(layout, doc, one.frames, SAMPLE);
  });
});
