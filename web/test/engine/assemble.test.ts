// The keyed assembler (engine/assemble.ts, phase-4 contract §4 and §6) on hand-built sites: every document it writes passes
// validateScene, and the dedup and coverage rules are the static assembler's (one bond per rule per pair, a covered bond
// dropped, a hidden atom keeping its point).
import { describe, expect, it } from "vitest";
import { type ClusterSpec } from "@/build/compile/clusters";
import { KeyedAssembler, type SceneHeader } from "@/build/engine/assemble";
import { type BondSpec, pairKey } from "@/build/rules/bonds";
import { type Covered, type PolyhedronSpec } from "@/build/rules/polyhedra";
import { pointKey, type Site } from "@/build/rules/sites";
import { Coloring } from "@/build/rules/style-resolve";
import { type Vec3 } from "@/core/model/ids";
import { validateScene } from "@/core/model/scene";
import { loadSceneConfig } from "../support/compile-fixture";
import { compareKey } from "../support/run-oracle-diff";

const CELL: [Vec3, Vec3, Vec3] = [
  [10, 0, 0],
  [0, 10, 0],
  [0, 0, 10],
];
const HEADER: SceneHeader = {
  cell: { origin: [0, 0, 0], vectors: CELL },
  origin: [0, 0, 0],
  display_box: { origin: [0, 0, 0], vectors: CELL },
  made_up_box: { origin: [0, 0, 0], vectors: CELL },
  source_comment: "",
};
const C_C = { a: "C", b: "C", match: "elements", min: 0, max: 1.6 };
const NO_COVER: Covered = { centers: new Set(), pairs: new Set() };

// A site of a 10 A cubic cell: its position is its fraction times the cell.
function site(index: number, element: string, fractional: Vec3, shift: Vec3 = [0, 0, 0], label = element): Site {
  return {
    index,
    element,
    label,
    fractional,
    position: [fractional[0] * 10, fractional[1] * 10, fractional[2] * 10],
    shift,
    copy: false,
  };
}

// A config from its JSON; the schema fills the defaults.
function configOf(fields: object) {
  return loadSceneConfig("config.json", JSON.stringify(fields));
}

// An assembler over `atomCount` atoms that were wrapped by `wrap` (flat, 3 per atom).
function assemblerFor(config: ReturnType<typeof configOf>, covered: Covered = NO_COVER, wrap: number[] = []) {
  const coloring = new Coloring(config, {}, new Map());
  const wrapShift = new Int32Array(12);
  wrap.forEach((value, i) => {
    wrapShift[i] = value;
  });
  return new KeyedAssembler(coloring, wrapShift, covered);
}

describe("KeyedAssembler", () => {
  it("holds its records whatever order they were added in (R52.1: the test sorts)", () => {
    const config = configOf({ bonds: [C_C] });
    const asm = assemblerFor(config);
    const a = site(0, "C", [0.1, 0.1, 0.1]);
    const b = site(1, "C", [0.25, 0.1, 0.1]);
    asm.addSite(b);
    asm.addSite(a);
    asm.addBond({ a, b, rule: config.bonds[0] });

    const doc = asm.toDocument(HEADER);
    const sorted = (items: { key: string }[]) => [...items].sort(compareKey).map((item) => item.key);
    expect(sorted(doc.points)).toEqual(["0@0,0,0", "1@0,0,0"]);
    expect(sorted(doc.atoms)).toEqual(["0@0,0,0", "1@0,0,0"]);
  });

  it("writes a bonded pair as two points, two atoms and one bond, and the document validates", () => {
    const config = configOf({ bonds: [C_C] });
    const asm = assemblerFor(config);
    const a = site(0, "C", [0.1, 0.1, 0.1]);
    const b = site(1, "C", [0.25, 0.1, 0.1]);
    asm.addSite(a);
    asm.addSite(b);
    const bond: BondSpec = { a, b, rule: config.bonds[0] };
    asm.addBond(bond);

    const doc = asm.toDocument(HEADER);
    expect(validateScene(doc)).toEqual([]);
    expect(doc.schema_version).toBe(6);
    expect(doc.points.map((p) => p.key)).toEqual(["0@0,0,0", "1@0,0,0"]);
    expect(doc.atoms.map((atom) => atom.key)).toEqual(["0@0,0,0", "1@0,0,0"]);
    expect(doc.bonds).toHaveLength(1);
    expect(doc.bonds[0]).toMatchObject({
      key: "0@0,0,0|1@0,0,0|0",
      entity: "0|1|0,0,0|0",
      points: ["0@0,0,0", "1@0,0,0"],
      rule: 0,
    });
    expect(doc.rules).toEqual({ bonds: ["C-C"], polyhedra: [], clusters: [] });
  });

  it("names a material by its base and its definition, and lists only the materials its records use (R13.1, R13.2)", () => {
    const config = configOf({ bonds: [C_C] });
    const asm = assemblerFor(config);
    const a = site(0, "C", [0.1, 0.1, 0.1]);
    const b = site(1, "C", [0.25, 0.1, 0.1]);
    asm.addSite(a);
    asm.addSite(b);
    asm.addBond({ a, b, rule: config.bonds[0] });

    const doc = asm.toDocument(HEADER);
    const used = new Set([
      ...doc.atoms.map((atom) => atom.material),
      ...doc.bonds.flatMap((bond) => ("material" in bond ? [bond.material] : bond.materials)),
    ]);
    expect(Object.keys(doc.materials).sort()).toEqual([...used].sort());
    for (const [id, material] of Object.entries(doc.materials)) {
      const values = [material.type, ...material.base_color, material.roughness, material.metallic, material.alpha];
      expect(id).toBe(`${id.split("|")[0]}|${values.map(String).join(",")}`);
    }
    expect(doc.arrows).toEqual([]);
    expect(asm.materials.resolve("bond", [0.5, 0, 0, 1])).toBe(asm.materials.resolve("bond", [0.5, 0, 0, 1]));
    expect(asm.materials.resolve("bond", [0.5, 0, 0, 1])).not.toBe(asm.materials.resolve("bond", [0.6, 0, 0, 1]));
  });

  it("draws one bond per rule per pair, and a second rule on the same pair draws its own", () => {
    const config = configOf({ bonds: [C_C, { ...C_C, radius: 0.3 }] });
    const asm = assemblerFor(config);
    const a = site(0, "C", [0.1, 0.1, 0.1]);
    const b = site(1, "C", [0.25, 0.1, 0.1]);
    asm.addSite(a);
    asm.addSite(b);
    asm.addBond({ a, b, rule: config.bonds[0] });
    asm.addBond({ a: b, b: a, rule: config.bonds[0] });
    asm.addBond({ a, b, rule: config.bonds[1] });

    const doc = asm.toDocument(HEADER);
    expect(validateScene(doc)).toEqual([]);
    expect(doc.bonds.map((bond) => bond.key)).toEqual(["0@0,0,0|1@0,0,0|0", "0@0,0,0|1@0,0,0|1"]);
    expect(doc.bonds.map((bond) => bond.rule)).toEqual([0, 1]);
  });

  it("drops a bond a polyhedron covers and registers no point for it", () => {
    const config = configOf({ bonds: [C_C] });
    const a = site(0, "C", [0.1, 0.1, 0.1]);
    const b = site(1, "C", [0.25, 0.1, 0.1]);
    const covered: Covered = { centers: new Set(), pairs: new Set([pairKey(pointKey(a), pointKey(b))]) };
    const asm = assemblerFor(config, covered);
    asm.addBond({ a, b, rule: config.bonds[0] });

    const doc = asm.toDocument(HEADER);
    expect(validateScene(doc)).toEqual([]);
    expect(doc.bonds).toEqual([]);
    expect(doc.points).toEqual([]);
  });

  it("keeps a hidden atom's point and gives it no atom, and names a shifted image by its ref", () => {
    const config = configOf({ bonds: [], elements: { H: { visible: false } } });
    // Atom 0 (hidden H) was wrapped by (-1, 0, 0), so its shown image is its ref "0". Atom 1 (C) was not wrapped and is shown
    // one cell over, ref "1+1_0_0".
    const asm = assemblerFor(config, NO_COVER, [-1, 0, 0]);
    asm.addSite(site(0, "H", [0.1, 0.1, 0.1], [-1, 0, 0], "H"));
    asm.addSite(site(1, "C", [0.5, 0.1, 0.1], [1, 0, 0]));

    const doc = asm.toDocument(HEADER);
    expect(validateScene(doc)).toEqual([]);
    expect(doc.points.map((p) => [p.key, p.ref])).toEqual([
      ["0@-1,0,0", "0"],
      ["1@1,0,0", "1+1_0_0"],
    ]);
    expect(doc.atoms.map((atom) => atom.key)).toEqual(["1@1,0,0"]);
  });

  it("writes a polyhedron keyed by its center image, with its hull over the ligands in order", () => {
    const config = configOf({ polyhedra: [{ center: "C", ligands: ["C"], match: "elements", min: 0, max: 1.6 }] });
    const asm = assemblerFor(config);
    const center = site(0, "C", [0.5, 0.5, 0.5]);
    const ligands = [site(1, "C", [0.6, 0.5, 0.5]), site(2, "C", [0.5, 0.6, 0.5]), site(3, "C", [0.5, 0.5, 0.6])];
    asm.addSite(center);
    for (const ligand of ligands) asm.addSite(ligand);
    const spec: PolyhedronSpec = {
      center,
      ligands,
      faces: [[0, 1, 2]],
      rule: config.polyhedra[0],
      ruleIndex: 0,
      name: "CC3",
    };
    asm.addPolyhedron(spec, true, { epoch: "0", hull: "0" });

    const doc = asm.toDocument(HEADER);
    expect(validateScene(doc)).toEqual([]);
    expect(doc.polyhedra).toHaveLength(1);
    expect(doc.polyhedra[0]).toMatchObject({
      key: "0@0,0,0|0|0|0",
      entity: "0|0",
      name: "CC3",
      center: "0@0,0,0",
      ligands: ["1@0,0,0", "2@0,0,0", "3@0,0,0"],
      topology: "t:0@0,0,0|0|0|0",
    });
    expect(doc.topologies).toEqual([
      {
        key: "t:0@0,0,0|0|0|0",
        kind: "hull",
        points: ["1@0,0,0", "2@0,0,0", "3@0,0,0"],
        faces: [[0, 1, 2]],
      },
    ]);
  });

  it("writes a molecule cluster with its centroid and renumbers faces to the canonical member order", () => {
    const config = configOf({
      clusters: [{ kind: "molecule", atoms: ["C"], match: "elements", min_distance: 0, max_distance: 1.6 }],
    });
    const asm = assemblerFor(config);
    // Discovery order 3, 1, 2; the canonical order is by image, so the face [0, 1, 2] becomes [2, 0, 1].
    const members = [site(3, "C", [0.2, 0.2, 0.2]), site(1, "C", [0.3, 0.2, 0.2]), site(2, "C", [0.2, 0.3, 0.2])];
    const spec: ClusterSpec = {
      members,
      centroid: [2, 2, 2],
      centroidFractional: [0.2, 0.2, 0.2],
      faces: [[0, 1, 2]],
      rule: config.clusters[0],
      name: "C3",
    };
    asm.addCluster(spec, false);

    const doc = asm.toDocument(HEADER);
    expect(validateScene(doc)).toEqual([]);
    expect(doc.clusters[0]).toMatchObject({
      key: "0|1@0,0,0|2@0,0,0|3@0,0,0",
      members: ["1@0,0,0", "2@0,0,0", "3@0,0,0"],
      centroid: "c:0|1@0,0,0|2@0,0,0|3@0,0,0",
      rule: 0,
    });
    expect(doc.topologies[0]).toMatchObject({ kind: "hull", faces: [[2, 0, 1]] });
    expect(doc.points.find((p) => p.key.startsWith("c:"))).toMatchObject({ element: "", ref: "" });
  });

  it("writes a ring whose topology ends in its centroid", () => {
    const config = configOf({
      clusters: [{ kind: "ring", atoms: ["C"], match: "elements", min_distance: 0, max_distance: 1.6 }],
    });
    const asm = assemblerFor(config);
    const members = [0, 1, 2, 3].map((i) => site(i, "C", [0.1 * i, 0.2, 0.2]));
    const spec: ClusterSpec = {
      members,
      centroid: [1, 1, 1],
      centroidFractional: [0.2, 0.2, 0.2],
      faces: [
        [0, 1, 4],
        [1, 2, 4],
        [2, 3, 4],
        [3, 0, 4],
      ],
      rule: config.clusters[0],
      name: "C4",
    };
    asm.addCluster(spec, false);

    const doc = asm.toDocument(HEADER);
    expect(validateScene(doc)).toEqual([]);
    expect(doc.topologies[0].kind).toBe("ring");
    expect(doc.topologies[0].points).toHaveLength(5);
    expect(doc.topologies[0].points[4]).toBe(doc.clusters[0].centroid);
  });

  it("writes an arrow keyed by its start image and group, sharing the bond material", () => {
    const config = configOf({ bonds: [] });
    const asm = assemblerFor(config);
    const start = site(0, "C", [0.1, 0.1, 0.1]);
    asm.addSite(start);
    asm.addArrows([{ arrow: { site: start, vector: [0, 0, 1], mode: "arrow", anchor: "tip" }, group: 0 }]);

    const doc = asm.toDocument(HEADER);
    expect(validateScene(doc)).toEqual([]);
    expect(doc.arrows).toEqual([
      expect.objectContaining({ key: "0@0,0,0|0", entity: "0|0", point: "0@0,0,0", vector: [0, 0, 1] }),
    ]);
    expect(Object.keys(doc.materials)).toContain(doc.arrows[0].material);
  });
});
