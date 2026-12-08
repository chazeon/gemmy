// The style panel on a structure tab, the phone sheet, and the hosted site's example page: the Playwright port of the
// "panel and example" group of the old tests/test_browser.py (deleted, git history) (its scenarios are the old scenario panel.mjs (deleted, git history) and structure.mjs,
// its page pieces the driver's start-screen, layout and edge-tab reads). Each test opens its own fresh page and reaches the
// state its check reads by running only the steps that state needs; each check is a plain expect. The golden run is the one
// test that records the page's whole run: its steps are compared with tests/fixtures/browser/<page>/steps.json (the goldens
// the Python suite reads). Waits are expect polls on the state the next check reads. The raw input (mouse, keys, touch) and
// the viewport and media emulation go through a Chromium CDP session, as the driver sent them, so the events match the
// goldens' draw counts.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type CDPSession, expect, type Page, type TestInfo } from "@playwright/test";
import { type PageName, pageUrl } from "./run-state";
import { EDGE_PEEK_PX, ISLAND_PX, LAYOUT_TOLERANCE_PX, PHONE_WIDTH_PX } from "./support/layout";
import { test as base } from "./support/test";
import { type TestWindow } from "./support/viewer-hooks";

const GOLDENS = path.resolve(__dirname, "../../tests/fixtures/browser");
// The page's frame counters and the blobs the export keeps (installed before each page's scripts, as the driver did).
interface Gl {
  clear: number;
  draw: number;
  instances: number;
}
interface Hooks extends TestWindow {
  __gl?: Gl;
  __blobs?: Blob[];
  __panel?: Record<string, (...args: unknown[]) => unknown>;
}
// A step as the goldens hold it: its name, the draw counts of the step, and what the page shows.
interface Step {
  name: string;
  draws: { clear: number; draw: number };
  [key: string]: unknown;
}
// An element of the page, by the path the driver's Tweakpane markup reads: a section's trigger, a folder by its title (or its
// text), a row of the folder (or of the dock) by its label, a numeric field of the row, a button by its text, or a CSS query.
interface Ref {
  section?: string;
  folder?: string;
  folderText?: string;
  label?: string;
  field?: number;
  text?: string;
  css?: string;
}
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}
interface Run {
  renderer: string;
  steps: Step[];
  layout: Record<string, Record<string, unknown>>;
  probes: Record<string, unknown>;
}

// The phone's island's top, the layout's tolerance and the edge tab's measures are in support/layout.ts (shared with the
// layout checks); this island's top is the panel's own.
const PHONE_ISLAND_TOP = 792;
const LAYOUT_VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800, mode: "wide" },
  { name: "phone", width: 393, height: 852, mode: "phone" },
] as const;
const WAIT_MS = 30_000;
const POLL_MS = 100;
const GALLERY_WAIT_MS = 120_000;
// A box is settled once it has held still for three polls, 60 ms apart (the driver's pressElement).
const STILL_TICKS = 3;
const SETTLE_TICK_MS = 60;
const QUIET_MS = 200;
const SETTLE_LIMIT_MS = 15_000;
const WINDOW_FOLDER = "Display box";
const WINDOW_INDEX = { a: 0, b: 1, c: 2 } as const;
const POLYHEDRON = "Si (O)";
const BOND = "O–Si";
const TAP_POINTS = [
  [0.5, 0.5],
  [0.4, 0.45],
  [0.6, 0.55],
  [0.3, 0.4],
  [0.7, 0.6],
  [0.5, 0.3],
  [0.5, 0.7],
  [0.3, 0.6],
  [0.7, 0.4],
] as const;
// The sections the dock lists, and the Python test's expectation of the first style sections on a structure tab.
const STYLE_SECTIONS = ["View", "Cell", "Atoms", "Bonds", "Shapes"];
const GENERATED_RADIX_ID = /^radix-_r_[0-9a-z]+_$/;

// Installed before a page's scripts (the driver's HOOK): the test flag, the WebGL counters, and the export blobs kept (so
// nothing is downloaded by the blob path). The instances are the frame's instanced draws since the last color clear.
function installHook(): void {
  const hooks = window as unknown as Hooks;
  hooks.__gemmyTest = true;
  const gl = { clear: 0, draw: 0, instances: 0 };
  hooks.__gl = gl;
  // Each call is counted before the real call runs. A frame starts with a color clear (a depth-only clear keeps the count);
  // drawElementsInstanced(mode, count, type, offset, instanceCount) and drawArraysInstanced(mode, first, count, instances).
  const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const hook = (name: string, onCall: (args: unknown[]) => void) => {
    const original = proto[name];
    proto[name] = function (this: unknown, ...args: unknown[]) {
      onCall(args);
      return original.apply(this, args);
    };
  };
  hook("clear", (args) => {
    gl.clear++;
    if ((args[0] as number) & 0x4000) gl.instances = 0; // COLOR_BUFFER_BIT
  });
  hook("drawElements", () => {
    gl.draw++;
  });
  hook("drawArrays", () => {
    gl.draw++;
  });
  hook("drawElementsInstanced", (args) => {
    gl.draw++;
    gl.instances += args[4] as number;
  });
  hook("drawArraysInstanced", (args) => {
    gl.draw++;
    gl.instances += args[3] as number;
  });
  hooks.__blobs = [];
  const createObjectURL = URL.createObjectURL;
  URL.createObjectURL = (blob: Blob | MediaSource) => {
    hooks.__blobs?.push(blob as Blob);
    return createObjectURL.call(URL, blob);
  };
}

// Installed on every page: the page's DOM reads of the Tweakpane panes and the dock, by a Ref (see Ref above). Each call
// returns what the driver's expressions returned, or null where the element is not there.
function installPanelApi(): void {
  type R = Ref;
  const boxOf = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom };
  };
  const sectionTrigger = (title: string): Element | null =>
    [...document.querySelectorAll('#inspector [data-slot="collapsible-trigger"]')].find(
      (b) => b.querySelector("span.truncate")?.textContent?.trim() === title,
    ) ?? null;
  const folderOf = (title: string): Element | null =>
    [...document.querySelectorAll("#inspector .tp-fldv")].find(
      (f) => (f.querySelector(":scope > .tp-fldv_b") as HTMLElement | null)?.title === title,
    ) ?? null;
  const folderTextOf = (text: string): Element | null =>
    [...document.querySelectorAll("#inspector .tp-fldv")].find(
      (f) => f.querySelector(":scope > .tp-fldv_b > .tp-fldv_t")?.textContent?.trim() === text,
    ) ?? null;
  const rowOf = (scope: Element | Document, label: string): Element | null => {
    const rows =
      scope === document
        ? document.querySelectorAll("#inspector .tp-lblv")
        : (scope as Element).querySelectorAll(".tp-lblv");
    return [...rows].find((r) => r.querySelector(".tp-lblv_l")?.textContent?.trim() === label) ?? null;
  };
  const numeric = (el: Element) => [...el.querySelectorAll("input")].filter((i) => /^-?[0-9.]+$/.test(i.value));
  const resolve = (ref: R): Element | null => {
    let el: Element | null = null;
    if (ref.section !== undefined) {
      el = sectionTrigger(ref.section);
      if (el === null) return null;
    } else if (ref.folder !== undefined) {
      el = folderOf(ref.folder);
      if (el === null) return null;
    } else if (ref.folderText !== undefined) {
      el = folderTextOf(ref.folderText);
      if (el === null) return null;
    }
    if (ref.label !== undefined) {
      el = rowOf(el ?? document, ref.label);
      if (el === null) return null;
    }
    if (ref.field !== undefined) {
      if (el === null) return null;
      el = numeric(el)[ref.field] ?? null;
    }
    if (ref.text !== undefined) {
      if (el === null) return null;
      el = [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === ref.text) ?? null;
    }
    if (ref.css !== undefined) el = (el ?? document).querySelector(ref.css);
    return el;
  };
  const api = {
    exists: (ref: R) => resolve(ref) !== null,
    value: (ref: R) => {
      const el = resolve(ref);
      if (el === null) return null;
      if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) return el.value;
      return el.textContent;
    },
    text: (ref: R) => resolve(ref)?.textContent ?? null,
    attr: (ref: R, name: string) => resolve(ref)?.getAttribute(name) ?? null,
    has: (ref: R, name: string) => resolve(ref)?.hasAttribute(name) ?? false,
    cls: (ref: R, name: string) => resolve(ref)?.classList.contains(name) ?? false,
    rect: (ref: R) => {
      const el = resolve(ref);
      return el === null ? null : boxOf(el);
    },
    height: (ref: R) => resolve(ref)?.getBoundingClientRect().height ?? 0,
    center: (ref: R) => {
      const el = resolve(ref);
      if (el === null) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    checked: (ref: R) => (resolve(ref) as HTMLInputElement | null)?.checked ?? null,
    disabled: (ref: R) => (resolve(ref) as HTMLInputElement | null)?.disabled ?? null,
    display: (ref: R) => {
      const el = resolve(ref);
      return el === null ? null : getComputedStyle(el).display;
    },
    focus: (ref: R, preventScroll: boolean) => (resolve(ref) as HTMLElement | null)?.focus({ preventScroll }),
    select: (ref: R) => (resolve(ref) as HTMLInputElement | null)?.select(),
    blur: (ref: R) => (resolve(ref) as HTMLElement | null)?.blur(),
    click: (ref: R) => (resolve(ref) as HTMLElement | null)?.click(),
    scroll: (ref: R) => resolve(ref)?.scrollIntoView({ block: "nearest" }),
    setSelect: (ref: R, value: string) => {
      const select = resolve(ref) as HTMLSelectElement | null;
      if (select === null) return;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    },
    texts: (css: string) => [...document.querySelectorAll(css)].map((el) => el.textContent?.trim() ?? ""),
    activeId: () => document.activeElement?.id ?? null,
    hash: () => location.hash,
    shareWritePending: () => (window as Hooks).__gemmyShare?.pending() ?? null,
    dock: () => document.documentElement.dataset.dock ?? null,
    mode: () => document.documentElement.dataset.mode ?? null,
    innerWidth: () => innerWidth,
    finishAnimations: (ref: R) =>
      resolve(ref)
        ?.getAnimations()
        .forEach((animation) => {
          animation.finish();
        }),
    finishAll: () =>
      document.getAnimations().forEach((animation) => {
        animation.finish();
      }),
    pickItem: (label: string) => {
      const item = [...document.querySelectorAll('[data-slot="dropdown-menu-content"] [role="menuitem"]')].find((el) =>
        el.textContent?.trim().startsWith(label),
      ) as HTMLElement | undefined;
      if (item === undefined) throw new Error(`no export item ${label}`);
      item.click();
      return true;
    },
  };
  (window as unknown as Hooks).__panel = api as unknown as Hooks["__panel"];
}

// The page's frame counters.
function glCounts(): Gl {
  const gl = (window as unknown as Hooks).__gl;
  return gl === undefined ? { clear: 0, draw: 0, instances: 0 } : { ...gl };
}

// The UI state the picture and the controls show (the driver's SNAP).
function snap(): Record<string, unknown> {
  const fileIsland = document.getElementById("file-island");
  const chevrons = [...document.querySelectorAll(".scroll-chevron")].filter((el) => el.getClientRects().length > 0);
  const chevronsOutside = [...document.querySelectorAll(".scroll-chevron")].filter((el) => {
    if (el.getClientRects().length === 0) return false;
    const tools = document.getElementById("tools");
    if (!tools || tools.getClientRects().length === 0) return true;
    const a = el.getBoundingClientRect();
    const b = tools.getBoundingClientRect();
    return !(a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5);
  });
  const trigger = document.querySelector('[data-testid="file-trigger"]');
  const pageTitle = document.querySelector('[data-testid="page-title"]');
  return {
    title: trigger?.textContent?.trim() ?? pageTitle?.textContent ?? null,
    files: Number(fileIsland?.dataset.files ?? 0),
    menu: fileIsland?.dataset.menu ?? null,
    plus: !!document.querySelector('[data-testid="new-tab-button"]'),
    chevrons: chevrons.length,
    chevronsOutside: chevronsOutside.length,
    zoom: document.getElementById("zoom-level")?.textContent ?? null,
    theme: document.documentElement.dataset.theme ?? null,
    dark: document.documentElement.classList.contains("dark"),
    lensAria: [...document.querySelectorAll("#lens-group [data-lens]")].map((b) => [
      (b as HTMLElement).dataset.lens,
      b.getAttribute("aria-pressed"),
    ]),
    info: document.getElementById("info-body")?.textContent?.slice(0, 300) ?? null,
  };
}

// The export menu's items while it is open, or null when it is shut.
function menuState(): { items: string[] } | null {
  const menu = document.getElementById("export-panel");
  if (!menu) return null;
  return { items: [...menu.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent?.trim() ?? "") };
}

// The layout the top bar and the menu must have (the driver's LAYOUT, read at each viewport).
function layoutRead(): Record<string, unknown> {
  const shown = (el: Element) => el.getClientRects().length > 0;
  const center = (el: Element) => {
    const r = el.getBoundingClientRect();
    return (r.top + r.bottom) / 2;
  };
  const spread = (els: Element[]) => {
    const ys = els.map(center);
    return ys.length ? Math.max(...ys) - Math.min(...ys) : 0;
  };
  const shownAll = (selector: string) => [...document.querySelectorAll(selector)].filter(shown);
  const menuControls = shownAll("#file-island button, #file-island a");
  const toolControls = shownAll("#tools button");
  const rowControls = shownAll("#lens-column button, #lens-column output");
  const items = shownAll("#export-panel");
  const boxOf = (el: Element | null) => {
    if (!el || !shown(el)) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  };
  const toolsEdges = () => {
    const tools = document.getElementById("tools");
    if (!tools || !shown(tools)) return { left: false, right: false };
    return {
      left: tools.scrollLeft > 2,
      right: tools.scrollLeft + tools.clientWidth < tools.scrollWidth - 2,
    };
  };
  const fileIsland = document.getElementById("file-island");
  const fileContent = fileIsland ? shownAll("#file-island *") : [];
  const islandBox = boxOf(fileIsland);
  const lastChild = fileIsland?.lastElementChild;
  const padding = fileIsland
    ? parseFloat(getComputedStyle(fileIsland).paddingLeft) +
      parseFloat(getComputedStyle(fileIsland).paddingRight) +
      (lastChild ? parseFloat(getComputedStyle(lastChild).marginRight) : 0)
    : 0;
  const box = items.reduce(
    (u, el) => {
      const r = el.getBoundingClientRect();
      return {
        left: Math.min(u.left, r.left),
        top: Math.min(u.top, r.top),
        right: Math.max(u.right, r.right),
        bottom: Math.max(u.bottom, r.bottom),
      };
    },
    { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
  );
  const ui = document.getElementById("ui");
  return {
    viewport: { width: innerWidth, height: innerHeight },
    rows: ui ? getComputedStyle(ui).gridTemplateRows.trim().split(/\s+/).length : 0,
    areaRows: ui ? (getComputedStyle(ui).gridTemplateAreas.match(/"[^"]*"/g) || []).length : 0,
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    controls: { menu: menuControls.length, tools: toolControls.length, row: rowControls.length },
    spread: {
      menu: spread(menuControls),
      tools: spread(toolControls),
      topBar: spread([...menuControls, ...toolControls]),
      row: spread(rowControls),
    },
    menuBox: items.length ? box : null,
    spacing: (() => {
      const chevron = document.querySelector('[data-testid="file-trigger"] svg:last-of-type');
      const rule = document.querySelector('#file-island [role="separator"]');
      const icon = document.querySelector('[data-testid="new-tab-button"] svg');
      if (!chevron || !rule || !icon || !shown(icon)) return null;
      const c = chevron.getBoundingClientRect();
      const r = rule.getBoundingClientRect();
      const i = icon.getBoundingClientRect();
      return {
        chevronToRule: r.left - c.right,
        ruleToPlus: i.left - r.right,
        plusToEdge: (fileIsland?.getBoundingClientRect().right ?? 0) - i.right,
      };
    })(),
    fileIsland: islandBox
      ? {
          ...islandBox,
          width: islandBox.right - islandBox.left,
          padding,
          content:
            Math.max(...fileContent.map((el) => el.getBoundingClientRect().right)) -
            Math.min(...fileContent.map((el) => el.getBoundingClientRect().left)),
        }
      : null,
    toolsEdges: toolsEdges(),
    chevrons: shownAll(".scroll-chevron").map((el) => {
      const r = el.getBoundingClientRect();
      const t = (document.getElementById("tools") as Element).getBoundingClientRect();
      return {
        side: el.classList.contains("scroll-chevron-left") ? "left" : "right",
        inside:
          r.left >= t.left - 0.5 && r.right <= t.right + 0.5 && r.top >= t.top - 0.5 && r.bottom <= t.bottom + 0.5,
      };
    }),
    tools: boxOf(document.getElementById("tools")),
    gap: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gap")),
  };
}

// The top bar's two rows with the dock open (ROWS).
function rowsRead(): Record<string, unknown> {
  const shown = (el: Element) => el.getClientRects().length > 0;
  const boxOf = (els: Element[]) => {
    const rects = els.filter(shown).map((el) => el.getBoundingClientRect());
    if (rects.length === 0) return null;
    const centers = rects.map((r) => (r.top + r.bottom) / 2);
    return {
      top: Math.min(...rects.map((r) => r.top)),
      bottom: Math.max(...rects.map((r) => r.bottom)),
      spread: Math.max(...centers) - Math.min(...centers),
    };
  };
  const ui = document.getElementById("ui");
  return {
    rows: ui ? getComputedStyle(ui).gridTemplateRows.trim().split(/\s+/).length : 0,
    areaRows: ui ? (getComputedStyle(ui).gridTemplateAreas.match(/"[^"]*"/g) || []).length : 0,
    tools: boxOf([...document.querySelectorAll("#tools button")]),
    title: boxOf([...document.querySelectorAll("#file-island button, #file-island a, #export-area button")]),
  };
}

// The edge tab's media conditions of the rules that peek it (a translate-x of 4 px), read from the stylesheets.
function peekMedia(): string[] {
  const found: string[] = [];
  const walk = (rules: CSSRuleList, media: string) => {
    for (const rule of rules) {
      if ("style" in rule && (rule as CSSStyleRule).style) {
        if ((rule as CSSStyleRule).style.getPropertyValue("--tw-translate-x") === "4px") found.push(media);
      } else if ("cssRules" in rule) {
        const grouped = rule as CSSGroupingRule & { conditionText?: string };
        walk(grouped.cssRules, grouped.conditionText ?? media);
      }
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      walk(sheet.cssRules, "");
    } catch {
      // A cross-origin sheet (a font's) has no readable rules: it is skipped.
    }
  }
  return found;
}

// The edge tab at the desktop width (EDGE_TAB): its box, the viewport's width, its icons, whether a point at the last pixel
// column is the tab, its keyboard focus-visible state, and the dock's left edge (null when the dock is shut).
function edgeTabRead(): Record<string, unknown> {
  const tab = document.getElementById("inspector-tab") as HTMLElement;
  const r = tab.getBoundingClientRect();
  const dock = document.getElementById("inspector");
  return {
    box: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
    viewportWidth: innerWidth,
    icons: [...tab.querySelectorAll("svg")].map((svg) => ({
      name: [...svg.classList].find((name) => name.startsWith("lucide-")) ?? null,
      width: svg.getBoundingClientRect().width,
    })),
    hitAtEdge: tab.contains(document.elementFromPoint(innerWidth - 1, (r.top + r.bottom) / 2)),
    focusVisible: tab.matches(":focus-visible"),
    dock: dock && document.documentElement.dataset.dock === "open" ? dock.getBoundingClientRect().left : null,
  };
}

// The start screen's cover (COVER): its home box, the viewport, and the island layer's grid rows.
function coverRead(): Record<string, unknown> {
  const home = (document.getElementById("home") as Element).getBoundingClientRect();
  const ui = document.getElementById("ui");
  return {
    viewport: { width: innerWidth, height: innerHeight },
    home: { top: home.top, left: home.left, right: home.right, bottom: home.bottom },
    rows: ui ? getComputedStyle(ui).gridTemplateRows.trim().split(/\s+/).length : 0,
    areaRows: ui ? (getComputedStyle(ui).gridTemplateAreas.match(/"[^"]*"/g) || []).length : 0,
  };
}

// The Periodic checkboxes' and the From boxes' right edges (the Cell section), to a tenth of a pixel.
function measureAlign(): { checks: number[]; boxes: number[] } {
  const row = (label: string) =>
    [...document.querySelectorAll("#inspector .tp-lblv")].find(
      (r) => r.querySelector(".tp-lblv_l")?.textContent?.trim() === label,
    );
  const periodic = row("Periodic");
  const from = row("From");
  const checks = [...(periodic?.querySelectorAll(".gemmy-check .tp-ckbv_w") ?? [])].map(
    (el) => Math.round(el.getBoundingClientRect().right * 10) / 10,
  );
  const boxes = [...(from?.querySelectorAll("input") ?? [])]
    .filter((i) => /^-?[0-9.]+$/.test(i.value))
    .map((el) => Math.round(el.getBoundingClientRect().right * 10) / 10);
  return { checks, boxes };
}

// The dock's scroll box: its widths and what sticks out of it (outside its edges, outside any popover).
function scrollProbe(): Record<string, unknown> {
  const box = document.querySelector('#inspector [data-slot="sidebar-content"]') as Element;
  const right = box.getBoundingClientRect().right;
  const left = box.getBoundingClientRect().left;
  const outside = [...box.querySelectorAll("*")]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.right > right + 0.5 || r.left < left - 0.5) && !el.closest(".tp-popv");
    })
    .map((el) => String((el as HTMLElement).className).slice(0, 40) || el.tagName);
  return {
    scrollWidth: (box as HTMLElement).scrollWidth,
    clientWidth: (box as HTMLElement).clientWidth,
    scrollLeft: (box as HTMLElement).scrollLeft,
    outside: outside.slice(0, 8),
  };
}

// The bond rows the dock lists, and whether the last one is expanded and the draft is shut (the bond-draft probe).
function bondDraftProbe(): Record<string, unknown> {
  const bonds = [...document.querySelectorAll("#inspector .tp-fldv")].filter((f) =>
    f.querySelector(".tp-fldv_t")?.textContent?.includes("–"),
  );
  const last = bonds[bonds.length - 1];
  const draft = [...document.querySelectorAll("#inspector .tp-fldv")].find(
    (f) => (f.querySelector(":scope > .tp-fldv_b") as HTMLElement | null)?.title === "New bond",
  );
  return {
    titles: bonds.map((f) => f.querySelector(".tp-fldv_t")?.textContent?.trim() ?? ""),
    expanded: last.classList.contains("tp-fldv-expanded"),
    draftOpen: !!draft,
  };
}

// The color-scheme row of the Atoms section is a select, a combobox or a button (structure.mjs's SCHEME_CONTROL).
function schemeControlShown(): boolean {
  const row = [...document.querySelectorAll("#inspector .tp-lblv")].find(
    (r) => r.querySelector(".tp-lblv_l")?.textContent?.trim() === "Color scheme",
  );
  return row ? row.querySelector('select, [role="combobox"], button') !== null : false;
}

// The section titles the dock lists.
function sectionTitles(): string[] {
  return [...document.querySelectorAll('#inspector [data-slot="collapsible-trigger"] span.truncate')].map(
    (s) => s.textContent?.trim() ?? "",
  );
}

// Drops files fetched from the drop folder beside the page: each is [path under drop/, the name it is dropped as].
async function dropInPage({ files, base }: { files: [string, string][]; base: string }): Promise<boolean> {
  const transfer = new DataTransfer();
  for (const [file, name] of files) {
    const text = await (await fetch(new URL(`drop/${file}`, base))).text();
    transfer.items.add(new File([text], name, { type: "text/plain" }));
  }
  window.dispatchEvent(new DragEvent("drop", { dataTransfer: transfer, bubbles: true, cancelable: true }));
  return true;
}

// The viewer's text of the last export blob.
async function lastBlobText(): Promise<string> {
  const blobs = (window as unknown as Hooks).__blobs ?? [];
  return blobs[blobs.length - 1].text();
}

// The start screen is ready when every gallery thumbnail is in, and the page has revealed (its first tab is shown and the
// fonts are in). The driver waited for both before it read the start screen.
function startScreenReady(): boolean {
  const cards = document.querySelectorAll("#examples-grid .example");
  const thumbs = document.querySelectorAll("#examples-grid .thumb img");
  const galleryReady = cards.length > 0 && thumbs.length === cards.length;
  const revealed = !document.body.classList.contains("booting") && document.fonts.status === "loaded";
  return galleryReady && revealed;
}

// The keys of a box the goldens hold (a golden's rect names only these).
function pick<K extends keyof Box>(box: Box | null, keys: readonly K[]): Pick<Box, K> | null {
  if (box === null) return null;
  return Object.fromEntries(keys.map((key) => [key, box[key]])) as Pick<Box, K>;
}

// Rounds a float as the goldens do (six decimals, no negative zero), and sorts keys for writing a golden.
function normalize(value: unknown): unknown {
  if (typeof value === "number") {
    const rounded = Math.round(value * 1e6) / 1e6;
    return rounded === 0 ? 0 : rounded;
  }
  if (Array.isArray(value)) return value.map(normalize);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, normalize(item)]),
    );
  }
  return value;
}
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as object)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

// The steps as stored (the golden's form): the SVG and the Radix element ids are replaced by their stable tokens.
function goldenState(steps: Step[]): { steps: Step[] } {
  return {
    steps: steps.map((step) => {
      const stored: Step = { ...step };
      for (const [key, value] of Object.entries(stored)) {
        if (typeof value === "string" && GENERATED_RADIX_ID.test(value)) stored[key] = "radix-id";
      }
      return normalize(stored) as Step;
    }),
  };
}

// The layout's failures, as the Python test reported them (each names what it measured).
function gridRowFailures(where: string, tracks: number, declared: number, want: number): string[] {
  const failures: string[] = [];
  if (tracks !== declared)
    failures.push(`${where}: the island layer has ${tracks} grid rows but declares ${declared} (an implicit row)`);
  if (declared !== want) failures.push(`${where}: the island layer declares ${declared} grid rows, not ${want}`);
  return failures;
}

function edgeTabFailures(edge: Record<string, unknown>): string[] {
  type Box = { left: number; right: number; top: number; bottom: number; width: number; height: number };
  type Icons = { name: string | null; width: number }[];
  const rest = edge.rest as { box: Box; viewportWidth: number; icons: Icons; hitAtEdge: boolean };
  const hover = edge.hover as { box: Box; viewportWidth: number };
  const focused = edge.focused as { box: Box; viewportWidth: number; focusVisible: boolean };
  const open = edge.open as { box: Box; icons: Icons; dock: number | null };
  const peekMediaFound = edge.peekMedia as string[];
  const failures: string[] = [];
  const overhang = rest.box.right - rest.viewportWidth;
  if (Math.abs(overhang - EDGE_PEEK_PX) > LAYOUT_TOLERANCE_PX)
    failures.push(
      `desktop: the edge tab at rest reaches ${overhang.toFixed(1)} px past the edge, not ${EDGE_PEEK_PX} px`,
    );
  const names = rest.icons.map((icon) => icon.name);
  if (JSON.stringify(names) !== JSON.stringify(["lucide-chevron-left", "lucide-sliders-horizontal"]))
    failures.push(`desktop: the edge tab at rest shows the icons ${JSON.stringify(names)}`);
  if (Math.abs(rest.box.height - ISLAND_PX) > LAYOUT_TOLERANCE_PX)
    failures.push(`desktop: the edge tab is ${rest.box.height.toFixed(1)} px high, not the island's ${ISLAND_PX} px`);
  if (!rest.hitAtEdge) failures.push("desktop: the edge tab at rest does not take a press at the screen's edge");
  for (const [name, state] of [
    ["hover", hover],
    ["keyboard focus", focused],
  ] as const) {
    if (Math.abs(state.box.right - state.viewportWidth) > LAYOUT_TOLERANCE_PX)
      failures.push(`desktop: the edge tab on ${name} ends at ${state.box.right.toFixed(1)} px, not the edge`);
  }
  if (JSON.stringify(peekMediaFound) !== JSON.stringify(["(hover: hover)"]))
    failures.push(`desktop: the edge tab's peek is in the media ${JSON.stringify(peekMediaFound)}, not (hover: hover)`);
  if (!focused.focusVisible) failures.push("desktop: the edge tab did not take a keyboard focus-visible");
  const openNames = open.icons.map((icon) => icon.name);
  if (JSON.stringify(openNames) !== JSON.stringify(["lucide-chevron-right"]))
    failures.push(`desktop: the open edge tab shows the icons ${JSON.stringify(openNames)}`);
  if (Math.abs(open.box.height - ISLAND_PX) > LAYOUT_TOLERANCE_PX)
    failures.push(`desktop: the open edge tab is ${open.box.height.toFixed(1)} px high, not ${ISLAND_PX} px`);
  if (open.dock === null || Math.abs(open.box.right - open.dock) > LAYOUT_TOLERANCE_PX)
    failures.push(
      `desktop: the open edge tab does not sit at the dock's left side (${JSON.stringify(open.box)}, dock ${open.dock})`,
    );
  return failures;
}

// Every layout check of the Python test (_layout_failures), over the layout read at both viewports.
function layoutFailures(layout: Record<string, Record<string, unknown>>): string[] {
  // The layout read is the page's own JSON tree (page-side measures of many shapes); each check reads the fields it names.
  // biome-ignore lint/suspicious/noExplicitAny: a JSON tree of the page's own measures, read field by field
  type Shot = Record<string, any>;
  const failures: string[] = [];
  const desktop = layout.desktop as Shot;
  const phone = layout.phone as Shot;
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    if (shot.open.viewport.width !== (name === "phone" ? PHONE_WIDTH_PX : 1280))
      failures.push(`${name}: the open viewport is ${shot.open.viewport.width} px wide`);
    if (shot.open.scrollWidth > shot.open.viewport.width)
      failures.push(`${name}: the page scrolls sideways (${shot.open.scrollWidth} px wide)`);
    for (const island of ["menu", "tools"]) {
      const spread = shot.shut.spread[island];
      if (spread > LAYOUT_TOLERANCE_PX)
        failures.push(`${name}: the ${island} island's controls are ${spread.toFixed(2)} px off one center line`);
    }
  }
  const spread = desktop.shut.spread.topBar;
  if (spread > LAYOUT_TOLERANCE_PX)
    failures.push(`desktop: the top bar's controls are ${spread.toFixed(2)} px off one center line`);
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    const unfolded = shot.unfolded;
    if (unfolded.controls.row < 2) failures.push(`${name}: the lens and zoom row shows no controls when unfolded`);
    if (unfolded.spread.row > LAYOUT_TOLERANCE_PX)
      failures.push(
        `${name}: the lens and zoom row's controls are ${unfolded.spread.row.toFixed(2)} px off one center line`,
      );
  }
  const rows = desktop.dock;
  const tools = rows.tools;
  const title = rows.title;
  if (tools === null || title === null) {
    failures.push("desktop, dock open: a top-bar row has no controls");
  } else {
    if (!(tools.bottom <= title.top || title.bottom <= tools.top))
      failures.push(
        `desktop, dock open: the toolbar row and the title row overlap (${JSON.stringify(tools)} and ${JSON.stringify(title)})`,
      );
    for (const [name, row] of [
      ["toolbar", tools],
      ["title", title],
    ] as const) {
      if (row.spread > LAYOUT_TOLERANCE_PX)
        failures.push(
          `desktop, dock open: the ${name} row's controls are ${row.spread.toFixed(2)} px off one center line`,
        );
    }
  }
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    for (const state of ["shut", "unfolded", "open"] as const) {
      failures.push(...gridRowFailures(`${name}, ${state}`, shot[state].rows, shot[state].areaRows, 3));
    }
  }
  failures.push(...gridRowFailures("desktop, dock open", desktop.dock.rows, desktop.dock.areaRows, 4));
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    for (const state of ["shut", "unfolded", "open"] as const) {
      const files = shot[state].fileIsland;
      const toolsBox = shot[state].tools;
      if (files === null || toolsBox === null) continue;
      if (
        files.left < toolsBox.right &&
        toolsBox.left < files.right &&
        files.top < toolsBox.bottom &&
        toolsBox.top < files.bottom
      )
        failures.push(
          `${name} (${state}): the file island ${JSON.stringify(files)} overlaps the toolbar island ${JSON.stringify(toolsBox)}`,
        );
    }
  }
  const shut = desktop.shut;
  if (shut.fileIsland !== null && shut.tools !== null) {
    const gap = shut.gap;
    if (shut.fileIsland.right > shut.tools.left - gap + LAYOUT_TOLERANCE_PX)
      failures.push(
        `desktop: the file island ends at ${shut.fileIsland.right.toFixed(1)} px, past the toolbar's left edge ${shut.tools.left.toFixed(1)} px less the ${gap} px gap`,
      );
  }
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    const files = shot.shut.fileIsland;
    if (files !== null && files.bottom - files.top > 60)
      failures.push(`${name}: the file island is ${(files.bottom - files.top).toFixed(1)} px tall`);
  }
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    const island = shot.shut.fileIsland;
    if (island === null) {
      failures.push(`${name}: the file island is not drawn`);
      continue;
    }
    const slack = island.width - island.content - island.padding;
    if (slack > LAYOUT_TOLERANCE_PX)
      failures.push(
        `${name}: the file island is ${island.width.toFixed(1)} px for ${island.content.toFixed(1)} px of content and ${island.padding} px of padding`,
      );
  }
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    const drawn = (shot.shut.chevrons as { side: string }[]).map((c) => c.side).sort();
    const more = Object.entries(shot.shut.toolsEdges as Record<string, boolean>)
      .filter(([, on]) => on)
      .map(([side]) => side)
      .sort();
    if (JSON.stringify(drawn) !== JSON.stringify(more))
      failures.push(
        `${name}: the toolbar's chevrons are on ${JSON.stringify(drawn)}, but its edges with more are ${JSON.stringify(more)}`,
      );
    if (!(shot.shut.chevrons as { inside: boolean }[]).every((c) => c.inside))
      failures.push(`${name}: a toolbar chevron sits outside the toolbar island`);
  }
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    const box = shot.open.menuBox;
    const size = shot.open.viewport;
    if (box === null) failures.push(`${name}: the menu did not open`);
    else if (box.left < 0 || box.top < 0 || box.right > size.width || box.bottom > size.height)
      failures.push(`${name}: the menu's box ${JSON.stringify(box)} is not on the ${size.width}x${size.height} screen`);
  }
  failures.push(...edgeTabFailures(desktop.edgeTab));
  return failures;
}

// The test's own wait helpers. Every one is a poll on a page read, and the failure names what it waited for.
async function call<T>(page: Page, method: string, ...args: unknown[]): Promise<T> {
  return (await page.evaluate(
    ({ method, args }) => {
      const api = (window as unknown as Hooks).__panel;
      if (api === undefined) throw new Error("the panel api is not installed");
      return api[method](...args);
    },
    { method, args },
  )) as T;
}

// The run's context: the page, its raw input session, the steps and the probes, and where downloads are kept.
interface Ctx {
  page: Page;
  cdp: CDPSession;
  base: string;
  testInfo: TestInfo;
  steps: Step[];
  probes: Record<string, unknown>;
}

const s = (ctx: Ctx, method: string, params?: object) => ctx.cdp.send(method as never, params as never);

async function glCount(page: Page): Promise<Gl> {
  return page.evaluate(glCounts);
}

// Waits until the page has stopped drawing: its counters have held still for QUIET_MS (the driver's settle).
async function settle(page: Page): Promise<void> {
  let last = "";
  let quietSince = Date.now();
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await glCount(page));
        if (now !== last) {
          last = now;
          quietSince = Date.now();
          return false;
        }
        return Date.now() - quietSince >= QUIET_MS;
      },
      { message: "the page kept drawing", timeout: SETTLE_LIMIT_MS, intervals: [POLL_MS] },
    )
    .toBe(true);
}

// The next frame has drawn what was changed before the call (two animation frames).
async function nextFrame(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok()))));
}

// The dock is shut or open: the state the page says at once, with the slide's transitions finished (the driver's waitForDock).
async function waitForDock(page: Page, open: boolean): Promise<void> {
  await expect
    .poll(() => call<string | null>(page, "dock"), {
      message: `the dock to be ${open ? "open" : "shut"}`,
      timeout: WAIT_MS,
    })
    .toBe(open ? "open" : "shut");
  await call(page, "finishAll");
}

async function dockIsOpen(page: Page): Promise<boolean> {
  return (await call<string | null>(page, "dock")) === "open";
}

// A press and a release at the center of an element, as a mouse makes them (the driver's mouseClick: no wait for a still box).
async function mouseClick(ctx: Ctx, ref: Ref): Promise<void> {
  const at = await call<{ x: number; y: number }>(ctx.page, "center", ref);
  await s(ctx, "Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await s(ctx, "Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: at.x,
    y: at.y,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  await s(ctx, "Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: at.x,
    y: at.y,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

// A press on an element once its box has stopped moving (Tweakpane and the dock animate their folds): the element is
// scrolled into the dock first, as a user scrolls to it (the driver's pressElement).
async function press(ctx: Ctx, ref: Ref): Promise<void> {
  const { page } = ctx;
  await call(page, "scroll", ref);
  let previous = "";
  let still = 0;
  await expect
    .poll(
      async () => {
        const rect = await call<Box | null>(page, "rect", ref);
        const box = rect === null ? "" : [rect.left, rect.top, rect.width, rect.height].join(",");
        still = box === previous && (rect?.height ?? 0) > 0 ? still + 1 : 0;
        previous = box;
        return still >= STILL_TICKS;
      },
      { message: `a settled box to press: ${JSON.stringify(ref)}`, timeout: 6_000, intervals: [SETTLE_TICK_MS] },
    )
    .toBe(true);
  await mouseClick(ctx, ref);
}

// Waits for a page read to hold a value (a poll, so the next check reads the state it wants).
async function waitValue<T>(page: Page, what: string, method: string, args: unknown[], want: T): Promise<void> {
  await expect.poll(() => call<T>(page, method, ...args), { message: what, timeout: WAIT_MS }).toEqual(want);
}

// A folder open, if it is shut, and its body drawn at a height that has held still (the driver's openFolder).
async function openFolder(ctx: Ctx, title: string): Promise<void> {
  const ref: Ref = { folder: title };
  if (!(await call<boolean>(ctx.page, "cls", ref, "tp-fldv-expanded"))) {
    await press(ctx, { folder: title, css: ".tp-fldv_b" });
  }
  let last = -1;
  await expect
    .poll(
      async () => {
        const height = await call<number>(ctx.page, "height", { folder: title, css: ".tp-fldv_c" });
        const drawn = height > 0 && height === last;
        last = height;
        return drawn;
      },
      { message: `the ${title} folder to open`, timeout: 6_000, intervals: [50] },
    )
    .toBe(true);
}

// A color's picker, opened by a press on its swatch when shut; its popover is drawn while it is open.
async function openColorPicker(ctx: Ctx, folderTitle: string, label: string): Promise<void> {
  const shutPicker = !(await call<boolean>(
    ctx.page,
    "cls",
    { folder: folderTitle, label, css: ".tp-popv" },
    "tp-popv-v",
  ));
  if (shutPicker) await press(ctx, { folder: folderTitle, label, css: ".tp-colswv_b" });
  await expect
    .poll(() => call<number>(ctx.page, "height", { folder: folderTitle, label, css: ".tp-popv" }), {
      message: `the ${label} picker to open`,
      timeout: WAIT_MS,
    })
    .toBeGreaterThan(0);
}

async function waitCompiled(page: Page): Promise<void> {
  await expect
    .poll(() => call<boolean>(page, "exists", { css: "#inspector[data-compiling]" }), {
      message: "the dock's compile to end",
      timeout: WAIT_MS,
    })
    .toBe(false);
}

// Types a value into a field (a press focuses it, its text is selected); nothing commits yet.
async function enterText(ctx: Ctx, ref: Ref, text: string): Promise<void> {
  await press(ctx, ref);
  await call(ctx.page, "select", ref);
  await s(ctx, "Input.insertText", { text });
}

// An accepted edit: Enter commits it, and the frame is drawn again once the dock's compile has run.
async function commitField(ctx: Ctx, ref: Ref, text: string): Promise<void> {
  await enterText(ctx, ref, text);
  const before = (await glCount(ctx.page)).draw;
  await pressEnter(ctx);
  await expect
    .poll(async () => (await glCount(ctx.page)).draw, { message: `the scene after ${text}`, timeout: WAIT_MS })
    .toBeGreaterThan(before);
  await waitCompiled(ctx.page);
}

// The keyboard's commit when the field is focused from script (a field in a picker's popover).
async function commitFocused(ctx: Ctx, ref: Ref, text: string): Promise<void> {
  await call(ctx.page, "select", ref);
  await s(ctx, "Input.insertText", { text });
  const before = (await glCount(ctx.page)).draw;
  await pressEnter(ctx);
  await expect
    .poll(async () => (await glCount(ctx.page)).draw, { message: `the scene after ${text}`, timeout: WAIT_MS })
    .toBeGreaterThan(before);
  await waitCompiled(ctx.page);
}

// Enter, pressed and released; the text it types is the carriage return (Tweakpane's text fields commit on it).
async function pressEnter(ctx: Ctx): Promise<void> {
  const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
  await s(ctx, "Input.dispatchKeyEvent", { type: "keyDown", ...enter, text: "\r" });
  await s(ctx, "Input.dispatchKeyEvent", { type: "keyUp", ...enter });
}

// Drops files fetched from the drop folder, and waits for the scene to draw.
async function dropAs(ctx: Ctx, files: [string, string][]): Promise<void> {
  const before = (await glCount(ctx.page)).draw;
  await ctx.page.evaluate(dropInPage, { files, base: ctx.base });
  await expect
    .poll(async () => (await glCount(ctx.page)).draw, { message: "the dropped structure's scene", timeout: WAIT_MS })
    .toBeGreaterThan(before);
}

// Picks an export menu item, and saves the file it downloads under the test's output folder (never the Downloads folder).
async function exportItem(ctx: Ctx, label: string): Promise<void> {
  const downloaded = ctx.page.waitForEvent("download");
  await call(ctx.page, "pickItem", label);
  const download = await downloaded;
  await download.saveAs(path.join(ctx.testInfo.outputPath(), download.suggestedFilename()));
}

// Opens the export menu by a press on its button, and shuts it again (the driver's openExportMenu, closeExportMenu).
async function openExportMenu(ctx: Ctx): Promise<void> {
  await mouseClick(ctx, { css: "#export-button" });
  await expect.poll(() => call<boolean>(ctx.page, "exists", { css: "#export-panel" }), { timeout: WAIT_MS }).toBe(true);
}

async function closeExportMenu(ctx: Ctx): Promise<void> {
  await mouseClick(ctx, { css: "#export-button" });
  await expect
    .poll(() => call<boolean>(ctx.page, "exists", { css: "#export-panel" }), { timeout: WAIT_MS })
    .toBe(false);
}

async function blobCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as Hooks).__blobs?.length ?? 0);
}

// One step: the page settles, the counters start, the action runs, the page settles, then the state is read (the
// driver's record).
async function record(
  ctx: Ctx,
  name: string,
  action: (() => Promise<void>) | null,
  extra: (() => Promise<Record<string, unknown>>) | null = null,
): Promise<void> {
  const { page } = ctx;
  await settle(page);
  const before = await glCount(page);
  if (action) await action();
  await settle(page);
  const after = await glCount(page);
  const state = await page.evaluate(snap);
  const menu = await page.evaluate(menuState);
  if (menu) {
    state.menu = menu;
    await closeExportMenu(ctx);
  }
  const step: Step = {
    name,
    draws: { clear: after.clear - before.clear, draw: after.draw - before.draw },
    ...state,
  } as Step;
  if (extra) Object.assign(step, await extra());
  ctx.steps.push(step);
}

// Every test fails when its page threw an error (the no-page-errors check, for each test's own page).
const test = base.extend<{ noPageErrors: undefined }>({
  noPageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await use(undefined);
      expect(errors, "page errors").toEqual([]);
    },
    { auto: true },
  ],
});

// ---- the panel's steps (the old scenario panel.mjs (deleted, git history)). Each is one step of the scenario. The golden run records them
// in order (panelGolden); each test that needs a step's state runs that step on its own fresh page.

interface ResetProbe {
  before: string;
  dotBefore: boolean;
  labelBefore: number;
  edited: { value: string; dot: boolean; labelAfter: number };
  restored: string;
  dotAfter: boolean;
  scroll: { scrollWidth: number; clientWidth: number; scrollLeft: number; outside: string[] };
}
interface Align {
  light: { checks: number[]; boxes: number[] };
  dark: { checks: number[]; boxes: number[] };
}
type Axis = keyof typeof WINDOW_INDEX;
const POLY_COLOR: Ref = { folder: POLYHEDRON, label: "Color", css: "input.tp-txtv_i" };
const bondWindow = (page: Page) =>
  Promise.all([
    call<string>(page, "value", { folder: BOND, label: "Window", field: 0 }),
    call<string>(page, "value", { folder: BOND, label: "Window", field: 1 }),
  ]);
const windowField = (axis: Axis): Ref => ({ folder: WINDOW_FOLDER, label: "To", field: WINDOW_INDEX[axis] });
const windowValues = (page: Page) =>
  Promise.all((["a", "b", "c"] as Axis[]).map((axis) => call<string>(page, "value", windowField(axis))));
const colorOf = async (page: Page, ref: Ref): Promise<string> => (await call<string>(page, "value", ref)) ?? "";
const dockRect = async (page: Page) =>
  pick(await call<Box | null>(page, "rect", { css: "#inspector" }), ["left", "top", "width", "height"]);

// A text read of an element (its text content, or null when it is not there).
const textOf = (page: Page, css: string) => call<string | null>(page, "text", { css });

// The dock is open (the one inspector toggle opens it; a scene may have it open already).
async function ensureDock(ctx: Ctx): Promise<void> {
  if (!(await dockIsOpen(ctx.page))) await press(ctx, { css: "#inspector-tab" });
}

async function openSection(ctx: Ctx, title: string): Promise<void> {
  if ((await call<string | null>(ctx.page, "attr", { section: title }, "aria-expanded")) === "false") {
    await press(ctx, { section: title });
    await waitValue(ctx.page, `the ${title} section to open`, "attr", [{ section: title }, "aria-expanded"], "true");
  }
}

// The stishovite POSCAR dropped with its config: the dock lists the structure's shapes.
async function stepDropStructure(ctx: Ctx): Promise<void> {
  await dropAs(ctx, [
    ["POSCAR", "POSCAR"],
    ["config.toml", "config.toml"],
  ]);
  await expect
    .poll(() => call<boolean>(ctx.page, "exists", { folder: POLYHEDRON }), {
      message: "the structure's shapes in the dock",
      timeout: WAIT_MS,
    })
    .toBe(true);
}

async function stepOpenStyle(ctx: Ctx): Promise<void> {
  await ensureDock(ctx);
  await expect
    .poll(() => call<boolean>(ctx.page, "exists", { css: "#inspector .style-pane" }), {
      message: "the style sections",
      timeout: WAIT_MS,
    })
    .toBe(true);
}

// The polyhedron's color, typed into its red, green and blue fields (alpha stays at 1).
async function stepPolyhedronColor(ctx: Ctx): Promise<void> {
  const { page } = ctx;
  await openFolder(ctx, POLYHEDRON);
  await openColorPicker(ctx, POLYHEDRON, "Color");
  await call(page, "focus", { folder: POLYHEDRON, label: "Color", field: 0 }, false);
  await commitFocused(ctx, { folder: POLYHEDRON, label: "Color", field: 0 }, "0");
  for (const [index, text] of [
    [1, "255"],
    [2, "0"],
  ] as const) {
    await call(page, "focus", { folder: POLYHEDRON, label: "Color", field: index }, false);
    await commitFocused(ctx, { folder: POLYHEDRON, label: "Color", field: index }, text);
  }
}

// A bond rule is added: the polyhedron is hidden first (its octahedra cover the Si-O bonds), the Bonds section is folded if
// it is open, then its + opens the New bond folder and its Add bond button adds the rule.
async function stepBondAdd(ctx: Ctx): Promise<void> {
  const { page } = ctx;
  await call(page, "focus", { folder: POLYHEDRON, css: ".dock-eye" }, true);
  await pressEnter(ctx);
  await waitValue(
    page,
    "the polyhedron to hide",
    "has",
    [{ folder: POLYHEDRON, css: ".tp-fldv_b" }, "data-hidden"],
    true,
  );
  if ((await call<string | null>(page, "attr", { section: "Bonds" }, "aria-expanded")) === "true") {
    await press(ctx, { section: "Bonds" });
    await waitValue(page, "the Bonds section to fold", "attr", [{ section: "Bonds" }, "aria-expanded"], "false");
  }
  await press(ctx, { css: '#inspector [aria-label="Add a bond"]' });
  await waitValue(page, "the Bonds section to open at its +", "attr", [{ section: "Bonds" }, "aria-expanded"], "true");
  await expect.poll(() => call<boolean>(page, "exists", { folder: "New bond" })).toBe(true);
  const before = (await glCount(page)).draw;
  await press(ctx, { folder: "New bond", text: "Add bond" });
  await expect.poll(() => call<boolean>(page, "exists", { folder: BOND })).toBe(true);
  await waitCompiled(page);
  await expect.poll(async () => (await glCount(page)).draw).toBeGreaterThan(before);
}

// The bond window's top is typed (the window's other end stays).
async function stepBondWindowTop(ctx: Ctx, value: string): Promise<void> {
  await openFolder(ctx, BOND);
  await commitField(ctx, { folder: BOND, label: "Window", field: 1 }, value);
}

// The Cell section's window: the upper corner on each axis, set to a target (an axis already there is not typed).
async function stepWindow(ctx: Ctx, targets: [Axis, number][]): Promise<void> {
  await openFolder(ctx, WINDOW_FOLDER);
  for (const [axis, count] of targets) {
    const current = await call<string | null>(ctx.page, "value", windowField(axis));
    if (Number(current) === count) continue;
    await commitField(ctx, windowField(axis), String(count));
  }
}

// A section folds and unfolds: the dock's rectangle is the same afterwards.
async function stepFoldSection(ctx: Ctx): Promise<void> {
  const { page } = ctx;
  const before = await dockRect(page);
  await press(ctx, { section: "Atoms" });
  await waitValue(page, "the Atoms section to fold", "attr", [{ section: "Atoms" }, "aria-expanded"], "false");
  await press(ctx, { section: "Atoms" });
  await waitValue(page, "the Atoms section to unfold", "attr", [{ section: "Atoms" }, "aria-expanded"], "true");
  expect(await dockRect(page), "the dock moved when a section folded").toEqual(before);
}

// Exports the config through the Export menu; the file it downloads is saved under the test's output folder.
async function stepExport(ctx: Ctx, label: string): Promise<void> {
  const before = await blobCount(ctx.page);
  await openExportMenu(ctx);
  await exportItem(ctx, label);
  await expect.poll(() => blobCount(ctx.page)).toBeGreaterThan(before);
}

async function stepColorHex(ctx: Ctx): Promise<void> {
  await commitField(ctx, POLY_COLOR, "#0000ff");
}

// A press on the hue bar, a drag along it and a release: the change is committed once, on the release.
async function stepColorDrag(ctx: Ctx): Promise<void> {
  const { page } = ctx;
  await openColorPicker(ctx, POLYHEDRON, "Color");
  const bar: Ref = { folder: POLYHEDRON, label: "Color", css: ".tp-colpv_h" };
  await call(page, "scroll", bar);
  await settle(page);
  const box = (await call<Box>(page, "rect", bar)) as Box;
  const y = box.top + box.height / 2;
  await s(ctx, "Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: box.left + box.width * 0.1,
    y,
    button: "left",
    clickCount: 1,
  });
  for (const fraction of [0.3, 0.5, 0.7]) {
    await s(ctx, "Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: box.left + box.width * fraction,
      y,
      button: "left",
    });
  }
  await s(ctx, "Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: box.left + box.width * 0.7,
    y,
    button: "left",
    clickCount: 1,
  });
  await waitCompiled(page);
}

// The polyhedron's alpha, typed into the picker's fourth field; the TOML export holds it, and the polyhedron is drawn at it.
async function stepPolyhedronAlpha(ctx: Ctx): Promise<void> {
  const { page } = ctx;
  await ensureDock(ctx);
  if ((await call<string | null>(page, "attr", { section: "Shapes" }, "aria-expanded")) === "false") {
    await press(ctx, { section: "Shapes" });
  }
  await openFolder(ctx, POLYHEDRON);
  if (await call<boolean>(page, "has", { folder: POLYHEDRON, css: ".tp-fldv_b" }, "data-hidden")) {
    await call(page, "focus", { folder: POLYHEDRON, css: ".dock-eye" }, true);
    await pressEnter(ctx);
    await waitValue(
      page,
      "the polyhedron to show",
      "has",
      [{ folder: POLYHEDRON, css: ".tp-fldv_b" }, "data-hidden"],
      false,
    );
    await waitCompiled(page);
  }
  await openColorPicker(ctx, POLYHEDRON, "Color");
  await commitFocused(ctx, { folder: POLYHEDRON, label: "Color", field: 3 }, "0.5");
  await stepExport(ctx, "Export config (TOML)");
}

// The alpha's checks (the golden run's): the hex with eight digits, the config's alpha to one byte, the drawn opacity.
async function alphaReadout(ctx: Ctx): Promise<Record<string, unknown>> {
  const { page } = ctx;
  const color = await colorOf(page, POLY_COLOR);
  const toml = await page.evaluate(lastBlobText);
  const polyhedra = toml.slice(toml.indexOf("[[polyhedra]]"));
  const configRgba = (polyhedra.match(/color\s*=\s*\[([^\]]*)\]/)?.[1] ?? "").split(",").map(Number);
  const configAlpha = configRgba[3];
  const opacity = await page.evaluate(() => (window as TestWindow).__gemmyPolyhedronOpacity!());
  expect(color, `the color's hex is ${color}, not eight digits`).toMatch(/^#[0-9a-f]{8}$/);
  expect(
    Math.abs(configAlpha - 0.5) <= 1 / 255 + 1e-9,
    `the config's polyhedron alpha is ${configAlpha}, not 0.5 to one byte`,
  ).toBe(true);
  expect(opacity, `the polyhedron is drawn at opacity ${opacity}, not its alpha ${configAlpha}`).toBe(configAlpha);
  return { color, configRgba, opacity, instances: (await glCount(page)).instances };
}

// A changed value: an atom's radius edited shows the reset dot, its label does not move, and a press on the dot restores the
// value it reset to. Then the Cell's alignment and the dock's scroll box (the driver's probes, after the reset).
async function probeResetDot(ctx: Ctx): Promise<{ radius: ResetProbe; align: Align }> {
  const { page } = ctx;
  await ensureDock(ctx);
  await openSection(ctx, "Atoms");
  await openFolder(ctx, "O");
  const radius: Ref = { folder: "O", label: "Radius" };
  const dot: Ref = { folder: "O", label: "Radius", css: ".gemmy-reset" };
  const label: Ref = { folder: "O", label: "Radius", css: ".tp-lblv_l" };
  const dotShown = async () => (await call<string | null>(page, "display", dot)) !== "none";
  const before = await call<string>(page, "value", { ...radius, field: 0 });
  const dotBefore = await dotShown();
  const labelBefore = (await call<Box | null>(page, "rect", label))?.left ?? 0;
  await commitField(ctx, { ...radius, field: 0 }, "0.9");
  const edited = {
    value: await call<string>(page, "value", { ...radius, field: 0 }),
    dot: await dotShown(),
    labelAfter: (await call<Box | null>(page, "rect", label))?.left ?? 0,
  };
  await press(ctx, dot);
  await settle(page);
  const restored = await call<string>(page, "value", { ...radius, field: 0 });
  const dotAfter = await dotShown();
  const align = await probeCellAlign(ctx);
  const scroll = (await page.evaluate(scrollProbe)) as unknown as ResetProbe["scroll"];
  return { radius: { before, dotBefore, labelBefore, edited, restored, dotAfter, scroll }, align };
}

// The Periodic boxes sit over the display box's From boxes: each checkbox's right edge is the right edge of the box below it,
// in light and in dark.
async function probeCellAlign(ctx: Ctx): Promise<Align> {
  const { page } = ctx;
  await ensureDock(ctx);
  await openSection(ctx, "Cell");
  await openFolder(ctx, WINDOW_FOLDER);
  const light = (await page.evaluate(measureAlign)) as Align["light"];
  await s(ctx, "Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await settle(page);
  const dark = (await page.evaluate(measureAlign)) as Align["light"];
  await s(ctx, "Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await settle(page);
  return { light, dark };
}

// Outlines is one row: its checkbox turns the number off, the number is disabled and keeps its value, and turns back on.
async function probeOutlines(ctx: Ctx) {
  const { page } = ctx;
  await ensureDock(ctx);
  await openSection(ctx, "View");
  const box: Ref = { label: "Outlines", css: 'input[type="checkbox"]' };
  const number: Ref = { label: "Outlines", css: 'input:not([type="checkbox"])' };
  const before = await call<string>(page, "value", number);
  await press(ctx, { label: "Outlines", css: ".tp-ckbv_l" });
  await settle(page);
  const off = {
    checked: await call<boolean>(page, "checked", box),
    disabled: await call<boolean>(page, "disabled", number),
    value: await call<string>(page, "value", number),
  };
  await press(ctx, { label: "Outlines", css: ".tp-ckbv_l" });
  await settle(page);
  return { before, off, disabledOn: await call<boolean>(page, "disabled", number) };
}

// A bond for a pair with no rule yet, saved: its folder is the last bond folder, and it is expanded.
async function probeBondDraft(ctx: Ctx): Promise<Record<string, unknown>> {
  const { page } = ctx;
  await ensureDock(ctx);
  await openSection(ctx, "Bonds");
  await press(ctx, { css: '#inspector [aria-label="Add a bond"]' });
  await expect.poll(() => call<boolean>(page, "exists", { folder: "New bond" })).toBe(true);
  for (const [label, name] of [
    ["First atom", "O"],
    ["Second atom", "O"],
  ] as const) {
    await call(page, "setSelect", { folder: "New bond", label, css: "select" }, name);
    await settle(page);
  }
  await press(ctx, { folder: "New bond", text: "Add bond" });
  await expect.poll(() => call<boolean>(page, "exists", { folder: "O–O" })).toBe(true);
  await settle(page);
  return page.evaluate(bondDraftProbe);
}

// The phone's sheet has a Close button, and Escape closes it while it holds the focus; the focus goes back to the customize
// button.
async function probeEscape(ctx: Ctx): Promise<Record<string, unknown>> {
  const { page } = ctx;
  await resize(ctx, PHONE.width, PHONE.height, true);
  await settle(page);
  if (!(await call<boolean>(page, "exists", { css: "#inspector" }))) {
    await press(ctx, { css: "#customize-button" });
  }
  await expect.poll(() => call<boolean>(page, "exists", { css: "#inspector .style-pane" })).toBe(true);
  await settle(page);
  const closeButton = await call<boolean>(page, "exists", { css: '#inspector [aria-label="Close the style panel"]' });
  await call(page, "focus", { css: "#inspector" }, true);
  const focusBefore = await call<string | null>(page, "activeId");
  await pressEscape(ctx);
  await expect
    .poll(() => call<string | null>(page, "activeId"), {
      message: "Escape to put the focus back on the customize button",
    })
    .toBe("customize-button");
  return {
    closeButton,
    focusBefore,
    shut: !(await call<boolean>(page, "exists", { css: "#inspector" })),
    focus: await call<string | null>(page, "activeId"),
  };
}

// The c60 cage, dropped with its config: its tab's Cell section is opened.
async function stepDropC60(ctx: Ctx): Promise<void> {
  const { page } = ctx;
  await dropAs(ctx, [
    ["c60/POSCAR", "POSCAR"],
    ["c60/config.toml", "config.toml"],
  ]);
  await ensureDock(ctx);
  await expect.poll(() => call<boolean>(page, "exists", { section: "Cell" })).toBe(true);
  if ((await call<string | null>(page, "attr", { section: "Cell" }, "aria-expanded")) === "false") {
    await press(ctx, { section: "Cell" });
  }
  await waitCompiled(page);
}

// A phone: the details card is a sheet above the bottom row. At 393 px an atom is tapped on the stage, and the card opens.
// The desktop viewport is restored after the step.
async function stepPhoneTap(ctx: Ctx): Promise<void> {
  const { page } = ctx;
  await resize(ctx, PHONE.width, PHONE.height, true);
  await settle(page);
  await nextFrame(page);
  if (await call<boolean>(page, "exists", { css: '[aria-label="Hide the selection details"]' })) {
    await press(ctx, { css: '[aria-label="Hide the selection details"]' });
    await expect
      .poll(() => call<boolean>(page, "exists", { css: '[aria-label="Hide the selection details"]' }))
      .toBe(false);
  }
  // The dock may be open from the desktop steps: on a phone it is a sheet over the stage, so the tap waits for it to shut.
  if (await dockIsOpen(page)) {
    await press(ctx, { css: "#customize-button" });
    await waitForDock(page, false);
  }
  const stage = (await call<Box>(page, "rect", { css: "#stage" })) as Box;
  for (const [fx, fy] of TAP_POINTS) {
    await tapAt(ctx, stage, fx, fy);
    if (await call<boolean>(page, "exists", { css: '[aria-label="Hide the selection details"]' })) break;
  }
  await expect
    .poll(() => call<boolean>(page, "exists", { css: '[aria-label="Hide the selection details"]' }), {
      message: "the selection card to open on a tap",
    })
    .toBe(true);
  await nextFrame(page);
  await resize(ctx, DESKTOP.width, DESKTOP.height, false);
  await nextFrame(page);
}

async function phoneTapReadout(ctx: Ctx): Promise<Record<string, unknown>> {
  return {
    card: await ctx.page.evaluate(() => document.querySelector('#info [role="heading"]')?.textContent ?? null),
    dock: await dockIsOpen(ctx.page),
  };
}

// On a phone the customize button opens the dock as a sheet of the style sections, and that shuts the card.
async function stepPhoneCustomize(ctx: Ctx): Promise<void> {
  const { page } = ctx;
  await resize(ctx, PHONE.width, PHONE.height, true);
  await settle(page);
  // The golden run reaches this step with the dock shut (the card's tap shut it): the button opens it then.
  if (!(await dockIsOpen(page))) await press(ctx, { css: "#customize-button" });
  await expect.poll(() => call<boolean>(page, "exists", { css: "#inspector .style-pane" })).toBe(true);
  await settle(page);
}

async function phoneCustomizeReadout(ctx: Ctx): Promise<Record<string, unknown>> {
  const { page } = ctx;
  const state = {
    sections: await page.evaluate(sectionTitles),
    card: await call<boolean>(page, "exists", { css: "#info" }),
    sheet: pick(await call<Box | null>(page, "rect", { css: "#inspector" }), ["top", "bottom", "left", "right"]),
  };
  await resize(ctx, DESKTOP.width, DESKTOP.height, false);
  return state;
}

// The phone's sheet takes touches: a tap on a View checkbox toggles it, and a drag that starts on the sheet leaves the camera
// alone. Checked in the golden run (its checks fail the run).
async function touchPhoneSheet(ctx: Ctx): Promise<void> {
  const { page } = ctx;
  await resize(ctx, PHONE.width, PHONE.height, true);
  await settle(page);
  if (!(await dockIsOpen(page))) await press(ctx, { css: "#customize-button" });
  await expect.poll(() => call<boolean>(page, "exists", { css: "#inspector .style-pane" })).toBe(true);
  await settle(page);
  const boxesFolder = { folderText: "Visible boxes" } as const;
  if (!(await call<boolean>(page, "cls", boxesFolder, "tp-fldv-expanded"))) {
    await call(page, "click", { folderText: "Visible boxes", css: ".tp-fldv_b" });
  }
  await expect
    .poll(() => call<boolean>(page, "cls", boxesFolder, "tp-fldv-expanded"), {
      message: "the Visible boxes folder to open on the phone",
    })
    .toBe(true);
  const boxRow: Ref = { folderText: "Visible boxes", label: "Unit cell" };
  const box: Ref = { folderText: "Visible boxes", label: "Unit cell", css: 'input[type="checkbox"]' };
  await call(page, "scroll", boxRow);
  await waitStill(page, boxRow);
  const spot = (await call<{ x: number; y: number }>(page, "center", {
    ...boxRow,
    css: ".tp-ckbv_w, .tp-ckbv",
  })) as { x: number; y: number };
  const before = await call<boolean>(page, "checked", box);
  await touch(ctx, "touchStart", spot.x, spot.y);
  await touch(ctx, "touchEnd", spot.x, spot.y);
  await expect
    .poll(() => call(page, "checked", box), { message: "a tap on the phone sheet to toggle the Unit cell" })
    .toBe(!before);
  await touch(ctx, "touchStart", spot.x, spot.y);
  await touch(ctx, "touchEnd", spot.x, spot.y);
  await expect
    .poll(() => call(page, "checked", box), { message: "a second tap to toggle the Unit cell back" })
    .toBe(before);
  const sheet = (await call<Box>(page, "rect", { css: "#inspector" })) as Box;
  const sheetX = sheet.left + sheet.width / 2;
  const sheetY = sheet.top + 40;
  const poseBefore = await call<string>(page, "hash");
  await touch(ctx, "touchStart", sheetX, sheetY);
  for (let step = 1; step <= 10; step++) await touch(ctx, "touchMove", sheetX + step * 12, sheetY + step * 12);
  await touch(ctx, "touchEnd", sheetX + 120, sheetY + 120);
  await settle(page);
  // The address is written 200 ms after the camera stops (app/stage/share.ts): the page says when no write is due, and the address is
  // read after that.
  await expect
    .poll(() => call<boolean | null>(page, "shareWritePending"), {
      message: "the address write to be done",
      timeout: WAIT_MS,
      intervals: [SETTLE_TICK_MS],
    })
    .toBe(false);
  expect(await call<string>(page, "hash"), "a touch drag on the phone sheet moved the camera").toBe(poseBefore);
  await resize(ctx, DESKTOP.width, DESKTOP.height, false);
}

// A window's size and touch emulation as the panel's steps set it, then the page's width read (the driver's resize).
async function resize(ctx: Ctx, width: number, height: number, mobile: boolean): Promise<void> {
  await s(ctx, "Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
  await expect
    .poll(() => call<number>(ctx.page, "innerWidth"), { message: `the ${width} px window`, timeout: WAIT_MS })
    .toBe(width);
}
const DESKTOP = LAYOUT_VIEWPORTS[0];
const PHONE = LAYOUT_VIEWPORTS[1];

// A viewport as the layout reads it (the driver's setViewport): the page's layout mode is waited for, and a phone is a touch
// device once its layout is in.
async function setViewport(ctx: Ctx, viewport: (typeof LAYOUT_VIEWPORTS)[number]): Promise<void> {
  await s(ctx, "Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await expect
    .poll(() => call<string | null>(ctx.page, "mode"), { message: `the ${viewport.mode} layout`, timeout: WAIT_MS })
    .toBe(viewport.mode);
  if (viewport.mode === "phone") {
    await s(ctx, "Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: true,
    });
  }
}

async function touch(ctx: Ctx, type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number): Promise<void> {
  await s(ctx, "Input.dispatchTouchEvent", {
    type,
    touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }],
  });
}

async function pressEscape(ctx: Ctx): Promise<void> {
  await s(ctx, "Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
    nativeVirtualKeyCode: 27,
  });
  await s(ctx, "Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
    nativeVirtualKeyCode: 27,
  });
}

// Waits until a row's box has held still (the fold animates), as the driver's touch step does before it touches the row.
async function waitStill(page: Page, ref: Ref): Promise<void> {
  let previous = "";
  let still = 0;
  await expect
    .poll(
      async () => {
        const rect = await call<Box | null>(page, "rect", ref);
        const box = rect === null ? "" : [rect.left, rect.top, rect.width, rect.height].join(",");
        still = box === previous && (rect?.height ?? 0) > 0 ? still + 1 : 0;
        previous = box;
        return still >= STILL_TICKS;
      },
      { message: "the row to hold still", timeout: 6_000, intervals: [SETTLE_TICK_MS] },
    )
    .toBe(true);
}

// The start screen covers the window at a wide window and at a phone (COVER), and the window is put back to wide after.
async function startCover(ctx: Ctx): Promise<Record<string, unknown>> {
  const cover: Record<string, unknown> = {};
  for (const viewport of LAYOUT_VIEWPORTS) {
    await setViewport(ctx, viewport);
    await settle(ctx.page);
    cover[viewport.name] = await ctx.page.evaluate(coverRead);
  }
  await setViewport(ctx, LAYOUT_VIEWPORTS[0]);
  await settle(ctx.page);
  return cover;
}

// The layout at each viewport (the driver's measureLayout): the dock shut, the lens row unfolded and folded again, the export
// menu open; the desktop also with the dock open (ROWS), and the edge tab (measureEdgeTab).
async function measureLayout(ctx: Ctx): Promise<Record<string, Record<string, unknown>>> {
  const { page } = ctx;
  const layout: Record<string, Record<string, unknown>> = {};
  for (const viewport of LAYOUT_VIEWPORTS) {
    await setViewport(ctx, viewport);
    await settle(page);
    if (await dockIsOpen(page)) {
      await mouseClick(ctx, { css: "#inspector-tab" });
      await waitForDock(page, false);
      await settle(page);
    }
    const shut = await page.evaluate(layoutRead);
    const folded = (await call<string | null>(page, "attr", { css: "#view-toggle" }, "aria-expanded")) === "false";
    if (folded) {
      await call(page, "click", { css: "#view-toggle" });
      await settle(page);
    }
    const unfolded = await page.evaluate(layoutRead);
    if (folded) {
      await call(page, "click", { css: "#view-toggle" });
      await settle(page);
    }
    await openExportMenu(ctx);
    const open = await page.evaluate(layoutRead);
    await closeExportMenu(ctx);
    layout[viewport.name] = { shut, unfolded, open };
    if (viewport.name === "desktop") {
      await mouseClick(ctx, { css: "#inspector-tab" });
      await waitForDock(page, true);
      await settle(page);
      layout[viewport.name].dock = await page.evaluate(rowsRead);
      await mouseClick(ctx, { css: "#inspector-tab" });
      await waitForDock(page, false);
      await settle(page);
    }
  }
  await s(ctx, "Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await settle(page);
  layout.desktop.edgeTab = await measureEdgeTab(ctx);
  return layout;
}

// The edge tab at the desktop width, with the dock shut: at rest, on hover, on keyboard focus, peek media, and open (the
// driver's measureEdgeTab).
async function measureEdgeTab(ctx: Ctx): Promise<Record<string, unknown>> {
  const { page } = ctx;
  const finishSlides = () => call(page, "finishAnimations", { css: "#inspector-tab" });
  const pointerTo = async (x: number, y: number) => {
    await s(ctx, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await finishSlides();
  };
  const pointerAway = () => pointerTo(600, 400);
  const tabCenter = async () =>
    (await call<{ x: number; y: number }>(page, "center", { css: "#inspector-tab" })) as { x: number; y: number };
  const edge: Record<string, unknown> = {};
  await pointerAway();
  edge.rest = await page.evaluate(edgeTabRead);
  const at = await tabCenter();
  await pointerTo(at.x, at.y);
  edge.hover = await page.evaluate(edgeTabRead);
  await pointerAway();
  // A key press makes the next focus a keyboard one (focus-visible).
  await s(ctx, "Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Shift",
    code: "ShiftLeft",
    windowsVirtualKeyCode: 16,
    nativeVirtualKeyCode: 16,
  });
  await s(ctx, "Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Shift",
    code: "ShiftLeft",
    windowsVirtualKeyCode: 16,
    nativeVirtualKeyCode: 16,
  });
  await call(page, "focus", { css: "#inspector-tab" }, false);
  await finishSlides();
  edge.focused = await page.evaluate(edgeTabRead);
  await call(page, "blur", { css: "#inspector-tab" });
  await finishSlides();
  edge.peekMedia = await page.evaluate(peekMedia);
  await mouseClick(ctx, { css: "#inspector-tab" });
  await waitForDock(page, true);
  await finishSlides();
  edge.open = await page.evaluate(edgeTabRead);
  await mouseClick(ctx, { css: "#inspector-tab" });
  await waitForDock(page, false);
  return edge;
}

// The golden of a page: its steps compared with tests/fixtures/browser/<page>/steps.json (the goldens' own form), the
// renderer compared with renderer.txt (a renderer that differs warns and the steps are still compared), and the SVG export
// compared when the renderer matches. GEMMY_UPDATE_GOLDEN=1 writes the page's files instead.
function checkGolden(page: string, run: Run, testInfo: TestInfo): void {
  const dir = path.join(GOLDENS, page);
  const state = goldenState(run.steps);
  if (process.env.GEMMY_UPDATE_GOLDEN === "1") {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "steps.json"), `${JSON.stringify(sortKeys(state), null, 1)}\n`, "utf8");
    writeFileSync(path.join(dir, "renderer.txt"), `${run.renderer}\n`, "utf8");
  }
  const expected = JSON.parse(readFileSync(path.join(dir, "steps.json"), "utf8")) as { steps: Step[] };
  expect(state.steps, "the steps the goldens hold").toEqual(expected.steps);
  const goldenRenderer = readFileSync(path.join(dir, "renderer.txt"), "utf8").trim();
  if (run.renderer !== goldenRenderer) {
    testInfo.annotations.push({
      type: "warning",
      description: `${page}: drawn by ${JSON.stringify(run.renderer)}, the golden by ${JSON.stringify(goldenRenderer)}`,
    });
  }
}

// The start screen's cover: #home is the window on all four edges, with the island layer's three rows, at both viewports.
function checkCover(run: Run): void {
  const cover = run.probes["start-cover"] as Record<
    string,
    { viewport: { width: number; height: number }; home: Box; rows: number; areaRows: number }
  >;
  const failures: string[] = [];
  for (const name of ["desktop", "phone"] as const) {
    const shot = cover[name];
    const view = shot.viewport;
    const home = shot.home as unknown as Record<string, number>;
    for (const [edge, want] of [
      ["top", 0],
      ["left", 0],
      ["right", view.width],
      ["bottom", view.height],
    ] as const) {
      if (Math.abs(home[edge] - want) > LAYOUT_TOLERANCE_PX)
        failures.push(`${name}: the start screen's ${edge} edge is ${home[edge]} px, not ${want} px`);
    }
    failures.push(...gridRowFailures(`${name}, start screen`, shot.rows, shot.areaRows, 3));
  }
  expect(failures, "the start screen covers the window").toEqual([]);
}

// The page's layout (layoutFailures) and its step counts, as the Python test read them.
function checkLayout(run: Run): void {
  expect(layoutFailures(run.layout), "the layout").toEqual([]);
}

// A tap at a point of the stage: a press and a release, each drawn in a frame of its own. The pick's draw is waited for on the
// frame counter (window.__gemmyFrames): the release has drawn once the counter moves past the frames the press drew.
async function tapAt(ctx: Ctx, stage: Box, fx: number, fy: number): Promise<void> {
  const x = stage.left + stage.width * fx;
  const y = stage.top + stage.height * fy;
  const frames = () => ctx.page.evaluate(() => (window as unknown as Hooks).__gemmyFrames?.() ?? 0);
  await s(ctx, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await nextFrame(ctx.page);
  const pressed = await frames();
  await s(ctx, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  await nextFrame(ctx.page);
  await expect.poll(frames, { message: "the tap's pick to draw a frame" }).toBeGreaterThan(pressed);
}

// The run's readings of a page (the shape the checks read), with only the parts a test has.
function runOf(part: Partial<Run>): Run {
  return { renderer: "", steps: [], layout: {}, probes: {}, ...part };
}

// Opens a page of the group on a fresh page: its scripts and emulation, then the start screen (every thumbnail in).
async function openPage(page: Page, name: PageName, testInfo: TestInfo): Promise<Ctx> {
  const url = pageUrl(name);
  await page.addInitScript(installHook);
  await page.addInitScript(installPanelApi);
  const cdp = await page.context().newCDPSession(page);
  const ctx: Ctx = { page, cdp, base: new URL("/", url).href, testInfo, steps: [], probes: {} };
  await s(ctx, "Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  // The goldens are recorded in the light theme: the scheme is set, not taken from the machine.
  await s(ctx, "Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await page.goto(url);
  await expect
    .poll(() => page.evaluate(startScreenReady), { message: "the start screen", timeout: GALLERY_WAIT_MS })
    .toBe(true);
  return ctx;
}

// The gallery card of the stishovite example opens as the page's scene (its title is the structure's file).
async function openCard(ctx: Ctx): Promise<void> {
  await ctx.page.evaluate(() => (document.querySelectorAll('[data-example="stishovite"]')[0] as HTMLElement).click());
  await expect
    .poll(() =>
      ctx.page.evaluate(
        () => document.title.startsWith("gemmy: ") && ((window as unknown as Hooks).__gl?.clear ?? 0) > 0,
      ),
    )
    .toBe(true);
}

// The WebGL renderer the launch draws with (the goldens name it).
async function readRenderer(page: Page): Promise<string> {
  const renderer = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (gl === null) return null;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    return info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  });
  expect(renderer, "WebGL 2 did not start (the launch flags are in e2e/chrome.ts)").not.toBeNull();
  return renderer ?? "";
}

// The panel's whole recorded run, in the order the golden holds it: the probes and the phone's touches run between the
// steps as the driver ran them (they change the state the later steps draw from).
async function panelGolden(ctx: Ctx): Promise<void> {
  const { page } = ctx;
  await record(ctx, "drop-structure", () => stepDropStructure(ctx));
  await record(
    ctx,
    "open-style",
    () => stepOpenStyle(ctx),
    async () => ({ sections: await page.evaluate(sectionTitles), instances: (await glCount(page)).instances }),
  );
  const readoutBefore = await textOf(page, "#info-body");
  await record(
    ctx,
    "polyhedron-color",
    () => stepPolyhedronColor(ctx),
    async () => ({ color: await colorOf(page, POLY_COLOR), instances: (await glCount(page)).instances }),
  );
  ctx.probes["color-edit-readout"] = { before: readoutBefore, after: await textOf(page, "#info-body") };
  const bondsAndWindow = async () => ({
    window: await bondWindow(page),
    instances: (await glCount(page)).instances,
  });
  await record(
    ctx,
    "bond-add",
    () => stepBondAdd(ctx),
    async () => ({
      bonds: ((await call<string[]>(page, "texts", "#inspector .tp-fldv_t")) ?? []).filter((t) => t.includes("–")),
      ...(await bondsAndWindow()),
    }),
  );
  await record(ctx, "bond-narrow", () => stepBondWindowTop(ctx, "1.78"), bondsAndWindow);
  await record(ctx, "bond-widen", () => stepBondWindowTop(ctx, "2"), bondsAndWindow);
  const windowExtra = async () => ({ window: await windowValues(page), instances: (await glCount(page)).instances });
  await record(
    ctx,
    "window-two",
    () =>
      stepWindow(ctx, [
        ["a", 2],
        ["b", 2],
        ["c", 2],
      ]),
    windowExtra,
  );
  const twoByTwoByTwo = (await glCount(page)).instances;
  await record(
    ctx,
    "window-one",
    () =>
      stepWindow(ctx, [
        ["a", 1],
        ["b", 1],
        ["c", 1],
      ]),
    windowExtra,
  );
  expect((await glCount(page)).instances, "the one-cell scene has fewer instances than the 2 x 2 x 2 one").toBeLessThan(
    twoByTwoByTwo,
  );
  await record(
    ctx,
    "fold-section",
    () => stepFoldSection(ctx),
    async () => ({ dock: await dockRect(page) }),
  );
  await record(
    ctx,
    "export-toml",
    () => stepExport(ctx, "Export config (TOML)"),
    async () => ({
      status: await page.evaluate(() => document.querySelector('#message [data-part="title"]')?.textContent ?? null),
      text: await page.evaluate(lastBlobText),
    }),
  );
  await record(
    ctx,
    "export-json",
    () => stepExport(ctx, "Export config (JSON)"),
    async () => ({ text: await page.evaluate(lastBlobText) }),
  );
  await record(
    ctx,
    "polyhedron-color-hex",
    () => stepColorHex(ctx),
    async () => ({ color: await colorOf(page, POLY_COLOR), instances: (await glCount(page)).instances }),
  );
  await record(
    ctx,
    "polyhedron-color-drag",
    () => stepColorDrag(ctx),
    async () => ({ color: await colorOf(page, POLY_COLOR), instances: (await glCount(page)).instances }),
  );
  await record(
    ctx,
    "polyhedron-alpha",
    () => stepPolyhedronAlpha(ctx),
    () => alphaReadout(ctx),
  );

  // Probes after the steps (docs/ui.md: changed values, outlines, drafts); not golden steps.
  const reset = await probeResetDot(ctx);
  ctx.probes["reset-dot"] = reset.radius;
  ctx.probes["cell-align"] = reset.align;
  ctx.probes["outlines-off"] = await probeOutlines(ctx);
  ctx.probes["bond-draft"] = await probeBondDraft(ctx);

  await record(
    ctx,
    "drop-c60",
    () => stepDropC60(ctx),
    async () => ({ instances: (await glCount(page)).instances }),
  );
  await record(
    ctx,
    "phone-tap-atom",
    () => stepPhoneTap(ctx),
    () => phoneTapReadout(ctx),
  );
  await record(
    ctx,
    "phone-customize",
    () => stepPhoneCustomize(ctx),
    () => phoneCustomizeReadout(ctx),
  );
  await touchPhoneSheet(ctx);
  ctx.probes["phone-sheet-escape"] = await probeEscape(ctx);
}

// A page of the group, run as the golden holds it: the start screen, its card, and the page's steps.
async function goldenRun(ctx: Ctx, name: PageName): Promise<Run> {
  const renderer = await readRenderer(ctx.page);
  await record(ctx, "home", null);
  ctx.probes["start-cover"] = await startCover(ctx);
  await record(ctx, "open-card", () => openCard(ctx));
  if (name === "site-panel") {
    await panelGolden(ctx);
  } else {
    await record(ctx, "structure-page", null, async () => ({
      sections: await ctx.page.evaluate(sectionTitles),
      colorScheme: await ctx.page.evaluate(schemeControlShown),
    }));
  }
  return { renderer, steps: ctx.steps, layout: {}, probes: ctx.probes };
}

// The card page's start, then the stishovite structure dropped on it (the panel's first steps).
async function panelStart(page: Page, testInfo: TestInfo): Promise<Ctx> {
  const ctx = await openPage(page, "site-panel", testInfo);
  await openCard(ctx);
  await stepDropStructure(ctx);
  return ctx;
}

// The pages of the group that open on a gallery card (the start screen and its example).
const CARD_PAGES: PageName[] = ["site-panel", "site-example"];

// The page-level checks, one test each for every group page.
for (const name of CARD_PAGES) {
  test(`${name}: the steps match the golden`, async ({ page }, testInfo) => {
    test.setTimeout(300_000);
    const ctx = await openPage(page, name, testInfo);
    const run = await goldenRun(ctx, name);
    checkGolden(name, run, testInfo);
  });

  test(`${name}: the layout is right at a wide window and a phone`, async ({ page }, testInfo) => {
    const ctx = await openPage(page, name, testInfo);
    await openCard(ctx);
    if (name === "site-panel") {
      // The layout is read with the three files the panel's run leaves open (the structure, its config and the c60 cage).
      await stepDropStructure(ctx);
      await stepDropC60(ctx);
    }
    checkLayout(runOf({ layout: await measureLayout(ctx) }));
  });

  test(`${name}: the start screen covers the window at a wide window and a phone`, async ({ page }, testInfo) => {
    const ctx = await openPage(page, name, testInfo);
    checkCover(runOf({ probes: { "start-cover": await startCover(ctx) } }));
  });
}

test("site-example: opens its structure with the style sections and the color-scheme dropdown", async ({
  page,
}, testInfo) => {
  const ctx = await openPage(page, "site-example", testInfo);
  await openCard(ctx);
  // The card opens the example's structure, compiled in the browser: the dock has the style sections, and the Atoms section
  // has the color-scheme dropdown (the colors can be changed); the structure tab is named by its file.
  expect(await page.evaluate(sectionTitles)).toEqual(expect.arrayContaining(["Atoms", "Bonds", "Shapes", "Cell"]));
  expect(await page.evaluate(schemeControlShown)).toBe(true);
  expect((await page.evaluate(snap)).title).toBe("POSCAR");
});

test("site-panel: the style button opens the dock at its sections", async ({ page }, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  await stepOpenStyle(ctx);
  expect(await page.evaluate(sectionTitles)).toEqual(STYLE_SECTIONS);
});

test("site-panel: a color pick redraws the polyhedra in that color", async ({ page }, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  await stepOpenStyle(ctx);
  const before = await glCount(page);
  await stepPolyhedronColor(ctx);
  await settle(page);
  expect(await colorOf(page, POLY_COLOR)).toBe("#00ff00ff"); // the color row takes alpha: eight digits while solid
  expect((await glCount(page)).draw - before.draw).toBeGreaterThan(0);
});

test("site-panel: a bond window is typed from the keyboard and read back as typed", async ({ page }, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  await stepOpenStyle(ctx);
  await stepBondAdd(ctx);
  expect(await bondWindow(page)).toEqual(["1.66", "1.91"]);
  await stepBondWindowTop(ctx, "1.78");
  expect(await bondWindow(page)).toEqual(["1.66", "1.78"]);
  await stepBondWindowTop(ctx, "2");
  expect(await bondWindow(page)).toEqual(["1.66", "2.00"]);
});

// The bonds of the compiled scene on show (the page's bond styles hook: one entry per bond primitive).
const compiledBonds = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as Hooks).__gemmyBondStyles?.().length ?? 0);

test("site-panel: a window of one cell compiles fewer bonds than the wider one", async ({ page }, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  await stepOpenStyle(ctx);
  await stepBondAdd(ctx);
  await stepBondWindowTop(ctx, "2");
  await settle(page);
  const widened = await compiledBonds(page);
  expect(widened).toBeGreaterThan(0);
  await stepWindow(ctx, [
    ["a", 2],
    ["b", 2],
    ["c", 2],
  ]);
  await stepWindow(ctx, [
    ["a", 1],
    ["b", 1],
    ["c", 1],
  ]);
  await expect.poll(() => compiledBonds(page)).toBeLessThan(widened);
});

test("site-panel: a style edit keeps the selected object by its identity", async ({ page }, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  await stepOpenStyle(ctx);
  const before = await textOf(page, "#info-body");
  expect(before, "nothing was selected before the edit").toContain("Center");
  await stepPolyhedronColor(ctx);
  await settle(page);
  expect(await textOf(page, "#info-body"), "the style edit cleared or changed the selection").toBe(before);
});

test("site-panel: an edited atom radius shows its reset dot, and the dot restores the default", async ({
  page,
}, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  const { radius } = await probeResetDot(ctx);
  // The stishovite O radius (0.42) is set in the config, so the dot shows before the edit.
  expect(radius.dotBefore, "the configured radius differs from the scheme's default, so the dot shows").toBe(true);
  expect(Math.abs(Number.parseFloat(radius.edited.value) - 0.9)).toBeLessThanOrEqual(0.9e-6); // pytest.approx(0.9)
  expect(radius.edited.dot, "the edited radius shows no reset dot").toBe(true);
  expect(radius.edited.labelAfter, "the reset dot moved the label").toBe(radius.labelBefore);
  expect(radius.restored, "the reset dot did not restore a value").not.toBe(radius.edited.value);
  expect(radius.dotAfter, "the dot stays after the reset").toBe(false);
});

test("site-panel: the dock never scrolls sideways with a reset dot showing", async ({ page }, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  const { radius } = await probeResetDot(ctx);
  expect(radius.scroll.scrollWidth, JSON.stringify(radius.scroll)).toBe(radius.scroll.clientWidth);
  expect(radius.scroll.outside, JSON.stringify(radius.scroll)).toEqual([]);
});

test("site-panel: each periodic box lines up with the window box below it in light and in dark", async ({
  page,
}, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  const align = await probeCellAlign(ctx);
  for (const theme of ["light", "dark"] as const) {
    const { checks, boxes } = align[theme];
    expect(checks.length, `${theme}: the Periodic checkboxes`).toBe(3);
    expect(boxes.length, `${theme}: the From boxes`).toBe(3);
    for (let i = 0; i < checks.length; i++) {
      expect(
        Math.abs(checks[i] - boxes[i]),
        `${theme}: checkbox right ${checks[i]} is not the box right ${boxes[i]}`,
      ).toBeLessThanOrEqual(1);
    }
  }
});

test("site-panel: outlines off disables the width and keeps its value", async ({ page }, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  const outlines = await probeOutlines(ctx);
  expect(outlines.off).toEqual({ checked: false, disabled: true, value: outlines.before });
  expect(outlines.disabledOn, "the width stays disabled after the outlines are turned back on").toBe(false);
});

test("site-panel: a bond for a new pair is saved in its sorted place and expanded", async ({ page }, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  const draft = (await probeBondDraft(ctx)) as { titles: string[]; expanded: boolean; draftOpen: boolean };
  expect(draft.titles, "the saved bond is not in the bond rows").toContain("O–O");
  expect(draft.expanded, "the saved bond's folder is not expanded").toBe(true);
  expect(draft.draftOpen, "the draft stays open after a save").toBe(false);
});

test("site-panel: a phone sheet has a close button, and Escape closes it to the customize button", async ({
  page,
}, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  const probe = (await probeEscape(ctx)) as { closeButton: boolean; focus: string | null };
  expect(probe.closeButton, "the phone style sheet has no Close button").toBe(true);
  expect(probe.focus, "Escape did not close the focused phone sheet to its button").toBe("customize-button");
});

test("site-panel: a hex typed in the color field is the color, and the hue bar moves it", async ({
  page,
}, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  await stepOpenStyle(ctx);
  await openFolder(ctx, POLYHEDRON);
  await stepColorHex(ctx);
  expect(await colorOf(page, POLY_COLOR)).toBe("#0000ffff");
  await stepColorDrag(ctx);
  const dragged = await colorOf(page, POLY_COLOR);
  expect(dragged).toMatch(/^#[0-9a-f]{8}$/);
  expect(dragged).not.toBe("#0000ffff");
});

test("site-panel: the exported TOML holds the edited values", async ({ page }, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  await stepOpenStyle(ctx);
  await stepPolyhedronColor(ctx);
  await stepBondAdd(ctx);
  await stepBondWindowTop(ctx, "1.78");
  await stepBondWindowTop(ctx, "2");
  await stepExport(ctx, "Export config (TOML)");
  await expect
    .poll(() => page.evaluate(() => document.querySelector('#message [data-part="title"]')?.textContent ?? null))
    .toBe("Saved POSCAR.toml.");
  const text = await page.evaluate(lastBlobText);
  expect(text).toContain('structure = "POSCAR"');
  expect(text).not.toContain("supercell");
  expect(text).toMatch(/color = \[ 0, (1|255), 0, 1 \]/);
  expect(text).toMatch(/max = 2(\.0)?\b/);
});

test("site-panel: a phone tap opens the selection card, and the dock is not open with it", async ({
  page,
}, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  await stepPhoneTap(ctx);
  const tapped = await phoneTapReadout(ctx);
  expect(tapped.card, "the tap on a phone did not open the selection card").toBeTruthy();
  expect(tapped.dock, "the card and the dock are one sheet at a time on a phone").toBe(false);
});

test("site-panel: customize opens the style sections as a phone sheet", async ({ page }, testInfo) => {
  const ctx = await panelStart(page, testInfo);
  await stepPhoneCustomize(ctx);
  const opened = await phoneCustomizeReadout(ctx);
  expect(opened.sections).toEqual(STYLE_SECTIONS);
  expect(opened.card, "the sheet shuts the details card").toBe(false);
  expect((opened.sheet as { bottom: number }).bottom, "the sheet covers the bottom row's island").toBeLessThanOrEqual(
    PHONE_ISLAND_TOP,
  );
});
