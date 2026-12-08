// Transition change 10 (phase-4 contract §3, "Winding"): a component whose bonds wrap through the cell is infinite, and its
// atoms are placed one by one, each by its own window test. Today's static compile places the whole bonded component by its
// center, with the unwrap the first bond gives (here the bond across the boundary), so the second atom shows at its far
// image. Fixture: tests/fixtures/behavior-infinite-components (two C atoms bonded twice across the boundary, a window of a in
// [0, 0.5], bonds that do not complete their ends).
import { beforeAll, describe, expect, it } from "vitest";
import { loadLabels, loadVectors } from "@/build/compile/pipeline";
import { compileStructureFrame } from "@/build/engine/assemble-frame";
import { type Scene } from "@/core/model/scene";
import { initStructureReader } from "@/read/structure/fastatoms";
import { loadFixture } from "../support/engine-fixtures";

const FIXTURE = "behavior-infinite-components";

// The atom refs of a document, sorted.
function atomRefs(doc: Scene): string[] {
  const refOf = new Map(doc.points.map((point) => [point.key, point.ref] as const));
  return doc.atoms.map((atom) => refOf.get(atom.point) ?? "").sort();
}

describe("change 10: infinite components are placed per atom", () => {
  beforeAll(async () => {
    await initStructureReader();
  });

  it("the engine places each atom alone: only the atom inside the window shows", async () => {
    const { config, structure, source, files } = await loadFixture(FIXTURE);
    const doc = compileStructureFrame(structure, source, config, {
      vectors: loadVectors(config, files),
      labels: loadLabels(config, files),
    });
    expect(atomRefs(doc)).toEqual(["0"]);
  });
});
