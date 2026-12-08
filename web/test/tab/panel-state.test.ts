// The style panel's state per tab (app/tab/panel-state.ts, docs/ui.md "Panel state belongs to its tab"): a fold, an unsent draft or the
// filter belongs to the tab it was made on. Two tabs are two keys; the shown one is the active state.
import { beforeEach, describe, expect, it } from "vitest";
import { activePanel, dropPanel, foldKeyOf, panelStateFor, setPanelField, showPanel } from "@/app/tab/panel-state";

// Each test has its own two tabs: a tab's state is kept by its object, so a test never sees another's.
let TAB_A: object;
let TAB_B: object;

beforeEach(() => {
  showPanel(null);
  TAB_A = {};
  TAB_B = {};
});

describe("the panel state of a tab", () => {
  it("a fold on one tab is not open on the other", () => {
    showPanel(TAB_A);
    activePanel.value.folds.set("O-H", true);
    showPanel(TAB_B);
    expect(activePanel.value.folds.get("O-H")).toBeUndefined();
    showPanel(TAB_A);
    expect(activePanel.value.folds.get("O-H")).toBe(true);
  });

  it("a draft on tab A is absent on tab B, and back on A after switching", () => {
    showPanel(TAB_A);
    setPanelField("bondDraft", ["Si", "O"]);
    setPanelField("filter", "Si");
    showPanel(TAB_B);
    expect(activePanel.value.bondDraft).toBeNull();
    expect(activePanel.value.filter).toBe("");
    showPanel(TAB_A);
    expect(activePanel.value.bondDraft).toEqual(["Si", "O"]);
    expect(activePanel.value.filter).toBe("Si");
  });

  it("a write keeps the tab's folds: the same Map before and after a draft", () => {
    showPanel(TAB_A);
    const folds = activePanel.value.folds;
    setPanelField("shapeDraft", null);
    expect(activePanel.value.folds).toBe(folds);
    expect(panelStateFor(TAB_A).folds).toBe(folds);
  });

  it("closing a tab drops its state: showing it again starts from nothing", () => {
    showPanel(TAB_A);
    activePanel.value.folds.set("O-H", true);
    setPanelField("bondDraft", ["Si", "O"]);
    dropPanel(TAB_A);
    expect(activePanel.value.bondDraft).toBeNull();
    expect(activePanel.value.folds.size).toBe(0);
    showPanel(TAB_A);
    expect(activePanel.value.folds.get("O-H")).toBeUndefined();
    expect(activePanel.value.bondDraft).toBeNull();
  });

  it("closing another tab leaves the shown tab's state as it is", () => {
    showPanel(TAB_A);
    setPanelField("filter", "O");
    dropPanel(TAB_B);
    expect(activePanel.value.filter).toBe("O");
  });

  it("the folder key is the fold key when it has one, else the title", () => {
    expect(foldKeyOf({ title: "O" })).toBe("O");
    expect(foldKeyOf({ title: "Bond O-H", foldKey: "bond:0" })).toBe("bond:0");
  });
});
