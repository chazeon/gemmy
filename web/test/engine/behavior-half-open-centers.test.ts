// Transition change 9 (phase-4 contract §2, "Molecule and fragment centers"): with cells.whole_molecules on, a molecule whose
// center sits on a cell face is shown once by the engine, on the low side. Today's static compile tests the center with the
// inclusive window and shows it on both faces. Fixture: tests/fixtures/behavior-half-open-centers (a C-C pair across x = 0).
import { beforeAll, describe, expect, it } from "vitest";
import { loadLabels, loadVectors } from "@/build/compile/pipeline";
import { compileStructureFrame } from "@/build/engine/assemble-frame";
import { type Scene } from "@/core/model/scene";
import { initStructureReader } from "@/read/structure/fastatoms";
import { loadFixture } from "../support/engine-fixtures";

const FIXTURE = "behavior-half-open-centers";

// The atom refs of a document, sorted.
function atomRefs(doc: Scene): string[] {
  const refOf = new Map(doc.points.map((point) => [point.key, point.ref] as const));
  return doc.atoms.map((atom) => refOf.get(atom.point) ?? "").sort();
}

describe("change 9: molecule centers use the half-open window", () => {
  beforeAll(async () => {
    await initStructureReader();
  });

  it("the engine shows the molecule once, its low-side copy (atom 0 at the cell, atom 1 at -1)", async () => {
    const { config, structure, source, files } = await loadFixture(FIXTURE);
    const doc = compileStructureFrame(structure, source, config, {
      vectors: loadVectors(config, files),
      labels: loadLabels(config, files),
    });
    expect(atomRefs(doc)).toEqual(["0", "1+-1_0_0"]);
  });
});
