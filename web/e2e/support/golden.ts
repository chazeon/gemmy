// The golden steps of the browser suite: each page's run is recorded step by step (the driver's record: the page settles, the
// WebGL counters start, the action runs, the page settles, then the UI state is read). The steps are compared with
// tests/fixtures/browser/<page>/steps.json in the normalized form the Python test used (keys sorted, indent 1, non-ASCII
// escaped, Radix's generated ids as "radix-id"). renderer.txt names the renderer the goldens were drawn with; another
// renderer is a warning, as before. Regenerate deliberately with GEMMY_UPDATE_GOLDEN=1 and explain it in the commit.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { type Counts, glCounts, settle } from "./gl-counters";
import { closeExportMenu } from "./layout";

// The golden files of the browser suite (tests/fixtures/browser/<page>/).
const GOLDENS = path.resolve(__dirname, "../../../tests/fixtures/browser");

// One recorded step: its name, the WebGL calls it made, and the UI state the page shows plus the step's own reads.
export interface Step {
  name: string;
  draws: Counts;
  [key: string]: unknown;
}

// A Radix element's id is generated from a counter, so the stored id of a focused element is the stable token "radix-id".
const GENERATED_RADIX_ID = /^radix-_r_[0-9a-z]+_$/;

// The state the picture and the controls show (driver SNAP).
function snapshot(): Record<string, unknown> {
  const fileIsland = document.getElementById("file-island");
  const chevrons = [...document.querySelectorAll(".scroll-chevron")];
  const tools = document.getElementById("tools");
  const fileTrigger = document.querySelector('[data-testid="file-trigger"]');
  const pageTitle = document.querySelector('[data-testid="page-title"]');
  return {
    title: fileTrigger?.textContent?.trim() ?? pageTitle?.textContent ?? null,
    files: Number(fileIsland?.dataset.files ?? 0),
    menu: fileIsland?.dataset.menu ?? null,
    plus: document.querySelector('[data-testid="new-tab-button"]') !== null,
    chevrons: chevrons.filter((el) => el.getClientRects().length > 0).length,
    chevronsOutside: chevrons.filter((el) => {
      if (el.getClientRects().length === 0) return false;
      if (!tools || tools.getClientRects().length === 0) return true;
      const a = el.getBoundingClientRect();
      const b = tools.getBoundingClientRect();
      return !(
        a.left >= b.left - 0.5 &&
        a.right <= b.right + 0.5 &&
        a.top >= b.top - 0.5 &&
        a.bottom <= b.bottom + 0.5
      );
    }).length,
    zoom: document.getElementById("zoom-level")?.textContent ?? null,
    theme: document.documentElement.dataset.theme ?? null,
    dark: document.documentElement.classList.contains("dark"),
    lensAria: [...document.querySelectorAll("#lens-group [data-lens]")].map((b) => [
      (b as HTMLElement).dataset.lens ?? null,
      b.getAttribute("aria-pressed"),
    ]) as [string, string | null][],
    info: document.getElementById("info-body")?.textContent?.slice(0, 300) ?? null,
  };
}
// The Export menu, while it is open: the text of its items (driver MENU).
function openMenu(): { items: string[] } | null {
  const menu = document.getElementById("export-panel");
  if (!menu) return null;
  return { items: [...menu.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent?.trim() ?? "") };
}
// Records one step (driver record): the page settles, the counters start, the action runs, the page settles, then the state
// is read. An export menu the step leaves open is read into the step and shut.
export async function record(
  page: Page,
  steps: Step[],
  name: string,
  action: (() => Promise<void>) | null,
  extra: (() => Promise<Record<string, unknown>>) | null = null,
): Promise<void> {
  await settle(page);
  const before = await glCounts(page);
  if (action) await action();
  await settle(page);
  const after = await glCounts(page);
  const state = await page.evaluate(snapshot);
  const menu = await page.evaluate(openMenu);
  const step: Step = {
    name,
    draws: { clear: after.clear - before.clear, draw: after.draw - before.draw },
    ...state,
  };
  if (menu) {
    step.menu = menu;
    await closeExportMenu(page);
  }
  if (extra) Object.assign(step, await extra());
  steps.push(step);
}

// The steps as the goldens hold them: keys sorted, non-ASCII escaped as Python's json.dumps writes them (indent 1).
export function dumps(value: unknown): string {
  const sorted = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(sorted);
    if (node !== null && typeof node === "object") {
      return Object.fromEntries(
        Object.keys(node)
          .sort()
          .map((key) => [key, sorted((node as Record<string, unknown>)[key])]),
      );
    }
    return node;
  };
  return `${JSON.stringify(sorted(value), null, 1).replace(/[\u007f-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;
}

// The renderer of this launch (WEBGL_debug_renderer_info), as the goldens name it.
export function rendererOf(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (gl === null) return null;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    return info === null ? "renderer hidden" : String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
  });
}

// The steps as the goldens store them: a Radix id is the token "radix-id" (the old _golden_state), and an exported
// SVG's text is the file name "export-svg.svg" (the text is compared with that file, below).
function goldenState(steps: Step[]): { steps: Step[] } {
  return {
    steps: steps.map((step) => {
      const stored: Step = { ...step };
      if ("svg" in stored) stored.svg = SVG_FILE;
      for (const [key, value] of Object.entries(stored)) {
        if (typeof value === "string" && GENERATED_RADIX_ID.test(value)) stored[key] = "radix-id";
      }
      return stored;
    }),
  };
}

const SVG_FILE = "export-svg.svg";

// An SVG as stable text (tests/golden.py canonical_svg, run in the page for its DOMParser): one element per line, namespaces
// dropped, attributes sorted, whitespace-only text dropped. Two SVGs that draw the same elements give the same text.
function canonicalSvgInPage(text: string): string {
  const escapeText = (value: string): string =>
    value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#x27;");
  const lines: string[] = [];
  const walk = (element: Element, depth: number): void => {
    const pad = "  ".repeat(depth);
    const attrs = [...element.attributes]
      .filter((attr) => attr.name !== "xmlns" && !attr.name.startsWith("xmlns:"))
      .map((attr) => ({
        key: attr.namespaceURI === null ? attr.name : `{${attr.namespaceURI}}${attr.localName}`,
        name: attr.localName,
        value: attr.value,
      }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map((attr) => ` ${attr.name}="${escapeText(attr.value)}"`)
      .join("");
    // The element's text is the text before its first child element (ElementTree's .text); a leaf's is all of its text.
    let text = "";
    for (const node of element.childNodes) {
      if (node.nodeType === Node.ELEMENT_NODE) break;
      if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) text += node.textContent ?? "";
    }
    text = text.trim();
    const tag = element.localName;
    const children = [...element.children];
    if (children.length === 0) {
      lines.push(text ? `${pad}<${tag}${attrs}>${escapeText(text)}</${tag}>` : `${pad}<${tag}${attrs}/>`);
      return;
    }
    lines.push(`${pad}<${tag}${attrs}>${escapeText(text)}`);
    for (const child of children) walk(child, depth + 1);
    lines.push(`${pad}</${tag}>`);
  };
  walk(new DOMParser().parseFromString(text, "image/svg+xml").documentElement, 0);
  return `${lines.join("\n")}\n`;
}

// Compares a page's steps with its golden (tests/fixtures/browser/<page>/): the steps must match exactly. The renderer the
// goldens name is a warning when it differs, and then the SVG export is not compared (the traced SVG follows the renderer);
// otherwise the export's canonical text must match export-svg.svg (the old test_page_steps_match_golden).
export async function expectGolden(page: Page, testInfo: TestInfo, name: string, steps: Step[]): Promise<void> {
  const dir = path.join(GOLDENS, name);
  const actual = goldenState(steps);
  const renderer = (await rendererOf(page)) ?? "";
  const exported = steps.filter((step) => step.svg !== undefined).map((step) => String(step.svg));
  const svg = exported.length === 0 ? null : await page.evaluate(canonicalSvgInPage, exported[exported.length - 1]);
  if (process.env.GEMMY_UPDATE_GOLDEN === "1") {
    writeFileSync(path.join(dir, "steps.json"), dumps(actual), "utf8");
    writeFileSync(path.join(dir, "renderer.txt"), `${renderer}\n`, "utf8");
    if (svg !== null) writeFileSync(path.join(dir, SVG_FILE), svg, "utf8");
  }
  const expected = JSON.parse(readFileSync(path.join(dir, "steps.json"), "utf8")) as typeof actual;
  expect(JSON.parse(dumps(actual)), "the steps differ from the golden (GEMMY_UPDATE_GOLDEN=1 regenerates it)").toEqual(
    expected,
  );
  const goldenRenderer = readFileSync(path.join(dir, "renderer.txt"), "utf8").trim();
  if (renderer !== goldenRenderer) {
    testInfo.annotations.push({
      type: "warning",
      description: `${name}: the goldens were drawn by ${goldenRenderer}, this run by ${renderer}; the SVG export was not compared`,
    });
    return;
  }
  if (svg === null) return;
  expect(svg, "the SVG export differs from export-svg.svg (GEMMY_UPDATE_GOLDEN=1 regenerates it)").toBe(
    readFileSync(path.join(dir, SVG_FILE), "utf8"),
  );
}
