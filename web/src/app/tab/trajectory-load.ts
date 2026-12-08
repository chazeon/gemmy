import { type RangeAcknowledgement } from "@/build/motion/run-protocol";
// A dropped trajectory's read: its first frame is the structure the page shows, and the rest of the file is read as a trajectory.
// The first frame is read by structure-load.ts and read/structure/head.ts. When its tab is shown, the rest is read in the motion
// worker (view/scene/motion-client.ts), which also runs the run: each publication it makes is installed whole through the session's
// showPublication (app/tab/trajectory-run.ts), and the page acknowledges it. The session it fills is trajectory-session.ts, and
// the stage draws the installed publication (app/stage/trajectory-motion.ts).
//
// A config the tab applies reaches the run as an edit (watch). A change of what the read depends on reads the file again: the old
// publication stays on show until the new read's opening is installed.

import { drawn } from "@/app/stage/committed";
import { estimateFrameCount } from "@/build/motion/frame-count";
import { type RunReply } from "@/build/motion/run-protocol";
import { WINDOW_RADIUS } from "@/build/trajectory/drawing-frames";
import { reasonWithout } from "@/core/errors";
import { held } from "@/core/graph/spec";
import { normalizationChoices } from "@/read/structure/normalize/normalize";
import { commitSample } from "@/view/draw-data/committed-sample";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { countedNotes, note, setStanding } from "@/view/page/message";
import { frameWindow, playback, playbackFrames } from "@/view/playback/model";
import { sceneBounds } from "@/view/scene/bounds";
import { openTrajectory } from "@/view/scene/motion-client";
import { requestRender } from "@/view/state";
import { type TrajectoryRequest } from "./trajectory-request";
import { PageRun, type RunEvent, setupOf } from "./trajectory-run";
import {
  counts,
  failTrajectory,
  frameOf,
  isOnShow,
  resolvedConfigOf,
  runInputsOf,
  type Session,
  stopTrajectory,
  type TrajectoryOwner,
} from "./trajectory-session";

// Starts the read of a trajectory's frames, for the scene the runtime's graph compiled from its first frame. The page calls it
// when `runtime`'s tab is shown, with the stage's showPublication. The tab's trajectory is stopped first.
export function startTrajectory(
  runtime: TrajectoryOwner,
  request: TrajectoryRequest,
  {
    showPublication,
    open = openTrajectory,
    afterDraw,
  }: {
    showPublication: Session["showPublication"];
    open?: typeof openTrajectory;
    afterDraw: () => Promise<void>;
  },
): void {
  stopTrajectory(runtime);
  const started: Session = {
    fileName: request.file.name,
    runtime,
    request,
    context: {
      options: request.options,
      binary: request.binary ?? null,
      choices: normalizationChoices(resolvedConfigOf({ runtime })),
    },
    showPublication,
    read: freshRead(),
    reads: 0,
    worker: null,
    run: null,
    superseded: null,
    shown: null,
    warningsTold: false,
    settled: false,
    stops: [],
  };
  runtime.trajectory = started;
  watch(started, afterDraw);
  playback.frames.setReading(true);
  playback.frames.begin(request.binary === undefined ? "text" : "binary");
  openRead(started, null, open);
}

// What the session takes from the graph: a config the tab applies is an edit of the run; a change of what the read depends on reads
// the file again.
function watch(session: Session, afterDraw: () => Promise<void>): void {
  const { engine, nodes } = session.runtime.graph!;
  let firstKeySeen = false;
  let firstInputsSeen = false;
  session.stops.push(
    playback.onMovedByHand(() => {
      const current = drawn.peek();
      const shown = session.shown;
      if (
        current === null ||
        shown === null ||
        current.publication.store.frames !== shown.store.frames ||
        !isOnShow(session)
      )
        return;
      const recordsK =
        current.publication.layout === shown.layout ? (current.sample.recordsK ?? current.sample.k) : undefined;
      session.run?.holdSeek({ frame: Math.floor(playback.drawTime.peek()), recordsK }, afterDraw());
    }),
    playback.playing.subscribe((playing) => session.run?.setPlaying(playing)),
    playback.drawTime.subscribe((time) => session.run?.presentAt(Math.floor(time))),
    engine.subscribe(nodes.readKey, () => {
      if (firstKeySeen) restartRead(session);
      firstKeySeen = true;
    }),
    engine.subscribe(nodes.runInputs, (result) => {
      if (result.status !== "ready") return;
      // The first value is what the read opened with.
      if (!firstInputsSeen) {
        firstInputsSeen = true;
        return;
      }
      const edit = session.run?.edit(result.value) ?? null;
      if (edit !== null) session.worker?.edit(edit);
    }),
  );
}

// A read that has not started.
function freshRead() {
  return { progress: 0, consumed: null, indexed: null, done: false };
}

// Opens the session's read of its file with the inputs the graph now has, in a worker of its own. `restarted` is what a restart
// does with the first publication (the old read's frames, timesteps and counts give way to the new read's); null for the first read.
function openRead(session: Session, restarted: (() => void) | null, open = openTrajectory): void {
  counts.fileReads += 1;
  const read = ++session.reads;
  const inputs = runInputsOf(session);
  const revision = (session.run?.revision ?? 0) + 1;
  const { engine, nodes } = session.runtime.graph!;
  const run = new PageRun({
    read,
    first: inputs,
    structure: held(engine.read(nodes.structure))!.structure,
    firstScene: frameOf(session).scene,
    compileOpening: (config) => nodes.compileOpening(engine, config),
    revision,
    show: (publication) => {
      if (session.run === run) install(session, publication);
    },
    onEvent: (event) => {
      if (isOnShow(session) && session.run === run) onEvent(session, event);
    },
    targetFrame: () => Math.floor(playback.drawTime.peek()),
    prioritize: (frame, seek) => session.worker?.prioritize(frame, seek),
    replay: (edit) => session.worker?.edit(edit),
    shownFrame: () => {
      const current = drawn.peek();
      return current !== null && current.publication.store.frames === session.shown?.store.frames
        ? current.sample.k
        : 0;
    },
    windowPort: {
      request: (center) => session.worker?.window(run.generation, center),
      changed: (first, last, center) => {
        frameWindow.value = { first, last };
        setStanding(
          "frame-window",
          center === null
            ? null
            : {
                title: `Loading frames ${Math.max(0, center - WINDOW_RADIUS) + 1}–${Math.min(run.publication!.store.frames.length, center + WINDOW_RADIUS + 1)}`,
              },
        );
      },
    },
  });
  if (session.run?.publication === null) session.worker?.cancel();
  else if (session.worker !== null) session.superseded = { worker: session.worker };
  session.run?.stop();
  session.run = run;
  const worker = open(
    {
      file: session.request.file,
      context: session.context,
      head: session.request.head ?? null,
      setup: setupOf(inputs, revision),
      read,
    },
    {
      cachedFrames: (first, last) => run.cachedFrames(first, last),
      onRun: (reply, installed) => onRun({ session, run, restarted }, reply, installed),
      onIndex: (frames) => onIndex(session, frames),
      onDone: (text) => {
        if (session.run === run) onDone(session, text);
      },
      onError: (message) => onError({ session, run, restarted }, message),
      onWindow: (reply) => {
        if (!isOnShow(session) || session.run !== run) return;
        const publication = run.publication!;
        if (reply.run !== run.generation) return;
        if (reply.kind === "window-error") {
          publication.store.frames.failed(reply.center);
          setStanding("frame-window", { title: "Could not load frames", detail: reply.message, kind: "error" });
          return;
        }
        run.acceptWindow(reply);
        run.presentAt(Math.floor(playback.drawTime.peek()));
        requestRender();
      },
    },
  );
  session.worker = worker;
}

// Reads the file again with the inputs the config now asks for. The old publication stays on show until this read's opening.
function restartRead(session: Session): void {
  const before = session.context;
  session.context = { ...before, choices: normalizationChoices(resolvedConfigOf(session)) };
  // The old read's frames are not the file's whole run any more: its end is not this read's.
  session.read.done = false;
  session.settled = false;
  let swapped = false;
  openRead(session, () => {
    if (swapped) return;
    swapped = true;
    session.superseded?.worker?.cancel();
    session.superseded = null;
    swapIn(session);
  });
}

// The new read's opening is here: the old read's timesteps, scans and counts give way to the new read's.
function swapIn(session: Session): void {
  playback.frames.reset();
  frameWindow.value = null;
  setStanding("frame-window", null);
  playback.frames.setReading(true);
  playback.frames.begin(session.request.binary === undefined ? "text" : "binary");
  session.read = freshRead();
}

// The sample of a publication's first frame, at rest.
function firstSample({ topologyRevision, styleRevision }: RunPublication) {
  return { topologyRevision, styleRevision, k: 0, alphaEff: 0 };
}

// Installs a publication on the stage and counts it: a new layout is an attachment (the tests' count).
function install(session: Session, publication: RunPublication): void {
  if (!isOnShow(session)) return;
  publication = { ...publication };
  if (session.shown?.layout !== publication.layout) counts.attachments += 1;
  // A new read replacing an older one is framed from the bounds of its own first frame (R43.4).
  const newRead = session.shown !== null && session.shown.read !== publication.read;
  session.shown = { ...publication };
  session.showPublication(
    publication,
    newRead ? sceneBounds(commitSample(publication, firstSample(publication)).document) : null,
  );
}

// A reply of the worker's run: installed by the page's run (which shows it), then what it means for the session.
// The session, its run, and the callback of a restart (null for the first read).
interface RunContext {
  session: Session;
  run: PageRun;
  restarted: (() => void) | null;
}

function onRun({ session, run, restarted }: RunContext, reply: RunReply, installed?: RangeAcknowledgement): void {
  if (!isOnShow(session) || session.run !== run) {
    installed?.();
    return;
  }
  if (reply.kind === "run-opened") restarted?.();
  const event = run.receive(reply, installed);
  if (event !== null) onEvent(session, event);
}

function onEvent(session: Session, event: RunEvent): void {
  switch (event.kind) {
    case "installed":
      acknowledge(session, event.publication);
      showStreaming(session, event.publication.frames);
      break;
    case "range-installed":
      session.worker?.installed?.(event.tags.read, event.tags.frames);
      break;
    case "decoded":
      session.read.progress = Math.max(session.read.progress, event.reply.progress);
      if (event.reply.consumed !== null) {
        session.read.consumed = Math.max(session.read.consumed ?? 0, event.reply.consumed);
      }
      playbackFrames.installTimesteps(event.reply.from, event.reply.frames.timesteps);
      showStreaming(session, Math.max(playback.frames.loaded.peek(), event.reply.to));
      session.worker?.installed?.(event.reply.tags.read, event.reply.to);
      break;
    case "read-ended":
      readEnded(session, event.frames);
      break;
    case "settled":
      session.settled = true;
      acknowledge(session, event.publication);
      showStreaming(session, event.publication.frames);
      settled(session, event);
      break;
    case "failed":
      failTrajectory(session, event.message);
      break;
    case "rejected":
      note({ title: "The change was not applied", detail: event.error, kind: "error" });
      break;
  }
}

// Tells the worker the page has installed this publication: the read's later hold point waits for it.
function acknowledge(session: Session, publication: RunPublication): void {
  session.worker?.installed?.(publication.read, publication.frames);
}

// While the file streams, the slider spans the whole run: the file's exact count once its index is in, else an estimate from the
// file's size and the bytes per frame so far (build/motion/frame-count.ts). The loaded part is the frames installed (the buffered
// range). The estimate is never below the frames here.
function showStreaming(session: Session, arrived: number): void {
  if (session.read.indexed !== null) {
    playback.frames.setExactFrames(session.read.indexed);
  } else {
    const total = estimateFrameCount({
      arrived,
      consumed: session.read.consumed,
      fileSize: session.request.file.size,
      share: session.read.progress,
    });
    playback.frames.setEstimatedFrames(total);
  }
  playback.frames.setLoaded(arrived);
}

// The run settled: the error that ended the read is shown, and the frames stay seekable (R38.4). The warnings of the run are told
// once.
function settled(session: Session, event: Extract<RunEvent, { kind: "settled" }>): void {
  if (event.error !== null) {
    note({
      title: `Could not read all of ${session.fileName}`,
      detail: reasonWithout(session.fileName, event.error),
      kind: "error",
    });
  }
  const warnings = event.publication.store.metadata.warnings;
  if (warnings.length > 0 && !session.warningsTold) {
    session.warningsTold = true;
    note(countedNotes("Read", warnings));
  }
}

// The file's exact frame count, from its index (build/trajectory/read-job.ts postIndex): it replaces the estimate, and it is the count the
// read ends with. The readout keeps its "…" while the bar is loading (view/playback/model.ts), whatever the count is.
function onIndex(session: Session, frames: number): void {
  // Once the read has ended its count is final (onDone), so a late index does not change it.
  if (!isOnShow(session) || session.read.done) return;
  session.read.indexed = frames;
  session.run?.count(frames);
  playback.frames.setExactFrames(frames);
}

function readEnded(session: Session, count: number): void {
  session.read.indexed = count;
  session.read.done = true;
  playback.frames.setExactFrames(count);
  playback.frames.setLoaded(count);
  playback.frames.setReading(false);
}

function onDone(session: Session, text: string | null): void {
  if (!isOnShow(session)) return;
  if (text !== null) note({ title: "The last frame was cut short", detail: text, kind: "warning" });
}

// A worker that could not run, or a read that stopped before its first frame. A restart that cannot start leaves the old run on show;
// the first read's failure stops the trajectory.
function onError({ session, run, restarted }: RunContext, message: string): void {
  if (!isOnShow(session) || session.run !== run) return;
  if (restarted !== null && run.publication === null) {
    session.read.done = true;
    note({
      title: `Could not read ${session.fileName} again`,
      detail: reasonWithout(session.fileName, message),
      kind: "error",
    });
    return;
  }
  failTrajectory(session, message);
}
