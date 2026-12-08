// Labels and their elements, checked in-process (docs/ui.md "Labels and their elements"). The browser labels spec read these
// off the page: the Atoms folders of a small PDB and their summaries, the filter that cuts a long list (its numbers in the
// file's order), the element a label takes from labels.elements, the card of the labels with no element, and the unknown
// draw when the card is opened with no pick. The reader is the real one (fastatoms), on PDB text.
import { beforeAll, describe, expect, it } from "vitest";
import { atomsNodes } from "@/app/react/style-panel/atoms-nodes";
import { type AtomColors, type LabelEntry } from "@/app/react/style-panel/elements-nodes";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { setElementStyleRadius } from "@/build/config/config-edit-element-styles";
import { setElementColor } from "@/build/config/config-edit-elements";
import { setLabelElement } from "@/build/config/config-edit-labels";
import { styleOf } from "@/build/rules/style-resolve";
import { elementTableOf } from "@/build/schemes/color-schemes";
import { DUMMY_ELEMENT } from "@/core/model/elements";
import { initStructureReader } from "@/read/structure/fastatoms";
import { labelsWithoutElement, withLabelElements } from "@/read/structure/label-elements";
import { nodeChemfiles, readChemFromBase64 } from "../support/chem-read";

// A PDB is read by chemfiles (the page's PDB reader), so the card's labels come from the same reader.
const CHEM_URL = new URL("../../vendor/chemfiles/node/chemfiles.node.mjs", import.meta.url).href;
async function structureOf(text: string, fileName: string) {
  return (await readChemFromBase64(CHEM_URL, Buffer.from(text, "utf8").toString("base64"), { fileName })).structure;
}

import { type Color } from "@/core/model/ids";

const RED: Color = [1, 0, 0, 1];

const HEAD = "CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1\n";
function atomLine(serial: number, name: string, residue: string, x: number): string {
  return `ATOM  ${String(serial).padStart(5)} ${name.padEnd(4)} ${residue.padStart(3)}     1    ${x.toFixed(3).padStart(8)}  10.000  10.000  1.00  0.00\n`;
}
// A label, QX, whose name and element column name no element.
const UNKNOWN = HEAD + atomLine(1, "CA", "ALA", 10) + atomLine(2, "QX", "LIG", 12) + atomLine(3, "QX", "LIG", 14);

// The labels of the small PDB and their elements (the browser's small.pdb: water and a calcium-named atom).
const SMALL: LabelEntry[] = [
  { label: "OW", element: "O", count: 1 },
  { label: "HW1", element: "H", count: 1 },
  { label: "HW2", element: "H", count: 1 },
  { label: "CA", element: "C", count: 1 },
];

beforeAll(async () => {
  await initStructureReader();
  await nodeChemfiles(CHEM_URL);
});

// The colors an Atoms section reads: the table of a scheme, and each label's element and count.
function colorsOf(entries: LabelEntry[], scheme = "jmol"): AtomColors {
  const elementOf = new Map(entries.map((entry) => [entry.label, entry.element]));
  const countOf = new Map(entries.map((entry) => [entry.label, entry.count]));
  return {
    scheme,
    table: elementTableOf(scheme),
    change: () => parseSceneConfig({}),
    elementOf: (label: string) => elementOf.get(label) ?? DUMMY_ELEMENT,
    countOf: (label: string) => countOf.get(label) ?? 0,
  } as unknown as AtomColors;
}

// The Atoms section's nodes for these labels with no filter and the Elements tab chosen, and the Labels page's nodes.
function labelsPageOf(config: SceneConfig, entries: LabelEntry[], filter = "") {
  const nodes = atomsNodes({
    config,
    labels: entries,
    apply: () => true,
    colors: colorsOf(entries),
    filter,
    onFilter: () => {},
    tab: "labels",
    onTab: () => {},
  } as Parameters<typeof atomsNodes>[0]);
  // The labels list is the Labels page of the tabs node when the element has two labels; with one label per element the
  // list is the section's own nodes after the scheme row and the reset button.
  const tabs = nodes.find((node) => node.kind === "tabs");
  return tabs === undefined ? nodes : tabs.pages[1].children;
}

// The folder nodes of a page, by title.
type Folder = { kind: string; title: string; summary: string; hidden: boolean };
const foldersOf = (page: { kind: string }[]) => page.filter((node) => node.kind === "folder") as unknown as Folder[];

describe("labels and their elements", () => {
  it("a small PDB has one folder per label, with its element and count, and no filter box", () => {
    const page = labelsPageOf(parseSceneConfig({}), SMALL);
    const folders = foldersOf(page);
    expect(folders.map((folder) => folder.title)).toEqual(["OW", "HW1", "HW2", "CA"]);
    expect(folders.map((folder) => folder.summary)).toEqual(["O · 1", "H · 1", "H · 1", "C · 1"]);
    // A list of four labels has no filter row (the filter shows from 20 labels).
    expect(page.some((node) => node.kind === "text")).toBe(false);
  });

  it("a file of many labels has a filter that hides the folders it does not match, and numbers stay in the file's order", () => {
    const entries: LabelEntry[] = Array.from({ length: 25 }, (_, i) => ({
      label: `C${i + 1}`,
      element: "C",
      count: 1,
    }));
    const unfiltered = foldersOf(labelsPageOf(parseSceneConfig({}), entries));
    // Within an element the numbers keep the file's order: C1, C2, ... C25, not C1, C10, C11.
    expect(unfiltered.map((folder) => folder.title)).toEqual(entries.map((entry) => entry.label));

    const filtered = labelsPageOf(parseSceneConfig({}), entries, "C2");
    expect(filtered.some((node) => node.kind === "text")).toBe(true);
    const shown = foldersOf(filtered)
      .filter((folder) => !folder.hidden)
      .map((folder) => folder.title);
    expect(shown.sort()).toEqual(["C2", "C20", "C21", "C22", "C23", "C24", "C25"]);
  });

  it("a label takes its element's style, and a label color and an element radius each write their own table", () => {
    const base = parseSceneConfig({});
    const table = elementTableOf("jmol");

    // H's radius is written to element_styles, not to the labels, and reaches HW1 and HW2 but not OW.
    const radiusOwn = setElementStyleRadius(base, "H", 0.9);
    expect(radiusOwn.element_styles.H.radius).toBe(0.9);
    expect(radiusOwn.elements).toEqual(base.elements);
    expect(styleOf(radiusOwn, "HW1", "H", table).radius).toBe(0.9);
    expect(styleOf(radiusOwn, "HW2", "H", table).radius).toBe(0.9);
    expect(styleOf(radiusOwn, "OW", "O", table).radius).toBe(styleOf(base, "OW", "O", table).radius);

    // HW1's own color recolors HW1 alone and keeps its radius from H; HW2 keeps the element's color.
    const colored = setElementColor(radiusOwn, "HW1", RED);
    expect(colored.elements.HW1.color).toEqual(RED);
    expect(styleOf(colored, "HW1", "H", table).color).toEqual(RED);
    expect(styleOf(colored, "HW1", "H", table).radius).toBe(0.9);
    expect(styleOf(colored, "HW2", "H", table).color).toEqual(styleOf(radiusOwn, "HW2", "H", table).color);
  });

  it("changing the element of a label writes labels.elements and recolors the label", () => {
    const base = parseSceneConfig({});
    const table = elementTableOf("jmol");
    const picked = setLabelElement(base, "CA", "Zn");
    expect(picked.labels.elements).toEqual({ CA: "Zn" });
    // The label takes the picked element's color; the element of the atom is the one written.
    expect(styleOf(picked, "CA", "Zn", table).color).toEqual(table.Zn.color);
    expect(styleOf(picked, "CA", "Zn", table).color).not.toEqual(styleOf(base, "CA", "C", table).color);
  });

  it("the card lists only the labels with no element, and a pick takes them out of it", async () => {
    const structure = await structureOf(UNKNOWN, "unknown.pdb");
    expect(labelsWithoutElement(structure)).toEqual([{ label: "QX", count: 2 }]);
    const picked = withLabelElements(structure, { QX: "Zn" });
    expect(labelsWithoutElement(picked)).toEqual([]);
    expect([...new Set(picked.atoms.map((atom) => atom.element))].sort()).toContain("Zn");
  });

  it("opened with no pick, a label with no element is drawn as the unknown element", async () => {
    const structure = await structureOf(UNKNOWN, "unknown2.pdb");
    // No pick: nothing is written to labels.elements, so the structure keeps its dummy element.
    const drawn = withLabelElements(structure, {});
    expect(drawn.atoms.filter((atom) => atom.styleKey === "QX").every((atom) => atom.element === DUMMY_ELEMENT)).toBe(
      true,
    );
    expect([...new Set(drawn.atoms.map((atom) => atom.element))].sort()).toContain("X");
    expect(labelsWithoutElement(drawn)).toEqual([{ label: "QX", count: 2 }]);
  });
});
