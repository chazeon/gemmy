// The static compile's cascade (docs/design/cascade.md): geometry rules draw additively, `except` narrows a rule, a hull hides
// what it covers only while it draws, and style rules give a drawn bond or hull its look. tests/compile/test_ts_compile.py holds the
// same scenes against Python's compile; these run in the page's own tests, with no Python.
import { beforeAll, describe, expect, it } from "vitest";
import { type BondRule } from "@/build/config/config";
import { styledBond } from "@/build/rules/rule-styles";
import { type Site } from "@/build/rules/sites";
import { type Scene } from "@/core/model/scene";
import { initStructureReader } from "@/read/structure/fastatoms";
import { compileFixture, loadSceneConfig } from "../support/compile-fixture";

beforeAll(async () => {
  await initStructureReader();
});

const WATER = `Water with PDB-style names (test)
1.0
10.0 0.0 0.0
0.0 10.0 0.0
0.0 0.0 10.0
OW HW1 HW2
1 1 1
Cartesian
5.0 5.0 5.0
5.96 5.0 5.0
5.0 5.96 5.0
`;

// An octahedron of six O around an Al, and eight F farther out, in a 10 A box.
const SHELLS = `Al, six O at 1.0 A, eight F at 1.7 A (test)
1.0
10.0 0.0 0.0
0.0 10.0 0.0
0.0 0.0 10.0
Al O F
1 6 8
Cartesian
5.0 5.0 5.0
6.0 5.0 5.0
4.0 5.0 5.0
5.0 6.0 5.0
5.0 4.0 5.0
5.0 5.0 6.0
5.0 5.0 4.0
6.2 6.2 5.0
6.2 3.8 5.0
3.8 6.2 5.0
3.8 3.8 5.0
6.2 5.0 6.2
6.2 5.0 3.8
3.8 5.0 6.2
3.8 5.0 3.8
`;

async function compiled(poscar: string, config: object): Promise<Scene> {
  return (await compileFixture("POSCAR", poscar, "config.json", JSON.stringify(config), {})).scene as Scene;
}

// The point of a key, and the atoms whose point has an element.
function pointOf(scene: Scene, key: string) {
  return scene.points.find((point) => point.key === key);
}

function atomsOf(scene: Scene, element: string) {
  return scene.atoms.filter((atom) => pointOf(scene, atom.point)?.element === element);
}

function bondLabels(scene: Scene): string[] {
  const label = (key: string) => pointOf(scene, key)?.label ?? "";
  return scene.bonds.map((bond) => `${label(bond.points[0])}-${label(bond.points[1])}`).sort();
}

describe("geometry rules are additive", () => {
  it("two overlapping rules on one pair draw two bonds, each in its own look", async () => {
    const scene = await compiled(WATER, {
      bonds: [
        { a: "OW", b: "HW1", min: 0.4, max: 1.2, radius: 0.1 },
        { a: "OW", b: "HW1", min: 0.9, max: 1.0, radius: 0.2 },
      ],
    });
    expect(scene.bonds.map((bond) => bond.radius).sort()).toEqual([0.1, 0.2]);
  });

  it("an element rule and a label rule both draw, in either order", async () => {
    const element = { a: "O", b: "H", match: "elements", min: 0.4, max: 1.2 };
    const label = { a: "OW", b: "HW1", min: 0.9, max: 1.0 };
    for (const bonds of [
      [element, label],
      [label, element],
    ]) {
      expect(bondLabels(await compiled(WATER, { bonds }))).toEqual(["OW-HW1", "OW-HW1", "OW-HW2"]);
    }
  });

  it("except leaves out an atom by its label or its element, whatever the rule's match", async () => {
    const rule = { a: "O", b: "H", match: "elements", min: 0.4, max: 1.2 };
    expect(bondLabels(await compiled(WATER, { bonds: [{ ...rule, except: ["He"] }] }))).toHaveLength(2);
    expect(bondLabels(await compiled(WATER, { bonds: [{ ...rule, except: ["HW1"] }] }))).toEqual(["OW-HW2"]);
    expect(bondLabels(await compiled(WATER, { bonds: [{ ...rule, except: ["H"] }] }))).toHaveLength(0);
  });
});

describe("polyhedra", () => {
  const inner = { center: "Al", ligands: ["O"], min: 0.5, max: 1.5, name: "inner", hide_covered_bonds: true };
  const bonds = [{ a: "Al", b: "O", min: 0.5, max: 1.5 }];

  it("two rules on one center build two shells, and each hides only what its own hull covers", async () => {
    const outer = { ...inner, ligands: ["O", "F"], max: 2.0, name: "outer", hide_covered_bonds: false };
    const scene = await compiled(SHELLS, {
      bonds: [...bonds, { a: "Al", b: "F", min: 1.5, max: 2.0 }],
      polyhedra: [inner, outer],
    });
    expect(scene.polyhedra.map((p) => [p.name, p.ligands.length])).toEqual([
      ["inner", 6],
      ["outer", 14],
    ]);
    expect(atomsOf(scene, "Al")).toHaveLength(0);
    expect(bondLabels(scene)).toEqual(Array(8).fill("Al-F"));
  });

  it("hides the covered bonds and the center only while the hull draws", async () => {
    const cases: [object, number, number, number][] = [
      [inner, 1, 0, 0],
      [{ ...inner, min_coordination: 7 }, 0, 1, 6],
      [{ ...inner, hide_covered_bonds: false }, 1, 1, 6],
    ];
    for (const [polyhedron, hulls, centers, bondCount] of cases) {
      const scene = await compiled(SHELLS, { bonds, polyhedra: [polyhedron] });
      expect(scene.polyhedra).toHaveLength(hulls);
      expect(atomsOf(scene, "Al")).toHaveLength(centers);
      expect(scene.bonds).toHaveLength(bondCount);
    }
  });
});

describe("style rules", () => {
  it("recolor a pair's bonds without changing which exist", async () => {
    const geometry = { a: "O", b: "H", match: "elements", min: 0.4, max: 1.2 };
    const plain = await compiled(WATER, { bonds: [geometry] });
    const painted = await compiled(WATER, { bonds: [geometry, { a: "OW", b: "HW1", color: [1.0, 0.0, 0.0] }] });
    expect(bondLabels(painted)).toEqual(bondLabels(plain));
    // A bond's color is its a-end's material (or the whole bond's one).
    const colorOf = (scene: Scene, label: string) => {
      const bond = scene.bonds.find((b) => pointOf(scene, b.points[1])?.label === label);
      const material = bond && ("material" in bond ? bond.material : bond.materials[0]);
      return scene.materials[material ?? ""].base_color;
    };
    expect(colorOf(painted, "HW1")).toEqual([1, 0, 0, 1]);
    expect(colorOf(painted, "HW2")).toEqual(colorOf(plain, "HW2"));
  });

  it("cascade by level, then by order", () => {
    const site = (label: string): Site => ({
      index: 0,
      element: label.slice(0, 1),
      label,
      fractional: [0, 0, 0],
      position: [0, 0, 0],
      shift: [0, 0, 0],
      copy: false,
    });
    const config = loadSceneConfig(
      "config.json",
      JSON.stringify({
        bonds: [
          { a: "O", b: "H1", min: 0.8, max: 1.2 },
          { a: "O", b: "H", match: "elements", radius: 0.1, color: [1.0, 0.0, 0.0] },
          { a: "O", b: "H", match: "elements", radius: 0.15 },
          { a: "O", b: "H1", radius: 0.2 },
        ],
      }),
    );
    const [geometry] = config.bonds;
    const [element, later, label] = config.bond_styles;
    const [o, h1] = [site("O"), site("H1")];
    const styled = styledBond(geometry, [label, element, later], o, h1);
    expect([styled.radius, styled.color]).toEqual([0.2, [1, 0, 0, 1]]);
    expect(styledBond(geometry, [element, later], o, h1).radius).toBe(0.15);
    const own: BondRule = { ...geometry, radius: 0.3 };
    expect(styledBond(own, [label], o, h1).radius).toBe(0.3);
    expect(styledBond(geometry, [label], o, site("H2")).radius).toBe(geometry.radius);
  });
});
