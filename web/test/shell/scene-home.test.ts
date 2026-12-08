// The start screen's pure parts: the home tab's operations, the strip's links (linksShown), both in web/src/app/shell/tab-model.ts,
// the examples.json parse (view/scene/examples.ts) and a gist address (view/scene/source.ts). The DOM (the card, the thumbnails) is
// checked in a browser.
import { describe, expect, it } from "vitest";
import { addTab, chooseLeaving, closeTab, linksShown, openTabs, tabsOf } from "@/app/shell/tab-model";
import { gistSourceOf } from "@/view/scene/source";
import { examplesOf } from "../support/examples-gallery";

// The tab list as the page holds it: the tabs and the current one.
type Tabs = { tabs: string[]; current: number };
const listOf = (list: { tabs: readonly string[]; current: number }): Tabs => ({
  tabs: [...list.tabs],
  current: list.current,
});

describe("start screen", () => {
  it("the file menu marks the own link current on tab zero", () => {
    const links = [
      { label: "a", href: "../a/", own: false },
      { label: "b", href: "../b/", own: true },
    ];
    const onTabZero = linksShown(links, 0);
    expect(onTabZero.map((link) => link.current)).toEqual([false, true]);
    const onTabOne = linksShown(links, 1);
    expect(onTabOne.map((link) => link.current)).toEqual([false, false]);
  });

  it("closing the last scene tab leaves the home tab", () => {
    expect(listOf(closeTab(tabsOf(["scene"], 0), 0, "home"))).toEqual({ tabs: ["home"], current: 0 });
    expect(listOf(closeTab(tabsOf(["home", "scene"], 0), 1, "home"))).toEqual({ tabs: ["home"], current: 0 });
  });

  it("closing the current tab shows its right neighbor, else the left one", () => {
    expect(listOf(closeTab(tabsOf(["a", "b", "c"], 2), 2, "home"))).toEqual({ tabs: ["a", "b"], current: 1 });
    expect(listOf(closeTab(tabsOf(["a", "b", "c"], 0), 0, "home"))).toEqual({ tabs: ["b", "c"], current: 0 });
    expect(listOf(closeTab(tabsOf(["a", "b", "c"], 1), 1, "home"))).toEqual({ tabs: ["a", "c"], current: 1 });
  });

  it("closing another tab keeps the current one", () => {
    expect(listOf(closeTab(tabsOf(["a", "b", "c"], 2), 0, "home"))).toEqual({ tabs: ["b", "c"], current: 1 });
  });

  it("a scene opened from home takes its place", () => {
    const replaced = openTabs(tabsOf(["a", "home", "c"], 1), ["x", "y"], true);
    expect(listOf(replaced)).toEqual({ tabs: ["a", "x", "y", "c"], current: 1 });
    const appended = openTabs(tabsOf(["a", "b"], 0), ["x"], false);
    expect(listOf(appended)).toEqual({ tabs: ["a", "b", "x"], current: 2 });
  });

  it("a new tab adds the home tab as the current one", () => {
    expect(listOf(addTab(tabsOf(["a"], 0), "home"))).toEqual({ tabs: ["a", "home"], current: 1 });
  });

  it("examples.json is a list, and incomplete entries are skipped", async () => {
    const good = [
      {
        name: "nacl",
        title: "NaCl",
        description: "Rock salt.",
        thumbnail: "nacl/thumbnail.png",
        structure: { structure: "POSCAR", files: ["config.toml"] },
      },
    ];
    expect(await examplesOf(good)).toEqual(good);
    await expect(examplesOf({ name: "x" })).rejects.toThrow(/list/);
    expect(await examplesOf([{ name: "x", title: "X" }])).toEqual([]);
    const noThumbnail = good.map(({ thumbnail: _thumbnail, ...rest }) => rest);
    expect(await examplesOf([...noThumbnail, ...good])).toEqual(good);
  });

  it("a gist address or id opens the gist", () => {
    expect(gistSourceOf("  0123abcd ")).toEqual({ kind: "gist", id: "0123abcd", file: null });
    expect(gistSourceOf("https://gist.github.com/someone/0123abcd")).toMatchObject({ id: "0123abcd" });
    expect(() => gistSourceOf("https://example.org/")).toThrow(/gist id/);
  });

  it("choosing a file from the new tab closes it", () => {
    // The New tab is transient: leaving it for another file removes it. Choosing between files keeps every file.
    const leave = (tabs: string[], current: number, k: number) =>
      listOf(chooseLeaving(tabsOf(tabs, current), k, (tab) => tab === "home"));
    expect(leave(["a", "home", "c"], 1, 0)).toEqual({ tabs: ["a", "c"], current: 0 });
    expect(leave(["home", "a", "c"], 0, 2)).toEqual({ tabs: ["a", "c"], current: 1 });
    expect(leave(["a", "b"], 0, 1)).toEqual({ tabs: ["a", "b"], current: 1 });
    expect(leave(["home"], 0, 0)).toEqual({ tabs: ["home"], current: 0 });
  });
});
