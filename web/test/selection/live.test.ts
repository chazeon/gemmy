// The live selection (web/src/build/selection/live.ts): an entity and the copy picked, in live keys with session rule ids. It stays
// on its own rule when an earlier rule is deleted, follows its entity to another copy when its copy is not drawn, and finds
// nothing when its entity is not drawn.
import { describe, expect, it } from "vitest";
import { findSelection, instanceIn, selectionOf } from "@/build/selection/live";
import { type RuleIds } from "@/core/model/session";
import { scene } from "./fixture";

const OLD: RuleIds = { bonds: ["bond-a", "bond-b"], polyhedra: ["poly-a", "poly-b"], clusters: [] };
const AFTER_DELETING_BOND_A: RuleIds = { ...OLD, bonds: ["bond-b"] };

describe("making a selection of an instance", () => {
  it("replaces the rule index of a bond's key and entity with its session id", () => {
    const selected = selectionOf(scene(), OLD, { collection: "bonds", instance: "5@0,0,0|6@1,0,0|0" });
    expect(selected).toEqual({
      collection: "bonds",
      entity: "5|6|1,0,0|bond-a",
      instance: "5@0,0,0|6@1,0,0|bond-a",
    });
  });

  it("keeps an atom's keys as they are: an atom has no rule", () => {
    expect(selectionOf(scene(), OLD, { collection: "atoms", instance: "6@1,0,0" })).toEqual({
      collection: "atoms",
      entity: "6",
      instance: "6@1,0,0",
    });
  });
});

describe("finding a selection in a document", () => {
  it("stands on the copy it was made on, a later periodic copy included", () => {
    const doc = scene();
    const selected = selectionOf(doc, OLD, { collection: "atoms", instance: "6@1,0,0" });
    expect(findSelection(doc, OLD, selected)).toEqual({ instance: "6@1,0,0", entity: "6" });
  });

  it("follows its entity to the first copy in pickable order when its own copy is not drawn", () => {
    const doc = scene();
    const selected = selectionOf(doc, OLD, { collection: "atoms", instance: "6@1,0,0" });
    const without = { ...doc, atoms: doc.atoms.filter((atom) => atom.key !== "6@1,0,0") };
    expect(findSelection(without, OLD, selected)).toEqual({ instance: "6@0,0,0", entity: "6" });
  });

  it("is not drawn when no copy of the entity is in the document", () => {
    const doc = scene();
    const selected = selectionOf(doc, OLD, { collection: "atoms", instance: "7@0,0,0" });
    expect(
      findSelection({ ...doc, atoms: doc.atoms.filter((atom) => atom.key !== "7@0,0,0") }, OLD, selected),
    ).toBeNull();
  });

  it("stays on its own rule when an earlier rule is deleted, in a document of the revision that draws without it", () => {
    const doc = scene();
    const selected = selectionOf(doc, OLD, { collection: "bonds", instance: "5@0,0,0|6@0,0,0|1" });
    // The later revision draws the same bond under rule index 0, since bond-a is gone.
    const later = {
      ...doc,
      rules: { ...doc.rules, bonds: ["Fe-O thin"] },
      bonds: doc.bonds
        .filter((bond) => bond.rule === 1)
        .map((bond) => ({
          ...bond,
          rule: 0,
          key: bond.key.replace(/\|1$/, "|0"),
          entity: bond.entity.replace(/\|1$/, "|0"),
        })),
    };
    expect(findSelection(later, AFTER_DELETING_BOND_A, selected)).toEqual({
      instance: "5@0,0,0|6@0,0,0|0",
      entity: "5|6|0,0,0|0",
    });
    expect(instanceIn(selected, AFTER_DELETING_BOND_A)).toBe("5@0,0,0|6@0,0,0|0");
  });

  it("is not drawn when its rule is deleted from the revision that drew the document", () => {
    const doc = scene();
    const selected = selectionOf(doc, OLD, { collection: "bonds", instance: "5@0,0,0|6@0,0,0|0" });
    expect(findSelection(doc, AFTER_DELETING_BOND_A, selected)).toBeNull();
  });
});
