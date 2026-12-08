// The load progress: what the page shows while a tab loads, from its first read until its first frame is drawn (docs/ui.md
// "Load progress"). This module owns that state. The loader and the structure load report stages, atom counts and the
// file's bytes into it; React draws it (app/react/load-progress.tsx). The clock and the frame counter are passed in by
// createLoadProgress, so the rules are tested with a fake clock (web/test/page/load-progress.test.ts).
import { computed, type ReadonlySignal, signal } from "@preact/signals-core";
import { observeReads, type ReadObserver } from "@/read/gzip/source";

export const READING_FILE = "Reading the file";
export const READING_SCENE = "Reading the scene";
export const READING_ATOMS = "Reading atoms";
export const FINDING_NEIGHBORS = "Finding neighbors";
export const BUILDING_SCENE = "Building the scene";
export const DRAWING = "Drawing";
export type Stage =
  | typeof READING_FILE
  | typeof READING_SCENE
  | typeof READING_ATOMS
  | typeof FINDING_NEIGHBORS
  | typeof BUILDING_SCENE
  | typeof DRAWING;
export type ProgressPlacement = "card" | "message";

// Where a tab's load shows: under the toolbar when the tab is the one on the stage (a reload), else in the start screen's
// card (a new tab's load). docs/ui.md "Load progress".
export function placementOf<T>(shown: T | null, tab: T): ProgressPlacement {
  return shown === tab ? "message" : "card";
}

// A stage never moves back: a report of an earlier stage (a late step of a load) is ignored.
const ORDER: readonly Stage[] = [
  READING_FILE,
  READING_SCENE,
  READING_ATOMS,
  FINDING_NEIGHBORS,
  BUILDING_SCENE,
  DRAWING,
];

// A load shows nothing for this long (a quick one does not flash), and a stage shows its elapsed seconds after this long.
export const SHOW_AFTER_MS = 150;
export const ELAPSED_AFTER_MS = 2000;

export interface Clock {
  now(): number;
  // Calls `fn` once, `ms` from now; returns the cancel.
  after(ms: number, fn: () => void): () => void;
  // Calls `fn` at the next frame; returns the cancel.
  nextFrame(fn: () => void): () => void;
}

// What the indicator draws. `bytes` is set while the file is read and its reads are known; `elapsedS` once the stage has
// run for ELAPSED_AFTER_MS.
export interface LoadView {
  placement: ProgressPlacement;
  stage: Stage;
  bytes: { read: number; size: number } | null;
  fileSize: number | null;
  atoms: number | null;
  elapsedS: number | null;
}

interface Run {
  placement: ProgressPlacement;
  startedAt: number;
  stage: Stage;
  stageAt: number;
  file: Blob | null;
  read: number | null;
  atoms: number | null;
  cancelFrame: (() => void) | null;
}

export interface LoadProgress {
  // A load starts: its placement, its first stage and, for a structure file, the file whose reads are counted.
  begin(start: { placement: ProgressPlacement; stage: Stage; file: Blob | null }): void;
  // The current load moves to `stage` (ignored when the signal is no longer current or the stage is earlier).
  stage(signal: AbortSignal, stage: Stage): void;
  atoms(signal: AbortSignal, count: number): void;
  // The first frame is awaited: the load's last stage. It ends when `frames` (the drawn frame count) moves past its value now.
  drawing(signal: AbortSignal, frames: () => number): void;
  // The load is over (drawn, failed, or replaced by a home tab).
  end(): void;
  // The indicator's state: null when nothing shows (no load, or one under SHOW_AFTER_MS).
  readonly view: ReadonlySignal<LoadView | null>;
}

export function createLoadProgress(clock: Clock): LoadProgress {
  const run = signal<Run | null>(null);
  const now = signal(clock.now());
  // Bumped by every change of the run's fields, which are edited in place: the view reads it, so a change always shows.
  const revision = signal(0);
  const changed = (): void => {
    revision.value += 1;
  };

  // The one timer: it wakes when the threshold, the elapsed-seconds mark or the next whole second is due.
  let wake: (() => void) | null = null;
  function schedule(): void {
    wake?.();
    wake = null;
    const current = run.peek();
    if (current === null) return;
    const t = clock.now();
    let due: number;
    if (t < current.startedAt + SHOW_AFTER_MS) due = current.startedAt + SHOW_AFTER_MS;
    else if (t - current.stageAt < ELAPSED_AFTER_MS) due = current.stageAt + ELAPSED_AFTER_MS;
    else due = t + 1000;
    wake = clock.after(Math.max(0, due - t), () => {
      wake = null;
      now.value = clock.now();
      schedule();
    });
  }

  function current(signal: AbortSignal): Run | null {
    const r = run.peek();
    return r !== null && !signal.aborted ? r : null;
  }

  function touch(): void {
    now.value = clock.now();
    changed();
    schedule();
  }

  const view = computed<LoadView | null>(() => {
    const r = run.value;
    revision.value;
    if (r === null) return null;
    const t = now.value;
    if (t < r.startedAt + SHOW_AFTER_MS) return null;
    const inStage = t - r.stageAt;
    return {
      placement: r.placement,
      stage: r.stage,
      bytes: r.file !== null && r.read !== null ? { read: r.read, size: r.file.size } : null,
      fileSize: r.file !== null ? r.file.size : null,
      atoms: r.atoms,
      elapsedS: inStage >= ELAPSED_AFTER_MS ? Math.floor(inStage / 1000) : null,
    };
  });

  // Counts the file's reads (core/bytes/source.ts): only the load's own file, not the sidecars or a stale load's.
  const observe: ReadObserver = (file, read) => {
    const r = run.peek();
    if (r === null || r.file !== file) return;
    r.read = read;
    changed();
  };

  function end(): void {
    run.value?.cancelFrame?.();
    run.value = null;
    wake?.();
    wake = null;
    observeReads(null);
  }

  return {
    view,
    begin({ placement, stage, file }) {
      end();
      const t = clock.now();
      now.value = t;
      run.value = {
        placement,
        startedAt: t,
        stage,
        stageAt: t,
        file,
        read: null,
        atoms: null,
        cancelFrame: null,
      };
      observeReads(observe);
      schedule();
    },
    stage(signal, stage) {
      const r = current(signal);
      if (r === null || ORDER.indexOf(stage) < ORDER.indexOf(r.stage) || stage === r.stage) return;
      r.stage = stage;
      r.stageAt = clock.now();
      touch();
    },
    atoms(signal, count) {
      const r = current(signal);
      if (r === null) return;
      r.atoms = count;
      touch();
    },
    drawing(signal, frames) {
      const r = current(signal);
      if (r === null) return;
      if (r.stage !== DRAWING) {
        r.stage = DRAWING;
        r.stageAt = clock.now();
      }
      const baseline = frames();
      const check = (): void => {
        if (run.peek() !== r) return;
        if (frames() > baseline) end();
        else r.cancelFrame = clock.nextFrame(check);
      };
      r.cancelFrame = clock.nextFrame(check);
      touch();
    },
    end,
  };
}

// The page's own load progress: the browser's clock and frame counter.
const browserClock: Clock = {
  now: () => performance.now(),
  after(ms, fn) {
    const id = setTimeout(fn, ms);
    return () => clearTimeout(id);
  },
  nextFrame(fn) {
    const id = requestAnimationFrame(() => fn());
    return () => cancelAnimationFrame(id);
  },
};
const load = createLoadProgress(browserClock);

export const loadView = load.view;
export const beginLoad = load.begin;
export const reportStage = load.stage;
export const reportAtoms = load.atoms;
export const reportDrawing = load.drawing;
export const endLoad = load.end;

// The indicator's words: the stage, then the file's size (while it is read) and the atom count, then the elapsed seconds.
export function progressText(view: LoadView): string {
  let text = view.stage;
  if (view.stage === READING_FILE && view.fileSize !== null) text += ` · ${sizeText(view.fileSize)}`;
  if (view.atoms !== null) text += ` · ${atomsText(view.atoms)}`;
  if (view.elapsedS !== null) text += `… ${view.elapsedS} s`;
  return text;
}

export function atomsText(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)} M atoms`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)} k atoms`;
  return `${count} atoms`;
}

// The bar's value: the percent of the file read, from 0 to 100 (0 for an empty file).
export function percentRead(read: number, size: number): number {
  return size > 0 ? Math.min(100, (read / size) * 100) : 0;
}

export function sizeText(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
