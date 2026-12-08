// The rule-id converter (web/src/build/selection/locate.ts): a document key carries each rule's index in config order and a
// live key carries its session id, both ways per kind. Deleting an earlier rule shortens the list, and a live key still
// lands on its own rule.
import { describe, expect, it } from "vitest";
import { documentKey, instancesOf, liveKey } from "@/build/selection/locate";
import { type Scene, validateScene } from "@/core/model/scene";
import { type RuleIds } from "@/core/model/session";
import { scene } from "./fixture";

const REVISION: RuleIds = {
  bonds: ["bond-a", "bond-b"],
  polyhedra: ["poly-feo6", "poly-fe-o6"],
  clusters: ["cluster-a"],
};

describe("the rule-id converter, both ways", () => {
  it("maps a bond instance key's last field to the session id and back", () => {
    const key = "5@0,0,0|6@0,0,0|1";
    expect(liveKey("bonds", key, REVISION)).toBe("5@0,0,0|6@0,0,0|bond-b");
    expect(documentKey("bonds", "5@0,0,0|6@0,0,0|bond-b", REVISION)).toBe(key);
  });

  it("leaves the keys of a scene file as they are: it has no session ids (R43.1)", () => {
    const none: RuleIds = { bonds: [], polyhedra: [], clusters: [] };
    expect(liveKey("polyhedra", "5@0,0,0|1|0|0", none)).toBe("5@0,0,0|1|0|0");
    expect(documentKey("polyhedra", "5@0,0,0|1|0|0", none)).toBe("5@0,0,0|1|0|0");
  });

  it("maps a bond entity the same way", () => {
    expect(liveKey("bonds", "5|6|0,0,0|0", REVISION)).toBe("5|6|0,0,0|bond-a");
    expect(documentKey("bonds", "5|6|0,0,0|bond-a", REVISION)).toBe("5|6|0,0,0|0");
  });

  it("maps a polyhedron's rule after its center, in the instance key and the entity", () => {
    expect(liveKey("polyhedra", "5@0,0,0|1|0|0", REVISION)).toBe("5@0,0,0|poly-fe-o6|0|0");
    expect(liveKey("polyhedra", "5|1", REVISION)).toBe("5|poly-fe-o6");
    expect(documentKey("polyhedra", "5|poly-feo6", REVISION)).toBe("5|0");
  });

  it("maps a cluster's rule at the front of its key", () => {
    expect(liveKey("clusters", "0|5@0,0,0|6@0,0,0", REVISION)).toBe("cluster-a|5@0,0,0|6@0,0,0");
    expect(documentKey("clusters", "cluster-a|5@0,0,0|6@0,0,0", REVISION)).toBe("0|5@0,0,0|6@0,0,0");
  });

  it("gives null for a session id that the revision does not have (the rule was deleted)", () => {
    expect(documentKey("bonds", "5|6|0,0,0|bond-gone", REVISION)).toBeNull();
  });
});

describe("deleting an earlier rule", () => {
  // The rule bond-a (index 0) is deleted: the new revision lists bond-b alone, at index 0.
  const shorter: RuleIds = { ...REVISION, bonds: ["bond-b"] };

  it("keeps a live key on its own rule, now at its new index", () => {
    const live = liveKey("bonds", "5@0,0,0|6@0,0,0|1", REVISION);
    expect(documentKey("bonds", live, shorter)).toBe("5@0,0,0|6@0,0,0|0");
  });

  // The revision after the deletion: only the second rule's bond is drawn, and it is rule 0 now.
  function afterDeletion(): Scene {
    const doc = scene();
    const bonds = doc.bonds
      .filter((bond) => bond.rule === 1)
      .map((bond) => ({ ...bond, key: "5@0,0,0|6@0,0,0|0", entity: "5|6|0,0,0|0", rule: 0 }));
    return { ...doc, rules: { ...doc.rules, bonds: ["Fe-O thin"] }, bonds };
  }

  it("finds the drawn bond of that rule in the new document, at its new index", () => {
    const next = afterDeletion();
    expect(validateScene(next)).toEqual([]);
    const entity = documentKey("bonds", "5|6|0,0,0|bond-b", shorter);
    expect(entity).toBe("5|6|0,0,0|0");
    expect(instancesOf(next, "bonds", entity!)).toEqual(["5@0,0,0|6@0,0,0|0"]);
  });

  it("gives a deleted rule's live key no rule of the new revision", () => {
    expect(documentKey("bonds", "5|6|0,0,0|bond-a", shorter)).toBeNull();
  });
});
