// Transition change 15, open-axis outlines (phase-4 contract §2, "Outlines (R2)"): on an uncut open axis the display box spans
// the extent of the atom images that have a visible sphere; a hidden atom does not count. Today's static compile sets the box
// to the unit cell's range on that axis. Fixture: tests/fixtures/behavior-open-axis-outline (a 4 A cubic cell, open along z,
// three carbons at z 0.2 to 0.7 and a hidden Al at z = 0.95).
import { beforeAll, describe, expect, it } from "vitest";
import { loadLabels, loadVectors } from "@/build/compile/pipeline";
import { compileStructureFrame } from "@/build/engine/assemble-frame";
import { type Window, windowBounds } from "@/build/engine/window";
import { type Vec3 } from "@/core/model/ids";
import { initStructureReader } from "@/read/structure/fastatoms";
import { loadFixture } from "../support/engine-fixtures";

const FIXTURE = "behavior-open-axis-outline";

describe("change 15: the open-axis outline spans the atoms", () => {
  beforeAll(async () => {
    await initStructureReader();
  });

  it("the engine's display box runs from z = 0.8 A for 2 A; the hidden Al is not counted", async () => {
    const { config, structure, source, files } = await loadFixture(FIXTURE);
    const doc = compileStructureFrame(structure, source, config, {
      vectors: loadVectors(config, files),
      labels: loadLabels(config, files),
    });
    const { origin, vectors } = doc.display_box;
    expect(origin[2]).toBeCloseTo(0.8);
    expect(vectors[0]).toEqual([4, 0, 0]);
    expect(vectors[1]).toEqual([0, 4, 0]);
    expect(vectors[2][2]).toBeCloseTo(2);
    expect(doc.atoms).toHaveLength(3);
  });

  it("on an uncut axis with no visible image the window's own bounds stand", () => {
    const window: Window = {
      low: [0, 0, 0] as Vec3,
      high: [1, 1, 1] as Vec3,
      kinds: ["periodic", "periodic", "uncut"],
    };
    expect(windowBounds(window, []).high[2]).toBe(1);
    expect(windowBounds(window, [[0.5, 0.5, 0.3]]).low[2]).toBe(0.3);
  });
});
