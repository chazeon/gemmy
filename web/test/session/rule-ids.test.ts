// The session rule ids of a tab's history (build/session/rule-ids.ts, config-history.ts): a rule is minted an id when it is made,
// keeps it through the edits that keep the rule, is never given another, and undo and redo bring each revision's ids back
// with its config. The geometry id lists are the document's rules lists (config.bonds, config.polyhedra, config.clusters) in
// order; the style rules' ids are in their own lists. The config file never holds an id.
import { describe, expect, it } from "vitest";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import {
  addBondRule,
  addBondStyleRule,
  removeBondRule,
  setBondColor,
  setBondWindow,
} from "@/build/config/config-edit-bonds";
import { removeClusterRule } from "@/build/config/config-edit-clusters";
import { replaceShapeRules } from "@/build/config/config-edit-detection";
import { configToData, configToJson } from "@/build/config/config-export";
import { commit, current, currentIds, currentStyleIds, historyOf, redo, undo } from "@/build/session/config-history";
import { ruleIndexOf } from "@/build/session/rule-ids";

const RED = [1, 0, 0, 1] as const;

// One window rule (O-H) and one style rule (C-C): the geometry list is [O-H], the style list [C-C].
function withStyleRule(): SceneConfig {
  return addBondStyleRule(parseSceneConfig({ bonds: [{ a: "O", b: "H", min: 0, max: 1.2 }] }), "C", "C", "labels")
    .config;
}

// The bond rules in the file's order, each named by its two elements.
function bondPairs(config: SceneConfig): string[] {
  return (configToData(config).bonds as { a: string; b: string }[]).map((rule) => `${rule.a}${rule.b}`);
}

// The geometry bond rules (config.bonds), each named by its two elements.
function geometryPairs(config: SceneConfig): string[] {
  return config.bonds.map((rule) => `${rule.a}${rule.b}`);
}

describe("session rule ids", () => {
  it("mints one id per rule when the config opens, geometry first, and the style rule in its own list", () => {
    const history = historyOf(withStyleRule());
    expect(currentIds(history)).toEqual({ bonds: ["bond-0"], polyhedra: [], clusters: [] });
    expect(currentStyleIds(history)).toEqual({ bondStyles: ["bond-1"], polyhedronStyles: [] });
  });

  it("keeps every id through an edit that keeps the rules' places", () => {
    const base = withStyleRule();
    const history = commit(historyOf(base), setBondColor(base, 1, [...RED]));
    expect(currentIds(history).bonds).toEqual(["bond-0"]);
    expect(currentStyleIds(history).bondStyles).toEqual(["bond-1"]);
  });

  it("gives an added geometry rule a new id and keeps the others'", () => {
    const base = withStyleRule();
    const history = commit(
      historyOf(base),
      addBondRule(base, { a: "N", b: "N", window: { min: 0, max: 1 }, match: "labels" }),
    );
    expect(geometryPairs(current(history))).toEqual(["OH", "NN"]);
    expect(currentIds(history).bonds).toEqual(["bond-0", "bond-2"]);
    expect(currentStyleIds(history).bondStyles).toEqual(["bond-1"]);
  });

  it("deleting the first of two equal rules keeps the second's id", () => {
    const empty = historyOf(parseSceneConfig({}));
    const first = commit(
      empty,
      addBondRule(parseSceneConfig({}), { a: "O", b: "H", window: { min: 0, max: 1.2 }, match: "labels" }),
    );
    const second = commit(
      first,
      addBondRule(current(first), { a: "O", b: "H", window: { min: 0, max: 1.2 }, match: "labels" }),
    );
    expect(currentIds(second).bonds).toEqual(["bond-0", "bond-1"]);

    const deleted = commit(second, removeBondRule(current(second), 0));
    expect(current(deleted).bonds).toHaveLength(1);
    expect(currentIds(deleted).bonds).toEqual(["bond-1"]);
    expect(ruleIndexOf(currentIds(deleted), "bonds", "bond-1")).toBe(0);
    expect(ruleIndexOf(currentIds(deleted), "bonds", "bond-0")).toBeNull();
  });

  it("a style rule that gains a window keeps its id and lands in the geometry list at the right index", () => {
    const base = addBondStyleRule(
      parseSceneConfig({
        bonds: [
          { a: "O", b: "H", min: 0, max: 1.2 },
          { a: "C", b: "N", min: 0, max: 1.5 },
        ],
      }),
      "C",
      "C",
      "labels",
    ).config;
    const history = historyOf(base);
    expect(currentStyleIds(history).bondStyles).toEqual(["bond-2"]);

    const next = commit(history, setBondWindow(base, 2, { min: 1, max: 2 }));
    expect(geometryPairs(current(next))).toEqual(["OH", "CN", "CC"]);
    expect(currentIds(next).bonds).toEqual(["bond-0", "bond-1", "bond-2"]);
    expect(currentStyleIds(next).bondStyles).toEqual([]);
    expect(ruleIndexOf(currentIds(next), "bonds", "bond-2")).toBe(2);
  });

  it("moving a style rule to the geometry list keeps its id, and the id lists line up with the geometry rules", () => {
    const base = addBondStyleRule(withStyleRule(), "N", "N", "labels").config;
    expect(bondPairs(base)).toEqual(["OH", "CC", "NN"]);
    const history = commit(historyOf(base), setBondWindow(base, 2, { min: 1, max: 2 }));
    expect(geometryPairs(current(history))).toEqual(["OH", "NN"]);
    expect(currentIds(history).bonds).toEqual(["bond-0", "bond-2"]);
    expect(currentStyleIds(history).bondStyles).toEqual(["bond-1"]);
    expect(ruleIndexOf(currentIds(history), "bonds", "bond-2")).toBe(1);
  });

  it("undo and redo bring each revision's id lists back with its config", () => {
    const base = withStyleRule();
    const added = commit(
      historyOf(base),
      addBondRule(base, { a: "N", b: "N", window: { min: 0, max: 1 }, match: "labels" }),
    );
    const removed = commit(added, removeBondRule(current(added), 0));
    const idsOfBase = currentIds(historyOf(base));
    const idsOfAdded = currentIds(added);
    const idsOfRemoved = currentIds(removed);
    expect(idsOfRemoved.bonds).toEqual(["bond-2"]);

    const back = undo(removed);
    expect(currentIds(back)).toEqual(idsOfAdded);
    expect(current(back)).toBe(current(added));
    expect(currentIds(undo(back))).toEqual(idsOfBase);
    expect(currentIds(redo(undo(back)))).toEqual(idsOfAdded);
    expect(currentIds(redo(back))).toEqual(idsOfRemoved);
  });

  it("never gives an id to a second rule, even after a commit drops the redo tail", () => {
    const base = withStyleRule();
    const added = commit(
      historyOf(base),
      addBondRule(base, { a: "N", b: "N", window: { min: 0, max: 1 }, match: "labels" }),
    );
    expect(currentIds(added).bonds).toContain("bond-2");
    const branched = commit(
      undo(added),
      addBondRule(base, { a: "O", b: "O", window: { min: 0, max: 1 }, match: "labels" }),
    );
    expect(redo(branched)).toBe(branched);
    expect(currentIds(branched).bonds).toEqual(["bond-0", "bond-3"]);
  });

  it("finds a later geometry rule at its new index after an earlier one is deleted", () => {
    const base = parseSceneConfig({
      bonds: [
        { a: "O", b: "H", min: 0, max: 1.2 },
        { a: "C", b: "N", min: 0, max: 1.5 },
      ],
    });
    const history = historyOf(base);
    expect(ruleIndexOf(currentIds(history), "bonds", "bond-1")).toBe(1);
    const deleted = commit(history, removeBondRule(base, 0));
    expect(geometryPairs(current(deleted))).toEqual(["CN"]);
    expect(ruleIndexOf(currentIds(deleted), "bonds", "bond-1")).toBe(0);
    expect(ruleIndexOf(currentIds(deleted), "bonds", "bond-0")).toBeNull();
  });

  it("takes the ids of the cluster rules Detect replaces, with the molecules kept", () => {
    const base = parseSceneConfig({
      clusters: [
        { kind: "ring", atoms: ["C"], min: 1.2, max: 1.6, min_size: 6, max_size: 6 },
        { kind: "molecule", atoms: ["C"], min: 1.2, max: 1.6 },
        { kind: "ring", atoms: ["C"], min: 1.2, max: 1.6, min_size: 6, max_size: 6 },
      ],
    });
    const rings = parseSceneConfig({
      clusters: [{ kind: "ring", atoms: ["N"], min: 1.2, max: 1.6, min_size: 5, max_size: 5 }],
    }).clusters;
    const history = commit(historyOf(base), replaceShapeRules(base, base.polyhedra, rings));
    expect(currentIds(history).clusters).toEqual(["cluster-1", "cluster-3"]);
  });

  it("gives an id to a cluster rule the same way, and removing one leaves the others", () => {
    const base = parseSceneConfig({
      clusters: [
        { kind: "molecule", atoms: ["C"], min: 1.2, max: 1.6 },
        { kind: "molecule", atoms: ["N"], min: 1.2, max: 1.6 },
      ],
    });
    const history = commit(historyOf(base), removeClusterRule(base, 0));
    expect(currentIds(history).clusters).toEqual(["cluster-1"]);
  });

  it("writes no id into the config file", () => {
    const base = withStyleRule();
    const added = commit(
      historyOf(base),
      addBondRule(base, { a: "N", b: "N", window: { min: 0, max: 1 }, match: "labels" }),
    );
    const text = configToJson(current(added));
    expect(text).not.toMatch(/bond-\d/);
    expect(text).not.toMatch(/polyhedron-\d|cluster-\d/);
  });
});
