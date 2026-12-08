// The style sections' descriptions (src/app/react/style-panel/pane-model.ts and the section modules beside it): the nodes a
// section draws for the rocksalt config, the commit of a control (the edited config it makes), the structure key that tells
// a rebuild from a value refresh, and the names a text control reads. The adapter that draws the nodes (tweakpane-adapter.ts)
// needs a DOM, so the browser test covers it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { atomsNodes } from "@/app/react/style-panel/atoms-nodes";
import { atomsHeaderText, atomsHeaderTitle } from "@/app/react/style-panel/atoms-summary";
import { bondsNodes as bondsNodesOf } from "@/app/react/style-panel/bonds-nodes";
import { cellNodes } from "@/app/react/style-panel/cell-nodes";
import { fromHex, toHex } from "@/app/react/style-panel/color-hex";
import { type AtomColors } from "@/app/react/style-panel/elements-nodes";
import { motionNodes } from "@/app/react/style-panel/motion-nodes";
import { flattenPane, isChangedFromDefault, structureKey } from "@/app/react/style-panel/pane-model";
import { ruleTabsOf, withElementPairs } from "@/app/react/style-panel/rule-tabs";
import { namesFromText } from "@/app/react/style-panel/shape-titles";
import { shapesNodes } from "@/app/react/style-panel/shapes-nodes";
import { type Apply } from "@/app/react/style-panel/style-panel-model";
import { styleTargetOf } from "@/app/react/style-panel/style-target";
import { WriteGate } from "@/app/react/style-panel/tweakpane-commit";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { elementPairKey } from "@/build/detect/pair-distances";
import { Coloring } from "@/build/rules/style-resolve";
import { sameValue } from "@/core/lib/same-value";
import { type Edited } from "@/core/model/session";
import { playback } from "@/view/playback/model";
import { selectionNodes } from "../support/selection-nodes";

// The nodes are a union with a different shape per kind, and each test reads the fields of the nodes it built, as data.
// biome-ignore lint/suspicious/noExplicitAny: the tests read nodes field by field
type Loose = any;

type Sections = Parameters<typeof shapesNodes>[0];
type BondsArgs = Omit<Parameters<typeof bondsNodesOf>[0], "coloring"> & { coloring?: Coloring };

const ROCKSALT = fileURLToPath(new URL("../../../tests/fixtures/rocksalt/config.json", import.meta.url));
const pk = elementPairKey;

// A fresh copy of the rocksalt config for each use (a test may edit what it is given).
function rocksalt(): Loose {
  return JSON.parse(readFileSync(ROCKSALT, "utf-8"));
}

function config(input: Loose): SceneConfig {
  return parseSceneConfig(input);
}

// An apply callback as the tests write it: it commits the edit or records it, and returns nothing the panel reads.
type ApplyLike = (edit: () => SceneConfig | Edited<SceneConfig>) => unknown;
function asApply(apply: ApplyLike): Apply {
  return (edit) => {
    apply(edit);
    return true;
  };
}
const noApply: ApplyLike = () => {};

// The config an edit made, whether it carries rule changes or not.
function configOfEdit(made: SceneConfig | Edited<SceneConfig>): SceneConfig {
  return "changes" in made ? made.config : made;
}

// The colors an atoms section reads: the scheme's table, each label's element and its atom count.
function colorsOf(
  scene: SceneConfig,
  options: { table?: Record<string, unknown>; elementOf?: (label: string) => string; countOf?: () => number } = {},
): AtomColors {
  return {
    scheme: "vesta",
    table: options.table ?? {},
    change: () => scene,
    elementOf: options.elementOf ?? ((label: string) => label),
    countOf: options.countOf ?? (() => 1),
  } as unknown as AtomColors;
}

// The Atoms section's nodes for these labels, as the section builds them with no filter and the Elements tab chosen.
function atomsNodesOf(
  scene: SceneConfig,
  names: string[],
  apply: ApplyLike,
  colors: AtomColors,
  options: { filter?: string; tab?: "elements" | "labels" } = {},
): Loose[] {
  return atomsNodes({
    config: scene,
    labels: names.map((label) => ({ label, element: colors.elementOf(label), count: colors.countOf(label) })),
    apply: asApply(apply),
    colors,
    filter: options.filter ?? "",
    onFilter: () => {},
    tab: options.tab ?? "elements",
    onTab: () => {},
  } as Parameters<typeof atomsNodes>[0]);
}

// The Bonds section's nodes, with the scheme row that opens it. A test that does not look at the rule dots leaves `coloring`
// out (no scheme, no label).
function bondsNodes(input: BondsArgs): Loose[] {
  return bondsNodesOf({ coloring: new Coloring(input.config, {}, new Map()), ...input });
}

// The Cell and Motion sections' nodes, read as data.
function cellsOf(
  scene: SceneConfig,
  periodic: Parameters<typeof cellNodes>[1],
  first: boolean,
  second: boolean,
  apply: ApplyLike,
): Loose[] {
  return cellNodes(scene, periodic, first, second, asApply(apply));
}

function motionsOf(scene: SceneConfig, centered: boolean, apply: ApplyLike): Loose[] {
  return motionNodes(scene, centered, asApply(apply));
}

// The Bonds section's rules, without the scheme row (the detect group comes first).
function bondsRuleNodes(input: BondsArgs): Loose[] {
  return bondsNodes(input).slice(1);
}

function bondInput(
  scene: SceneConfig,
  extra: Partial<Omit<BondsArgs, "apply">> & { apply?: ApplyLike } = {},
): BondsArgs {
  const { apply = noApply, ...rest } = extra;
  return {
    tabs: null,
    config: scene,
    names: ["Mg", "O"],
    distances: new Map(),
    apply: asApply(apply),
    draft: null,
    onDraft: () => {},
    detect: () => [],
    ...rest,
  } as BondsArgs;
}

// The Shapes section's arguments with no scheme and no label (a shape with no color of its own is the built-in gray).
function shapeInput(scene: SceneConfig, extra: Loose = {}): Sections {
  const { apply = noApply, ...rest } = extra as { apply?: ApplyLike };
  return {
    coloring: new Coloring(scene, {}, new Map()),
    tabs: null,
    config: scene,
    names: ["Mg", "O"],
    distances: new Map(),
    apply: asApply(apply),
    draft: null,
    onDraft: () => {},
    detect: () => ({ polyhedra: [], rings: [] }),
    ...rest,
  } as unknown as Sections;
}

function shapesOf(input: Sections): Loose[] {
  return shapesNodes(input) as Loose[];
}

// The Water scene of the element-label tests: two labels of one element (H), a label with its own style, and the element's
// styles in element_styles.
const WATER: Loose = {
  labels: { elements: { OW: "O", HW1: "H", HW2: "H", CA: "C" } },
  element_styles: { H: { radius: 0.25, color: [1, 1, 1, 1] }, O: { radius: 0.6, color: [1, 0, 0, 1] } },
  elements: { HW1: { color: [0.2, 0.4, 1, 1] } },
};
const WATER_ELEMENT: Record<string, string> = { OW: "O", HW1: "H", HW2: "H", CA: "C" };
const WATER_TABLE = {
  H: { color: [0.5, 0.5, 0.5, 1], radius: 0.4 },
  O: { color: [0.5, 0.5, 0.5, 1], radius: 0.4 },
  C: { color: [0.5, 0.5, 0.5, 1], radius: 0.4 },
};
const WATER_LABELS = ["OW", "HW1", "HW2", "CA"];

function waterColors(scene: SceneConfig): AtomColors {
  return colorsOf(scene, { table: WATER_TABLE, elementOf: (label) => WATER_ELEMENT[label], countOf: () => 10 });
}

// Records each edit the page would commit, in order.
function waterApply(edits: SceneConfig[]): ApplyLike {
  return (edit) => {
    const made = edit();
    return edits.push("changes" in made ? made.config : made);
  };
}

beforeEach(() => {
  // The loop row reads and writes the one playback store the page shares: each test starts from the loop mode.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  playback.setEndMode("loop");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the atoms section", () => {
  it("is one folder per name, with show, color and radius, under the scheme row", () => {
    const scene = config(rocksalt());
    const nodes = atomsNodesOf(scene, ["Mg", "O"], () => {}, colorsOf(scene));
    const scheme = nodes[0];
    const folders = nodes.slice(2);
    expect({
      scheme: { kind: scheme.kind, label: scheme.label, value: scheme.value, options: scheme.options },
      reset: { kind: nodes[1].kind, title: nodes[1].title },
      folders: folders.map((folder: Loose) => ({
        title: folder.title,
        children: folder.children.map((control: Loose) => [control.kind, control.label, control.value]),
      })),
    }).toEqual({
      scheme: {
        kind: "list",
        label: "Color scheme",
        value: "vesta",
        options: [
          { text: "Auto", value: "auto" },
          { text: "VESTA", value: "vesta" },
          { text: "Jmol", value: "jmol" },
          { text: "Modern", value: "modern" },
          { text: "Tailwind", value: "tailwind" },
          { text: "Print", value: "print" },
          { text: "Night", value: "dark" },
          { text: "Pastel", value: "pastel" },
          { text: "Watercolor", value: "watercolor" },
          { text: "Mid-century", value: "midcentury" },
          { text: "Open Color", value: "opencolor" },
          { text: "Color-blind safe", value: "cvd" },
          { text: "Nippon", value: "nippon" },
          { text: "Zhongguo", value: "zhongguo" },
          { text: "Hokusai", value: "hokusai" },
          { text: "Klimt", value: "klimt" },
          { text: "Van Gogh", value: "vangogh" },
          { text: "Renoir", value: "renoir" },
        ],
      },
      reset: { kind: "button", title: "Reset colors to scheme" },
      folders: [
        {
          title: "Mg",
          children: [
            ["list", "Element", "Mg"],
            ["color", "Color", { r: 0.2, g: 0.7, b: 0.3, a: 1 }],
            ["number", "Radius", 0.4],
          ],
        },
        expect.objectContaining({ title: "O" }),
      ],
    });
  });

  it("commits the edited config for each control", () => {
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const nodes = atomsNodesOf(scene, ["Mg", "O"], waterApply(edits), colorsOf(scene));
    const [, color, radius] = nodes[3].children;
    nodes[3].visible.commit(false);
    radius.commit(0.5);
    color.commit({ r: 0, g: 0, b: 1, a: 1 });
    expect(edits[0].elements?.O?.visible).toBe(false);
    expect(edits[1].elements?.O?.radius).toBe(0.5);
    expect(edits[2].elements?.O?.color).toEqual([0, 0, 1, 1]);
    expect(edits[2].elements?.Mg?.radius).toBeCloseTo(0.4, 6);
  });

  it("gives a color row alpha while it is solid, as the atoms' config color takes alpha too", () => {
    // The flag is the color's kind, not its value: a solid polyhedron offers alpha, and so do the atoms, whose config color
    // takes alpha too (ElementStyle, like every color field of the config).
    const solid = rocksalt();
    // The rocksalt polyhedron is see-through (alpha 0.2): made solid here, the row must still take alpha.
    solid.polyhedra[0].color = [0.2, 0.6, 1.0, 1.0];
    const scene = config(solid);
    const shapes = shapesOf(shapeInput(scene, { names: ["Mg", "O"] }));
    const colorOf = (folder: Loose) => folder.children.find((control: Loose) => control.kind === "color");
    // The polyhedron folder is the one with the Image centers control (only polyhedra have it).
    const polyhedron = shapes.find((node) =>
      node.children?.some((control: Loose) => control.label === "Image centers"),
    );
    const atoms = atomsNodesOf(scene, ["Mg", "O"], () => {}, colorsOf(scene));
    expect(polyhedron.title).toBe("Mg (O)");
    expect(colorOf(polyhedron).value.a).toBe(1);
    expect(colorOf(polyhedron).alpha).toBe(true);
    expect(colorOf(atoms[2]).alpha).toBe(true);
    expect(toHex(colorOf(polyhedron).value, colorOf(polyhedron).alpha)).toHaveLength("#rrggbbaa".length);
  });

  it("gives each atoms folder the element picker, and writes only the label's element", () => {
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const nodes = atomsNodesOf(scene, ["Mg", "O"], waterApply(edits), colorsOf(scene, { countOf: () => 3 }));
    const picker = nodes[3].children[0];
    picker.commit("S");
    expect(nodes[3].summary).toBe("O · 3");
    expect([picker.options[0], picker.options[16]]).toEqual([
      { text: "?", value: "X" },
      { text: "S", value: "S" },
    ]);
    expect(edits[0].labels?.elements?.O).toBe("S");
    // The scheme gives S its color and radius: nothing is written for it.
    expect(Object.keys(edits[0].element_styles ?? {})).toEqual([]);
  });

  it("flattens a folder before its children", () => {
    const scene = config(rocksalt());
    const flat = flattenPane(atomsNodesOf(scene, ["Mg"], () => {}, colorsOf(scene)));
    expect(flat.map((node: Loose) => node.label ?? node.title)).toEqual([
      "Color scheme",
      "Reset colors to scheme",
      "Mg",
      "Element",
      "Color",
      "Radius",
    ]);
  });

  it("refuses a name the structure lacks, with the name", () => {
    let message: string | null = null;
    try {
      namesFromText("O, Fe", ["Mg", "O"]);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(namesFromText(" O ,, Mg ", ["Mg", "O"])).toEqual(["O", "Mg"]);
    expect(message).toBe('"Fe" is not an atom of this structure.');
  });

  it("has an elements tab and a labels tab when an element has two labels", () => {
    const scene = config(WATER);
    const edits: SceneConfig[] = [];
    const nodes = atomsNodesOf(scene, WATER_LABELS, waterApply(edits), waterColors(scene), { tab: "labels" });
    const single = atomsNodesOf(scene, ["OW", "CA"], waterApply(edits), waterColors(scene));
    const [tabs] = nodes;
    expect(nodes.map((node) => node.kind)).toEqual(["tabs"]);
    const pages = tabs.pages.map((page: Loose) => ({
      title: page.title,
      first: page.children[0].label,
      second: page.children[1].title,
      titles: page.children.slice(2).map((n: Loose) => n.title ?? n.label),
    }));
    expect(pages.map((page: Loose) => page.title)).toEqual(["Elements", "Labels"]);
    expect(pages.every((page: Loose) => page.first === "Color scheme")).toBe(true);
    expect(pages.every((page: Loose) => page.second === "Reset colors to scheme")).toBe(true);
    // The elements come in the order the labels are given (the section sorts them by element first).
    expect(pages[0].titles).toEqual(["O", "H", "C"]);
    expect(pages[1].titles).toEqual(["OW", "HW1", "HW2", "CA"]);
    expect(tabs.selected).toBe(1);
    // Every label its own element: the list as before, after the scheme row and the reset button.
    expect(single.map((node) => node.kind)).toEqual(["list", "button", "folder", "folder"]);
  });

  it("edits an element's folder styles, and marks a field a label overrides", () => {
    const scene = config(WATER);
    const edits: SceneConfig[] = [];
    const [tabs] = atomsNodesOf(scene, WATER_LABELS, waterApply(edits), waterColors(scene));
    const h = tabs.pages[0].children.find((node: Loose) => node.title === "H");
    const [color, radius] = h.children;
    radius.commit(0.3);
    color.commit({ r: 0, g: 1, b: 0, a: 1 });
    h.visible.commit(false);
    const o = tabs.pages[0].children.find((node: Loose) => node.title === "O");
    expect({
      summary: h.summary,
      mixed: [color.mixed, radius.mixed],
      oMixed: o.children.map((c: Loose) => c.mixed),
      radius: edits[0].element_styles?.H?.radius,
      color: edits[1].element_styles?.H?.color,
      hwColor: edits[1].elements?.HW1?.color,
      hiddenLabels: Object.keys(edits[2].elements ?? {})
        .filter((label) => edits[2].elements?.[label]?.visible === false)
        .sort(),
      default: [color.default, radius.default],
    }).toEqual({
      summary: "2 labels · 20",
      mixed: [true, false], // HW1 sets its color, not its radius
      oMixed: [false, false],
      radius: 0.3,
      color: [0, 1, 0, 1],
      hwColor: [0.2, 0.4, 1, 1], // the label's own style is left alone
      hiddenLabels: ["HW1", "HW2"],
      default: [{ r: 0.5, g: 0.5, b: 0.5, a: 1 }, 0.4],
    });
  });

  it("gives a label its element's style, and a filter hides folders without a rebuild", () => {
    const scene = config(WATER);
    const edits: SceneConfig[] = [];
    const apply = waterApply(edits);
    const shown = atomsNodesOf(scene, WATER_LABELS, apply, waterColors(scene), {
      tab: "labels",
    })[0].pages[1].children.slice(2);
    const filtered = atomsNodesOf(scene, WATER_LABELS, apply, waterColors(scene), { tab: "labels", filter: "hw" });
    const folders = filtered[0].pages[1].children.slice(2);
    const hw2 = shown.find((n: Loose) => n.title === "HW2");
    const hw1 = shown.find((n: Loose) => n.title === "HW1");
    hw1.children[1].commit({ r: 1, g: 1, b: 1, a: 1 });
    hw2.children[2].commit(0.25);
    expect({
      hw2: [hw2.children[1].value, hw2.children[2].value],
      hw1: [hw1.children[1].value, hw1.children[2].value],
      hidden: folders.map((n: Loose) => [n.title, n.hidden]),
      sameKey:
        structureKey(atomsNodesOf(scene, WATER_LABELS, apply, waterColors(scene), { tab: "labels" })) ===
        structureKey(filtered),
      hw1Reset: edits[0].elements?.HW1 ?? null,
      hw2Reset: edits[1].elements?.HW2 ?? null,
    }).toEqual({
      hw2: [{ r: 1, g: 1, b: 1, a: 1 }, 0.25],
      hw1: [{ r: 0.2, g: 0.4, b: 1, a: 1 }, 0.25],
      hidden: [
        ["OW", true],
        ["HW1", false],
        ["HW2", false],
        ["CA", true],
      ],
      // A filter hides folders, so the pane is not rebuilt (a focused field keeps its focus).
      sameKey: true,
      // Setting a field to what the element gives is a reset: the label gives its own value back (an empty entry goes).
      hw1Reset: null,
      hw2Reset: null,
    });
  });

  it("writes the atoms header's counts compactly, and its title exactly", () => {
    const counts = [1, 999, 4321, 9999, 10000, 19385, 99949, 99950, 100000, 119600, 999499, 999500, 1200000];
    // The count as the header writes it: the compact number, before its word.
    const compactOf = (n: number) =>
      atomsHeaderText(n, 0)
        .split(" · ")[0]
        .replace(/ atoms?$/, "");
    expect(counts.map(compactOf)).toEqual([
      "1",
      "999",
      "4,321",
      "9,999",
      "10k",
      "19.4k",
      "99.9k",
      "100k",
      "100k",
      "120k",
      "999k",
      "1M",
      "1.2M",
    ]);
    expect(atomsHeaderText(19385, 86)).toBe("19.4k atoms · 86 labels");
    expect(atomsHeaderText(1, 1)).toBe("1 atom · 1 label");
    expect(atomsHeaderTitle(19385, 86)).toBe("19,385 atoms in 86 labels");
    expect(atomsHeaderTitle(1, 1)).toBe("1 atom in 1 label");
  });

  it("puts the scheme row first in the bonds section, and a change writes only the scheme table", () => {
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const nodes = bondsNodes(bondInput(scene, { apply: waterApply(edits) }));
    const [scheme] = nodes;
    scheme.commit("gray");
    expect({
      kind: scheme.kind,
      label: scheme.label,
      value: scheme.value,
      options: scheme.options,
      written: edits[0].scheme,
      rest: { ...edits[0], scheme: null, materials: null },
      before: { ...scene, scheme: null, materials: null },
    }).toEqual({
      kind: "list",
      label: "Color scheme",
      value: "atoms",
      options: [
        { text: "By atoms", value: "atoms" },
        { text: "Gray", value: "gray" },
        { text: "White", value: "white" },
      ],
      written: { atoms: "auto", bonds: "gray" },
      rest: { ...scene, scheme: null, materials: null },
      before: { ...scene, scheme: null, materials: null },
    });
  });
});

describe("the shapes section", () => {
  it("writes the color of a shape in its own field, and its reset removes the color", () => {
    // A shape's color follows its center's resolved color until it is edited; its reset dot returns to that color and
    // removes the field.
    const scene = config({ ...rocksalt(), polyhedra: [{ ...rocksalt().polyhedra[0], color: undefined }] });
    const edits: SceneConfig[] = [];
    const table = { Mg: { color: [0.2, 0.7, 0.3, 1], radius: 0.4 } };
    const coloringOf = (cfg: SceneConfig) => new Coloring(cfg, table as never, new Map([["Mg", "Mg"]]));
    const folder = (cfg: SceneConfig) =>
      shapesOf(
        shapeInput(cfg, {
          coloring: coloringOf(cfg),
          apply: (edit: () => SceneConfig | Edited<SceneConfig>) => {
            edits.push(configOfEdit(edit()));
          },
        }),
      )[1];
    const colorOf = (node: Loose) => node.children.find((control: Loose) => control.kind === "color");
    const following = colorOf(folder(scene));
    following.commit({ r: 1, g: 0, b: 1, a: 1 });
    const own = edits[0];
    const owned = colorOf(folder(own));
    owned.commit(owned.default);
    const green = { r: 0.2, g: 0.7, b: 0.3, a: 1 };
    expect({
      followingValue: following.value,
      followingDefault: following.default,
      own: own.polyhedra?.[0].color,
      ownValue: owned.value,
      ownDefault: owned.default,
      afterReset: edits[1].polyhedra?.[0].color ?? null,
    }).toEqual({
      followingValue: green, // follows the center's resolved color
      followingDefault: green,
      own: [1, 0, 1, 1],
      ownValue: { r: 1, g: 0, b: 1, a: 1 },
      ownDefault: green, // the reset dot returns to the center's color
      afterReset: null, // and removes the field
    });
  });

  it("gives a polyhedron folder image centers and show center atom", () => {
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const shapes = shapesOf(
      shapeInput(scene, { apply: (edit: () => SceneConfig | Edited<SceneConfig>) => edits.push(configOfEdit(edit())) }),
    );
    const [, polyhedron] = shapes;
    const labels = polyhedron.children.map((control: Loose) => control.label);
    const imageCenters = polyhedron.children.find((control: Loose) => control.label === "Image centers");
    const centerAtom = polyhedron.children.find((control: Loose) => control.label === "Show center atom");
    imageCenters.commit(true);
    centerAtom.commit(false);
    expect(labels).toContain("Image centers");
    expect(labels).toContain("Show center atom");
    expect(edits[0].polyhedra?.[0].image_centers).toBe(true);
    expect(edits[1].elements?.[polyhedron.title.split(" ")[0]]?.visible).toBe(false);
    expect(centerAtom.value).toBe(true);
  });

  it("adds a polyhedron with image centers and hides nothing: no bond is written to", () => {
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const draft = { kind: "polyhedron", center: "O", ligands: "Mg", clusterKind: "molecule", atoms: "" };
    const shapes = shapesOf(
      shapeInput(scene, {
        distances: new Map([[pk("O", "Mg"), [2.1]]]),
        apply: (edit: () => SceneConfig | Edited<SceneConfig>) => edits.push(configOfEdit(edit())),
        draft,
      }),
    );
    const addFolder = shapes.find((node) => node.title === "New shape");
    addFolder.children.find((control: Loose) => control.title === "Add polyhedron").commit();
    const edited = edits[0];
    expect(edited.polyhedra?.length).toBe(2);
    const added = edited.polyhedra[edited.polyhedra.length - 1];
    expect([added.image_centers, added.hide_covered_bonds]).toEqual([true, false]);
    expect(edited.bonds.map((rule) => rule.visible)).toEqual(scene.bonds.map((rule) => rule.visible));
  });

  it("adds a polyhedron style rule beside Add polyhedron, its ligands optional", () => {
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const draft = { kind: "polyhedron", center: "Mg", ligands: "", clusterKind: "molecule", atoms: "" };
    const shapes = shapesOf(
      shapeInput(scene, {
        apply: (edit: () => SceneConfig | Edited<SceneConfig>) => edits.push(configOfEdit(edit())),
        draft,
      }),
    );
    const addFolder = shapes.find((node) => node.title === "New shape");
    expect(addFolder.children.map((control: Loose) => control.title ?? control.label)).toEqual([
      "Shape",
      "Center",
      "Ligands",
      "Add polyhedron",
      "Add style rule",
    ]);
    addFolder.children.find((control: Loose) => control.title === "Add style rule").commit();
    expect(edits[0].polyhedron_styles.map((rule) => [rule.center, rule.min_distance])).toEqual([["Mg", null]]);
  });

  it("lists a polyhedron style rule titled by its center and style, with color, material and coverage", () => {
    const scene = config({
      ...rocksalt(),
      polyhedra: [
        { center: "Mg", ligands: ["O"], min: 1.8, max: 2.4 },
        { center: "Mg", color: [0, 1, 0, 1] },
      ],
    });
    const edits: SceneConfig[] = [];
    const folders = shapesOf(
      shapeInput(scene, { apply: (edit: () => SceneConfig | Edited<SceneConfig>) => edits.push(configOfEdit(edit())) }),
    ).filter((node) => node.foldKey !== undefined);
    expect(folders.map((node) => [node.title, node.foldKey])).toEqual([
      ["Mg (O)", "polyhedron:0"],
      ["Mg · style", "polyhedron:1"],
    ]);
    const style = folders[1];
    expect(style.children.map((control: Loose) => control.label ?? control.title)).toEqual([
      "Color",
      "Material",
      "Hide covered bonds",
      "Remove",
    ]);
    style.children.find((control: Loose) => control.label === "Material").commit("glass");
    expect(edits[0].polyhedron_styles[0].material).toBe("glass");
    expect(edits[0].polyhedra).toHaveLength(1);
    style.children.find((control: Loose) => control.label === "Hide covered bonds").commit(true);
    expect(edits[1].polyhedron_styles[0].hide_covered_bonds).toBe(true);
    expect(edits[1].polyhedra[0].hide_covered_bonds).toBe(false);
  });

  it("gives a polyhedron Except and Hide covered bonds rows, and edits only those keys", () => {
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const [, folder] = shapesOf(
      shapeInput(scene, { apply: (edit: () => SceneConfig | Edited<SceneConfig>) => edits.push(configOfEdit(edit())) }),
    );
    const row = (label: string) => folder.children.find((control: Loose) => control.label === label);
    expect(row("Hide covered bonds").value).toBe(false);
    row("Hide covered bonds").commit(true);
    row("Except").commit("Mg");
    expect(edits[0].polyhedra[0].hide_covered_bonds).toBe(true);
    expect(edits[1].polyhedra[0].except).toEqual(["Mg"]);
    expect(edits[0].bonds.map((rule) => rule.visible)).toEqual(scene.bonds.map((rule) => rule.visible));
  });

  it("gives a cluster an Except row", () => {
    const scene = config({
      ...rocksalt(),
      clusters: [{ kind: "molecule", atoms: ["Mg", "O"], min: 1.8, max: 2.4 }],
    });
    const edits: SceneConfig[] = [];
    const folder = shapesOf(
      shapeInput(scene, { apply: (edit: () => SceneConfig | Edited<SceneConfig>) => edits.push(configOfEdit(edit())) }),
    ).find((node) => node.foldKey === "cluster:0");
    folder.children.find((control: Loose) => control.label === "Except").commit("O");
    expect(edits[0].clusters[0].except).toEqual(["O"]);
  });

  it("replaces the polyhedra and the rings on Detect shapes, and keeps a molecule cluster", () => {
    const scene = config({
      ...rocksalt(),
      clusters: [{ kind: "molecule", atoms: ["Mg", "O"], min: 1.8, max: 2.4, name: "mine" }],
    });
    const detected = config({
      polyhedra: [{ center: "O", ligands: ["Mg"], min: 1.8, max: 2.4, hide_covered_bonds: true }],
      clusters: [{ kind: "ring", atoms: ["C"], min: 1.2, max: 1.6, min_size: 6, max_size: 6, name: "C 6-ring" }],
    });
    const edits: SceneConfig[] = [];
    const [group] = shapesOf(
      shapeInput(scene, {
        apply: (edit: () => SceneConfig | Edited<SceneConfig>) => edits.push(configOfEdit(edit())),
        detect: () => ({ polyhedra: detected.polyhedra, rings: detected.clusters }),
      }),
    );
    group.children.find((control: Loose) => control.title === "Re-detect").commit();
    expect({
      polyhedra: edits[0].polyhedra.map((rule) => [rule.center, rule.hide_covered_bonds]),
      clusters: edits[0].clusters.map((rule) => rule.name),
    }).toEqual({ polyhedra: [["O", true]], clusters: ["mine", "C 6-ring"] });
  });

  it("lands a shape draft after the last polyhedron or the last cluster", () => {
    const base = config(rocksalt());
    const cluster = { kind: "molecule", atoms: ["Mg", "O"], min: 1.8, max: 2.4 };
    const scene = config({ ...rocksalt(), clusters: [cluster] });
    const titlesOf = (draft: Loose) => shapesOf(shapeInput(scene, { draft })).map((node) => node.title);
    const polyhedronDraft = { kind: "polyhedron", center: "", ligands: "", clusterKind: "molecule", atoms: "" };
    const clusterDraft = { ...polyhedronDraft, kind: "cluster" };
    expect(titlesOf(null)).toEqual(["Detect shapes", "Mg (O)", "Mg, O 4+-molecule"]);
    expect(titlesOf(polyhedronDraft)).toEqual(["Detect shapes", "Mg (O)", "New shape", "Mg, O 4+-molecule"]);
    expect(titlesOf(clusterDraft)).toEqual(["Detect shapes", "Mg (O)", "Mg, O 4+-molecule", "New shape"]);
    expect(shapesOf(shapeInput(base)).map((node) => node.title)).toEqual(["Detect shapes", "Mg (O)"]);
  });

  it("reveals the label folder for an atom and no folder for an unruled pick", () => {
    const scene = config(rocksalt());
    expect(styleTargetOf({ kind: "atom", label: "C_dna" }, scene)).toEqual({
      section: "atoms",
      key: "labels:C_dna",
      tab: "labels",
    });
    expect(styleTargetOf({ kind: "bond", rule: null }, scene)).toBeNull();
    expect(styleTargetOf({ kind: "polyhedron", rule: null }, scene)).toBeNull();
  });

  it("opens the tab of the rule that drew the bond or polyhedron", () => {
    const scene = config({
      bonds: [
        { a: "H", b: "O", match: "elements", min: 0.4, max: 1.2 },
        { a: "HW1", b: "OW", match: "labels", min: 0.4, max: 1.2 },
      ],
      polyhedra: [
        { center: "SiA", ligands: ["OW"], match: "labels", min: 0, max: 2 },
        { center: "Si", ligands: ["O"], match: "elements", min: 0, max: 2 },
      ],
    });
    expect(styleTargetOf({ kind: "bond", rule: 0 }, scene)).toEqual({
      section: "bonds",
      key: "bond:0",
      tab: "elements",
    });
    expect(styleTargetOf({ kind: "bond", rule: 1 }, scene)?.tab).toBe("labels");
    expect(styleTargetOf({ kind: "polyhedron", rule: 0 }, scene)?.tab).toBe("labels");
    expect(styleTargetOf({ kind: "polyhedron", rule: 1 }, scene)).toEqual({
      section: "shapes",
      key: "polyhedron:1",
      tab: "elements",
    });
  });

  it("gives a cluster folder a size row with its config's sizes or the kind's default", () => {
    const fixture = sizeFixture();
    const ring = fixture.sizesOf(fixture.folderOf(fixture.scene, "C, N 5–6-ring"));
    const plain = fixture.sizesOf(fixture.folderOf(fixture.scene, "C 5–7-ring"));
    const molecule = fixture.sizesOf(fixture.folderOf(fixture.scene, "Mg, O 4+-molecule"));
    expect(fixture.titlesOf(fixture.scene)).toEqual([
      "Detect shapes",
      "Mg (O)",
      "C, N 5–6-ring",
      "C 5–7-ring",
      "Mg, O 4+-molecule",
    ]);
    // A ring the config leaves the sizes out of has the kind's (5 to 7), and a molecule's upper limit is null, no limit. No
    // size row has a reset dot: detection's choice is an ordinary value once it is in the config.
    expect({
      ring: { value: ring.value, min: ring.min, step: ring.step },
      plain: { value: plain.value },
      molecule: { value: molecule.value },
      defaults: [ring, plain, molecule].map((sizes) => sizes.default ?? null),
    }).toEqual({
      ring: { value: [5, 6], min: 3, step: 1 },
      plain: { value: [5, 7] },
      molecule: { value: [4, null] },
      defaults: [null, null, null],
    });
  });

  it("edits only min_size and max_size on a size commit, and the title follows", () => {
    const fixture = sizeFixture();
    const sizes = fixture.sizesOf(fixture.folderOf(fixture.scene, "C, N 5–6-ring"));
    sizes.commit([6, 6]);
    const [edited] = fixture.edits;
    const withoutSizes = (rule: Loose) => JSON.stringify({ ...rule, min_size: undefined, max_size: undefined });
    expect({
      sizes: [edited.clusters[0].min_size, edited.clusters[0].max_size],
      restSame: withoutSizes(edited.clusters[0]) === withoutSizes(fixture.scene.clusters[0]),
      othersSame: JSON.stringify(edited.clusters.slice(1)) === JSON.stringify(fixture.scene.clusters.slice(1)),
      titles: fixture.titlesOf(edited),
    }).toEqual({
      sizes: [6, 6],
      restSame: true,
      othersSame: true,
      titles: ["Detect shapes", "Mg (O)", "C, N 6-ring", "C 5–7-ring", "Mg, O 4+-molecule"],
    });
  });

  it("refuses a size commit that inverts the sizes, with the config's message", () => {
    const fixture = sizeFixture();
    const sizes = fixture.sizesOf(fixture.folderOf(fixture.scene, "C 5–7-ring"));
    sizes.commit([8, 7]);
    const inverted = fixture.refused();
    sizes.commit([5, null]); // a ring has no no-limit size
    const unlimited = fixture.refused();
    expect(inverted).toBe("clusters.1.max_size: min_size must be <= max_size.");
    expect(unlimited).toContain("a ring's max_size is a number from 3 to 12");
    expect(fixture.edits).toHaveLength(0);
  });

  it("gives a molecule an upper limit, and the title follows", () => {
    const fixture = sizeFixture();
    fixture.sizesOf(fixture.folderOf(fixture.scene, "Mg, O 4+-molecule")).commit([4, 6]);
    const limited = fixture.edits[0].clusters[2];
    expect({
      molecule: [limited.min_size, limited.max_size],
      titles: fixture.titlesOf(fixture.edits[0]),
    }).toEqual({
      molecule: [4, 6],
      titles: ["Detect shapes", "Mg (O)", "C, N 5–6-ring", "C 5–7-ring", "Mg, O 4–6-molecule"],
    });
  });
});

// The size tests' scene: a ring of C and N (its sizes 5 to 6), a ring the config leaves the sizes out of, and a
// molecule with no upper limit. Each folder's title follows its member counts.
function sizeFixture() {
  const scene = config({
    ...rocksalt(),
    clusters: [
      { kind: "ring", atoms: ["C", "N"], min: 1.3, max: 1.6, name: "C,N 5–6-ring", min_size: 5, max_size: 6 },
      { kind: "ring", atoms: ["C"], min: 1.3, max: 1.6 },
      { kind: "molecule", atoms: ["Mg", "O"], min: 1.8, max: 2.4, min_size: 4, max_size: null },
    ],
  });
  const edits: SceneConfig[] = [];
  let refusal: string | null = null;
  const apply = (edit: () => SceneConfig) => {
    try {
      edits.push(configOfEdit(edit()));
      return true;
    } catch (error) {
      refusal = (error as Error).message;
      return false;
    }
  };
  const nodesFor = (current: SceneConfig): Loose[] =>
    shapesOf(
      shapeInput(current, {
        names: ["Mg", "O", "C", "N"],
        apply,
      }),
    );
  return {
    scene,
    edits,
    refused: () => refusal,
    nodesFor,
    folderOf: (current: SceneConfig, title: string): Loose => nodesFor(current).find((node) => node.title === title),
    sizesOf: (folder: Loose): Loose => folder.children.find((control: Loose) => control.kind === "sizes"),
    titlesOf: (current: SceneConfig) => nodesFor(current).map((node) => node.title),
  };
}

describe("the bonds section", () => {
  it("titles a bond folder with its pair, and its window is a domain from zero", () => {
    const scene = config(rocksalt());
    const distances = new Map([[pk("O", "Mg"), [1.9, 2.1, 2.2]]]);
    const [, bond] = bondsRuleNodes(bondInput(scene, { distances }));
    const window = bond.children.find((control: Loose) => control.kind === "interval");
    expect(bond.title).toBe("Mg–O");
    expect(window.min).toBe(0);
    expect(window.max).toBeCloseTo(2.45, 6);
    expect(window.step).toBeCloseTo(0.01, 6);
    expect(window.value).toEqual([1.8, 2.4]);
  });

  it("keeps an element rule's window histogram when the label file renames its element", () => {
    // R3.3: C is renamed C_surface, so the flat list's distances are keyed by that label; the rule names the element.
    const scene = config({ bonds: [{ a: "C", b: "O", match: "elements", min: 0.4, max: 1.6 }] });
    const labels = [
      { label: "C_surface", element: "C", count: 1 },
      { label: "O", element: "O", count: 1 },
    ];
    const distances = withElementPairs(new Map([[pk("C_surface", "O"), [1.2]]]), labels);
    const [, bond] = bondsRuleNodes(bondInput(scene, { names: ["C_surface", "O"], distances }));
    const window = bond.children.find((control: Loose) => control.kind === "interval");
    expect(window.histogram.counts.reduce((a: number, b: number) => a + b, 0)).toBe(1);
    expect(distances.get(pk("C_surface", "O"))).toEqual([1.2]);
  });

  it("keeps the key's shape when only values change, and moves it when a rule is added", () => {
    const scene = config(rocksalt());
    const distances = new Map([
      [pk("Mg", "O"), [2.1]],
      [pk("O", "O"), [2.9]],
    ]);
    const nodesFor = (cfg: SceneConfig, draft: [string, string] | null = null) =>
      bondsRuleNodes(bondInput(cfg, { distances, draft }));
    const before = structureKey(nodesFor(scene));
    const thinner = config({ ...rocksalt(), bonds: [{ ...rocksalt().bonds[0], radius: 0.2 }] });
    const recolored = structureKey(nodesFor(thinner));
    const withDraft = structureKey(nodesFor(scene, ["Mg", "O"]));
    expect({ same: before === recolored, draft: before === withDraft }).toEqual({ same: true, draft: false });
  });

  it("puts the detect group first, and labels its actions", () => {
    const nodes = bondsRuleNodes(bondInput(config(rocksalt())));
    expect(nodes[0].title).toBe("Detect from radii");
    expect(nodes[0].children.map((control: Loose) => control.label ?? control.title)).toEqual([
      "Tolerance",
      "Metal pairs",
      "Re-detect",
    ]);
  });

  it("reads and writes the detection settings in the config's detection table", () => {
    const scene = config({ ...rocksalt(), detection: { tolerance: 0.3 } });
    const edits: SceneConfig[] = [];
    const [group] = bondsRuleNodes(bondInput(scene, { apply: waterApply(edits) }));
    const [tolerance, metals] = group.children;
    expect([tolerance.value, metals.value]).toEqual([0.3, false]);
    tolerance.commit(0.2);
    metals.commit(true);
    expect(edits.map((edited) => edited.detection)).toEqual([
      { tolerance: 0.2, metal_pairs: false },
      { tolerance: 0.3, metal_pairs: true },
    ]);
  });

  it("gives a detected rule no origin and no reset of its own: a rule is a rule", () => {
    const [, bond] = bondsRuleNodes(bondInput(config(rocksalt())));
    const radius = bond.children.find((control: Loose) => control.label === "Radius");
    expect({ origin: bond.origin ?? null, radiusDefault: radius.default ?? null }).toEqual({
      origin: null,
      radiusDefault: null,
    });
  });

  it("replaces the geometry rules on Re-detect, an edited rule included, and keeps the style rules", () => {
    const scene = config({
      bonds: [
        { a: "Mg", b: "O", min: 1, max: 3, color: [1, 0, 0, 1] },
        { a: "O", b: "O", min: 2.5, max: 3.0 },
      ],
    });
    const styled = { ...scene, bond_styles: config({ bonds: [{ a: "Mg", b: "O" }] }).bond_styles } as SceneConfig;
    const next = press(styled, detectOf(1.8, 2.4), "Re-detect");
    expect({
      bonds: next.bonds.map((rule) => [rule.a, rule.b, rule.min_distance, rule.max_distance, rule.color]),
      styles: next.bond_styles.length,
    }).toEqual({ bonds: [["Mg", "O", 1.8, 2.4, null]], styles: 1 });
  });

  it("gives equal configs for two Re-detects in a row", () => {
    const scene = config(rocksalt());
    const detected = detectOf(1.8, 2.4);
    const once = press(scene, detected, "Re-detect");
    const twice = press(once, detected, "Re-detect");
    expect(JSON.stringify(once)).toBe(JSON.stringify(twice));
  });

  it("replaces the window on a Re-detect after a tolerance change", () => {
    const wider = press(config(rocksalt()), detectOf(1.8, 2.7), "Re-detect");
    expect(wider.bonds).toHaveLength(1);
    expect(wider.bonds[0].max_distance).toBeCloseTo(2.7, 6);
  });

  it("lists a style rule beside its family, titled by its pair and style, with no window", () => {
    const scene = config({
      bonds: [
        { a: "Mg", b: "O", min: 1.8, max: 2.4 },
        { a: "Mg", b: "O", color: [1, 0, 0, 1] },
        { a: "O", b: "O", min: 2.5, max: 3 },
      ],
    });
    const edits: SceneConfig[] = [];
    const nodes = bondsRuleNodes(bondInput(scene, { apply: waterApply(edits) }));
    const folders = nodes.filter((node) => node.kind === "folder" && node.foldKey !== undefined);
    expect(folders.map((node) => [node.title, node.foldKey])).toEqual([
      ["Mg–O", "bond:0"],
      ["Mg–O · style", "bond:2"], // the style rule's index follows the geometry rules'
      ["O–O", "bond:1"],
    ]);
    const style = folders[1];
    expect(style.children.map((control: Loose) => control.label ?? control.title)).toEqual([
      "Radius",
      "Color",
      "Material",
      "Style",
      "Remove",
    ]);
    style.visible.commit(false);
    style.children.find((control: Loose) => control.label === "Radius").commit(0.2);
    style.children.find((control: Loose) => control.label === "Color").commit({ r: 0, g: 1, b: 0, a: 1 });
    style.children.find((control: Loose) => control.label === "Material").commit("glass");
    style.children.find((control: Loose) => control.label === "Style").commit("dashed");
    const [hidden, thin, green, glass, dashed] = edits.map((edited) => edited.bond_styles[0]);
    expect([hidden.visible, thin.radius, green.color, glass.material, dashed.style]).toEqual([
      false,
      0.2,
      [0, 1, 0, 1],
      "glass",
      "dashed",
    ]);
    expect(edits.every((edited) => edited.bonds.length === 2)).toBe(true);
    style.children.find((control: Loose) => control.title === "Remove").commit();
    expect(edits[5].bond_styles).toEqual([]);
  });

  it("adds a style rule from the draft beside Add bond, and opens its folder", () => {
    const edits: SceneConfig[] = [];
    const scene = config(rocksalt());
    const nodes = bondsRuleNodes(bondInput(scene, { apply: waterApply(edits), draft: ["Mg", "O"] }));
    const draft = nodes[nodes.length - 1];
    expect(draft.children.map((control: Loose) => control.title ?? control.label)).toEqual([
      "First atom",
      "Second atom",
      "Add bond",
      "Add style rule",
    ]);
    draft.children.find((control: Loose) => control.title === "Add style rule").commit();
    expect({
      bonds: edits[0].bonds.length,
      styles: edits[0].bond_styles.map((rule) => [rule.a, rule.b, rule.min_distance]),
    }).toEqual({ bonds: 1, styles: [["Mg", "O", null]] });
  });

  it("gives a geometry rule an Except row, which writes the rule's except and refuses an unknown name", () => {
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const [, bond] = bondsRuleNodes(bondInput(scene, { apply: waterApply(edits), names: ["Mg", "O"] }));
    const except = bond.children.find((control: Loose) => control.label === "Except");
    expect(except.value).toBe("");
    except.commit("Mg");
    expect(edits[0].bonds[0].except).toEqual(["Mg"]);
    expect(() => except.commit("Zz")).toThrow('"Zz" is not an atom of this structure.');
    except.commit("");
    expect(edits[1].bonds[0].except ?? null).toBeNull();
  });

  it("splits a bond rule's dot in its two atoms' colors while it follows them", () => {
    const table = {
      Mg: { color: [0.2, 0.7, 0.3, 1], radius: 0.4 },
      O: { color: [0.9, 0.1, 0.1, 1], radius: 0.6 },
    };
    const dotOf = (patch: Loose, rule: Loose = {}) => {
      const scene = config({ bonds: [{ a: "Mg", b: "O", min: 1, max: 3, ...rule }], scheme: patch });
      const coloring = new Coloring(
        scene,
        table as never,
        new Map([
          ["Mg", "Mg"],
          ["O", "O"],
        ]),
      );
      const [, folder] = bondsRuleNodes(bondInput(scene, { coloring }));
      const { rgba, second } = folder.swatch;
      const flat = (c: Loose) => (c === undefined ? null : [c.r, c.g, c.b, c.a]);
      return { first: flat(rgba), second: flat(second) };
    };
    expect(dotOf({ atoms: "vesta", bonds: "atoms" })).toEqual({
      first: [0.2, 0.7, 0.3, 1],
      second: [0.9, 0.1, 0.1, 1],
    });
    const gray = dotOf({ atoms: "vesta", bonds: "gray" });
    expect(gray.second).toBeNull();
    expect(gray.first?.slice(0, 3)).toEqual([0.85, 0.85, 0.85]);
    expect(dotOf({ atoms: "vesta", bonds: "atoms" }, { color: [1, 0, 1, 1] })).toEqual({
      first: [1, 0, 1, 1],
      second: null,
    });
  });

  it("gives two rules of one pair distinct titles and keys, the newer one second", () => {
    const scene = config({
      bonds: [
        { a: "H", b: "O", min: 0.4, max: 1.12 },
        { a: "C", b: "C", min: 0.4, max: 1.8 },
        { a: "H", b: "O", min: 1.5, max: 2.2 },
      ],
    });
    const nodes = bondsRuleNodes(bondInput(scene, { names: ["H", "O", "C"] }));
    const folders = nodes.filter((node) => node.kind === "folder" && node.foldKey !== undefined);
    // The pair C–C has one rule: its bare name. The two H–O rules: the windows, the older (config index 0) first.
    expect(folders.map((node) => [node.title, node.foldKey])).toEqual([
      ["C–C", "bond:1"],
      ["H–O 0.4–1.12 Å", "bond:0"],
      ["H–O 1.5–2.2 Å", "bond:2"],
    ]);
  });

  it("has the element and label tabs, and a label rule beside an element rule marks nothing", () => {
    const scene = config({
      bonds: [
        { a: "H", b: "O", match: "elements", min: 0.4, max: 1.2 },
        { a: "HW1", b: "OW", min: 0.4, max: 0.9 },
      ],
    });
    const labels = [
      { label: "OW", element: "O", count: 1 },
      { label: "HW1", element: "H", count: 1 },
      { label: "HW2", element: "H", count: 1 },
    ];
    const tabs = ruleTabsOf(labels, new Map(), "elements", () => {});
    const nodes = bondsNodes(bondInput(scene, { names: ["OW", "HW1", "HW2"], tabs: tabs as Loose }));
    const pageTitles = (page: Loose) =>
      page.children.filter((node: Loose) => node.kind === "folder").map((node: Loose) => node.title);
    const windowOf = (page: Loose, title: string) =>
      page.children
        .find((node: Loose) => node.title === title)
        .children.find((node: Loose) => node.kind === "interval");
    const [tabsNode] = nodes;
    const [elements, labelsPage] = tabsNode.pages;
    expect({
      top: nodes.map((node) => node.kind),
      titles: tabsNode.pages.map((page: Loose) => page.title),
      elements: pageTitles(elements),
      labels: pageTitles(labelsPage),
      elementWindowMixed: windowOf(elements, "H–O").mixed ?? null,
      labelWindowMixed: windowOf(labelsPage, "HW1–OW").mixed ?? null,
      flat: ruleTabsOf(
        [
          { label: "Mg", element: "Mg", count: 1 },
          { label: "O", element: "O", count: 1 },
        ],
        new Map(),
        "labels",
        () => {},
      ),
    }).toEqual({
      top: ["tabs"],
      titles: ["Elements", "Labels"],
      elements: ["Detect from radii", "H–O"],
      labels: ["Detect from radii", "HW1–OW"],
      elementWindowMixed: null, // the two rules are additive: a label rule is no exception to the element rule
      labelWindowMixed: null,
      flat: null,
    });
  });

  it("lands a bond draft after the last bond rule, and expands it", () => {
    const scene = config(rocksalt());
    const twoRules = { ...scene, bonds: [...scene.bonds, { ...scene.bonds[0], a: "O", b: "O" }] } as SceneConfig;
    const nodes = bondsRuleNodes(bondInput(twoRules, { names: ["Mg", "O"], draft: ["O", "Mg"] }));
    const last = nodes[nodes.length - 1];
    expect({ titles: nodes.map((node) => node.title), draft: last.draft, expanded: last.expanded }).toEqual({
      titles: ["Detect from radii", "Mg–O", "O–O", "New bond"],
      draft: true,
      expanded: true,
    });
  });

  it("gives a bond rule's reset only on its color", () => {
    const scene = config(rocksalt());
    const [, bond] = bondsRuleNodes(bondInput(scene));
    expect(bond.children.filter((c: Loose) => c.default !== undefined).map((c: Loose) => [c.label, c.default])).toEqual(
      [
        // A bond's color row always has a reset target: the color it follows (its material's gray while it follows the
        // scheme). A rule's own color is removed by it.
        ["Color", { r: 0.85, g: 0.85, b: 0.85, a: 1 }],
      ],
    );
  });
});

describe("the defaults, motion and cell sections", () => {
  it("gives each label its element's defaults, and a reset gives the field back to the element", () => {
    // The scheme's style is an atom's default, the detected values a detected bond's, and the user's own rule (no detected
    // entry) has none. A reset commits the default through the node's own commit.
    const scene = config(rocksalt());
    const user = structuredClone(scene.bonds[0]) as Loose;
    user.a = "O";
    user.b = "O";
    scene.bonds.push(user);
    const withStyle = config({
      ...rocksalt(),
      element_styles: { O: { color: [0.9, 0.1, 0.1, 1], radius: 0.7 } },
    });
    scene.element_styles = withStyle.element_styles;
    const edits: SceneConfig[] = [];
    const apply = waterApply(edits);
    const colors = colorsOf(scene);
    const atoms = atomsNodesOf(scene, ["Mg", "O"], apply, colors);
    const [, oColor, oRadius] = atoms[3].children;
    const [, mgColor, mgRadius] = atoms[2].children;
    oRadius.commit(oRadius.default);
    expect({
      atomDefaults: { O: [oColor.default, oRadius.default], Mg: [mgColor.default, mgRadius.default] },
      changed: [isChangedFromDefault(oRadius), isChangedFromDefault(mgRadius)],
      resetRadius: edits[0].elements?.O?.radius ?? null,
    }).toEqual({
      // A label's reset dot returns to what its element gives it: O's element style, the "default" entry for Mg.
      atomDefaults: {
        O: [{ r: 0.9, g: 0.1, b: 0.1, a: 1 }, 0.7],
        Mg: [{ r: 0.8, g: 0.8, b: 0.8, a: 1 }, 0.3],
      },
      changed: [true, true], // each label's own radius differs from its element's
      resetRadius: null, // a reset gives the field back to the element
    });
  });

  it("writes hysteresis as a fraction and the debounce in frames", () => {
    // The Motion section (motion-nodes.ts): Hysteresis is shown in percent and written as a fraction; Ignore blips is
    // written in frames. Each shows its schema default for its reset dot.
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const [, , , folder] = motionsOf(scene, false, waterApply(edits));
    const nodes = folder.children;
    nodes[0].commit(7);
    nodes[1].commit(0);
    expect({
      folder: [folder.title, folder.expanded],
      labels: nodes.map((node: Loose) => node.label),
      units: nodes.map((node: Loose) => node.unit ?? null),
      values: nodes.map((node: Loose) => node.value),
      defaults: nodes.map((node: Loose) => node.default),
      hysteresis: edits[0].motion,
      debounce: edits[1].motion,
    }).toEqual({
      folder: ["Bonds over time", true],
      labels: ["Hysteresis (%)", "Ignore blips"],
      units: [null, "frames"],
      values: [5, 3],
      defaults: [5, 3],
      hysteresis: { hysteresis: 0.07, debounce: 3, window: 64, keep_centered: null },
      debounce: { hysteresis: 0.05, debounce: 0, window: 64, keep_centered: null },
    });
  });

  it("leads the motion section with the loop row, which sets the end mode and not the config", () => {
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const nodes = motionsOf(scene, false, waterApply(edits));
    const loop = nodes[0];
    const before = { label: loop.label, kind: loop.kind, value: loop.value };
    loop.commit(false);
    const after = motionsOf(scene, false, () => {})[0].value;
    expect({ before, mode: playback.endMode.value, edits: edits.length, after }).toEqual({
      before: { label: "Loop", kind: "checkbox", value: true },
      mode: "once",
      edits: 0,
      after: false,
    });
  });

  it("follows loop and smooth motion with keep centered, and writes the motion key", () => {
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const row = motionsOf(scene, true, waterApply(edits))[2];
    row.commit(false);
    expect({ label: row.label, kind: row.kind, value: row.value, written: edits[0].motion?.keep_centered }).toEqual({
      label: "Keep centered",
      kind: "checkbox",
      value: true,
      written: false,
    });
  });

  it("writes all three periodic flags on the first untick of an inherited cell", () => {
    // A config that leaves cells.periodic out inherits its file's flags (here all three, the panel's resolved flags). The
    // first Periodic edit writes all three, so the file's pbc no longer decides the config's cell.
    const scene = config({});
    const edits: SceneConfig[] = [];
    cellsOf(scene, [true, true, true], false, false, waterApply(edits))[0].items[1].commit(false);
    expect({ edits: edits.length, periodic: edits[0].cell?.periodic }).toEqual({
      edits: 1,
      periodic: [true, false, true],
    });
  });

  it("shows the cell rows: periodic, then the box, and each axis commits on its own", () => {
    // The Cell section (cell-nodes.ts): Periodic is a row of three checks, then the display box's two corners, Keep molecules
    // whole and Reset box, all at the section's top level. Each tick keeps its own commit, and Reset box only edits a boxed
    // cell.
    const scene = config(rocksalt());
    const edits: SceneConfig[] = [];
    const nodes = cellsOf(scene, scene.cell.periodic!, false, false, waterApply(edits));
    const box = nodes[1].children;
    box[0].commit([0, 0, 0]);
    nodes[0].items[1].commit(false);
    nodes[2].commit(true);
    box[2].commit();
    const open = cellsOf(scene, [true, true, false], false, false, () => {});
    const madeUp = cellsOf(scene, [false, false, false], true, false, () => {});
    expect({
      kinds: nodes.map((node) => node.kind),
      boxRows: box.map((node: Loose) => node.label ?? node.title),
      titles: nodes.map((node) => node.title ?? node.label),
      items: nodes[0].items.map((item: Loose) => [item.label, item.value]),
      periodic: edits[1].cell?.periodic,
      whole: edits[2].cell?.whole_molecules,
      // The From corner, the b tick and Keep molecules whole; the reset of an unboxed cell is no edit.
      edits: edits.length,
      closedTitles: box[0].titles,
      openTitles: open[1].children[0].titles,
      madeUpKinds: madeUp.map((node) => node.kind),
      madeUpText: madeUp[1].text,
    }).toEqual({
      kinds: ["checks", "folder", "checkbox"],
      boxRows: ["From", "To", "Reset box"],
      titles: ["Periodic", "Display box", "Whole molecules"],
      items: [
        ["a", true],
        ["b", true],
        ["c", true],
      ],
      periodic: [true, false, true],
      whole: true,
      edits: 3,
      closedTitles: [null, null, null], // a periodic axis has no tooltip
      openTitles: [null, null, "c is not periodic: the display box cuts"],
      madeUpKinds: ["checks", "note", "folder", "checkbox"],
      madeUpText: "No cell in the file: the box is made up around the atoms.",
    });
  });
});

describe("the color hex and the selection folder", () => {
  it("gives a color hex eight digits when its row takes alpha", () => {
    const solid = { r: 0.5, g: 0.5, b: 1, a: 1 };
    const half = { r: 0.5, g: 0.5, b: 1, a: 0.5 };
    expect({
      solidWithAlpha: toHex(solid, true),
      solidNoAlpha: toHex(solid, false),
      translucentWithAlpha: toHex(half, true),
      translucentNoAlpha: toHex(half, false),
      sixDigitKeepsAlpha: fromHex("#8080ff", half),
      eightDigitSameAlpha: fromHex("#8080ff80", half),
      eightDigitNewAlpha: fromHex("#8080ff40", half)?.a,
      notHex: fromHex("red", half),
    }).toEqual({
      solidWithAlpha: "#8080ffff",
      solidNoAlpha: "#8080ff",
      translucentWithAlpha: "#8080ff80",
      translucentNoAlpha: "#8080ff",
      sixDigitKeepsAlpha: { r: 128 / 255, g: 128 / 255, b: 1, a: 0.5 },
      eightDigitSameAlpha: { r: 128 / 255, g: 128 / 255, b: 1, a: 0.5 },
      eightDigitNewAlpha: 64 / 255,
      notHex: null,
    });
  });

  it("retitles the selection folder on a new pick of the same shape, which a value refresh would not", () => {
    // The structure key keeps a folder's title: an Si atom picked after an O atom has the same rows, and only a rebuild shows
    // the new heading, where a value-only refresh would keep "O atom".
    const actions = { center() {}, along() {}, copy() {} };
    const atom = (label: string) =>
      ({
        kind: "atom",
        label,
        ref: "1",
        fractional: "0, 0, 0",
        cartesian: "1, 2, 3",
        host: null,
        neighbors: null,
      }) as Loose;
    const oxygen = selectionNodes(atom("O"), actions as never) as Loose[];
    const silicon = selectionNodes(atom("Si"), actions as never) as Loose[];
    expect({
      titles: [oxygen[0].title, silicon[0].title],
      sameShape: structureKey(oxygen) === structureKey(silicon),
    }).toEqual({ titles: ["O atom", "Si atom"], sameShape: false });
  });
});

describe("the color model", () => {
  it("keeps a color's reset target in the atoms, and writes a reset of all colors as one edit", () => {
    // Reset colors to scheme is one edit that removes every color, the labels', the element styles', the shapes' colors;
    // the bonds' colors are left alone.
    const scene = config({
      ...rocksalt(),
      element_styles: { Mg: { color: [1, 0, 0, 1], radius: 0.7 } },
      polyhedra: [{ ...rocksalt().polyhedra[0], color: [0, 1, 0, 1] }],
    });
    const edits: SceneConfig[] = [];
    const nodes = atomsNodesOf(scene, ["Mg", "O"], waterApply(edits), colorsOf(scene));
    nodes[1].commit();
    const [after] = edits;
    expect({
      edits: edits.length,
      labelColors: Object.values(after.elements ?? {}).every((entry) => (entry as Loose).color == null),
      styles: after.element_styles,
      shapes: after.polyhedra?.map((rule) => rule.color ?? null),
      bonds: after.bonds?.map((rule) => rule.color ?? null),
      before: { bonds: scene.bonds.map((rule) => rule.color ?? null) },
    }).toEqual({
      edits: 1,
      labelColors: true,
      styles: {
        Mg: { visible: null, representation: null, material: null, radius: 0.7, color: null },
      },
      shapes: [null],
      bonds: [null],
      before: { bonds: [null] },
    });
  });

  it("gives a write through the adapter no change, and a same value no edit", () => {
    // tweakpane-commit.ts: the adapter's own writes (and its refresh) run inside WriteGate.run, so the changes Tweakpane
    // reports from them are not commits; the gate opens again after a write that throws. sameValue compares committed values
    // by their entries, so a commit that sets a node's own value is skipped.
    const gate = new WriteGate();
    const seen: boolean[] = [];
    gate.run(() => {
      seen.push(gate.accepts());
    });
    seen.push(gate.accepts());
    try {
      gate.run(() => {
        throw new Error("a failed write");
      });
    } catch {
      // The gate stays open after a failed write, and the test checks that below.
    }
    seen.push(gate.accepts());
    expect({
      during: seen[0],
      after: seen[1],
      afterThrow: seen[2],
      sameRgba: sameValue({ r: 1, g: 0, b: 0.5, a: 1 }, { r: 1, g: 0, b: 0.5, a: 1 }),
      differentRgba: sameValue({ r: 1, g: 0, b: 0.5, a: 1 }, { r: 1, g: 0, b: 0.5, a: 0.5 }),
      sameWindow: sameValue([0.5, 2], [0.5, 2]),
      differentWindow: sameValue([0.5, 2], [0.5, 2.5]),
      arrayAndObject: sameValue([], {}),
      primitives: [sameValue(3, 3), sameValue(3, "3"), sameValue(false, 0)],
    }).toEqual({
      during: false,
      after: true,
      afterThrow: true,
      sameRgba: true,
      differentRgba: false,
      sameWindow: true,
      differentWindow: false,
      arrayAndObject: false,
      primitives: [true, false, false],
    });
  });
});

// The re-detect and clear buttons call the same commit functions the page does; each press here builds the section again from
// the config the last press made, as the page does.
function press(current: SceneConfig, detected: SceneConfig["bonds"], title: string): SceneConfig {
  let next: SceneConfig = current;
  const nodes = bondsRuleNodes(
    bondInput(current, {
      apply: (edit: () => SceneConfig | Edited<SceneConfig>) => {
        const made = edit();
        next = "changes" in made ? made.config : made;
      },
      detect: () => detected as Loose,
    }),
  );
  nodes[0].children.find((control: Loose) => control.title === title).commit();
  return next;
}

function detectOf(min: number, max: number): SceneConfig["bonds"] {
  return config({ bonds: [{ a: "Mg", b: "O", min, max }] }).bonds;
}
