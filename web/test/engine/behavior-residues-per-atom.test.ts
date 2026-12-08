// Transition change 15, residues per atom (phase-4 contract §3, "Membership"): an atom no visible bond rule bonds takes its
// residue as its placement group, per atom, even in a structure that has bonded groups. Today's static compile uses residues
// only when no bond exists anywhere, so the residue's atoms are placed alone. Fixture: tests/fixtures/behavior-residues-per-atom
// (a PDB: a bonded C-C pair in residue 1, and residue 2, two N atoms with no bond, straddling the x face).
import { beforeAll, describe, expect, it } from "vitest";
import { loadLabels, loadVectors } from "@/build/compile/pipeline";
import { compileStructureFrame } from "@/build/engine/assemble-frame";
import { type Scene } from "@/core/model/scene";
import { initStructureReader } from "@/read/structure/fastatoms";
import { loadFixture } from "../support/engine-fixtures";

const FIXTURE = "behavior-residues-per-atom";

// The atom refs of a document, sorted.
function atomRefs(doc: Scene): string[] {
  const refOf = new Map(doc.points.map((point) => [point.key, point.ref] as const));
  return doc.atoms.map((atom) => refOf.get(atom.point) ?? "").sort();
}

describe("change 15: residues per atom", () => {
  beforeAll(async () => {
    await initStructureReader();
  });

  it("the engine places residue 2 as a group: its atom past the face shows at its image", async () => {
    const { config, structure, source, files } = await loadFixture(FIXTURE, "structure.pdb");
    const doc = compileStructureFrame(structure, source, config, {
      vectors: loadVectors(config, files),
      labels: loadLabels(config, files),
    });
    expect(atomRefs(doc)).toEqual(["0", "1", "2", "3+-1_0_0"]);
  });
});
