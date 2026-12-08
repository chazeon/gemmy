// The color model of the viewer (docs/ui.md "Colors: the config holds only choices"), checked in-process. These are the
// rules the browser scheme spec used to read off the drawn page: a label's own color, else its element's set color, else
// the scheme's; a shape without a color takes its center's; a bond is two halves in its atoms' colors, or gray, or white,
// unless its rule has a color of its own; a color set by hand survives a scheme change; a reset clears the colors.
import { describe, expect, it } from "vitest";
import { BOND_SCHEMES } from "@/app/react/style-panel/bonds-nodes";
import { storedChoice } from "@/app/tab/color-scheme";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { setBondColor } from "@/build/config/config-edit-bonds";
import { clearColors, setSchemeAtoms, setSchemeBonds } from "@/build/config/config-edit-scheme";
import { configToJson } from "@/build/config/config-export";
import { MaterialTable } from "@/build/rules/material-table";
import { Coloring, type SchemeTable, styleOf } from "@/build/rules/style-resolve";
import { COLOR_SCHEME_OPTIONS, elementTableOf } from "@/build/schemes/color-schemes";
import { SCHEMES } from "@/build/schemes/registry";
import { schemeOf } from "@/build/schemes/structure-kind";
import { type Color } from "@/core/model/ids";
import { type Structure } from "@/read/structure/structure";

const RED: Color = [1, 0, 0, 1];
const GREEN: Color = [0, 1, 0, 1];
const MAGENTA: Color = [1, 0, 1, 1];
const WHITE: Color = [1, 1, 1, 1];
// The "bond" material's gray (src/gemmy/defaults.json, config.py BOND_COLOR).
const BOND_GRAY: Color = [0.85, 0.85, 0.85, 1];
const ALL_SCHEME_IDS = SCHEMES.map((scheme) => scheme.id);

// The labels of the small PDB and the element each stands for.
const PDB_ELEMENT: Record<string, string> = { OW: "O", HW1: "H", HW2: "H", CA: "C" };

// A molecule (no periodic axis) takes Auto's Jmol; a crystal takes VESTA. Only the kind is read from the structure.
const MOLECULE = { atoms: [], pbc: [false, false, false] } as unknown as Structure;

function table(id: string): SchemeTable {
  return elementTableOf(id);
}

function colorOfElement(id: string, element: string): Color {
  return [...table(id)[element].color];
}

// The drawn color of each label under a scheme (the config's own layers first, then the scheme's table).
function drawn(config: SceneConfig, id: string, elementOf: Record<string, string>): Record<string, Color> {
  return Object.fromEntries(
    Object.entries(elementOf).map(([label, element]) => [label, styleOf(config, label, element, table(id)).color]),
  );
}

// The config as the page holds it for an untouched small PDB: no color of its own, the scheme set to `choice`.
function pdbConfig(choice: string): SceneConfig {
  return setSchemeAtoms(parseSceneConfig({}), choice);
}

// A rule's bond ends, as Coloring.bond takes them.
const end = (label: string, element: string) => ({ label, element });

describe("the color scheme choices", () => {
  it("the Atoms scheme offers Auto, then every scheme in the registry's order", () => {
    expect(COLOR_SCHEME_OPTIONS.map((option) => option.text)).toEqual(["Auto", ...SCHEMES.map((s) => s.name)]);
    expect(COLOR_SCHEME_OPTIONS[0].value).toBe("auto");
  });

  it("the Bonds scheme offers By atoms, Gray and White, in that order", () => {
    expect(BOND_SCHEMES.map((option) => option.text)).toEqual(["By atoms", "Gray", "White"]);
  });

  it("a stored value names a scheme, or it reads as Auto", () => {
    expect(storedChoice("jmol")).toBe("jmol");
    expect(storedChoice("no-such-scheme")).toBe("auto");
    expect(storedChoice(null)).toBe("auto");
  });

  it("a scheme choice writes scheme.atoms and leaves every other field alone", () => {
    const before = parseSceneConfig({});
    const after = setSchemeAtoms(before, "jmol");
    expect(after.scheme).toEqual({ ...before.scheme, atoms: "jmol" });
    expect({ ...after, scheme: before.scheme }).toEqual(before);
  });
});

describe("the untouched PDB", () => {
  it("each label takes its element's color in every scheme, and Auto is the molecule's scheme", () => {
    for (const choice of ["auto", ...ALL_SCHEME_IDS]) {
      const config = pdbConfig(choice);
      // Auto gives a molecule the Jmol table; a scheme id is that scheme for every structure.
      const id = choice === "auto" ? schemeOf("auto", MOLECULE) : choice;
      expect(config.scheme.atoms, choice).toBe(choice);
      expect(config.scheme.bonds, choice).toBe("atoms");
      expect(drawn(config, id, PDB_ELEMENT), choice).toEqual(
        Object.fromEntries(Object.entries(PDB_ELEMENT).map(([label, element]) => [label, colorOfElement(id, element)])),
      );
    }
  });
});

describe("labels and elements", () => {
  it("a label color and an element color set by hand are kept through every scheme", () => {
    const config = parseSceneConfig({
      elements: { HW1: { color: RED } },
      element_styles: { H: { color: GREEN } },
    });
    for (const id of ALL_SCHEME_IDS) {
      const colors = drawn(setSchemeAtoms(config, id), id, PDB_ELEMENT);
      // HW1's own color wins; the other H takes the element's; the O and C take the scheme's.
      expect(colors.HW1, id).toEqual(RED);
      expect(colors.HW2, id).toEqual(GREEN);
      expect(colors.OW, id).toEqual(colorOfElement(id, "O"));
      expect(colors.CA, id).toEqual(colorOfElement(id, "C"));
    }
  });
});

describe("crystal and silica", () => {
  const rocksaltLike = (color?: Color) =>
    parseSceneConfig({
      polyhedra: [
        {
          name: "MgO6",
          center: "Mg",
          ligands: ["O"],
          min: 1.8,
          max: 2.4,
          min_coordination: 6,
          max_coordination: 6,
          ...(color === undefined ? {} : { color }),
        },
      ],
    });

  it("a crystal's polyhedron takes its center's color in every scheme", () => {
    const elementOf = new Map([
      ["Mg", "Mg"],
      ["O", "O"],
    ]);
    for (const id of ALL_SCHEME_IDS) {
      const config = setSchemeAtoms(rocksaltLike(), id);
      const coloring = new Coloring(config, table(id), elementOf);
      expect(coloring.polyhedron(config.polyhedra[0], "Mg"), id).toEqual(colorOfElement(id, "Mg"));
    }
  });

  it("a polyhedron takes its own center label's color, the label's over the element's, and a reset returns it", () => {
    const elementOf = new Map([
      ["Si", "Si"],
      ["Si_b", "Si"],
    ]);
    // Si is green by hand as a label; Si_b keeps the element's red.
    const config = parseSceneConfig({
      elements: { Si: { color: GREEN } },
      element_styles: { Si: { color: RED } },
      polyhedra: [
        { name: "SiO6", center: "Si", ligands: ["O"], min: 1, max: 2, min_coordination: 4, max_coordination: 6 },
      ],
    });
    const rule = config.polyhedra[0];
    const coloring = new Coloring(setSchemeAtoms(config, "vesta"), table("vesta"), elementOf);
    expect(coloring.polyhedron(rule, "Si")).toEqual(GREEN);
    expect(coloring.polyhedron(rule, "Si_b")).toEqual(RED);

    // Reset colors to scheme: every color leaves the labels, the elements and the shape rules.
    const reset = clearColors(config);
    expect(reset.elements).toEqual({});
    expect(reset.element_styles).toEqual({});
    expect(reset.polyhedra[0].color ?? null).toBeNull();
    const resetColoring = new Coloring(setSchemeAtoms(reset, "vesta"), table("vesta"), elementOf);
    expect(resetColoring.polyhedron(reset.polyhedra[0], "Si")).toEqual(colorOfElement("vesta", "Si"));
  });
});

describe("a polyhedron set by hand", () => {
  it("a polyhedron color set by hand survives every scheme", () => {
    const elementOf = new Map([["Si", "Si"]]);
    const config = parseSceneConfig({
      polyhedra: [
        {
          name: "SiO6",
          center: "Si",
          ligands: ["O"],
          min: 1,
          max: 2,
          min_coordination: 4,
          max_coordination: 6,
          color: MAGENTA,
        },
      ],
    });
    for (const id of ALL_SCHEME_IDS) {
      const scheme = setSchemeAtoms(config, id);
      expect(new Coloring(scheme, table(id), elementOf).solid(scheme.polyhedra[0]), id).toEqual(MAGENTA);
    }
  });
});

describe("a ring", () => {
  it("a ring takes its first atom's color, and an element color set by hand moves it", () => {
    const elementOf = new Map([
      ["C", "C"],
      ["H", "H"],
    ]);
    const base = parseSceneConfig({
      clusters: [{ name: "ring", kind: "ring", atoms: ["C", "H"], min: 1, max: 2 }],
    });
    for (const id of ALL_SCHEME_IDS) {
      const config = setSchemeAtoms(base, id);
      expect(new Coloring(config, table(id), elementOf).solid(config.clusters[0]), id).toEqual(colorOfElement(id, "C"));
    }

    const handed = parseSceneConfig({
      clusters: [{ name: "ring", kind: "ring", atoms: ["C", "H"], min: 1, max: 2 }],
      element_styles: { C: { color: GREEN } },
    });
    for (const id of ALL_SCHEME_IDS) {
      const config = setSchemeAtoms(handed, id);
      expect(new Coloring(config, table(id), elementOf).solid(config.clusters[0]), id).toEqual(GREEN);
    }
  });
});

describe("bonds", () => {
  const bondConfig = (bonds: string) =>
    setSchemeBonds(
      parseSceneConfig({ bonds: [{ a: "O", b: "H", min: 0, max: 1.2, radius: 0.07, material: "bond" }] }),
      bonds as SceneConfig["scheme"]["bonds"],
    );

  it("bonds are two halves in the atoms' colors, or gray, or white", () => {
    const ends = [end("OW", "O"), end("HW1", "H")];
    const rule = bondConfig("atoms").bonds[0];
    const byAtoms = new Coloring(bondConfig("atoms"), table("jmol"), new Map());
    const materials = new MaterialTable(bondConfig("atoms").materials);
    const halves = byAtoms.bond(materials, rule, ends[0], ends[1]);
    const atomsO = styleOf(bondConfig("atoms"), "OW", "O", table("jmol")).color;
    const atomsH = styleOf(bondConfig("atoms"), "HW1", "H", table("jmol")).color;
    expect(halves.bMaterial).not.toBeNull();
    expect(materials.materials.get(halves.material)?.base_color).toEqual(atomsO);
    expect(materials.materials.get(halves.bMaterial ?? "")?.base_color).toEqual(atomsH);

    for (const [bonds, color] of [
      ["gray", BOND_GRAY],
      ["white", WHITE],
    ] as const) {
      const config = bondConfig(bonds);
      const mat = new MaterialTable(config.materials);
      const piece = new Coloring(config, table("jmol"), new Map()).bond(mat, config.bonds[0], ends[0], ends[1]);
      expect(piece.bMaterial, bonds).toBeNull();
      expect(mat.materials.get(piece.material)?.base_color, bonds).toEqual(color);
    }
  });

  it("a bond color set by hand is one piece in that color under every bond scheme, and a reset returns it to halves", () => {
    const ends = [end("OW", "O"), end("HW1", "H")];
    const handed = setBondColor(bondConfig("atoms"), 0, MAGENTA).config;
    for (const bonds of ["atoms", "gray", "white"] as const) {
      const config = setSchemeBonds(handed, bonds);
      const mat = new MaterialTable(config.materials);
      const piece = new Coloring(config, table("jmol"), new Map()).bond(mat, config.bonds[0], ends[0], ends[1]);
      expect(piece.bMaterial, bonds).toBeNull();
      expect(mat.materials.get(piece.material)?.base_color, bonds).toEqual(MAGENTA);
    }

    const reset = clearColors(handed);
    expect(reset.bonds[0].color ?? null).toBeNull();
    const mat = new MaterialTable(reset.materials);
    const halves = new Coloring(reset, table("jmol"), new Map()).bond(mat, reset.bonds[0], ends[0], ends[1]);
    expect(halves.bMaterial).not.toBeNull();
  });

  it("a scheme change leaves the config it was made from unchanged, so an undo restores it", () => {
    const before = pdbConfig("auto");
    const snapshot = JSON.stringify(before);
    const changed = setSchemeAtoms(before, "print");
    expect(changed.scheme.atoms).toBe("print");
    expect(JSON.stringify(before)).toBe(snapshot);
    expect(before.scheme.atoms).toBe("auto");
  });

  it("the export writes the scheme only where it is not the default, and an import of it reads the same choice", () => {
    const jmol = setSchemeAtoms(parseSceneConfig({}), "jmol");
    expect(JSON.parse(configToJson(jmol)).scheme ?? null).toEqual({ atoms: "jmol" });
    const auto = setSchemeAtoms(jmol, "auto");
    expect(JSON.parse(configToJson(auto)).scheme ?? null).toBeNull();

    expect(parseSceneConfig(JSON.parse(configToJson(jmol))).scheme.atoms).toBe("jmol");
    expect(parseSceneConfig(JSON.parse(configToJson(auto))).scheme.atoms).toBe("auto");
  });
});
