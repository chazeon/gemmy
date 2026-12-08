// The trajectory on show, as one session: its file, its worker and the run the page has installed from it.
// The read starts and fills it (trajectory-load.ts), the tab's graph gives it the config the run is compiled under
// (build/derived/nodes.ts), the page's installed publication is drawn by the stage (app/stage/trajectory-motion.ts), and
// stopTrajectory ends it.
// A session is held by the tab that opened it (TabRuntime.trajectory); the trajectory on show is the shown tab's (shownSession).
// This file holds the state, the ways it ends, and what the graph holds for the run (frameOf, runInputsOf).

import { type Framing } from "@/app/stage/run-install";
import { type ResolvedConfig } from "@/build/config/config";
import { type Framed, type RunInputs, type TabGraph } from "@/build/derived/nodes";
import { type ReadContext } from "@/build/trajectory/read-context";
import { reasonWithout } from "@/core/errors";
import { type Failure, held } from "@/core/graph/spec";
import { publicationOfScene, type RunPublication } from "@/view/draw-data/run-publication";
import { note, setStanding } from "@/view/page/message";
import { frameWindow, playback } from "@/view/playback/model";
import { type MotionHandle } from "@/view/scene/motion-client";
import { requestRender } from "@/view/state";
import { type TrajectoryRequest } from "./trajectory-request";
import { type PageRun } from "./trajectory-run";

// The read, as it has run so far.
export interface ReadState {
  // The share of the file the frames come from (0 to 1).
  progress: number;
  // The file's bytes the frames so far end at (null for a gzip file): the basis of the streaming frame count.
  consumed: number | null;
  // The file's exact frame count from its index message (null until the source knows it).
  indexed: number | null;
  // Whether the read has ended: the frame count is final then.
  done: boolean;
}

// What holds a session: a tab's runtime (app/tab/tab-runtime.ts), which keeps the one trajectory of its tab and the graph.
export interface TrajectoryOwner {
  trajectory: Session | null;
  graph: TabGraph | null;
  resumePresenting?(): void;
}

export interface Session {
  readonly fileName: string;
  // The tab that holds this session (TabRuntime.trajectory).
  readonly runtime: TrajectoryOwner;
  readonly request: TrajectoryRequest;
  // What the frames being held were read with (ReadContext); a read that restarts replaces it.
  context: ReadContext;
  // Puts a publication on the stage: its layout drawn through meshes, the camera and the picking taking it (view/scene).
  readonly showPublication: (publication: RunPublication, framing: Framing | null) => void;
  read: ReadState;
  // The reads started so far: the number the next read is tagged with.
  reads: number;
  // The motion worker of the read this session runs now (view/scene/motion-client.ts), and the page's run of that read. A new read
  // makes new ones, and the old pair ends when the new read's first publication is installed.
  worker: MotionHandle | null;
  run: PageRun | null;
  // The pair of the read that a restart has replaced, still on show until the new read installs its opening.
  superseded: { readonly worker: MotionHandle | null } | null;
  // The publication installed last, whichever read made it: what the stage draws.
  shown: RunPublication | null;
  // The run's warnings are told once, when the first run settles.
  warningsTold: boolean;
  // Whether the installed run is the settled one (the read is in and the settle compile is installed); a restart clears it.
  settled: boolean;
  // What ends with the session: its subscriptions to the graph.
  stops: (() => void)[];
}

// The counts the browser tests read through their hooks (app/shell/test-hooks.ts): a new layout installed is an attachment, and an
// edit that reads no file adds none to the reads.
export const counts = { attachments: 0, fileReads: 0 };

// The tab on show. The loader sets it (setShown) whenever a tab's scene is shown, and the trajectory on show is read through it,
// so a session is never kept anywhere but its tab's runtime.
let shown: TrajectoryOwner | null = null;

export function setShown(runtime: TrajectoryOwner | null): void {
  shown = runtime;
}

// The trajectory on show: the shown tab's session, or null.
export function shownSession(): Session | null {
  return shown?.trajectory ?? null;
}

// Whether the session is the trajectory on show: its tab is the shown one and still holds it. A read's callback checks this first,
// so a session that was stopped, or whose tab is not shown, changes nothing.
export function isOnShow(session: Session): boolean {
  return shown === session.runtime && session.runtime.trajectory === session;
}

// The text of a failed node's reason: a thrown error's message, without its class name ("" for a question).
export function reasonText(reason: Failure): string {
  return "error" in reason ? reason.error.replace(/^\w*Error: /, "") : "";
}

// The tab's graph, which a session reads its inputs from.
function graphOf({ runtime }: Pick<Session, "runtime">): TabGraph {
  return runtime.graph!;
}

// The frame 1 compile on show (the tab's compile of its config, which the graph always holds once a trajectory starts).
export function frameOf(session: Pick<Session, "runtime">): Framed {
  const graph = graphOf(session);
  return held(graph.engine.read(graph.nodes.firstFrame))!;
}

// The config the graph compiles with.
export function resolvedConfigOf(session: Pick<Session, "runtime">): ResolvedConfig {
  const graph = graphOf(session);
  return held(graph.engine.read(graph.nodes.config))!;
}

// What the run reads of the tab now: its config, the files that config names, and its rule ids.
export function runInputsOf(session: Pick<Session, "runtime">): RunInputs {
  const graph = graphOf(session);
  return held(graph.engine.read(graph.nodes.runInputs))!;
}

// Ends the motion worker the session runs now, if it runs one, and the one a restart replaced.
function endWorker(session: Session): void {
  session.run?.stop();
  session.worker?.cancel();
  session.worker = null;
  session.superseded?.worker?.cancel();
  session.superseded = null;
}

// The one place a trajectory ends: its tab's worker stops, the tab forgets the session, and playback is none. Showing another tab
// calls it for the tab that was shown (app/shell/loader.ts), closing a tab calls it, and so does a failed read. With no trajectory held by the tab there is nothing to stop, so nothing is touched.
export function stopTrajectory(runtime: TrajectoryOwner | null): void {
  if (runtime === null || runtime.trajectory === null) return;
  const session = runtime.trajectory;
  endWorker(session);
  for (const stop of session.stops) stop();
  runtime.trajectory = null;
  playback.frames.reset();
  frameWindow.value = null;
  setStanding("frame-window", null);
  requestRender();
}

// A read that failed, or a run that cannot be built: the trajectory stops, frame 1 stays on the stage (the frame 1 compile, drawn
// as a static scene in place of the run's meshes), and the message names the file. A failure of a trajectory that is not on show
// (its tab was left) changes nothing.
export function failTrajectory(session: Session, message: string): void {
  if (!isOnShow(session)) return;
  const shownBefore = session.shown;
  stopTrajectory(session.runtime);
  if (shownBefore !== null) {
    session.showPublication(publicationOfScene(frameOf(session).scene, shownBefore.ruleIds), null);
  }
  session.runtime.resumePresenting?.();
  note({
    title: `Could not load ${session.fileName}`,
    detail: reasonWithout(session.fileName, message),
    kind: "error",
  });
}
