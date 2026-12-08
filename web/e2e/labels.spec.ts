// Labels and their elements in the viewer (docs/ui.md "Labels and their elements"), ported from tests/test_browser_labels.py
// and its driver (deleted, git history). A small PDB opens with one Atoms folder per label and no filter box; CA's element
// is changed in the dock and its color, its atoms and the config's labels.elements follow; a PDB of 25 labels shows the
// filter box; a PDB with a label that has no element gets the card, and Open with a pick writes labels.elements, Open with
// none draws the atoms as unknown; bonds get element and label rules. Each test opens a fresh page on the nacl site and
// reaches its starting state through its own steps. Waits are state waits (expect.poll and the locators), never sleeps.
import { expect, type Page } from "@playwright/test";
import { dropSiteFiles } from "./support/drop";
import { clickOn, read, until } from "./support/poll";
import { SITE } from "./support/site";
import { test as base } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

// The label files the nacl site's drop folder does not hold (small.pdb and water.pdb are there, shared with the scheme
// tests). They are dropped as text, as the old driver wrote them.
const HEAD = "CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1\n";
function atomLine(serial: number, name: string, residue: string, x: number): string {
  return `ATOM  ${String(serial).padStart(5)} ${name.padEnd(4)} ${residue.padStart(3)}     1    ${x.toFixed(3).padStart(8)}  10.000  10.000  1.00  0.00\n`;
}
// Twenty-five labels, C1 to C25, one atom each.
const MANY = HEAD + Array.from({ length: 25 }, (_, i) => atomLine(i + 1, `C${i + 1}`, "LIG", 4 + i)).join("");
// A label, QX, whose name and element column name no element.
const UNKNOWN = HEAD + atomLine(1, "CA", "ALA", 10) + atomLine(2, "QX", "LIG", 12) + atomLine(3, "QX", "LIG", 14);

type Color = number[];
interface Folder {
  open: boolean;
  flash: boolean;
  title: string;
}

// The page's test hooks are read as expressions (the old driver's strings, kept so each check reads what the old one read).
const CONFIG = "window.__gemmyConfig()";
const ELEMENTS = "(window.__gemmyAtomElements?.() ?? [])";
const STYLES = "window.__gemmyAtomStyles()";
const styleOf = (label: string) => `(${STYLES}).find((atom) => atom.label === ${JSON.stringify(label)})`;
const dockOpen = `document.documentElement.dataset.dock === "open"`;
// The Atoms section's folders, by their title (the label), and a folder's row by its label.
const folder = (title: string) =>
  `[...document.querySelectorAll("#inspector .tp-fldv")].find((f) => f.querySelector(":scope > .tp-fldv_b")?.title === ${JSON.stringify(title)})`;
// The folders on show: a folder the filter hides, or one on the tab page that is not shown, has no offsetParent.
const folderTitles = `[...document.querySelectorAll("#inspector .tp-fldv > .tp-fldv_b")].filter((b) => b.offsetParent !== null).map((b) => b.title)`;
// The Atoms section's tab blade: its tabs by title.
const TABS = `[...document.querySelectorAll("#inspector .tp-tbiv")]`;
const tabItem = (title: string) => `(${TABS}).find((t) => t.textContent.trim() === ${JSON.stringify(title)})`;
// The label filter is a Tweakpane text row labeled "Filter" in the Atoms section (its input).
const FILTER = `([...document.querySelectorAll('#inspector .tp-lblv')].find((r) => r.querySelector('.tp-lblv_l')?.textContent.trim() === 'Filter')?.querySelector('input') ?? null)`;
// A row of a folder, by its label (a label may carry "(mixed)" after it).
const row = (title: string, label: string) =>
  `[...(${folder(title)}).querySelectorAll(".tp-lblv")].find((r) => r.querySelector(".tp-lblv_l")?.textContent.trim().startsWith(${JSON.stringify(label)}))`;
// The folder on show with this title (the same title can be on both tabs of a section: the other page has no offsetParent).
const visibleFolder = (title: string) =>
  `[...document.querySelectorAll("#inspector .tp-fldv")].find((f) => f.querySelector(":scope > .tp-fldv_b")?.title === ${JSON.stringify(title)} && f.offsetParent !== null)`;
// A button of a folder on show, by its title.
const buttonIn = (folderTitle: string, text: string) =>
  `[...(${visibleFolder(folderTitle)}).querySelectorAll(".tp-btnv_b")].find((b) => b.textContent.trim() === ${JSON.stringify(text)})`;
// A section's header trigger in the dock, by its title ("Atoms", "Bonds").
const sectionHeader = (title: string) =>
  `[...document.querySelectorAll("#inspector button")].find((b) => b.textContent.trim() === ${JSON.stringify(title)})`;
// The tab bars of the dock's sections: the Atoms bar is the first, the Bonds bar the second.
const tabBar = (index: number) => `document.querySelectorAll("#inspector .tp-tabv")[${index}]`;
const ADD_BOND = `document.querySelector('[aria-label="Add a bond"]')`;
const pairFolders = `[...document.querySelectorAll("#inspector .tp-fldv")].filter((f) => f.offsetParent !== null && f.querySelector(":scope > .tp-fldv_b")?.title.startsWith("H–O"))`;

// The page, opened on a fresh load of the nacl site with the test hooks on. A test fails when the page threw an error.
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      (window as TestWindow).__gemmyTest = true;
    });
    await page.goto(SITE);
    await expect(page.locator("html")).toHaveAttribute("data-mode", "wide");
    await expect(page.locator("body")).not.toHaveClass(/booting/);
    await expect.poll(() => read<boolean>(page, "window.__gemmyPlayback !== undefined")).toBe(true);
    await use(page);
    expect(errors, "page errors").toEqual([]);
  },
});
test.use({ viewport: { width: 1280, height: 800 } });

// Waits until the element's box holds still over two polls: a scroll, a slide or a fold on the page has ended.
async function untilStill(page: Page, expression: string, what: string): Promise<void> {
  let last: string | null = null;
  await expect
    .poll(
      async () => {
        const box = await read<string>(
          page,
          `JSON.stringify((() => { const r = (${expression}).getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })())`,
        );
        const same = box === last;
        last = box;
        return same;
      },
      { message: `${what} to stop moving` },
    )
    .toBe(true);
}

// Drops one structure from the drop folder and waits for it to show (its title, and atoms drawn); then opens the dock.
async function dropFile(page: Page, name: string): Promise<void> {
  await dropSiteFiles(page, SITE, [name]);
  await expect(page).toHaveTitle(`gemmy: ${name}`);
  await until(page, `${ELEMENTS}.length > 0`, `${name} to show`);
  await openDock(page);
}

async function openDock(page: Page): Promise<void> {
  if (await read<boolean>(page, dockOpen)) return;
  await clickOn(page, `document.getElementById("inspector-tab")`);
  await until(page, dockOpen, "the dock to open");
  await untilStill(page, `document.getElementById("inspector")`, "the dock's slide");
}

// Chooses a tab of the Atoms section, as a click on its title does.
async function chooseTab(page: Page, title: string): Promise<void> {
  await until(page, tabItem(title), `the ${title} tab`);
  if (!(await read<boolean>(page, `(${tabItem(title)}).classList.contains("tp-tbiv-sel")`))) {
    await clickOn(page, `(${tabItem(title)}).querySelector("button")`);
  }
  await until(page, `(${tabItem(title)}).classList.contains("tp-tbiv-sel")`, `${title} to be chosen`);
}

// Opens a folder (Tweakpane's fold is its title's button) and waits until its body has a height.
async function openFolder(page: Page, title: string): Promise<void> {
  if (!(await read<boolean>(page, `(${folder(title)}).classList.contains("tp-fldv-expanded")`))) {
    await clickOn(page, `(${folder(title)}).querySelector(":scope > .tp-fldv_b")`);
  }
  await until(
    page,
    `(${folder(title)}).querySelector(":scope > .tp-fldv_c").getBoundingClientRect().height > 20`,
    `${title} to open`,
  );
  await untilStill(page, `(${folder(title)}).querySelector(":scope > .tp-fldv_c")`, `the ${title} folder's fold`);
}

// A section's header brought to the top of the dock's scroll, and held still there.
async function showSection(page: Page, title: string): Promise<void> {
  await until(page, sectionHeader(title), `the ${title} header`);
  await page.evaluate(`(${sectionHeader(title)}).scrollIntoView({ block: "start" })`);
  await untilStill(page, sectionHeader(title), `the ${title} header`);
}

// Types a value into a row's text field as a user does: a click focuses it, its text is selected and replaced, Enter commits.
async function setField(page: Page, title: string, label: string, text: string): Promise<void> {
  const field = `(${row(title, label)}).querySelector(".tp-coltxtv input, input.tp-txtv_i")`;
  await clickOn(page, field);
  await page.evaluate(`(${field}).select()`);
  await page.keyboard.insertText(text);
  await page.keyboard.press("Enter");
}

// Chooses an option of a folder's list row, as a user picks it from the list.
async function chooseInList(page: Page, folderTitle: string, label: string, text: string): Promise<void> {
  await page.evaluate(`(() => {
    const row = [...(${visibleFolder(folderTitle)}).querySelectorAll(".tp-lblv")].find((r) => r.querySelector(".tp-lblv_l")?.textContent.trim() === ${JSON.stringify(label)});
    const select = row.querySelector("select");
    select.selectedIndex = [...select.options].findIndex((option) => option.textContent === ${JSON.stringify(text)});
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
}

// The Element row's list of a folder: chooses an element by its text.
async function chooseElement(page: Page, title: string, text: string): Promise<void> {
  await page.evaluate(`(() => {
    const row = [...(${folder(title)}).querySelectorAll(".tp-lblv")].find((r) => r.querySelector(".tp-lblv_l")?.textContent.trim() === "Element");
    const select = row.querySelector("select");
    select.selectedIndex = [...select.options].findIndex((option) => option.textContent === ${JSON.stringify(text)});
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
}

// The title of a Tweakpane row's label (the row's own text, with "(mixed)" after it when it is mixed).
const labelText = (rowExpression: string) => `(${rowExpression}).querySelector(".tp-lblv_l").textContent.trim()`;

// The Bonds section for a water (OW, HW1, HW2): Re-detect replaces the bonds list with one element rule (H-O), then a label
// rule HW1-OW is added on the Labels tab beside it (the two rules are additive: the H-O folder is not marked). Returns what
// the checks read. Each bond test starts from here on a fresh page.
async function waterBonds(page: Page) {
  await dropFile(page, "water.pdb");
  await showSection(page, "Atoms");
  await showSection(page, "Bonds");
  await chooseTab(page, "Elements");
  await until(page, visibleFolder("Detect from radii"), "the Bonds Detect group");
  await clickOn(page, buttonIn("Detect from radii", "Re-detect"));
  await until(page, `${CONFIG}.bonds.length > 0 && (${folderTitles}).includes("H–O")`, "the detected H–O rule");
  const detected = await read<string[][]>(page, `${CONFIG}.bonds.map((rule) => [rule.a, rule.b, rule.match])`);
  await openFolder(page, "H–O");
  await showSection(page, "Bonds");
  const windowBefore = await read<string>(page, labelText(row("H–O", "Window")));
  await chooseTab(page, "Labels");
  await showSection(page, "Bonds");
  await clickOn(page, ADD_BOND);
  await until(page, visibleFolder("New bond"), "the New bond row on the Labels tab");
  await chooseInList(page, "New bond", "First atom", "HW1");
  await chooseInList(page, "New bond", "Second atom", "OW");
  await clickOn(page, buttonIn("New bond", "Add bond"));
  await until(page, `${CONFIG}.bonds.some((rule) => rule.match === "labels")`, "the HW1–OW label rule");
  await until(page, `(${folderTitles}).includes("HW1–OW")`, "the HW1–OW folder");
  await showSection(page, "Bonds");
  const added = await read<unknown[][]>(
    page,
    `${CONFIG}.bonds.map((rule) => [rule.a, rule.b, rule.match, rule.max_distance])`,
  );
  const labelsTabTitles = await read<string[]>(page, folderTitles);
  // The bond-rule folder's header with its title: the title is shown in full (not cut by the header's room).
  const labelHeader = await read<{ text: string; clipped: boolean; lines: number }>(
    page,
    `(() => { const t = (${folder("HW1–OW")}).querySelector(":scope > .tp-fldv_b > .tp-fldv_t");
      const range = document.createRange(); range.selectNodeContents(t);
      return { text: t.textContent.trim(), clipped: t.scrollWidth > t.clientWidth, lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size }; })()`,
  );
  await chooseTab(page, "Elements");
  await showSection(page, "Bonds");
  const windowAfter = await read<string>(page, labelText(row("H–O", "Window")));
  const elementsTabTitles = await read<string[]>(page, folderTitles);
  return { detected, windowBefore, added, labelsTabTitles, labelHeader, windowAfter, elementsTabTitles };
}

// The folders of the H–O pair on show, with their open and flash state.
async function pairState(page: Page): Promise<Folder[]> {
  return read<Folder[]>(
    page,
    `(${pairFolders}).map((f) => ({ title: f.querySelector(":scope > .tp-fldv_b").title,
      open: f.classList.contains("tp-fldv-expanded"), flash: f.classList.contains("dock-flash") }))`,
  );
}

test.describe("labels and their elements", () => {
  test("the Elements tab styles every label of an element, and a label can override one field", async ({ page }) => {
    await dropFile(page, "small.pdb");
    const owBefore = await read<string>(page, `JSON.stringify(${styleOf("OW")})`);
    await openDock(page);
    await chooseTab(page, "Elements");
    await openFolder(page, "H");
    expect((await read<string[]>(page, folderTitles)).filter((t) => ["H", "C", "O"].includes(t))).toEqual([
      "H",
      "C",
      "O",
    ]);
    expect(await read<string>(page, `(${folder("H")}).querySelector(":scope > .tp-fldv_b").dataset.summary`)).toBe(
      "2 labels · 2",
    );
    expect(await read<string>(page, `(${row("H", "Color")}).textContent`)).not.toContain("mixed");

    // H's radius reaches HW1 and HW2 and leaves OW alone, and it is written to element_styles, not to the labels.
    const radiusBefore = await read<number>(page, `${styleOf("HW1")}.radius`); // the scheme's: opening writes no element style
    await setField(page, "H", "Radius", "0.9");
    // Tweakpane snaps a typed number to its step, so the radius is read back from the config.
    await until(
      page,
      `${CONFIG}.element_styles.H?.radius !== undefined && ${CONFIG}.element_styles.H.radius !== ${radiusBefore}`,
      "H's radius to be written",
    );
    const radius = await read<number>(page, `${CONFIG}.element_styles.H.radius`);
    await until(
      page,
      `${styleOf("HW1")}.radius === ${radius} && ${styleOf("HW2")}.radius === ${radius}`,
      "HW1 and HW2 to take H's radius",
    );
    expect(await read<number>(page, `${styleOf("HW1")}.radius`)).toBe(radius);
    expect(await read<number>(page, `${styleOf("HW2")}.radius`)).toBe(radius);
    expect(radius).not.toBe(radiusBefore);
    expect(await read<number>(page, `${CONFIG}.element_styles.H.radius`)).toBe(radius);
    expect(await read<boolean>(page, `JSON.stringify(${styleOf("OW")}) === ${JSON.stringify(owBefore)}`)).toBe(true);

    // HW1's own color (Labels tab) recolors HW1 alone; its radius still follows H.
    await chooseTab(page, "Labels");
    await openFolder(page, "HW1");
    const hw2Color = await read<string>(page, `JSON.stringify(${styleOf("HW2")}.color)`);
    await setField(page, "HW1", "Color", "#ff0000ff");
    await until(page, `JSON.stringify(${styleOf("HW1")}.color) === "[1,0,0,1]"`, "HW1 to turn red");
    expect(await read<Color>(page, `${styleOf("HW1")}.color`)).toEqual([1, 0, 0, 1]);
    expect(await read<boolean>(page, `JSON.stringify(${styleOf("HW2")}.color) === ${JSON.stringify(hw2Color)}`)).toBe(
      true,
    );
    expect(await read<boolean>(page, `${styleOf("HW1")}.radius === ${radius}`)).toBe(true);
    expect(await read<unknown>(page, `${CONFIG}.elements.HW1`)).toEqual({
      visible: null,
      representation: null,
      radius: null,
      color: [1, 0, 0, 1],
      material: null,
    });

    // H's folder then reads "mixed" for its color, and not for its radius.
    await chooseTab(page, "Elements");
    await openFolder(page, "H");
    expect(await read<string>(page, labelText(row("H", "Color")))).toBe("Color (mixed)");
    expect(await read<string>(page, labelText(row("H", "Radius")))).toBe("Radius");
  });

  test("changing the element of a label recolors it and writes labels.elements", async ({ page }) => {
    await dropFile(page, "small.pdb");
    await openDock(page);
    await chooseTab(page, "Labels");
    await openFolder(page, "CA");
    const before = await read<string>(page, `JSON.stringify(${styleOf("CA")}.color)`);
    await chooseElement(page, "CA", "Ca");
    await until(page, `${CONFIG}.labels.elements.CA === "Ca"`, "labels.elements.CA to be written");
    await until(page, `${ELEMENTS}.includes("Ca")`, "the scene to draw CA as calcium");
    await until(
      page,
      `JSON.stringify(${styleOf("CA")}.color) !== ${JSON.stringify(before)}`,
      "CA to take calcium's color",
    );
    expect(await read<unknown>(page, `${CONFIG}.labels.elements`)).toEqual({ CA: "Ca" });
    expect(await read<boolean>(page, `JSON.stringify(${styleOf("CA")}.color) !== ${JSON.stringify(before)}`)).toBe(
      true,
    );
    expect(await read<string[]>(page, `[...new Set(${ELEMENTS})].sort()`)).toContain("Ca");
    expect(await read<string>(page, `(${folder("CA")}).querySelector(":scope > .tp-fldv_b").dataset.summary`)).toBe(
      "Ca · 1",
    );
  });

  test("a file of many labels has a filter box that cuts the folders", async ({ page }) => {
    await dropSiteFiles(page, SITE, [], [{ name: "many.pdb", text: MANY }]);
    await expect(page).toHaveTitle("gemmy: many.pdb");
    await until(page, `${ELEMENTS}.length > 0`, "many.pdb to show");
    // The filter box and the folders are in the dock: the dock must be open for the folder counts to mean anything.
    await openDock(page);
    // The filter cuts the Labels tab's folders; a fresh page opens on the Elements tab.
    await chooseTab(page, "Labels");
    await until(page, `${FILTER} !== null`, "many.pdb and its filter box");
    const all = (await read<string[]>(page, folderTitles)).length;
    const order = await read<string[]>(page, folderTitles);
    await page.evaluate(`(() => { const box = ${FILTER}; box.focus(); })()`);
    await page.keyboard.insertText("C2");
    await until(page, `(${folderTitles}).length < ${all}`, "the filter to cut the folders");
    const titles = await read<string[]>(page, folderTitles);
    // Within an element the numbers sort as numbers: C1, C2, ... C9, C10, not C1, C10, C11.
    const numbered = (list: string[]) => list.filter((title) => title.startsWith("C") && /^\d+$/.test(title.slice(1)));
    expect(numbered(order)).toEqual(Array.from({ length: 25 }, (_, i) => `C${i + 1}`));
    expect(await read<boolean>(page, `${FILTER} !== null`)).toBe(true);
    // The other sections' folders are in the list too; the labels are the C-and-a-number titles.
    expect(numbered(titles).sort()).toEqual(["C2", "C20", "C21", "C22", "C23", "C24", "C25"]);
  });

  test("the card lists only the labels with no element, and a pick is written to the config", async ({ page }) => {
    await dropSiteFiles(page, SITE, [], [{ name: "unknown.pdb", text: UNKNOWN }]);
    await until(page, `document.querySelector('[data-testid="labels"]')`, "the labels card");
    const card = await read<{ text: string; rows: string[] }>(
      page,
      `(() => { const card = document.querySelector('[data-testid="labels"]');
        return { text: card.innerText, rows: [...card.querySelectorAll("li")].map((li) => li.innerText.split("\\n")[0]) }; })()`,
    );
    expect(card.rows).toEqual(["QX · 2 atoms"]);
    expect(card.text).toContain("Some atoms have no element");
    // The picker is searchable: it opens, "zinc" finds Zn by its name, and Enter takes it.
    const TRIGGER = `document.querySelector('[data-testid="labels-pick-QX"]')`;
    const SEARCH = `document.querySelector('[data-testid="element-search"]')`;
    const OPTIONS = `[...document.querySelectorAll('[role="option"]')].map((o) => o.dataset.symbol)`;
    await clickOn(page, TRIGGER);
    await until(page, SEARCH, "the element search");
    expect(await read<number>(page, `(${OPTIONS}).length`)).toBe(118); // every element but the dummy
    await page.keyboard.insertText("zinc");
    await until(page, `(${OPTIONS}).join() === "Zn"`, "the search to find Zn by its name");
    await page.keyboard.press("Enter");
    await until(page, `!${SEARCH} && ${TRIGGER}.textContent.trim() === "Zn"`, "Zn to be picked");
    await clickOn(page, `document.querySelector('[data-testid="labels-open"]')`);
    await until(page, `document.title === "gemmy: unknown.pdb" && ${ELEMENTS}.length > 0`, "unknown.pdb to show");
    expect(await read<unknown>(page, `${CONFIG}.labels.elements`)).toEqual({ QX: "Zn" });
    expect(await read<string[]>(page, `[...new Set(${ELEMENTS})].sort()`)).toContain("Zn");
  });

  test("a second rule for a pair is the folder shown last of its pair, and titled by its window", async ({ page }) => {
    await waterBonds(page);
    // The new rule is H-O again: its folder is shown (open, flashing), last of its pair; the old one keeps its open state.
    await clickOn(page, ADD_BOND);
    await until(page, visibleFolder("New bond"), "the New bond row on the Elements tab");
    await chooseInList(page, "New bond", "First atom", "H");
    await chooseInList(page, "New bond", "Second atom", "O");
    await clickOn(page, buttonIn("New bond", "Add bond"));
    await until(
      page,
      `(${pairFolders}).length === 2 && (${pairFolders}).some((f) => f.classList.contains("dock-flash"))`,
      "the second H–O folder to flash",
    );
    const folders = await pairState(page);
    expect(folders).toHaveLength(2);
    const [old, added] = folders;
    expect(old.title).not.toBe(added.title);
    for (const folderItem of folders) {
      expect(folderItem.title.startsWith("H–O ")).toBe(true);
      expect(folderItem.title).toContain("Å");
    }
    expect(added.open && added.flash).toBe(true); // the new rule is the one revealed
    expect(old.open && !old.flash).toBe(true); // the old rule keeps its open state and does not flash
  });

  test("a tab switch keeps the clicked tab bar where it is on screen", async ({ page }) => {
    await dropFile(page, "small.pdb");
    await openDock(page);
    await chooseTab(page, "Elements");
    await showSection(page, "Bonds");
    const atomsHeightBefore = await read<number>(page, `${tabBar(0)}.getBoundingClientRect().height`);
    const bondsTopBefore = await read<number>(page, `${tabBar(1)}.getBoundingClientRect().top`);
    await clickOn(
      page,
      `[...${tabBar(1)}.querySelectorAll(".tp-tbiv")].find((t) => t.textContent.trim() === "Labels").querySelector("button")`,
    );
    // The Labels tab of Bonds switches Atoms too: its tab bar's section grows (three elements, then four labels), yet
    // the Bonds tab bar the user clicked does not move on screen.
    await until(
      page,
      `${tabBar(0)}.getBoundingClientRect().height !== ${atomsHeightBefore}`,
      "the Atoms tab bar to change height",
    );
    await untilStill(page, tabBar(1), "the Bonds tab bar");
    expect(
      await read<string[]>(page, `[...${tabBar(1)}.querySelectorAll(".tp-tbiv")].map((t) => t.textContent.trim())`),
    ).toEqual(["Elements", "Labels"]);
    const atomsHeightAfter = await read<number>(page, `${tabBar(0)}.getBoundingClientRect().height`);
    expect(atomsHeightAfter).not.toBe(atomsHeightBefore);
    const bondsMove = (await read<number>(page, `${tabBar(1)}.getBoundingClientRect().top`)) - bondsTopBefore;
    expect(Math.abs(bondsMove)).toBeLessThan(2);
  });
});
