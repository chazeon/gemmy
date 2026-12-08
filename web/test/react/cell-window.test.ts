// The Cell section's window and unit cell, as the browser suite checked them through the page (cell.spec.ts): the rows of the
// Cell section, the made-up box's note, the display box's length along a, Reset box, the unit cell's start state, and the
// unit cell the user sets, kept per file (src/app/shell/cell-box.ts). Time is not involved; the module state is reset per test.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cellNodes } from "@/app/react/style-panel/cell-nodes";
import { type PaneNode } from "@/app/react/style-panel/pane-model";
import { type Apply } from "@/app/react/style-panel/style-panel-model";
import { parseSceneConfig, type SceneConfig } from "@/build/config/config";
import { setBox } from "@/build/config/config-edit-cell";
import { cellBox, type LatticeRows } from "@/build/rules/lattice";

const ROCKSALT = fileURLToPath(new URL("../../../tests/fixtures/rocksalt/config.json", import.meta.url));
// A cubic cell of 4 A on each side: the window's lengths are read against it.
const CELL: LatticeRows = [
  [4, 0, 0],
  [0, 4, 0],
  [0, 0, 4],
];
const ALL = [true, true, true] as [boolean, boolean, boolean];
const MADE_UP_NOTE = "No cell in the file: the box is made up around the atoms.";

function rocksalt(): SceneConfig {
  return parseSceneConfig(JSON.parse(readFileSync(ROCKSALT, "utf-8")));
}

// An apply that runs the edit and keeps the config it made (the panel's apply writes it to the config).
function capture(made: SceneConfig[]): Apply {
  return (edit) => {
    const edited = edit();
    made.push("changes" in edited ? edited.config : edited);
    return true;
  };
}

// The window's first two periods along a, the fixture's box: a = [0, 2].
const windowAlongA = (): SceneConfig => setBox(rocksalt(), "a", [0, 2]);

// The name a node shows: a folder's title, or a row's label.
const nameOf = (node: PaneNode): string | undefined => {
  if ("title" in node) return node.title;
  return "label" in node ? node.label : undefined;
};

describe("the Cell section's rows (cell-nodes.ts)", () => {
  it("lists Periodic, the Display box with From, To and Reset box, then Whole molecules", () => {
    const nodes = cellNodes(rocksalt(), ALL, false, true, () => true);
    expect({
      titles: nodes.map(nameOf),
      boxRows: (nodes[1] as Extract<PaneNode, { kind: "folder" }>).children.map(nameOf),
    }).toEqual({
      titles: ["Periodic", "Display box", "Whole molecules"],
      boxRows: ["From", "To", "Reset box"],
    });
  });

  it("puts the made-up box's note after Periodic, with its text", () => {
    const nodes = cellNodes(rocksalt(), [false, false, false], true, false, () => true);
    expect(nodes.map((node) => node.kind)).toEqual(["checks", "note", "folder", "checkbox"]);
    expect(nodes[1]).toEqual({ kind: "note", text: MADE_UP_NOTE });
  });
});

describe("the display box and Reset box", () => {
  it("is twice the unit cell along a when the window is a = [0, 2]", () => {
    const unit = cellBox(CELL, {});
    const window = cellBox(CELL, windowAlongA().cell.box);
    expect(window.vectors[0][0]).toBeCloseTo(2 * unit.vectors[0][0], 9);
    expect(window.vectors[0][0]).toBeCloseTo(8, 9);
  });

  it("is the unit cell again after Reset box, which writes no box", () => {
    const made: SceneConfig[] = [];
    const nodes = cellNodes(windowAlongA(), ALL, false, true, capture(made));
    const reset = (nodes[1] as Extract<PaneNode, { kind: "folder" }>).children[2];
    if (reset.kind !== "button") throw new Error("Reset box is not a button");
    reset.commit();
    const after = made[0].cell.box;
    expect(after.a).toBeUndefined();
    expect(cellBox(CELL, after)).toEqual(cellBox(CELL, {}));
  });
});

describe("the unit cell's start and the per-file state (cell-box.ts)", () => {
  // The module keeps its flag between loads, so each test starts it fresh.
  let showUnitCell: { value: boolean };
  let startCellBox: (periodic: readonly boolean[], firstShown: boolean) => void;

  beforeEach(async () => {
    vi.resetModules();
    ({ showUnitCell } = await import("@/view/state"));
    ({ startCellBox } = await import("@/app/shell/cell-box"));
    showUnitCell.value = true;
  });

  it("is on and the display box off at the start (state.ts)", async () => {
    const state = await import("@/view/state");
    expect({ unitCell: state.showUnitCell.value, displayBox: state.showDisplayBox.value }).toEqual({
      unitCell: true,
      displayBox: false,
    });
  });

  it("starts a made-up box with its unit cell hidden", () => {
    startCellBox([false, false, false], true);
    expect(showUnitCell.value).toBe(false);
  });

  it("keeps a unit cell the user hid hidden for the next crystal", () => {
    startCellBox([false, false, false], true); // the made-up box: hidden by the page
    showUnitCell.value = true; // the user turns it on to look
    showUnitCell.value = false; // and hides it again
    startCellBox([true, true, true], true); // the next crystal, periodic
    expect(showUnitCell.value).toBe(false);
  });

  it("keeps a unit cell the user turned on when a no-cell tab is revisited", () => {
    startCellBox([false, false, false], true);
    showUnitCell.value = true;
    showUnitCell.value = false;
    startCellBox([true, true, true], true); // the water: periodic, nothing to do
    showUnitCell.value = true; // the user turns the unit cell on there
    startCellBox([false, false, false], false); // the no-cell tab is shown again, not opened
    expect(showUnitCell.value).toBe(true);
  });

  it("shows the unit cell again for a periodic structure the page had hidden it for", () => {
    startCellBox([false, false, false], true);
    expect(showUnitCell.value).toBe(false);
    startCellBox([true, true, true], true);
    expect(showUnitCell.value).toBe(true);
  });
});
