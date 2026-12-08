import { type stageReading } from "@/app/stage/stage";
import { type ReadHold } from "@/build/motion/protocol";
import { releasable } from "@/build/motion/releasable";
import { type NativeSink } from "@/build/trajectory/read-job";
import { type SlotLayout } from "@/view/draw-data/slot-types";
import { frameInstallGate, readCheckpoint } from "../../test/support/read-hold";

// Loaded only by the test viewer's trace plugin. Frame indices are zero-based.
// Add timeOrigin to each local stamp to align realms. workMs sums a phase's disjoint intervals.
interface Focus {
  id: number;
  read: number;
  revision: number;
  frame: number;
}

interface Span {
  start: number;
  end: number;
  frames: number;
  workMs: number;
}

let nextId = 0;
export function focus(read: number, revision: number, frame: number): Focus {
  return { id: ++nextId, read, revision, frame };
}

export function line(
  trace: Focus,
  realm: string,
  phase: string,
  start: number,
  end: number,
  frames: number,
  extra = {},
) {
  console.info(
    "GEMMY_FOCUS_EDIT " +
      JSON.stringify({ ...trace, realm, phase, timeOrigin: performance.timeOrigin, start, end, frames, ...extra }),
  );
}

export function collect(trace: Focus, realm: string, prefix = "") {
  const phases = new Map<string, Span>();
  return {
    prefix,
    record(phase: string, start: number, end: number, frames: number, workMs = end - start) {
      const span = phases.get(phase);
      if (span === undefined) phases.set(phase, { start, end, frames, workMs });
      else {
        span.end = end;
        span.frames += frames;
        span.workMs += workMs;
      }
    },
    flush() {
      for (const [phase, { start, end, frames, workMs }] of phases) {
        line(trace, realm, prefix + phase, start, end, frames, { workMs });
      }
      phases.clear();
    },
  };
}

// Each assembly worker runs one range at a time. Stop collecting when it posts the shown piece.
export let history: ReturnType<typeof collect> | undefined;
export function beginHistory(trace: Focus | undefined, provisional = false): void {
  history =
    trace === undefined
      ? undefined
      : collect(trace, provisional ? "search" : "assembly", provisional ? "provisional-" : "");
}
export function endHistory(): void {
  history?.flush();
  history = undefined;
}

interface Install extends Pick<Span, "start" | "frames"> {
  trace: Focus;
  prefix: string;
}
const installing = new WeakMap<object, Install>();
const masking = new WeakMap<object, Install>();

export function maskedFrame(publication: object, read: number, revision: number, frame: number, start: number): void {
  const trace = focus(read, revision, frame);
  masking.set(publication, { trace, start, frames: 1, prefix: "" });
  line(trace, "page", "visibility-mask", start, performance.now(), 1);
}

export function installingFrame(publication: object, trace: Focus, frames: number, provisional = false): void {
  installing.set(publication, { trace, start: performance.now(), frames, prefix: provisional ? "provisional-" : "" });
}

export function installedFrame(publication: object, frame: number): void {
  const install = installing.get(publication);
  if (install?.trace.frame === frame) {
    line(install.trace, "page", `${install.prefix}install`, install.start, performance.now(), install.frames);
  }
}

export function layoutFrame(
  publication: object,
  { from, to }: { from: number; to: number },
  { start, workMs }: { start: number; workMs: number },
): void {
  const install = installing.get(publication);
  if (install !== undefined && from <= install.trace.frame && install.trace.frame < to)
    line(install.trace, "page", "layout-build", start, performance.now(), to - from, { workMs });
}

export function drawnFrame(store: object, frame: number, at: number, layout?: SlotLayout): void {
  for (const pending of [installing, masking]) {
    const install = pending.get(store);
    if (install?.trace.frame !== frame) continue;
    pending.delete(store);
    rendered.push(install);
    line(install.trace, "page", `${install.prefix}first-draw`, at, at, 1, layout && drawnCounts(layout));
  }
}

function drawnCounts(layout: SlotLayout) {
  let drawnAtoms = 0;
  let drawnPolyhedra = 0;
  for (const index of layout.atomSpheres) if (layout.shown[index]) drawnAtoms++;
  for (const owner of layout.solids.values()) {
    if (owner.collection === "polyhedra" && owner.slots.some((index) => layout.shown[index])) drawnPolyhedra++;
  }
  return { drawnAtoms, drawnPolyhedra };
}

export function pagePhase(publication: object, phase: string, start: number, end = performance.now()): void {
  const install = installing.get(publication) ?? masking.get(publication);
  if (install !== undefined) line(install.trace, "page", install.prefix + phase, start, end, install.frames);
}

const rendered: Install[] = [];

export function canvasFrame(start: number, end: number): void {
  for (const install of rendered) line(install.trace, "page", `${install.prefix}canvas-render`, start, end, 1);
  rendered.length = 0;
}

export const lastSwap: Record<"before" | "after", ReturnType<typeof stageReading> | null> = {
  before: null,
  after: null,
};

const startupSeen = new WeakMap<object, Set<string>>();
export function firstRead(owner: object, phase: string): void {
  let seen = startupSeen.get(owner);
  if (seen === undefined) {
    seen = new Set();
    startupSeen.set(owner, seen);
  }
  if (seen.has(phase)) return;
  seen.add(phase);
  readStart(phase);
}

export function readStart(phase: string, details = {}): void {
  console.info(
    "GEMMY_READ_START " +
      JSON.stringify({ phase, timeOrigin: performance.timeOrigin, at: performance.now(), ...details }),
  );
}

export let readHold: ReadHold = "none";
export const readReleases = new WeakMap<object, () => void>();
export function setReadHold(hold: ReadHold): void {
  readHold = hold;
}

// The first plain-file read to cross the test’s byte threshold waits for release.
interface FileHold {
  at: number;
  wait: Promise<void>;
  go: () => void;
}
let armedHold: FileHold | null = null;
let releaseHeld: (() => void) | null = null;
export function holdFileRead(at: number): void {
  let go: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => {
    go = resolve;
  });
  armedHold = { at, wait, go };
}
export function releaseFileRead(): void {
  releaseHeld?.();
  releaseHeld = null;
}

export function pauseFileRead(read: number): Promise<void> | undefined {
  if (armedHold === null || read < armedHold.at) return;
  const hold = armedHold;
  armedHold = null;
  releaseHeld = hold.go;
  return hold.wait;
}

let workerGate: ReturnType<typeof releasable> | undefined;
export let workerInstallGate: ReturnType<typeof frameInstallGate> | undefined;
export function armWorkerHold(at: ReadHold): void {
  if (at !== "none") {
    workerGate = releasable();
    workerInstallGate = frameInstallGate();
  }
}
export function releaseWorkerHold(): void {
  workerGate?.release();
}
export function workerCheckpoint(at: ReadHold, sink: NativeSink) {
  return workerGate === undefined ? undefined : readCheckpoint(at, workerGate.released, sink);
}
