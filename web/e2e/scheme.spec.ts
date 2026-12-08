// The color model in the viewer (docs/ui.md "Colors: the config holds only choices"), ported from tests/test_browser_scheme.py
// and its driver. Files are dropped on a fresh page (drop/ in the hosted site, see global-setup.ts): a small PDB, a POSCAR
// crystal, a silica with two Si labels, a stishovite, a benzene and a water. The Atoms scheme is switched through every
// choice and back to Auto, colors are set by hand, a scheme change is undone, and a config is exported and dropped again.
// After each step the drawn colors (atoms, shapes, the halves of bonds) are compared with what the layers give: a label's
// own color, else its element's, else the scheme's; a shape without a color takes its center's; a bond without a color is
// two halves in its atoms' colors, or gray. A color set by hand is never touched by a scheme change.
//
// Each test drops its own files. Steps that depend on each other stay in one test (labels: the element colors follow the
// label colors; ring: the ring follows its first atom, then the element color; silica: a chain of colors set by hand).
// Waits are the checks themselves: a step's check runs until it holds (expect(...).toPass), so no test sleeps.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { dropSiteFiles } from "./support/drop";
import { SITE } from "./support/site";
import { test as base } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

const SCHEMES = path.resolve(__dirname, "../../src/gemmy/schemes");
// The tolerance of a drawn color against a scheme's (2 of 255 levels).
const TOLERANCE = 2 / 255;
const RED: Color = [1, 0, 0, 1];
const GREEN: Color = [0, 1, 0, 1];
const WHITE: Color = [1, 1, 1, 1];
// The "bond" material of src/gemmy/defaults.json (config.py BOND_COLOR).
const BOND_GRAY: Color = [0.85, 0.85, 0.85, 1];
// The element each label of the small PDB stands for.
const ELEMENT: Record<string, string> = { OW: "O", HW1: "H", HW2: "H", CA: "C" };

type Color = number[];
type Labels = Record<string, Color>;
// The config the page holds (the style panel writes to it), as the page's own hook types it.
type ShownConfig = NonNullable<ReturnType<NonNullable<TestWindow["__gemmyConfig"]>>>;
type ConfigScheme = ShownConfig["scheme"];
// What a test reads after a step: the drawn colors, the shapes, the bonds' halves, the config's scheme, and the text the
// Atoms scheme row shows.
interface Reading {
  drawn: Labels;
  // The shapes by name, as the old module read them (a name repeated by several shapes is one entry), and the color of
  // each shape in the scene's order.
  shapes: Record<string, Color>;
  shapeColors: Color[];
  bonds: { a_label: string; b_label: string; a: Color; b: Color | null }[];
  scheme: ConfigScheme | null;
  shown: string;
}
interface SchemeFile {
  id: string;
  name: string;
  colors: Record<string, string>;
}

const SCHEME_FILES: SchemeFile[] = readdirSync(SCHEMES)
  .filter((file) => file.endsWith(".json"))
  .map((file) => JSON.parse(readFileSync(path.join(SCHEMES, file), "utf8")) as SchemeFile);

// The scheme's color of each element, as the 0-1 channels the page draws (alpha 1).
function table(id: string): Labels {
  const scheme = SCHEME_FILES.find((file) => file.id === id);
  if (scheme === undefined) throw new Error(`no scheme with id ${id}`);
  return Object.fromEntries(
    Object.entries(scheme.colors).map(([symbol, hex]) => [
      symbol,
      [...[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255), 1],
    ]),
  );
}

// The scheme id of a dropdown text (every choice but Auto).
function idOf(name: string): string {
  const scheme = SCHEME_FILES.find((file) => file.name === name);
  if (scheme === undefined) throw new Error(`no scheme named ${name}`);
  return scheme.id;
}

const show = (color: number[] | null | undefined): string => JSON.stringify(color ?? null);
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const exact = (text: string): RegExp => new RegExp(`^\\s*${escapeRegExp(text)}\\s*$`);

function closeTo(actual: number[] | null | undefined, expected: number[]): boolean {
  return (
    actual !== null &&
    actual !== undefined &&
    actual.length === expected.length &&
    actual.every((value, i) => Math.abs(value - expected[i]) <= TOLERANCE)
  );
}

function expectClose(actual: number[] | null | undefined, expected: number[], what: string): void {
  expect(closeTo(actual, expected), `${what}: drawn ${show(actual)}, wants ${show(expected)}`).toBe(true);
}

// The colors of the four labels after switching to `choice`: a label's own color, else its element's set color, else the
// scheme's color of its element (Auto: the colors the file had on opening).
function expectedLabels(auto: Labels, choice: string, overrides: Labels = {}, elements: Labels = {}): Labels {
  const colors: Labels = {};
  for (const [label, element] of Object.entries(ELEMENT)) {
    if (label in overrides) colors[label] = overrides[label];
    else if (element in elements) colors[label] = elements[element];
    else colors[label] = choice === "Auto" ? auto[label] : table(idOf(choice))[element];
  }
  return colors;
}

function expectLabels(reading: Reading, expected: Labels, what: string): void {
  for (const [label, color] of Object.entries(expected)) expectClose(reading.drawn[label], color, `${what}: ${label}`);
}

// The one shape on show (a polyhedron or a ring): its color.
function onlyShape(reading: Reading): Color {
  const colors = Object.values(reading.shapes);
  expect(colors, "the shapes on show").toHaveLength(1);
  return colors[0];
}

// The page, as the viewer's own hooks and DOM show it. The fixture opens the hosted site on a fresh page with the test hooks
// on, and fails the test when the page threw an error.
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      (window as TestWindow).__gemmyTest = true;
    });
    await openViewer(page);
    await use(page);
    expect(errors, "page errors").toEqual([]);
  },
});

async function openViewer(page: Page): Promise<void> {
  await page.goto(SITE);
  await expect(page.locator("html")).toHaveAttribute("data-mode", "wide");
  await expect(page.locator("body")).not.toHaveClass(/booting/);
  await expect.poll(() => page.evaluate(() => (window as TestWindow).__gemmyPlayback !== undefined)).toBe(true);
}

// Drops one structure (with any config files) and waits for it to show; then opens the dock, where the style panel is.
async function dropFile(page: Page, name: string, texts: { name: string; text: string }[] = []): Promise<void> {
  await dropSiteFiles(page, SITE, [name], texts);
  await expect(page).toHaveTitle(new RegExp(`^gemmy: ${escapeRegExp(name)}`));
  await expect
    .poll(() => page.evaluate(() => (window as TestWindow).__gemmyAtomElements?.().length ?? 0))
    .toBeGreaterThan(0);
  const dock = page.locator("html[data-dock='open']");
  if ((await dock.count()) === 0) await page.locator("#inspector-tab").click();
  await expect(page.locator("html")).toHaveAttribute("data-dock", "open");
}

// What is drawn now, and what the config says: read in one go, with the Atoms scheme row's text.
async function read(page: Page): Promise<Reading> {
  const reading = await page.evaluate(() => {
    const hooks = window as TestWindow;
    const atoms = hooks.__gemmyAtomStyles?.() ?? [];
    const shapes = hooks.__gemmyShapeStyles?.() ?? [];
    return {
      drawn: Object.fromEntries(atoms.map((atom) => [atom.label, atom.color])),
      shapes: Object.fromEntries(shapes.map((shape) => [shape.name, shape.color])),
      shapeColors: shapes.map((shape) => shape.color),
      bonds: hooks.__gemmyBondStyles?.() ?? [],
      scheme: hooks.__gemmyConfig?.()?.scheme ?? null,
    };
  });
  return { ...reading, shown: await shownScheme(page, 0) };
}

// Reads until `check` holds: a step's wait is its own check (expect.toPass retries it). Returns the reading that passed.
async function settle(page: Page, check: (reading: Reading) => void): Promise<Reading> {
  let last = await read(page);
  await expect(async () => {
    last = await read(page);
    check(last);
  }).toPass({ timeout: 15_000 });
  return last;
}

// The "Color scheme" select of the Atoms section (which = 0) or the Bonds section (which = 1), among the rows on show.
function schemeSelect(page: Page, which: number): Locator {
  return page
    .locator("#inspector .tp-lblv")
    .filter({ visible: true, has: page.locator(".tp-lblv_l", { hasText: exact("Color scheme") }) })
    .locator("select")
    .nth(which);
}

const shownScheme = (page: Page, which: number): Promise<string> =>
  schemeSelect(page, which).evaluate(
    (select: HTMLSelectElement) => select.options[select.selectedIndex]?.textContent ?? "",
  );

const chooseScheme = (page: Page, text: string) => schemeSelect(page, 0).selectOption({ label: text });
const chooseBondScheme = (page: Page, text: string) => schemeSelect(page, 1).selectOption({ label: text });

// Chooses a tab of every section that has it, as a click on its title does.
async function chooseTab(page: Page, title: string): Promise<void> {
  const tabs = page.locator("#inspector .tp-tbiv").filter({ visible: true, hasText: exact(title) });
  await expect(tabs.first()).toBeVisible();
  const count = await tabs.count();
  for (let at = 0; at < count; at++) {
    const tab = tabs.nth(at);
    if (!(await tab.evaluate((el) => el.classList.contains("tp-tbiv-sel")))) await tab.locator("button").click();
    await expect(tab).toHaveClass(/tp-tbiv-sel/);
  }
}

// The folder on show with this title (its header is the title, an attribute of the header button).
async function openFolder(page: Page, title: string): Promise<Locator> {
  const header = page.locator(`#inspector .tp-fldv_b[title=${JSON.stringify(title)}]`).filter({ visible: true });
  await expect(header).toBeVisible();
  const folder = header.locator("xpath=..");
  if (!(await folder.evaluate((el) => el.classList.contains("tp-fldv-expanded")))) await header.click();
  await expect(folder).toHaveClass(/tp-fldv-expanded/);
  await expect
    .poll(() =>
      folder
        .locator(".tp-fldv_c")
        .first()
        .evaluate((el) => el.getBoundingClientRect().height),
    )
    .toBeGreaterThan(20);
  return folder;
}

// The row of a folder whose label starts with `label` (a label may carry "(mixed)" after it).
function rowOf(page: Page, folder: Locator, label: string): Locator {
  return folder
    .locator(".tp-lblv")
    .filter({ has: page.locator(".tp-lblv_l", { hasText: new RegExp(`^\\s*${escapeRegExp(label)}`) }) });
}

// Types a value into a row's text field as a user does: a click focuses it, its text is selected and replaced, Enter commits.
async function setField(page: Page, folder: Locator, label: string, text: string): Promise<void> {
  const field = rowOf(page, folder, label).locator(".tp-coltxtv input, input.tp-txtv_i").first();
  await field.click();
  await expect(field).toBeFocused();
  await field.selectText();
  await page.keyboard.insertText(text);
  await page.keyboard.press("Enter");
}

async function clickButton(page: Page, title: string): Promise<void> {
  await page
    .locator("#inspector .tp-btnv_b")
    .filter({ visible: true, hasText: exact(title) })
    .first()
    .click();
}

// The config as the Export menu writes it, as {name, text}.
const exportConfig = (page: Page) =>
  page.evaluate(() => (window as TestWindow).__gemmyExportConfig?.("json") ?? { name: "", text: "" });

// The colors of the config's rules the reset leaves: labels, elements, shapes (null where no color is set).
async function resetColors(
  page: Page,
): Promise<{ labels: (Color | null)[]; elements: (Color | null)[]; shapes: (Color | null)[] }> {
  return page.evaluate(() => {
    const config = (window as TestWindow).__gemmyConfig?.();
    return {
      labels: Object.values(config?.elements ?? {}).map((entry) => entry.color ?? null),
      elements: Object.values(config?.element_styles ?? {}).map((entry) => entry.color ?? null),
      shapes: (config?.polyhedra ?? []).map((rule) => rule.color ?? null),
    };
  });
}

// Undo and redo by the keyboard, as a user presses them: the focus leaves a field first, so the key is the page's.
async function undoKey(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+z");
}
async function redoKey(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("ControlOrMeta+Shift+z");
}

// Runs the switching sequence: each choice in `order`, then Auto, twice over. Each step waits for its check, and `between`
// runs after each switch.
async function cycle(
  page: Page,
  order: string[],
  check: (choice: string, reading: Reading) => void,
  between: () => Promise<void> = async () => {},
): Promise<void> {
  for (let round = 0; round < 2; round++) {
    for (const choice of [...order, "Auto"]) {
      await chooseScheme(page, choice);
      await between();
      await settle(page, (reading) => check(choice, reading));
    }
  }
}

test.describe("the untouched PDB", () => {
  test("the untouched PDB follows a scheme, its config holds the choice, and it returns to Auto", async ({ page }) => {
    await dropFile(page, "small.pdb");
    await chooseTab(page, "Labels");
    const auto = (await read(page)).drawn;
    await cycle(page, ["Jmol"], (choice, reading) => {
      expect(reading.scheme?.bonds, choice).toBe("atoms");
      expect(reading.scheme?.atoms, choice).toBe(choice === "Auto" ? "auto" : idOf(choice));
      expectLabels(reading, expectedLabels(auto, choice), `pdb ${choice}`);
    });
  });
});

test.describe("labels and elements", () => {
  test("a label color and an element color set by hand are kept through every switch, and tab changes change nothing", async ({
    page,
  }) => {
    await dropFile(page, "small.pdb");
    await chooseTab(page, "Labels");
    const auto = (await read(page)).drawn;
    const order = ["Jmol"];

    const hw1 = await openFolder(page, "HW1");
    await setField(page, hw1, "Color", "#ff0000ff");
    await settle(page, (reading) => expectClose(reading.drawn.HW1, RED, "HW1 turns red"));
    await cycle(page, order, (choice, reading) => {
      expectLabels(reading, expectedLabels(auto, choice, { HW1: RED }), `label ${choice}`);
    });

    await chooseTab(page, "Elements");
    const hydrogen = await openFolder(page, "H");
    await setField(page, hydrogen, "Color", "#00ff00ff");
    await settle(page, (reading) => expectClose(reading.drawn.HW2, GREEN, "H turns green"));
    let tab = "Elements";
    await cycle(
      page,
      order,
      (choice, reading) => {
        expectLabels(reading, expectedLabels(auto, choice, { HW1: RED }, { H: GREEN }), `element ${choice}`);
      },
      async () => {
        tab = tab === "Elements" ? "Labels" : "Elements";
        await chooseTab(page, tab);
      },
    );
  });
});

test.describe("crystal and silica", () => {
  test("a polyhedron follows its center through the scheme, the element color and the label color, and a reset returns it", async ({
    page,
  }) => {
    const vesta = table("vesta");
    const jmol = table("jmol");
    await dropFile(page, "silica.poscar");
    // A crystal under Auto is drawn in VESTA's colors.
    expectClose(onlyShape(await read(page)), vesta.Si, "silica start");
    await chooseScheme(page, "Jmol");
    await settle(page, (reading) => expectClose(onlyShape(reading), jmol.Si, "silica in Jmol"));

    await chooseTab(page, "Elements");
    const elements = await openFolder(page, "Si");
    await setField(page, elements, "Color", "#ff0000ff");
    await settle(page, (reading) => expectClose(onlyShape(reading), RED, "the polyhedron follows the Si element"));

    await chooseTab(page, "Labels");
    const labels = await openFolder(page, "Si");
    await setField(page, labels, "Color", "#00ff00ff");
    // The one polyhedron rule covers both Si labels; each polyhedron takes its own center label's color, so the Si
    // polyhedron is green and the Si_b one keeps the element's red (the label's wins over the element's).
    const mixed = (reading: Reading) => {
      const colors = reading.shapeColors;
      expect(
        colors.some((color) => closeTo(color, GREEN)),
        "a green polyhedron",
      ).toBe(true);
      expect(
        colors.some((color) => closeTo(color, RED)),
        "a red polyhedron",
      ).toBe(true);
      expect(
        colors.every((color) => closeTo(color, GREEN) || closeTo(color, RED)),
        "only green and red",
      ).toBe(true);
    };
    await settle(page, mixed);
    // The colors set by hand stay through a scheme change.
    await chooseScheme(page, "VESTA");
    await settle(page, mixed);

    await clickButton(page, "Reset colors to scheme");
    await settle(page, (reading) => expectClose(onlyShape(reading), vesta.Si, "reset: the VESTA Si"));
    const config = await resetColors(page);
    // No color is left in the labels, the elements or the shape rules.
    expect([...config.labels, ...config.elements].filter((color) => color !== null)).toEqual([]);
    expect(config.shapes).toEqual([null]);
  });
});

test.describe("a ring", () => {
  test("a ring follows its first atom and an element color set by hand", async ({ page }) => {
    await dropFile(page, "benzene.pdb");
    const start = onlyShape(await read(page));
    const order = ["Jmol"];
    await cycle(page, order, (choice, reading) => {
      expectClose(onlyShape(reading), choice === "Auto" ? start : table(idOf(choice)).C, `ring ${choice}`);
    });

    await chooseTab(page, "Elements");
    const carbon = await openFolder(page, "C");
    await setField(page, carbon, "Color", "#00ff00ff");
    await settle(page, (reading) => expectClose(onlyShape(reading), GREEN, "the ring follows C"));
    await cycle(page, order, (choice, reading) => {
      expectClose(onlyShape(reading), GREEN, `ringHand ${choice}`);
    });
  });
});

test.describe("bonds", () => {
  test("bonds are two halves in the atoms' colors, or gray, or white, and the config holds the choice", async ({
    page,
  }) => {
    await dropFile(page, "water.pdb");
    await chooseTab(page, "Elements");
    const atoms = await settle(page, (reading) => {
      expect(reading.bonds.length, "the water has bonds").toBeGreaterThan(0);
      for (const bond of reading.bonds) {
        expectClose(bond.a, reading.drawn[bond.a_label], `${bond.a_label} half`);
        expectClose(bond.b, reading.drawn[bond.b_label], `${bond.b_label} half`);
      }
    });

    await chooseBondScheme(page, "Gray");
    await settle(page, (reading) => {
      expect(reading.scheme?.bonds).toBe("gray");
      for (const bond of reading.bonds) {
        expectClose(bond.a, BOND_GRAY, "gray bond");
        expect(bond.b, "one piece").toBeNull();
      }
    });

    await chooseBondScheme(page, "By atoms");
    await settle(page, (reading) => expect(reading.bonds).toEqual(atoms.bonds));

    await chooseBondScheme(page, "White");
    await settle(page, (reading) => {
      expect(reading.scheme?.bonds).toBe("white");
      for (const bond of reading.bonds) {
        expectClose(bond.a, WHITE, "white bond");
        expect(bond.b, "one piece").toBeNull();
      }
    });

    await chooseBondScheme(page, "By atoms");
    await settle(page, (reading) => expect(reading.bonds).toEqual(atoms.bonds));
  });

  test("undoing a scheme change restores the scheme and its colors", async ({ page }) => {
    await dropFile(page, "small.pdb");
    const before = await read(page);
    await chooseScheme(page, "Print");
    const changed = await settle(page, (reading) => {
      expect(reading.shown).toBe("Print");
      expect(reading.drawn).not.toEqual(before.drawn);
    });

    // The change undone by the key: the config before it is back, and the scheme with it.
    await undoKey(page);
    const restored = await settle(page, (reading) => {
      expect(reading.shown).toBe(before.shown);
      expect(reading.drawn).toEqual(before.drawn);
    });
    expect(before.shown).not.toBe("Print");
    expect(restored.scheme).toEqual(before.scheme);
    expect(restored.scheme).not.toEqual(changed.scheme);
  });

  test("undoing and redoing a color set by hand, with the keys, restores and sets it again", async ({ page }) => {
    await dropFile(page, "small.pdb");
    await chooseTab(page, "Labels");
    const auto = (await read(page)).drawn;
    const hw1 = await openFolder(page, "HW1");
    await setField(page, hw1, "Color", "#ff0000ff");
    await settle(page, (reading) => expectClose(reading.drawn.HW1, RED, "HW1 turns red"));

    await undoKey(page);
    await settle(page, (reading) => expectLabels(reading, auto, "HW1 back to Auto"));

    await redoKey(page);
    await settle(page, (reading) => expectClose(reading.drawn.HW1, RED, "HW1 red again"));
  });

  test("export then import keeps following the scheme, and a config with no scheme opens in Auto", async ({ page }) => {
    await dropFile(page, "small.pdb");
    await chooseScheme(page, "Jmol");
    const jmolFile = await exportConfig(page);
    // Jmol is the config's atoms scheme; Auto is the absent table.
    expect(JSON.parse(jmolFile.text).scheme ?? null).toEqual({ atoms: "jmol" });
    await chooseScheme(page, "Auto");
    const autoFile = await exportConfig(page);
    expect(JSON.parse(autoFile.text).scheme ?? null).toBeNull();

    await dropFile(page, "small.pdb", [jmolFile]);
    await settle(page, (reading) => {
      expect(reading.shown).toBe("Jmol");
      for (const [label, element] of Object.entries(ELEMENT)) {
        expectClose(reading.drawn[label], table("jmol")[element], `imported Jmol ${label}`);
      }
    });
    await dropFile(page, "small.pdb", [autoFile]);
    await settle(page, (reading) => expect(reading.shown).toBe("Auto"));
  });

  test("a stored choice seeds a new tab whose config has none", async ({ page }) => {
    await page.evaluate(() => localStorage.setItem("gemmy.color-scheme", "jmol"));
    await openViewer(page);
    await dropFile(page, "small.pdb");
    const jmol = table("jmol");
    await settle(page, (reading) => {
      expect(reading.shown).toBe("Jmol");
      for (const [label, element] of Object.entries(ELEMENT)) {
        expectClose(reading.drawn[label], jmol[element], `stored ${label}`);
      }
    });
  });
});
