// A tab's runtime: the one owner of what a tab holds while it is open, and of the ways it changes.
// It holds the source, the read (a graph of its own, app/tab/read-graph.ts), the notes already told, the view and selection
// the file was left with, the panel state (app/tab/panel-state.ts), the trajectory and the graph. The design is docs/design/session.md.
// Closing the tab stops its read. The latest show presents the tab's scene.
// An edit sets the config's slices; the graph runs again what they feed, and the runtime puts the result on the stage
// (onFrame, show). Leaving the tab disposes its graph and aborts its jobs (leave).

import { type FileMemory } from "@/app/stage/stage";
import { type SceneConfig } from "@/build/config/config";
import { type Framed, type TabGraph, trajectoryNodes } from "@/build/derived/nodes";
import {
  commit as commitRevision,
  current,
  currentIds,
  historyOf,
  redo as redoRevision,
  undo as undoRevision,
} from "@/build/session/config-history";
import { SignalsEngine } from "@/core/graph/signals-engine";
import { held, type Result } from "@/core/graph/spec";
import { type Scene } from "@/core/model/scene";
import { type Answers, type ConfigHistory, type Edited, type RuleIds, type Source } from "@/core/model/session";
import { setSlotMask, visibilityChanged } from "@/view/draw-data/slot-mask";
import { countedNotes, note } from "@/view/page/message";
import { loaded } from "@/view/state";
import { type ReadResult, type SourceReader, TabRead } from "./read-graph";
import { type Loaded, type NeedsInput } from "./read-input";
import { activeModel, compiling, type StructureModel } from "./structure-model";
import { pageEffects } from "./trajectory-effects";
import { reasonText, type Session } from "./trajectory-session";

// A read that failed with an error, not a question: a show reads again.
function isError(result: Result<Loaded>): boolean {
  return result.status === "failed" && "error" in result.reason;
}

// The show request of a tab: current while it is the tab's latest show and the tab is still open.
export interface Show {
  isCurrent(): boolean;
}

// The structure a tab has on show: its model, the setter that keeps the scene its config compiles to, the stage's show of a
// compiled scene, the config the graph runs with and the one its last compile worked for (a compile that fails goes back to it),
// and the scenes the doc and the stage hold now.
interface Presented {
  model: StructureModel;
  setDoc: (doc: Scene) => void;
  showFrame: (doc: Scene, ruleIds: RuleIds) => void;
  applied: SceneConfig;
  compiled: SceneConfig;
  doc: Scene;
  onStage: { scene: Scene; config: SceneConfig };
}

// The runtime whose structure is on show. The panel's edits and the undo keys go to it (editShown, undoShown, redoShown).
let presented: TabRuntime | null = null;

// The panel committed `next` as the shown structure's config, with the rule changes the edit made. With no structure on show,
// nothing happens.
export function editShown(next: Edited<SceneConfig>): void {
  presented?.edit(next);
}

// The keys' undo and redo of the shown structure (docs/ui.md "Undo and redo"); with no structure on show, nothing happens.
export function undoShown(): void {
  presented?.undo();
}

export function redoShown(): void {
  presented?.redo();
}

// The session rule ids of the config the shown structure's panel shows now (phase-4 contract R19.1): the rows of the panel by id. It
// is null with no structure on show. The frame on the canvas may be of an older revision (its ids are the publication's).
export function shownRuleIds(): RuleIds | null {
  return presented?.ruleIds() ?? null;
}

export class TabRuntime {
  readonly source: Source;
  // What the cards answered (types, format, label elements): the read's input beside the source.
  answers: Answers = {};
  // The tab's read, started by the first show; null before it, and after a declined question or a close.
  private reading: TabRead | null = null;
  // The loaded scene whose notes were shown, so they show once.
  told: Loaded | null = null;
  // The view and selection the file was left with, restored when it is shown again (app/stage/stage.ts).
  memory: FileMemory | null = null;
  // The trajectory this tab holds (app/tab/trajectory-session.ts): set when the tab shows a scene with one, and dropped when another
  // tab is shown or this tab is closed, so a revisited tab starts its trajectory again from frame 1.
  trajectory: Session | null = null;
  // The graph of the structure on show: null while no structure is on show.
  graph: TabGraph | null = null;

  private showCount = 0;
  private closed = false;
  private structure: Presented | null = null;
  // The graph's subscriptions that put its scene on the stage (presentModel): they end when another tab is shown (stopPresenting)
  // or the graph is left, so a change or a build that finishes later cannot change the stage of a tab that is not shown.
  private presenting: (() => void)[] = [];
  // The model last left, with the config its scene was compiled from (leave).
  private kept: { model: StructureModel; compiled: SceneConfig } | null = null;
  // The pending apply can be canceled before its animation tick or timer task.
  private cancelApply: (() => void) | undefined;
  // The config history of the model last shown (docs/ui.md "Undo and redo"). A model loaded again (an answer that re-read the
  // file) is a new model, so its history starts at the config it opens with.
  private history: { model: StructureModel; revisions: ConfigHistory<SceneConfig> } | null = null;

  constructor(
    source: Source,
    private readonly reader: SourceReader,
  ) {
    this.source = source;
  }

  // The signal of the current read, which a load and its progress check; aborted once the read stops.
  readSignal(): AbortSignal {
    return this.reading?.signal ?? AbortSignal.abort();
  }

  // The tab's read, for a show: kept while it is running or over with a scene or a question, else read again.
  open(): Promise<ReadResult> {
    const { reading } = this;
    return reading === null || isError(reading.current) ? this.restart() : reading.settled();
  }

  // Reads the source again: a read in progress stops (a held question is released), and the read starts from the answers so far.
  restart(): Promise<ReadResult> {
    this.reading?.stop();
    this.reading = new TabRead(this.reader, this.source, this.answers);
    return this.reading.settled();
  }

  // The card's answer to the question `asked`: `patch` is set on the answers, and the read runs again from them (a types answer
  // resumes the held read). An answer to a question that is no longer asked does nothing (null).
  answer(asked: NeedsInput, patch: Answers): Promise<ReadResult> | null {
    if (this.reading?.asked() !== asked) return null;
    this.answers = { ...this.answers, ...patch };
    this.reading.setAnswers(this.answers);
    return this.reading.settled();
  }

  // The card declined the question `asked` (its Cancel): the read stops and its held read is released. A stale decline does nothing.
  decline(asked: NeedsInput): boolean {
    if (this.reading?.asked() !== asked) return false;
    this.reading.stop();
    this.reading = null;
    return true;
  }

  // Undo of a saved map that was used: the read asks for the map rather than applying a saved one.
  undoAppliedMap(): Promise<ReadResult> {
    this.answers = { ...this.answers, types: undefined, autoMatch: false };
    return this.restart();
  }

  // Each show of the tab takes the next number; only the latest show presents the scene.
  startShow(): Show {
    this.showCount += 1;
    const id = this.showCount;
    return { isCurrent: () => !this.closed && this.showCount === id };
  }

  // The structure of this tab is on show: the panel edits its config, `setDoc` keeps each scene the config compiles to (so the
  // tab shows its current scene when it is shown again), and `showFrame` puts a compiled scene on the stage. The tab's graph is
  // built here, with the config as the user left it: an edit kept while the tab was away compiles now.
  presentModel(
    model: StructureModel,
    setDoc: (doc: Scene) => void,
    showFrame: (doc: Scene, ruleIds: RuleIds) => void,
  ): void {
    const compiled = this.kept?.model === model ? this.kept.compiled : model.config.peek();
    const applied = model.config.peek();
    const scene = model.compiled;
    this.structure = { model, setDoc, showFrame, applied, compiled, doc: scene, onStage: { scene, config: compiled } };
    presented = this;
    activeModel.value = model;
    this.historyFor(model);
    const nodes = trajectoryNodes(pageEffects(model, compiled), {
      structure: model.structure,
      files: model.files,
      trajectory: model.trajectory,
    });
    const engine = new SignalsEngine();
    this.graph = { engine, nodes };
    nodes.setConfig(engine, applied, this.ruleIds()!);
    this.resumePresenting();
  }

  // While an exact trajectory supplies the drawing, the static frame is
  // compiled only on demand, for example if the read fails and stays at frame one.
  resumePresenting(): void {
    if (this.presenting.length > 0) return;
    const { engine, nodes } = this.graph!;
    this.presenting.push(engine.subscribe(nodes.firstFrame, (result) => this.onFrame(result)));
  }

  // The tab is no longer shown: its graph stops putting scenes on the stage (presentModel's subscriptions end). The graph itself
  // is disposed when the tab is left (leave).
  stopPresenting(): void {
    for (const stop of this.presenting) stop();
    this.presenting = [];
  }

  // The tab is left: another tab is shown, or this one closes. A pending edit is dropped, not run, and its graph is disposed:
  // its jobs are aborted and nothing is shown (no note, no stage change). The panel's config is kept as the user left it; the
  // config its scene was last compiled from is kept with the model, and showing the model again builds a graph for the difference.
  leave(): void {
    const structure = this.structure;
    if (structure === null) return;
    this.cancelApply?.();
    this.cancelApply = undefined;
    compiling.value = false;
    this.stopPresenting();
    this.graph!.engine.dispose();
    this.graph = null;
    this.kept = { model: structure.model, compiled: structure.compiled };
    this.structure = null;
    presented = null;
    activeModel.value = null;
  }

  // The frame 1 compile of the graph changed. A compile that worked is the scene the doc keeps (and the stage shows, while no
  // run is held), and its warnings are told. A compile that failed changes nothing but the config, which goes back
  // to the one that compiled, in the panel and in the graph.
  private onFrame(result: Result<Framed>): void {
    const structure = this.structure!;
    if (result.status === "failed") {
      const { engine, nodes } = this.graph!;
      structure.applied = structure.compiled;
      this.maskOnStage(structure.compiled);
      structure.model.config.value = structure.compiled;
      nodes.setConfig(engine, structure.compiled, this.ruleIds()!);
      note({ title: "The change was not applied", detail: reasonText(result.reason), kind: "error" });
      return;
    }
    if (result.status !== "ready") return;
    const frame = result.value;
    structure.compiled = structure.applied;
    if (frame.scene !== structure.doc) {
      structure.doc = frame.scene;
      structure.setDoc(frame.scene);
      if (frame.warnings.length > 0) note(countedNotes("Compiled", frame.warnings));
    }
    this.show();
  }

  // Puts the frame 1 scene on the stage. A tab with a trajectory shows the run's publications instead (app/tab/trajectory-load.ts);
  // a scene already on the stage is left alone.
  private show(): void {
    const structure = this.structure!;
    const { engine, nodes } = this.graph!;
    const frame = held(engine.read(nodes.firstFrame));
    if (frame === undefined || this.trajectory !== null) return;
    if (frame.scene === structure.onStage.scene) return;
    structure.onStage = { scene: frame.scene, config: structure.compiled };
    structure.showFrame(frame.scene, this.ruleIds()!);
  }

  // The panel committed `next` as the config: one step of the history, then the change is set as any change is. The panel
  // calls this only for a commit (a drag commits at its end, app/react/style-panel/tweakpane-adapter.ts), so each call is a step.
  edit(next: Edited<SceneConfig>): void {
    const structure = this.structure;
    if (structure === null) return;
    this.history = { model: structure.model, revisions: commitRevision(this.historyFor(structure.model), next) };
    this.setConfig(next.config);
  }

  // The session ids of the rules of the config shown now, in the document's order.
  ruleIds(): RuleIds | null {
    const structure = this.structure;
    return structure === null ? null : this.ruleIdsOf(structure.model);
  }

  // The same for a model this tab is about to present.
  ruleIdsOf(model: StructureModel): RuleIds {
    return currentIds(this.historyFor(model));
  }

  // Undo and redo step the history to the revision before or after the shown one, and set that config through setConfig, so
  // it is classed and compiled as an edit is. A step that the history cannot take does nothing.
  undo(): void {
    this.step(undoRevision);
  }

  redo(): void {
    this.step(redoRevision);
  }

  private step(move: (revisions: ConfigHistory<SceneConfig>) => ConfigHistory<SceneConfig>): void {
    const structure = this.structure;
    if (structure === null) return;
    const before = this.historyFor(structure.model);
    const after = move(before);
    if (after === before) return;
    this.history = { model: structure.model, revisions: after };
    this.setConfig(current(after));
  }

  // The history of `model`, which this tab keeps while the model is shown. A model the tab has not shown before starts at the
  // config it opens with.
  private historyFor(model: StructureModel): ConfigHistory<SceneConfig> {
    const held = this.history;
    if (held !== null && held.model === model) return held.revisions;
    const revisions = historyOf(model.config.peek());
    this.history = { model, revisions };
    return revisions;
  }

  // Sets the shown structure's config to `next`: the one path a config change takes, a user's edit or an undo alike. The change
  // shows in the panel at once, and reaches the graph in a task of its own, so a run of changes (a slider's keys, say) that
  // lands before that task sets the latest config once.
  private setConfig(next: SceneConfig): void {
    if (this.structure === null) return;
    const masked = this.maskOnStage(next);
    this.structure.model.config.value = next;
    compiling.value = true;
    this.cancelApply?.();
    const queue = () => {
      const timer = setTimeout(() => this.apply(), 0);
      this.cancelApply = () => clearTimeout(timer);
    };
    // Let the mask reach the canvas before the graph recompiles the static head.
    if (masked && document.visibilityState === "visible") {
      const tick = requestAnimationFrame(queue);
      this.cancelApply = () => cancelAnimationFrame(tick);
    } else queue();
  }

  private maskOnStage(config: SceneConfig): boolean {
    const requested = { config, ids: this.ruleIds()! };
    if (this.trajectory?.run?.requestVisibility(requested)) return true;
    // The static head can be on screen before the worker has published its opening.
    const publication = loaded.peek().publication;
    const { onStage } = this.structure!;
    if (publication?.loaded !== onStage.scene) return false;
    setSlotMask({
      layout: publication.layout,
      store: publication.store,
      installed: { config: onStage.config, ids: publication.ruleIds },
      requested,
    });
    return visibilityChanged(publication.layout);
  }

  // Sets the config into the graph's slices: the graph runs again what the slices that moved feed, and nothing else (a change
  // that moves no slice, such as a detection setting, runs nothing).
  private apply(): void {
    this.cancelApply = undefined;
    compiling.value = false;
    const structure = this.structure!;
    structure.applied = structure.model.config.peek();
    if (this.trajectory?.run?.publication) this.stopPresenting();
    this.graph!.nodes.setConfig(this.graph!.engine, structure.applied, this.ruleIds()!);
  }

  // The tab is closed: every show of it is stale from now on, its read stops (a held question is released), and its structure
  // is left.
  close(): void {
    this.leave();
    this.reading?.stop();
    this.reading = null;
    this.closed = true;
  }
}
