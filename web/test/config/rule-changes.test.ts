// The rule changes a config edit carries (the `changes` of an Edited): the slot a rule was added to, removed from, or moved between. A bond or
// polyhedron rule's slot is its geometry list (config.bonds, the document's list) when it has a window, else its style list
// (bond_styles). A window a style rule gains moves it to the geometry list; an edit that keeps every rule's slot carries none.
import { describe, expect, it } from "vitest";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { addBondRule, addBondStyleRule, removeBondRule, setBondWindow } from "@/build/config/config-edit-bonds";
import { replaceBondRules, replaceShapeRules } from "@/build/config/config-edit-detection";
import { setElementColor } from "@/build/config/config-edit-elements";
import { configToData } from "@/build/config/config-export";

const RED = [1, 0, 0, 1] as const;

// The bond rules in the file's order, each named by its two elements.
function bondPairs(config: SceneConfig): string[] {
  return (configToData(config).bonds as { a: string; b: string }[]).map((rule) => `${rule.a}${rule.b}`);
}

// The order a move gives: the row at `from` taken out and put back at `to`.
function moved(order: readonly string[], from: number, to: number): string[] {
  const next = [...order];
  const [row] = next.splice(from, 1);
  next.splice(to, 0, row!);
  return next;
}

// One window rule (O-H) and one style rule (C-C): the geometry list is [O-H], the style list [C-C].
function withStyleRule(): SceneConfig {
  return addBondStyleRule(parseSceneConfig({ bonds: [{ a: "O", b: "H", min: 0, max: 1.2 }] }), "C", "C", "labels")
    .config;
}

describe("the rule changes a bond edit carries", () => {
  it("a new window rule is added to the geometry list, after its rules", () => {
    const base = withStyleRule();
    const next = addBondRule(base, { a: "N", b: "N", window: { min: 0, max: 1 }, match: "labels" });
    expect(next.changes).toEqual([{ kind: "add", at: { list: "bonds", index: 1 } }]);
    expect(bondPairs(next.config)).toEqual(["OH", "NN", "CC"]);
  });

  it("a new style rule is added to the style list, after its rules", () => {
    const next = addBondStyleRule(withStyleRule(), "N", "N", "labels");
    expect(next.changes).toEqual([{ kind: "add", at: { list: "bondStyles", index: 1 } }]);
  });

  it("removing a rule names its own list and index", () => {
    expect(removeBondRule(withStyleRule(), 1).changes).toEqual([
      { kind: "remove", at: { list: "bondStyles", index: 0 } },
    ]);
  });

  it("a style rule that gains a window moves from the style list to the geometry list", () => {
    const base = addBondStyleRule(withStyleRule(), "N", "N", "labels").config;
    expect(bondPairs(base)).toEqual(["OH", "CC", "NN"]);
    const next = setBondWindow(base, 2, { min: 1, max: 2 });
    expect(next.changes).toEqual([
      { kind: "move", from: { list: "bondStyles", index: 1 }, to: { list: "bonds", index: 1 } },
    ]);
    expect(bondPairs(next.config)).toEqual(moved(bondPairs(base), 2, 1));
  });

  it("a style rule that gains a window lands at its place among the geometry rules", () => {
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
    const next = setBondWindow(base, 2, { min: 1, max: 2 });
    expect(next.changes).toEqual([
      { kind: "move", from: { list: "bondStyles", index: 0 }, to: { list: "bonds", index: 2 } },
    ]);
    expect(bondPairs(next.config)).toEqual(["OH", "CN", "CC"]);
  });

  it("an edit that keeps every rule's slot carries no change", () => {
    expect(setBondWindow(withStyleRule(), 0, { min: 0, max: 2 }).changes).toEqual([]);
  });

  it("an edit that changes no rule list gives the config alone", () => {
    const next = setElementColor(withStyleRule(), "O", [...RED]);
    expect("changes" in next).toBe(false);
  });

  it("Detect on the bonds removes the geometry rules and adds the detected ones in their place", () => {
    const detected = parseSceneConfig({
      bonds: [
        { a: "O", b: "H", min: 0, max: 1.2 },
        { a: "N", b: "N", min: 0, max: 1.4 },
      ],
    }).bonds;
    const next = replaceBondRules(withStyleRule(), detected);
    expect(next.changes).toEqual([
      { kind: "remove", at: { list: "bonds", index: 0 } },
      { kind: "add", at: { list: "bonds", index: 0 } },
      { kind: "add", at: { list: "bonds", index: 1 } },
    ]);
    expect(bondPairs(next.config)).toEqual(["OH", "NN", "CC"]);
  });
});

describe("the rule changes a shape edit carries", () => {
  it("Detect on the rings removes them from the back and adds the new rings after the molecules", () => {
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
    const next = replaceShapeRules(base, base.polyhedra, rings);
    expect(next.changes).toEqual([
      { kind: "remove", at: { list: "clusters", index: 2 } },
      { kind: "remove", at: { list: "clusters", index: 0 } },
      { kind: "add", at: { list: "clusters", index: 1 } },
    ]);
    expect(configToData(next.config).clusters).toEqual(
      configToData({ ...base, clusters: [base.clusters[1]!, ...rings] }).clusters,
    );
  });
});
