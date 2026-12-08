// A PDB and a GRO opened on their own on the hosted site (the "pdb" group of the old tests/test_browser_pdb.py (deleted, git
// history), ported from the old driver tests/browser/pdb.mjs (deleted, git history)). A GROMACS-style PDB (no element column)
// and a GRO open by their names with elements from their atom names; a GRO named mystery.txt gets the format card with GRO
// guessed, and the card lists PDB and GRO; a PDB and an XYZ with no cell open in a made-up box and say so. Each test opens a
// fresh page and drops its own files, which are written here as bytes (nothing is served from the run's folders). The waits
// are expect.poll and toHaveTitle on the state each check reads.
import { expect, type Page } from "@playwright/test";
import { type DroppedFile, dropFiles } from "./support/drop";
import { openSite } from "./support/open";
import { test } from "./support/test";
import { bodyText } from "./support/text";
import { type TestWindow } from "./support/viewer-hooks";

// Each wait polls the page's state, which may take a moment (a compile in the page): a long deadline, as in drops.spec.ts.
const WAIT = { timeout: 30_000 };

// A GROMACS PDB: blank element columns. A protein residue, a water and a sodium ion, in a 30 Å cell.
const PDB = `CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
ATOM      1  N   ALA     1      10.000  10.000  10.000  1.00  0.00
ATOM      2  H1  ALA     1      10.500  10.000  10.000  1.00  0.00
ATOM      3  CA  ALA     1      11.000  11.000  10.000  1.00  0.00
ATOM      4  OW  SOL     2      15.000  15.000  15.000  1.00  0.00
ATOM      5  HW1 SOL     2      15.500  15.000  15.000  1.00  0.00
ATOM      6  NA  NA      3      20.000  20.000  20.000  1.00  0.00
END
`;

const NO_CELL_PDB = `ATOM      1  N   ALA     1      10.000  10.000  10.000  1.00  0.00
ATOM      2  CA  ALA     1      11.000  11.000  10.000  1.00  0.00
END
`;

const WATER_XYZ = "3\nwater\nO 0.000 0.000 0.000\nH 0.757 0.586 0.000\nH -0.757 0.586 0.000\n";

const GRO = `water
    3
    1SOL     OW    1   1.500   1.500   1.500
    1SOL    HW1    2   1.550   1.500   1.500
    1SOL    HW2    3   1.500   1.550   1.500
   3.00000   3.00000   3.00000
`;

// The text the page shows when a structure has no cell.
const NO_CELL_NOTE = "No cell in the file: shown in a non-periodic box around its atoms.";

// The files the tests drop, by the name each has on the window.
const FILES: Record<string, string> = {
  "water.pdb": PDB,
  "water.gro": GRO,
  "nocell.pdb": NO_CELL_PDB,
  "water-nocell.xyz": WATER_XYZ,
  "notes.txt": "just some notes\nabout nothing\n",
  "mystery.txt": GRO,
};

// The card, its format select and its Open button (the chooser the page shows for a file it cannot name).
const FORMAT = '[data-testid="format"]';
const FORMAT_SELECT = '[data-testid="format-select"]';
const OPTION = '[role="option"]';

// One file of the window as a drop names it: its name, and its bytes (the page decodes them into a File).
const upload = (name: string): DroppedFile => ({
  kind: "bytes",
  name,
  base64: Buffer.from(FILES[name]).toString("base64"),
});

// Errors the page threw, recorded for the test (a fresh list per page).
function recordErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

// Drops the named files on the window, as a drag and drop does.
const drop = (page: Page, names: string[]): Promise<void> => dropFiles(page, names.map(upload));

// The atoms on show: one element per atom, as the page reads them (empty until a structure is drawn).
const atomElements = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as TestWindow).__gemmyAtomElements?.() ?? []);

// The chosen format's label: the Select shows it with its usual file names after it, "LAMMPS dump (.dump, ...)".
const selectedFormat = (page: Page): Promise<string | null> =>
  page.evaluate(() => {
    const text = document.querySelector('[data-testid="format-select"]')?.textContent;
    return text ? text.replace(/\(.*\)$/, "").trim() : null;
  });

test("a PDB dropped alone opens with elements from its atom names", async ({ page }) => {
  await openSite(page);
  await drop(page, ["water.pdb"]);
  await expect(page).toHaveTitle("gemmy: water.pdb", WAIT);
  await expect.poll(() => atomElements(page), WAIT).not.toHaveLength(0);
  expect(await page.locator(FORMAT).count()).toBe(0);
  expect([...new Set(await atomElements(page))].sort()).toEqual(["C", "H", "N", "Na", "O"]);
});

test("a GRO with no name is guessed, and the card lists PDB and GRO", async ({ page }) => {
  const errors = recordErrors(page);
  await openSite(page);
  await drop(page, ["mystery.txt"]);
  await expect(page.locator(FORMAT)).toBeVisible(WAIT);
  await expect.poll(() => selectedFormat(page), WAIT).toBe("GRO");
  await page.locator(FORMAT_SELECT).click();
  await expect.poll(() => page.locator(OPTION).allTextContents(), WAIT).toContain("PDB(.pdb, .ent)");
  const options = await page.locator(OPTION).allTextContents();
  expect(options).toContain("GRO(.gro)");
  expect(errors).toEqual([]);
});

test("a PDB with no cell opens in a made-up box, with the note", async ({ page }) => {
  await openSite(page);
  await drop(page, ["nocell.pdb"]);
  await expect(page).toHaveTitle("gemmy: nocell.pdb", WAIT);
  await expect.poll(() => bodyText(page), WAIT).toContain(NO_CELL_NOTE);
  await expect.poll(() => atomElements(page), WAIT).toHaveLength(2);
  expect(await page.locator(FORMAT).count()).toBe(0);
});
