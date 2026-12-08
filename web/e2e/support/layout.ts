// The layout rules of the browser suite (the old tests/test_browser.py (deleted, git history): _layout_failures, _edge_tab_failures and the start-cover
// check), and the reads the driver made for them (the old driver (deleted, git history): LAYOUT, ROWS, EDGE_TAB, PEEK_MEDIA, COVER and
// measureLayout). A page is read at a wide window (1280 px) and at a phone's (393 px); each check names what it measured.
import { type CDPSession, expect, type Page } from "@playwright/test";
import { settle } from "./gl-counters";

// The layout is read at the desktop width, and at a phone's (which starts with its lens row folded).
// The layout is read at the desktop width, and at a phone's (which starts with its lens row folded).
export const PHONE_WIDTH_PX = 393;
export const LAYOUT_TOLERANCE_PX = 1.0;
export const EDGE_PEEK_PX = 4.0;
export const ISLAND_PX = 44.0;
const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800, mode: "wide" },
  { name: "phone", width: 393, height: 852, mode: "phone" },
] as const;
type Viewport = (typeof VIEWPORTS)[number];
// The layout the page shows at one viewport (driver LAYOUT): boxes and the spread of each island's center lines.
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export interface FileBox extends Box {
  width: number;
  padding: number;
  content: number;
}
export interface Shot {
  viewport: { width: number; height: number };
  rows: number;
  areaRows: number;
  scrollWidth: number;
  controls: { menu: number; tools: number; row: number };
  spread: { menu: number; tools: number; topBar: number; row: number };
  menuBox: Box | null;
  fileIsland: FileBox | null;
  tools: Box | null;
  toolsEdges: { left: boolean; right: boolean };
  chevrons: { side: string; inside: boolean }[];
  gap: number;
}
// The top bar's two rows with the dock open (driver ROWS).
export interface Row {
  top: number;
  bottom: number;
  spread: number;
}
export interface Rows {
  rows: number;
  areaRows: number;
  tools: Row | null;
  title: Row | null;
}
export interface EdgeState {
  box: { left: number; right: number; top: number; bottom: number; width: number; height: number };
  viewportWidth: number;
  icons: { name: string | null; width: number }[];
  hitAtEdge: boolean;
  focusVisible: boolean;
  dock: number | null;
}
export interface EdgeTab {
  rest: EdgeState;
  hover: EdgeState;
  focused: EdgeState;
  open: EdgeState;
  peekMedia: string[];
}
// The layout in each state of one viewport: the dock shut, the lens row unfolded, and the menu open.
export interface Views {
  shut: Shot;
  unfolded: Shot;
  open: Shot;
}
// The desktop also has the dock open (its top-bar rows) and the edge tab.
export interface Layout {
  desktop: Views & { dock: Rows; edgeTab: EdgeTab };
  phone: Views;
}

// A press at the center of an element, as a user's mouse makes it (the menu opens on a press). Raw mouse events, as the driver
// sent them: the press is not checked for what is under it.
export async function mouseClick(page: Page, selector: string): Promise<void> {
  const box = await page.locator(selector).boundingBox();
  if (box === null) throw new Error(`no box for ${selector}`);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
}

// A click through the element's own click() (driver clickJs).
export async function jsClick(page: Page, selector: string): Promise<void> {
  await page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) throw new Error(`no element ${sel}`);
    el.click();
  }, selector);
}

export async function openExportMenu(page: Page): Promise<void> {
  await mouseClick(page, "#export-button");
  await expect(page.locator("#export-panel")).toHaveCount(1);
}

export async function closeExportMenu(page: Page): Promise<void> {
  await mouseClick(page, "#export-button");
  await expect(page.locator("#export-panel")).toHaveCount(0);
}

// The dock is open (or shut): its data-dock says so, and the dock's slide is finished (the old driver's waitForDock).
export async function waitForDock(page: Page, open: boolean): Promise<void> {
  await expect(page.locator("html")).toHaveAttribute("data-dock", open ? "open" : "shut");
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) animation.finish();
  });
}
// The page's layout at one viewport (driver setViewport): the emulated size, then the mode the page reports. A phone is a touch
// device (mobile emulation), turned on once the page says it is in the phone layout.
async function setViewport(page: Page, cdp: CDPSession, viewport: Viewport): Promise<void> {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await expect(page.locator("html")).toHaveAttribute("data-mode", viewport.mode);
  if (viewport.mode === "phone") {
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: true,
    });
  }
}

// The layout the page shows (driver LAYOUT), read in the page.
function layoutShot(): Shot {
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
  const boxOf = (el: Element | null): Box | null => {
    if (!el || !shown(el)) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  };
  const gridRows = (node: Element | null) =>
    node ? getComputedStyle(node).gridTemplateRows.trim().split(/\s+/).length : 0;
  const areaRows = (node: Element | null) =>
    node ? (getComputedStyle(node).gridTemplateAreas.match(/"[^"]*"/g) ?? []).length : 0;
  const ui = document.getElementById("ui");
  const tools = document.getElementById("tools");
  const menuControls = shownAll("#file-island button, #file-island a");
  const toolControls = shownAll("#tools button");
  const rowControls = shownAll("#lens-column button, #lens-column output");
  const items = shownAll("#export-panel");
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
  const toolsEdges = () => {
    if (!tools || !shown(tools)) return { left: false, right: false };
    return {
      left: tools.scrollLeft > 2,
      right: tools.scrollLeft + tools.clientWidth < tools.scrollWidth - 2,
    };
  };
  return {
    viewport: { width: innerWidth, height: innerHeight },
    rows: gridRows(ui),
    areaRows: areaRows(ui),
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
    controls: { menu: menuControls.length, tools: toolControls.length, row: rowControls.length },
    spread: {
      menu: spread(menuControls),
      tools: spread(toolControls),
      topBar: spread([...menuControls, ...toolControls]),
      row: spread(rowControls),
    },
    menuBox: items.length ? box : null,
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
      const t = tools?.getBoundingClientRect();
      return {
        side: el.classList.contains("scroll-chevron-left") ? "left" : "right",
        inside: t
          ? r.left >= t.left - 0.5 && r.right <= t.right + 0.5 && r.top >= t.top - 0.5 && r.bottom <= t.bottom + 0.5
          : false,
      };
    }),
    tools: boxOf(tools),
    gap: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gap")),
  };
}

// The top bar's two rows with the dock open (driver ROWS).
function rowsShot(): Rows {
  const shown = (el: Element) => el.getClientRects().length > 0;
  const rowOf = (els: Element[]): Row | null => {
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
    areaRows: ui ? (getComputedStyle(ui).gridTemplateAreas.match(/"[^"]*"/g) ?? []).length : 0,
    tools: rowOf([...document.querySelectorAll("#tools button")]),
    title: rowOf([...document.querySelectorAll("#file-island button, #file-island a, #export-area button")]),
  };
}

// The media conditions of the rules that peek the edge tab (a translate-x of 4 px), read from the page's stylesheets. "" is
// the rule's own, unconditioned, place.
function peekMediaOf(): string[] {
  const found: string[] = [];
  const walk = (rules: CSSRuleList, media: string) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule) {
        if (rule.style.getPropertyValue("--tw-translate-x") === "4px") found.push(media);
      } else if (rule instanceof CSSMediaRule || rule instanceof CSSLayerBlockRule || rule instanceof CSSSupportsRule) {
        walk(rule.cssRules, "conditionText" in rule ? String(rule.conditionText) : media);
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      walk(sheet.cssRules, "");
    } catch {
      // A cross-origin sheet (a font's) has no readable rules: it is skipped.
    }
  }
  return found;
}

// The edge tab (app/react/inspector-toggle.tsx) as the desktop reads it (driver EDGE_TAB).
function edgeStateOf(): EdgeState {
  const tab = document.getElementById("inspector-tab");
  if (!tab) throw new Error("no edge tab");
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

// The edge tab at the desktop width, with the dock shut: at rest (the pointer away), on hover, on keyboard focus, and open
// (driver measureEdgeTab). The dock is shut again at the end.
async function measureEdgeTab(page: Page): Promise<EdgeTab> {
  // The slide is a CSS transition an idle page may not advance: a read first finishes the tab's running transitions.
  const finishSlides = () =>
    page.evaluate(() => {
      for (const animation of document.getElementById("inspector-tab")?.getAnimations() ?? []) animation.finish();
    });
  const pointerTo = async (x: number, y: number) => {
    await page.mouse.move(x, y);
    await finishSlides();
  };
  const tabCenter = () =>
    page.evaluate(() => {
      const r = document.getElementById("inspector-tab")?.getBoundingClientRect();
      return { x: ((r?.left ?? 0) + (r?.right ?? 0)) / 2, y: ((r?.top ?? 0) + (r?.bottom ?? 0)) / 2 };
    });
  const edge = {} as EdgeTab;
  await pointerTo(600, 400);
  edge.rest = await page.evaluate(edgeStateOf);
  const { x, y } = await tabCenter();
  await pointerTo(x, y);
  edge.hover = await page.evaluate(edgeStateOf);
  await pointerTo(600, 400);
  // A key press makes the next focus a keyboard one (focus-visible).
  await page.keyboard.down("Shift");
  await page.keyboard.up("Shift");
  await page.evaluate(() => document.getElementById("inspector-tab")?.focus());
  await finishSlides();
  edge.focused = await page.evaluate(edgeStateOf);
  await page.evaluate(() => document.getElementById("inspector-tab")?.blur());
  await finishSlides();
  edge.peekMedia = await page.evaluate(peekMediaOf);
  await mouseClick(page, "#inspector-tab");
  await waitForDock(page, true);
  await finishSlides();
  edge.open = await page.evaluate(edgeStateOf);
  await mouseClick(page, "#inspector-tab");
  await waitForDock(page, false);
  return edge;
}

// The layout at each viewport (driver measureLayout): read with the dock shut, the lens row unfolded (a phone starts folded),
// and the menu open. The desktop is also read with the dock open, and the edge tab is measured last.
export async function measureLayout(page: Page): Promise<Layout> {
  const cdp = await page.context().newCDPSession(page);
  const views: Partial<Record<Viewport["name"], Views>> = {};
  let dock: Rows | null = null;
  for (const viewport of VIEWPORTS) {
    await setViewport(page, cdp, viewport);
    await settle(page);
    if (await page.evaluate(() => document.documentElement.dataset.dock === "open")) {
      await mouseClick(page, "#inspector-tab");
      await waitForDock(page, false);
      await settle(page);
    }
    const shut = await page.evaluate(layoutShot);
    const folded = await page.evaluate(
      () => document.getElementById("view-toggle")?.getAttribute("aria-expanded") === "false",
    );
    if (folded) {
      await jsClick(page, "#view-toggle");
      await settle(page);
    }
    const unfolded = await page.evaluate(layoutShot);
    if (folded) {
      await jsClick(page, "#view-toggle");
      await settle(page);
    }
    await openExportMenu(page);
    const open = await page.evaluate(layoutShot);
    await closeExportMenu(page);
    views[viewport.name] = { shut, unfolded, open };
    if (viewport.name === "desktop") {
      await mouseClick(page, "#inspector-tab");
      await waitForDock(page, true);
      await settle(page);
      dock = await page.evaluate(rowsShot);
      await mouseClick(page, "#inspector-tab");
      await waitForDock(page, false);
      await settle(page);
    }
  }
  // Last, so its desktop emulation and its pointer leave nothing behind for the viewports above.
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await settle(page);
  const edgeTab = await measureEdgeTab(page);
  const desktop = views.desktop;
  const phone = views.phone;
  if (desktop === undefined || phone === undefined || dock === null) throw new Error("the layout was not read");
  return { desktop: { ...desktop, dock, edgeTab }, phone };
}

const failuresOfGridRows = (where: string, tracks: number, declared: number, want: number): string[] => {
  const failures: string[] = [];
  if (tracks !== declared) {
    failures.push(`${where}: the island layer has ${tracks} grid rows but declares ${declared} (an implicit row)`);
  }
  if (declared !== want) failures.push(`${where}: the island layer declares ${declared} grid rows, not ${want}`);
  return failures;
};

// The edge tab's checks (the Python _edge_tab_failures).
function edgeTabFailures(edge: EdgeTab): string[] {
  const failures: string[] = [];
  const { rest, hover, focused } = edge;
  const open = edge.open;
  const width = rest.viewportWidth;
  const overhang = rest.box.right - width;
  if (Math.abs(overhang - EDGE_PEEK_PX) > LAYOUT_TOLERANCE_PX) {
    failures.push(
      `desktop: the edge tab at rest reaches ${overhang.toFixed(1)} px past the edge, not ${EDGE_PEEK_PX} px`,
    );
  }
  const names = rest.icons.map((icon) => icon.name);
  if (names.join(",") !== ["lucide-chevron-left", "lucide-sliders-horizontal"].join(",")) {
    failures.push(`desktop: the edge tab at rest shows the icons ${JSON.stringify(names)}`);
  }
  if (Math.abs(rest.box.height - ISLAND_PX) > LAYOUT_TOLERANCE_PX) {
    failures.push(`desktop: the edge tab is ${rest.box.height.toFixed(1)} px high, not the island's ${ISLAND_PX} px`);
  }
  if (!rest.hitAtEdge) failures.push("desktop: the edge tab at rest does not take a press at the screen's edge");
  for (const [name, state] of [
    ["hover", hover],
    ["keyboard focus", focused],
  ] as const) {
    if (Math.abs(state.box.right - state.viewportWidth) > LAYOUT_TOLERANCE_PX) {
      failures.push(`desktop: the edge tab on ${name} ends at ${state.box.right.toFixed(1)} px, not the edge`);
    }
  }
  if (JSON.stringify(edge.peekMedia) !== JSON.stringify(["(hover: hover)"])) {
    failures.push(`desktop: the edge tab's peek is in the media ${JSON.stringify(edge.peekMedia)}, not (hover: hover)`);
  }
  if (!focused.focusVisible) failures.push("desktop: the edge tab did not take a keyboard focus-visible");
  const openNames = open.icons.map((icon) => icon.name);
  if (openNames.join(",") !== "lucide-chevron-right") {
    failures.push(`desktop: the open edge tab shows the icons ${JSON.stringify(openNames)}`);
  }
  if (Math.abs(open.box.height - ISLAND_PX) > LAYOUT_TOLERANCE_PX) {
    failures.push(`desktop: the open edge tab is ${open.box.height.toFixed(1)} px high, not ${ISLAND_PX} px`);
  }
  if (open.dock === null || Math.abs(open.box.right - open.dock) > LAYOUT_TOLERANCE_PX) {
    failures.push(
      `desktop: the open edge tab does not sit at the dock's left side (${JSON.stringify(open.box)}, dock ${open.dock})`,
    );
  }
  return failures;
}

// The layout's checks (the Python _layout_failures): an empty list when the layout holds.
export function layoutFailures(layout: Layout): string[] {
  const failures: string[] = [];
  const shots: [string, Views][] = [
    ["desktop", layout.desktop],
    ["phone", layout.phone],
  ];
  for (const [name, shot] of shots) {
    const width = name === "phone" ? PHONE_WIDTH_PX : 1280;
    if (shot.open.viewport.width !== width)
      failures.push(`${name}: the layout was read at ${shot.open.viewport.width} px`);
    if (shot.open.scrollWidth > shot.open.viewport.width) {
      failures.push(`${name}: the page scrolls sideways (${shot.open.scrollWidth} px wide)`);
    }
    for (const island of ["menu", "tools"] as const) {
      const spread = shot.shut.spread[island];
      if (spread > LAYOUT_TOLERANCE_PX) {
        failures.push(`${name}: the ${island} island's controls are ${spread.toFixed(2)} px off one center line`);
      }
    }
  }
  const { desktop, phone } = layout;
  const topBar = desktop.shut.spread.topBar;
  if (topBar > LAYOUT_TOLERANCE_PX) {
    failures.push(`desktop: the top bar's controls are ${topBar.toFixed(2)} px off one center line`);
  }
  // The lens and zoom row, measured unfolded (a phone starts folded): its controls share one center line.
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    const unfolded = shot.unfolded;
    if (unfolded.controls.row < 2) failures.push(`${name}: the lens and zoom row shows no controls when unfolded`);
    const spread = unfolded.spread.row;
    if (spread > LAYOUT_TOLERANCE_PX) {
      failures.push(`${name}: the lens and zoom row's controls are ${spread.toFixed(2)} px off one center line`);
    }
  }
  // With the dock open (below 1560 px its toolbar takes a row of its own), the two rows of the top bar do not overlap, and
  // each keeps its controls on one center line.
  const rows = desktop.dock;
  const { tools, title } = rows;
  if (tools === null || title === null) {
    failures.push("desktop, dock open: a top-bar row has no controls");
  } else {
    if (!(tools.bottom <= title.top || title.bottom <= tools.top)) {
      failures.push(
        `desktop, dock open: the toolbar row and the title row overlap (${JSON.stringify(tools)} and ${JSON.stringify(title)})`,
      );
    }
    for (const [name, row] of [
      ["toolbar", tools],
      ["title", title],
    ] as const) {
      if (row.spread > LAYOUT_TOLERANCE_PX) {
        failures.push(
          `desktop, dock open: the ${name} row's controls are ${row.spread.toFixed(2)} px off one center line`,
        );
      }
    }
  }
  // The island layer has no implicit grid row in any state: three rows, except with the dock open below 1560 px, which
  // declares four (style.css, #ui).
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    for (const state of ["shut", "unfolded", "open"] as const) {
      failures.push(...failuresOfGridRows(`${name}, ${state}`, shot[state].rows, shot[state].areaRows, 3));
    }
  }
  failures.push(...failuresOfGridRows("desktop, dock open", desktop.dock.rows, desktop.dock.areaRows, 4));
  // The file island never overlaps the toolbar island, in any arrangement.
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    for (const state of ["shut", "unfolded", "open"] as const) {
      const files = shot[state].fileIsland;
      const toolbar = shot[state].tools;
      if (files === null || toolbar === null) continue;
      if (
        files.left < toolbar.right &&
        toolbar.left < files.right &&
        files.top < toolbar.bottom &&
        toolbar.top < files.bottom
      ) {
        failures.push(`${name} (${state}): the file island overlaps the toolbar island`);
      }
    }
  }
  const shut = desktop.shut;
  if (shut.fileIsland !== null && shut.tools !== null) {
    const gap = shut.gap;
    if (shut.fileIsland.right > shut.tools.left - gap + LAYOUT_TOLERANCE_PX) {
      failures.push(
        `desktop: the file island ends at ${shut.fileIsland.right.toFixed(1)} px, past the toolbar's left edge ` +
          `${shut.tools.left.toFixed(1)} px less the ${gap} px gap`,
      );
    }
  }
  // The file island is the top bar's only island on the left: its box holds the trigger (or the name as text) at one height.
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    const files = shot.shut.fileIsland;
    if (files !== null && files.bottom - files.top > 60) {
      failures.push(`${name}: the file island is ${(files.bottom - files.top).toFixed(1)} px tall`);
    }
  }
  // The file island is as wide as its content and its padding: it does not stretch.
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
    if (slack > LAYOUT_TOLERANCE_PX) {
      failures.push(
        `${name}: the file island is ${island.width.toFixed(1)} px for ${island.content.toFixed(1)} px of content ` +
          `and ${island.padding} px of padding`,
      );
    }
  }
  // The toolbar's chevrons: one on each side its row has more on, each inside the toolbar island.
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    const drawn = shot.shut.chevrons.map((chevron) => chevron.side).sort();
    const more = (["left", "right"] as const).filter((side) => shot.shut.toolsEdges[side]).sort();
    if (drawn.join(",") !== more.join(",")) {
      failures.push(`${name}: the toolbar's chevrons are on [${drawn}], but its edges with more are [${more}]`);
    }
    if (!shot.shut.chevrons.every((chevron) => chevron.inside)) {
      failures.push(`${name}: a toolbar chevron sits outside the toolbar island`);
    }
  }
  // The menu opens on the screen.
  for (const [name, shot] of [
    ["desktop", desktop],
    ["phone", phone],
  ] as const) {
    const box = shot.open.menuBox;
    const size = shot.open.viewport;
    if (box === null) {
      failures.push(`${name}: the menu did not open`);
    } else if (box.left < 0 || box.top < 0 || box.right > size.width || box.bottom > size.height) {
      failures.push(`${name}: the menu's box ${JSON.stringify(box)} is not on the ${size.width}x${size.height} screen`);
    }
  }
  failures.push(...edgeTabFailures(desktop.edgeTab));
  return failures;
}

// The start screen covers the window (driver COVER, startCover): #home's box is the window on all four edges, at a wide window
// and at a phone's, and the island layer has its three grid rows. Read on the start screen; the window is put back to wide.
export interface CoverShot {
  viewport: { width: number; height: number };
  home: { top: number; left: number; right: number; bottom: number };
  rows: number;
  areaRows: number;
}
export interface Cover {
  desktop: CoverShot;
  phone: CoverShot;
}

function coverShot(): CoverShot {
  const home = document.getElementById("home")?.getBoundingClientRect();
  const ui = document.getElementById("ui");
  return {
    viewport: { width: innerWidth, height: innerHeight },
    home: { top: home?.top ?? NaN, left: home?.left ?? NaN, right: home?.right ?? NaN, bottom: home?.bottom ?? NaN },
    rows: ui ? getComputedStyle(ui).gridTemplateRows.trim().split(/\s+/).length : 0,
    areaRows: ui ? (getComputedStyle(ui).gridTemplateAreas.match(/"[^"]*"/g) ?? []).length : 0,
  };
}

export async function readStartCover(page: Page): Promise<Cover> {
  const cdp = await page.context().newCDPSession(page);
  const cover: Partial<Cover> = {};
  for (const viewport of VIEWPORTS) {
    await setViewport(page, cdp, viewport);
    await settle(page);
    cover[viewport.name] = await page.evaluate(coverShot);
  }
  await setViewport(page, cdp, VIEWPORTS[0]);
  await settle(page);
  if (cover.desktop === undefined || cover.phone === undefined) throw new Error("the start cover was not read");
  return { desktop: cover.desktop, phone: cover.phone };
}

// The start-cover checks (the Python test_the_start_screen_covers_the_window_at_wide_and_phone): an empty list when it holds.
export function coverFailures(cover: Cover): string[] {
  const failures: string[] = [];
  for (const name of ["desktop", "phone"] as const) {
    const shot = cover[name];
    const view = shot.viewport;
    const want = { top: 0, left: 0, right: view.width, bottom: view.height };
    for (const edge of ["top", "left", "right", "bottom"] as const) {
      if (!(Math.abs(shot.home[edge] - want[edge]) <= LAYOUT_TOLERANCE_PX)) {
        failures.push(`${name}: the start screen's ${edge} edge is ${shot.home[edge]} px, not ${want[edge]} px`);
      }
    }
    failures.push(...failuresOfGridRows(`${name}, start screen`, shot.rows, shot.areaRows, 3));
  }
  return failures;
}
