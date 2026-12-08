// The parked case of the 4c map (§3.3, R43.7): a ligand drawn only as a ligand of a hidden center's polyhedron disappears on the frame the
// center leaves the window. A selection of that ligand stays (its card keeps the name and says it is not drawn), the highlight has no
// record to light, and the ligand is found again, as the same entity, on a frame that draws it. This is the page-level acceptance
// behind the browser specs' moving highlight and paused selection after a recompile or a retune.
import { describe, expect, it } from "vitest";
import { findSelection, selectionOf } from "@/build/selection/live";
import { type Scene } from "@/core/model/scene";
import { hiddenCenterAt } from "../support/hidden-center-run";

const IDS = { bonds: [], polyhedra: [], clusters: [] };

// The atoms a document draws, by ref.
const refsOf = (doc: Scene): string[] => {
  const refOf = new Map(doc.points.map((point) => [point.key, point.ref]));
  return doc.atoms.map((atom) => refOf.get(atom.point) as string).sort();
};

describe("a ligand held only by a hidden center's polyhedron", () => {
  it("is drawn while the center is in the window, and not on the frame the center is out", () => {
    expect(refsOf(hiddenCenterAt(0))).toContain("1");
    expect(hiddenCenterAt(0).polyhedra).toHaveLength(1);
    expect(refsOf(hiddenCenterAt(1))).not.toContain("1");
    expect(hiddenCenterAt(1).polyhedra).toHaveLength(0);
  });

  it("keeps its selection across the frames that do not draw it, and finds it again where it is drawn", () => {
    const first = hiddenCenterAt(0);
    const instance = first.atoms.find(
      (atom) => first.points.find((point) => point.key === atom.point)?.ref === "1",
    )!.key;
    const selected = selectionOf(first, IDS, { collection: "atoms", instance });
    expect(findSelection(first, IDS, selected)).toEqual({ instance, entity: selected.entity });
    expect(findSelection(hiddenCenterAt(1), IDS, selected)).toBeNull();
    expect(findSelection(hiddenCenterAt(2), IDS, selected)).toEqual({ instance, entity: selected.entity });
  });
});
