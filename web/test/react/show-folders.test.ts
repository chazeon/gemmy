// The View section's two folders, checked in-process (docs/ui.md "Style panel"): Visible boxes (Unit cell, Display box) and
// Visible objects (Atoms, Bonds, Shapes). The folders start shut, each lists its ticks in order, and each header's summary is
// the ticks that are on, or None. The browser show spec read these off the page; the tick-to-summary rule is the one in
// view-summaries.ts. The view section's nodes are plain data over the view's values.
import { describe, expect, it } from "vitest";
import { VISIBLE_BOXES_TITLE, VISIBLE_OBJECTS_TITLE, viewNodes } from "@/app/react/style-panel/view-nodes";
import { boxesSummary, objectsSummary, type ViewValues } from "@/app/react/style-panel/view-summaries";

type Node = {
  kind: string;
  title?: string;
  label?: string;
  summary?: string;
  expanded?: boolean;
  value?: unknown;
  children?: Node[];
};

const ALL_ON: ViewValues = {
  atoms: true,
  bonds: true,
  shapes: true,
  outlines: true,
  unitCell: true,
  displayBox: false,
  axes: true,
  scale: 1,
};

// The folder of this title among the View section's nodes.
function folderOf(nodes: Node[], title: string): Node {
  const folder = nodes.find((node) => node.kind === "folder" && node.title === title);
  if (folder === undefined) throw new Error(`no folder ${title}`);
  return folder;
}

describe("the View folders", () => {
  it("start shut, with their summaries and rows in order, after the Axes row", () => {
    const nodes = viewNodes(ALL_ON) as Node[];
    // Outlines, then Axes, then the two folders: the boxes folder comes before the objects folder.
    expect(nodes.map((node) => node.kind)).toEqual(["number", "checkbox", "folder", "folder"]);
    expect(nodes.slice(2).map((node) => node.title)).toEqual([VISIBLE_BOXES_TITLE, VISIBLE_OBJECTS_TITLE]);

    const objects = folderOf(nodes, VISIBLE_OBJECTS_TITLE);
    expect(objects.expanded).toBe(false);
    expect(objects.summary).toBe("Atoms · Bonds · Shapes");
    expect((objects.children ?? []).map((row) => row.label)).toEqual(["Atoms", "Bonds", "Shapes"]);
    expect((objects.children ?? []).map((row) => row.value)).toEqual([true, true, true]);

    const boxes = folderOf(nodes, VISIBLE_BOXES_TITLE);
    expect(boxes.expanded).toBe(false);
    // Display box is off by default (view state), so the summary names the unit cell alone.
    expect(boxes.summary).toBe("Unit cell");
    expect((boxes.children ?? []).map((row) => row.label)).toEqual(["Unit cell", "Display box"]);
    expect((boxes.children ?? []).map((row) => row.value)).toEqual([true, false]);
  });

  it("the Visible objects summary reads None with all three off, and the folder stays shut", () => {
    const nodes = viewNodes({ ...ALL_ON, atoms: false, bonds: false, shapes: false }) as Node[];
    const objects = folderOf(nodes, VISIBLE_OBJECTS_TITLE);
    expect(objects.summary).toBe("None");
    expect(objects.expanded).toBe(false);
  });

  it("the Visible boxes summary reads the ticks, and None with both off", () => {
    expect(boxesSummary({ unitCell: true, displayBox: true })).toBe("Unit cell · Display box");
    expect(boxesSummary({ unitCell: false, displayBox: true })).toBe("Display box");
    expect(boxesSummary({ unitCell: false, displayBox: false })).toBe("None");
    const nodes = viewNodes({ ...ALL_ON, unitCell: false, displayBox: false }) as Node[];
    expect(folderOf(nodes, VISIBLE_BOXES_TITLE).summary).toBe("None");
  });

  it("the Visible objects summary follows its ticks when a tick changes", () => {
    expect(objectsSummary({ atoms: true, bonds: false, shapes: true })).toBe("Atoms · Shapes");
    const nodes = viewNodes({ ...ALL_ON, bonds: false }) as Node[];
    expect(folderOf(nodes, VISIBLE_OBJECTS_TITLE).summary).toBe("Atoms · Shapes");
  });
});
