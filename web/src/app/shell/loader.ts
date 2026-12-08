// The page's tabs: the tab list. Every scene the page shows is a tab, whatever its source (view/scene/source.ts): the page's own scene,
// a scene the address names, a file that is dropped or chosen, or the home tab, the start screen (app/shell/home.ts), which shows
// until a scene is opened from it. The first tab is shown at startup; the others load when first chosen. Loading and
// presenting one tab is app/shell/show-tab.ts; this file keeps the list, the current tab and the file island (app/shell/tab-bar.ts).

import { setSceneLink } from "@/app/stage/share";
import { dropPanel } from "@/app/tab/panel-state";
import { TabRuntime } from "@/app/tab/tab-runtime";
import { setShown, stopTrajectory } from "@/app/tab/trajectory-session";
import { errorText } from "@/core/errors";
import { type Source } from "@/core/model/session";
import { pageName } from "@/view/page/dom";
import { showDetails, showInspector } from "@/view/page/panels";
import { fromOf, HOME, nameOf } from "@/view/scene/source";
import { fail, focusUrl, showHome } from "./home";
import { allowOpen } from "./open-files";
import { loadSource, openRead, present, reloadShown, type Tab, type TabHost } from "./show-tab";
import { showTabs, type TabHandlers } from "./tab-bar";
import { addTab, chooseLeaving, closeTab, openTabs, tabsOf, uniqueLabel } from "./tab-model";

// What the loader keeps between events. `tabs` is the list and its current tab (the file island shows it: app/shell/tab-bar.ts);
// `shown` is the tab whose scene is on the stage (null until one loads) and `servedVersion` the server's version of the
// live scene on the stage (stamped when a live load succeeds, never when it fails). `latestVersion` is the last version a
// status reported (the failed reload's Retry reloads it). The live loads run one after another (`liveTurn`), so each
// compares the version with what the stage shows when its turn comes. `tabListeners` hear which tab is being shown,
// before it loads (live.ts shows the follow note with it).
const state = {
  tabs: tabsOf<Tab>([]),
  shown: null as Tab | null,
  servedVersion: null as string | null,
  latestVersion: null as string | null,
  liveTurn: Promise.resolve(),
  tabListeners: [] as ((source: Source) => void)[],
};

function inLiveTurn<T>(task: () => Promise<T>): Promise<T> {
  const result = state.liveTurn.then(task);
  const ignore = () => undefined;
  state.liveTurn = result.then(ignore, ignore); // a failed load does not stop the ones after it
  return result;
}
export function onTabChange(listener: (source: Source) => void): void {
  state.tabListeners.push(listener);
}

// The shown tab is set through setShownTab, so the trajectory session finds the tab on show (app/tab/trajectory-session.ts).
function setShownTab(tab: Tab | null): void {
  state.shown = tab;
  setShown(tab?.runtime ?? null);
}

// The shown tab is left by the tab that is about to be shown: its pending compile is dropped (TabRuntime.leave).
function leaveShown(): void {
  state.shown?.runtime.leave();
}

// The tab that is shown (the list's current one), if the page has any.
const currentTab = (): Tab | undefined => state.tabs.tabs[state.tabs.current];
const currentIsHome = (): boolean => currentTab()?.runtime.source.kind === "home";

// What presenting a tab takes from this list (show-tab.ts).
const host: TabHost = {
  shown: () => state.shown,
  current: currentTab,
  setShown: setShownTab,
  leaveShown,
  showHome: showHomeTab,
  setServedVersion: (version) => {
    state.servedVersion = version;
  },
  announce: (source) => {
    for (const listener of state.tabListeners) listener(source);
  },
  liveTurn: inLiveTurn,
  retryLive: () => void reloadLive(state.latestVersion),
};

function tabOf(label: string, source: Source): Tab {
  return { label, runtime: new TabRuntime(source, loadSource) };
}

function homeTab(): Tab {
  return tabOf(nameOf(HOME), HOME);
}

// The home tab: the start screen over the stage. Its name is the page's title; a gemmy serve page lists its served
// scene (the live tab's name) first.
function showHomeTab(): void {
  leaveShown();
  setShownTab(null);
  setSceneLink(null);
  pageName.value = { name: nameOf(HOME), from: fromOf(HOME) };
  document.title = "gemmy";
  // The details card's buttons act on the scene that is on the stage, which the start screen covers: it closes.
  showDetails(false);
  showInspector(false);
  const live = state.tabs.tabs.find((tab) => tab.runtime.source.kind === "live");
  showHome(live ? nameOf(live.runtime.source) : null);
}

// Shows the current tab's scene: the one path for every source. The tab's read is what it shows (openRead).
async function showCurrent(): Promise<void> {
  const tab = currentTab();
  if (!tab) return;
  await present(host, tab, () => openRead(host, tab));
}

// gemmy serve reports a version (on its status): when the live tab is the one on the stage and the version is not the
// one on the stage, the scene is loaded in place (reloadShown). Otherwise, or with no version, nothing happens. When the
// live tab is current but not on the stage (no scene yet, or a file is shown, or its last load failed), it is opened the
// usual way (not awaited: the turn it would wait for is this one).
export function reloadLive(version: string | null | undefined): Promise<void> {
  if (version) state.latestVersion = version;
  return inLiveTurn(async () => {
    const tab = currentTab();
    if (!version || tab?.runtime.source.kind !== "live" || version === state.servedVersion) return;
    if (tab !== state.shown) {
      void showCurrent();
      return;
    }
    await reloadShown(host, tab);
  });
}

function choose(k: number): Promise<void> {
  // Choosing the file that is on the stage changes nothing: its view and selection stay (docs/ui.md, rule 2).
  if (k === state.tabs.current && state.shown === state.tabs.tabs[k]) return Promise.resolve();
  // The start screen is transient: leaving it for another file closes it (app/shell/tab-model.ts chooseLeaving).
  state.tabs = chooseLeaving(state.tabs, k, (tab) => tab.runtime.source.kind === "home");
  renderBar();
  return showCurrent();
}

// Closing a tab ends its loads and releases the stage's pointers to it. Closing a tab that is shown brings up its right
// neighbor, else its left one; closing another leaves the scene on the stage as it is. Closing the last scene tab leaves the home tab.
function closeAt(k: number): Promise<void> {
  const wasCurrent = k === state.tabs.current;
  const closed = state.tabs.tabs[k];
  // The trajectory stops first: its stop reads the graph that close() disposes.
  stopTrajectory(closed.runtime);
  closed.runtime.close();
  dropPanel(closed.runtime);
  if (state.shown === closed) setShownTab(null);
  state.tabs = closeTab(state.tabs, k, homeTab());
  renderBar();
  return wasCurrent ? showCurrent() : Promise.resolve();
}

// ---- the file island ----
// The page's own scene and a live scene are not closed from the file island. The home tab is closed while another tab
// remains (alone, it has nothing to leave). A scene tab can be closed, and closing the last one leaves the home tab, except
// with opening off, where the last file stays.
function isClosable(source: Source, many: boolean): boolean {
  if (source.kind === "home") return many;
  if (source.kind === "embedded" || source.kind === "live") return false;
  // With opening off the start screen opens nothing, so the last file stays (docs/ui.md, rule 6).
  return allowOpen.peek() || fileCount() > 1;
}

// How many open tabs are files (every tab but the start screen).
function fileCount(): number {
  return state.tabs.tabs.filter((tab) => tab.runtime.source.kind !== "home").length;
}

// The file island's state for the tabs now (app/shell/tab-bar.ts). The page's own link, if it has one, is tab 0.
function renderBar(): void {
  const many = state.tabs.tabs.length > 1;
  const handlers: TabHandlers = {
    choose: (k) => void choose(k),
    close: (k) => void closeAt(k),
    add: openNewTab,
    own: () => {
      if (state.tabs.current !== 0) void choose(0);
    },
  };
  showTabs(
    state.tabs.tabs.map((tab) => ({
      label: tab.label,
      closable: isClosable(tab.runtime.source, many),
      home: tab.runtime.source.kind === "home",
    })),
    state.tabs.current,
    handlers,
  );
}

// The home tab (the New tab), chosen when the page has one already.
function openHomeTab(): void {
  const k = state.tabs.tabs.findIndex((tab) => tab.runtime.source.kind === "home");
  if (k >= 0) {
    void choose(k);
    return;
  }
  state.tabs = addTab(state.tabs, homeTab());
  renderBar();
  void showCurrent();
}

// ---- adding tabs ----
// A tab per source, labeled by its name made unique among the labels taken, so two files with the same name stay
// apart in the bar.
function tabsFor(sources: readonly Source[], taken: readonly string[]): Tab[] {
  const labels = [...taken];
  return sources.map((source) => {
    const label = uniqueLabel(nameOf(source), labels);
    labels.push(label);
    return tabOf(label, source);
  });
}

// Opens sources as tabs: in place of the home tab when it is the current one, else at the end. The first of them is
// shown.
export function openSources(sources: readonly Source[]): void {
  const tabs = tabsFor(
    sources,
    state.tabs.tabs.map((tab) => tab.label),
  );
  state.tabs = openTabs(state.tabs, tabs, currentIsHome());
  renderBar();
  void showCurrent();
}

// The page's tabs at startup. `read` gives the page's sources, or throws when the address is bad (the message goes on
// the start screen). No sources: the home tab alone.
// Resolves once the first tab is shown (its scene drawn, or the start screen).
export async function startTabs(read: () => Source[]): Promise<void> {
  let sources: Source[] = [];
  let problem: string | null = null;
  try {
    sources = read();
  } catch (error) {
    problem = errorText(error);
  }
  const opening = sources.length > 0 ? sources : [HOME];
  state.tabs = openTabs(tabsOf<Tab>([]), tabsFor(opening, []), false);
  renderBar();
  // The error goes on the start screen after the tab is shown: showing the home tab clears the card's error.
  await showCurrent();
  if (problem !== null) fail(problem);
}

// The start screen's served card: the live tab, chosen when the page has one.
export function openServed(): void {
  const k = state.tabs.tabs.findIndex((tab) => tab.runtime.source.kind === "live");
  if (k >= 0) void choose(k);
}

// The file island's +: the home tab, with its address box focused.
function openNewTab(): void {
  openHomeTab();
  focusUrl();
}
