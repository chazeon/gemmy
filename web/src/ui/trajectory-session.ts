// The trajectory on show, as one session: the scene it was compiled into, its file, the frames read so far and the bake's
// state. The read starts and fills it (trajectory-load.ts), the bake works on it (trajectory-bake.ts), the points' motion
// follows it (trajectory-motion.ts), and stopTrajectory ends it. This file holds the state, the ways it ends, and the scene on
// show derived from that state (sceneOnShow, aliveOf).
import type { AliveTable, BakedPairs, BakeRules } from "../compile/baked";
import type { ResolvedConfig } from "../compile/config";
import type { Molecules } from "../compile/molecules";
import type { WanderHit } from "../compile/motion-wander";
import { errorText, reasonWithout } from "../errors";
import { applyMotion } from "../render/animate";
import { MotionFrame } from "../render/motion-frame";
import { cancel } from "../scene/motion-client";
import type { Scene } from "../types";
import { loaded, requestRender } from "../state";
import type { PageFrame } from "../trajectory/store";
import { note } from "./message";
import { playback } from "../playback/model";
import type { TrajectoryRequest } from "./trajectory-head";

// The bonds and polyhedra the whole-run scene is built from: the worker's bake, or none for a file with no pair rule.
export interface Pairs {
  readonly bonds: BakedPairs;
  readonly links: BakedPairs;
}

// The read, as it has run so far.
export interface ReadState {
  // The atoms per frame, known from the first batch (null before it).
  atomCount: number | null;
  // Frame 1's whole cells per atom (pageBase): the page's frames are kept less them. Set with the first frames.
  base: Float64Array;
  // The frames read so far, in file order.
  frames: PageFrame[];
  // The share of the file the frames come from (0 to 1).
  progress: number;
  // The file's bytes the frames so far end at (null for a gzip file): the basis of the streaming frame count.
  consumed: number | null;
  // The file's exact frame count from its index message (null until the source knows it).
  indexed: number | null;
  // Whether the read has ended: the frame count is final then.
  done: boolean;
}

// The bake: the rules the worker bakes with and the worker's state for them.
export interface BakeState {
  // The rules the scene bakes with (null: nothing to bake).
  rules: BakeRules | null;
  // The rules the worker was last given.
  bakedRules: BakeRules | null;
  // Whether the worker's first bake is in, so it holds its candidates and can retune.
  arrived: boolean;
  // The bakes the worker still owes: one per open and per retune, answered in order, and only the last one is shown.
  owed: number;
  // The pairs the whole-run scene is built from, null until they are known (the bake's, or the read's end for a file with no
  // pair rule). pairsVersion counts each change of them.
  pairs: Pairs | null;
  pairsVersion: number;
}

// The wandering images' scan of the frame-0 scene, with what it was made from: the key (compile/motion-wander.ts wanderKey),
// the frames and frame 1's base it reads. A style edit keeps the key, so its whole-run scene reuses the scan.
export interface WanderScan {
  readonly key: string;
  readonly frames: ReadState["frames"];
  readonly base: ReadState["base"];
  readonly hits: readonly WanderHit[];
}

// The whole-run scene, built for the frame-0 scene, the pairs and the config it was made with (trajectory-bake.ts).
export interface WholeRun {
  readonly frameZero: Scene;
  readonly pairsVersion: number;
  readonly configVersion: number;
  readonly scene: Scene;
  readonly alive: AliveTable;
}

export interface Session {
  readonly fileName: string;
  readonly request: TrajectoryRequest;
  // The frame-0 scene and the config it was compiled from. A recompile replaces them (sceneRecompiled), and counts up
  // configVersion. The scene on show is sceneOnShow(session): the whole-run scene for the pairs known, else frameZero.
  frameZero: Scene;
  config: ResolvedConfig;
  // The molecules the config keeps whole (cells.whole_molecules), or null when it keeps none: the window scans test their atoms
  // by the molecule's center (compile/motion-molecules.ts). A recompile replaces them with the scene.
  molecules: Molecules | null;
  configVersion: number;
  whole: WholeRun | null;
  // Counts the builds of a whole-run scene that were started (trajectory-bake.ts showWholeRun): a build that is not the last
  // one started is stale and stops at its next yield.
  wholeRun: number;
  // The wandering images' scan, kept for a style edit (WanderScan); null until the first whole-run scene.
  wander: WanderScan | null;
  // The atoms of the file's head frame, from which the scene was compiled, so the rules can be made before any batch.
  readonly headAtoms: number;
  readonly showScene: (doc: Scene) => void;
  read: ReadState;
  bake: BakeState;
}

// The counts the browser tests read through their hooks (ui/test-hooks.ts): a recompile adds an attachment, and a retune
// reads no file.
export const counts = { attachments: 0, fileReads: 0 };

let session: Session | null = null;

export function currentSession(): Session | null {
  return session;
}

// The whole-run scene, when it is built for the session's current frame-0 scene, config and pairs; else null.
export function currentWhole(trajectory: Session): WholeRun | null {
  const whole = trajectory.whole;
  if (whole === null) return null;
  const current =
    whole.frameZero === trajectory.frameZero &&
    whole.pairsVersion === trajectory.bake.pairsVersion &&
    whole.configVersion === trajectory.configVersion;
  return current ? whole : null;
}

// The scene on show, derived: the whole-run scene while it is built for the pairs known, else the frame-0 scene.
export function sceneOnShow(trajectory: Session): Scene {
  return currentWhole(trajectory)?.scene ?? trajectory.frameZero;
}

// The alive table of the scene on show (null: every piece is alive, as on the frame-0 scene).
export function aliveOf(trajectory: Session): AliveTable | null {
  return currentWhole(trajectory)?.alive ?? null;
}

// Whether the scene on show is waiting for its bake: the rules are known, the pairs are not, and the worker owes the bake.
// Until it lands the scene on show is frame 0's, which lacks the bonds and polyhedra that form later in the run, so the
// selection is kept through it (presenter.ts), and resolved against the whole-run scene when that is shown.
export function bakePending(): boolean {
  return session !== null && session.bake.rules !== null && session.bake.pairs === null && session.bake.owed > 0;
}

export function beginSession(next: Session): void {
  session = next;
}

// The one place a trajectory ends: the worker stops, the session is forgotten, playback is none, and the scene on show (if it
// has motion) is drawn at its rest positions again, which are frame 0's. Showing another tab calls it (ui/loader.ts), and so
// does a failed read. With no trajectory running there is nothing to stop, so nothing is touched and no frame is drawn.
export function stopTrajectory(): void {
  if (session === null) return;
  cancel();
  const alive = aliveOf(session);
  session = null;
  playback.frames.reset();
  const scene = loaded.value;
  if (scene.motion !== null && scene.data !== undefined) {
    applyMotion(scene.drawn, new MotionFrame(scene.data, alive, null, scene.polyGroups));
    scene.motion = null;
  }
  requestRender();
}

// A read that failed, or a motion that cannot be built: the trajectory stops, frame 1 stays on the stage, and the message
// names the file.
export function failTrajectory(fileName: string, message: string): void {
  stopTrajectory();
  note({ title: `Could not load ${fileName}`, detail: reasonWithout(fileName, message), kind: "error" });
}

// Whether `run` is the latest whole-run build of this session, and the session is still the one on show.
export function isLatestWholeRun(trajectory: Session, run: number): boolean {
  return session === trajectory && trajectory.wholeRun === run;
}

// Runs `build` for a file. A failure is the file's to report: the trajectory stops with its message, and the result is
// undefined. (`build` may return null, which is a result.)
export function guarded<T>(fileName: string, build: () => T): T | undefined {
  try {
    return build();
  } catch (error) {
    failTrajectory(fileName, errorText(error));
    return undefined;
  }
}

// guarded, for a build that awaits: a failure is the file's to report (the trajectory stops with its message). The result is
// undefined then, and also when `build` gave none because it was stopped.
export async function guardedAsync<T>(fileName: string, build: () => Promise<T>): Promise<T | undefined> {
  try {
    return await build();
  } catch (error) {
    failTrajectory(fileName, errorText(error));
    return undefined;
  }
}
