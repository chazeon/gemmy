// Loading and presenting one tab: its source's scene (or the question its read asks the card), its progress, what it puts on
// the stage and its notes. The tab list (app/shell/loader.ts) hands the tab in with a TabHost, what presenting needs from the list.
// A structure's loading is in structure-load.ts, its questions in read-input.ts, and the read itself (its states and effects)
// is the tab runtime's (app/tab/tab-runtime.ts).

import { installPublication } from "@/app/stage/run-install";
import { setSceneLink, takePendingAddress } from "@/app/stage/share";
import { memoryOfStage, openScene, updateScene } from "@/app/stage/stage";
import { showPanel } from "@/app/tab/panel-state";
import { type ReadResult } from "@/app/tab/read-graph";
import { formatNameOf, type Loaded, type NeedsInput } from "@/app/tab/read-input";
import { loadStructure } from "@/app/tab/structure-load";
import { type TabRuntime } from "@/app/tab/tab-runtime";
import { startTrajectory } from "@/app/tab/trajectory-load";
import { stopTrajectory } from "@/app/tab/trajectory-session";
import { rememberMap } from "@/app/tab/type-preset-store";
import { resolvedPeriodic } from "@/build/config/config";
import { nextTask } from "@/core/lib/task-queue";
import { type Answers, type InputNeed, type PageStructureSource, type Source } from "@/core/model/session";
import { restrictMap } from "@/read/structure/types";
import { NO_RULE_IDS } from "@/view/draw-data/run-publication";
import { pageName } from "@/view/page/dom";
import {
  beginLoad,
  endLoad,
  placementOf,
  READING_FILE,
  READING_SCENE,
  reportDrawing,
  SHOW_AFTER_MS,
} from "@/view/page/load-progress";
import { clearNote, note, noteTitle, STAY } from "@/view/page/message";
import { showDetails, showInspector } from "@/view/page/panels";
import { framesDrawnCount, nextFrame } from "@/view/render/loop";
import { fetchGist, fetchLive, fetchPageFile, fetchScene, fetchServedVersion } from "@/view/scene/fetch";
import { sceneFromFile } from "@/view/scene/read";
import { fromOf, hasTypes, linkOf, nameOf } from "@/view/scene/source";
import { startCellBox } from "./cell-box";
import { ask, clearPrompt, fail, hideCard, showLoadingCard } from "./home";
import { loadNote } from "./load-note";

// A tab: its label in the bar and its runtime, which owns its source, its read, its loaded scene and its notes
// (app/tab/tab-runtime.ts).
export interface Tab {
  label: string;
  runtime: TabRuntime;
}

// What presenting a tab takes from the tab list (loader.ts): the tab on the stage and the current tab, the stage's setters,
// the start screen, the live loads' turn, the listeners that hear a tab is being shown, and the retry of a failed live reload.
export interface TabHost {
  shown(): Tab | null;
  current(): Tab | undefined;
  setShown(tab: Tab | null): void;
  leaveShown(): void;
  showHome(): void;
  setServedVersion(version: string | null): void;
  announce(source: Source): void;
  liveTurn<T>(task: () => Promise<T>): Promise<T>;
  retryLive(): void;
}

// ---- loading ----
// A source's scene, or the question its read asks the card (structure-load.ts). A live source's version is read before its scene,
// so the scene is at least that version (the status check compares it); it is stamped when the load succeeds (showLoaded, reloadShown).
export async function loadSource(source: Source, answers: Answers, signal: AbortSignal): Promise<Loaded> {
  switch (source.kind) {
    case "home":
      throw new Error("the home tab has no scene to load");
    case "embedded":
      return { doc: source.doc, name: nameOf(source) };
    case "live": {
      const version = await fetchServedVersion();
      const doc = await fetchLive();
      return { doc, name: nameOf(source), version };
    }
    case "url":
      return { doc: await fetchScene(source.url), name: nameOf(source) };
    case "gist": {
      const { name, doc } = await fetchGist(source.id, source.file);
      return { doc, name };
    }
    case "file":
      return { doc: await sceneFromFile(source.file), name: nameOf(source) };
    case "structure":
      return loadStructure(source, answers, signal);
    case "page-structure":
      return loadPageStructure(source, answers, signal);
  }
}

// A structure of the page's folder: its files are fetched, then it loads as a dropped structure does.
async function loadPageStructure(source: PageStructureSource, answers: Answers, signal: AbortSignal): Promise<Loaded> {
  const [file, ...sidecars] = await Promise.all([source.file, ...source.sidecars].map(fetchPageFile));
  return loadStructure({ kind: "structure", file, sidecars }, answers, signal);
}

// The read a show waits for: a live tab reads again (its server may have a newer scene), and its reads run in turn; any other
// tab's read is the runtime's (a loaded tab is not read again).
export function openRead(host: TabHost, tab: Tab): Promise<ReadResult> {
  const { runtime } = tab;
  return runtime.source.kind === "live" ? host.liveTurn(() => runtime.restart()) : runtime.open();
}

// Presents the tab: the prelude every show takes, then the outcome of the read `start` gives (null: nothing to wait for). Only the
// latest show presents, and a read whose outcome comes after the tab was left or replaced shows nothing.
export async function present(host: TabHost, tab: Tab, start: () => Promise<ReadResult> | null): Promise<void> {
  const show = tab.runtime.startShow();
  const shown = host.shown();
  // A trajectory belongs to the tab on show: its worker stops and its player resets when another tab is shown.
  if (shown) stopTrajectory(shown.runtime);
  // The tab on show stops presenting its scene as soon as another tab is chosen, so its graph changes nothing on the stage.
  if (shown && shown !== tab) shown.runtime.stopPresenting();
  // The file on the stage keeps its view and selection before the page moves on (docs/ui.md, rule 2).
  if (shown) shown.runtime.memory = memoryOfStage();
  clearPrompt();
  clearNote();
  host.announce(tab.runtime.source);
  if (tab.runtime.source.kind === "home") {
    endLoad();
    host.showHome();
    return;
  }
  // A tab that is on the stage reloads under the toolbar; a tab that is not shows its progress in the card (docs/ui.md "Load
  // progress"). A structure file's read is counted; the other sources have one stage.
  const placement = placementOf(host.shown(), tab);
  const { source } = tab.runtime;
  beginLoad({
    placement,
    stage: hasTypes(source) ? READING_FILE : READING_SCENE,
    file: source.kind === "structure" ? source.file : null,
  });
  const outcome = start();
  if (outcome === null) {
    endLoad();
    return;
  }
  const progress = setTimeout(() => {
    if (placement === "card" && isShown(host, tab, show)) showLoadingCard();
  }, SHOW_AFTER_MS);
  const result = await outcome;
  clearTimeout(progress);
  if (!isShown(host, tab, show)) return;
  if (result.status === "ready") {
    const loaded = result.value;
    if (loaded.learned !== undefined) {
      rememberMap(loaded.learned.fileName, loaded.learned.signature, loaded.learned.types);
    }
    showLoaded(host, tab, loaded);
    reportDrawing(tab.runtime.readSignal(), framesDrawnCount);
    return;
  }
  if ("needs" in result.reason) askCard(host, tab, result.reason.question as NeedsInput);
  else failedLoad(result.reason.error);
}

// The tab is on show, and the show is the latest one.
function isShown(host: TabHost, tab: Tab, show: { isCurrent(): boolean }): boolean {
  return show.isCurrent() && tab === host.current();
}

function showLoaded(host: TabHost, tab: Tab, loaded: Loaded): void {
  showLoadedScene(host, tab, loaded);
  if (loaded.trajectory !== undefined)
    startTrajectory(tab.runtime, loaded.trajectory, {
      showPublication: installPublication,
      afterDraw: () => nextFrame().then(nextTask),
    });
}

function showLoadedScene(host: TabHost, tab: Tab, loaded: Loaded): void {
  const ruleIds = loaded.model ? tab.runtime.ruleIdsOf(loaded.model) : NO_RULE_IDS;
  openScene({ doc: loaded.doc, ruleIds }, takePendingAddress(), tab.runtime.memory, tab.label);
  if (loaded.version !== undefined) host.setServedVersion(loaded.version);
  host.leaveShown();
  host.setShown(tab);
  showPanel(tab.runtime);
  if (loaded.model) {
    tab.runtime.presentModel(
      loaded.model,
      (doc) => {
        loaded.doc = doc; // the tab keeps the scene its config compiles to
      },
      updateScene,
    );
    // A made-up box is hidden when its structure first opens; a tab shown again keeps what the user did since.
    startCellBox(
      resolvedPeriodic(loaded.model.config.peek().cell, loaded.model.structure.pbc),
      tab.runtime.told !== loaded,
    );
  }
  setSceneLink(linkOf(tab.runtime.source, location.href));
  pageName.value = { name: loaded.name, from: fromOf(tab.runtime.source) };
  document.title = `gemmy: ${loaded.name}`;
  hideCard();
  tellOnce(host, tab, loaded);
}

// The notes of a load: a saved map that was used, else the warnings its compile raised. Shown once per load.
function tellOnce(host: TabHost, tab: Tab, loaded: Loaded): void {
  if (tab.runtime.told === loaded) return;
  tab.runtime.told = loaded;
  const message = loadNote(
    loaded.applied,
    loaded.warnings ?? [],
    () => void present(host, tab, () => tab.runtime.undoAppliedMap()),
  );
  if (message !== null) note(message);
}

// A load that failed: a message on the card (the read names what it was loading, app/tab/read-graph.ts). The card's buttons would act
// on the scene before, so they close.
function failedLoad(error: string): void {
  endLoad();
  showDetails(false);
  showInspector(false);
  fail(error.replace(/^\w*Error: /, ""));
}

// What the card says when its Cancel leaves a file unopened, by the question it was on.
const NOT_OPENED: Record<InputNeed, string> = {
  types: "its LAMMPS types have no element",
  format: "its format is not known",
  "label-elements": "some atoms have no element",
};

// The card asks the question of a read: its prompt's apply and cancel go back to the read (the runtime checks the question is
// still the one asked, so an answer to a replaced question does nothing).
function askCard(host: TabHost, tab: Tab, asked: NeedsInput): void {
  endLoad();
  showDetails(false);
  showInspector(false);
  const { runtime } = tab;
  const { source } = runtime;
  const give = (patch: Answers) => void present(host, tab, () => runtime.answer(asked, patch));
  const card = {
    size: source.kind === "structure" ? source.file.size : undefined,
    format: hasTypes(source) ? formatNameOf(runtime.answers.format, asked.fileName) : undefined,
    cancel: () => {
      if (!runtime.decline(asked)) return;
      fail(`${asked.fileName} was not opened: ${NOT_OPENED[asked.need]}.`);
    },
  };
  switch (asked.need) {
    case "types":
      ask({ ...asked, ...card, apply: (map) => give({ types: restrictMap(map, asked.unresolved) }) });
      return;
    case "format":
      ask({ ...asked, ...card, apply: (format) => give({ format }) });
      return;
    case "label-elements":
      ask({ ...asked, ...card, apply: (labelElements) => give({ labelElements }) });
      return;
  }
}

// The title of the note a failed live reload leaves (its Retry reloads the latest version).
const RELOAD_FAILED = "The live scene could not be reloaded";

// A reload of the tab on the stage: its read runs as a load does, and its progress shows under the toolbar. The new scene goes
// on the stage, and the version is stamped, only when the read succeeds and the tab is still the one shown: a stale reload
// shows nothing. A failed read leaves the scene on the stage, with an error note whose Retry reloads the latest version; the
// note stays until the next note or the Retry, and a later reload that succeeds clears it.
export async function reloadShown(host: TabHost, tab: Tab): Promise<void> {
  const show = tab.runtime.startShow();
  beginLoad({ placement: placementOf(host.shown(), tab), stage: READING_SCENE, file: null });
  const outcome = await tab.runtime.restart();
  if (!isShown(host, tab, show)) return;
  endLoad();
  if (outcome.status === "ready") {
    host.setServedVersion(outcome.value.version ?? null);
    updateScene(outcome.value.doc, NO_RULE_IDS);
    if (noteTitle() === RELOAD_FAILED) clearNote();
    return;
  }
  const detail =
    "error" in outcome.reason ? outcome.reason.error.replace(/^\w*Error: /, "") : "the read did not finish";
  note({
    title: RELOAD_FAILED,
    detail,
    kind: "error",
    ms: STAY,
    action: { label: "Retry", run: host.retryLive },
  });
}
