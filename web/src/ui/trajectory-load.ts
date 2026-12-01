// A dropped trajectory's read (docs/plans/motion.md §2, §5.1, §10.7a). Its first frame is the structure the page shows
// (structure-load.ts, trajectory-head.ts). When its tab is shown, the rest of the file is read in the motion worker as its
// batches arrive (scene/motion-client.ts). This file starts the read and takes its batches and its end. The session it fills
// is trajectory-session.ts, its bake is trajectory-bake.ts, and the points' motion is trajectory-motion.ts.
//
// Frames are kept in memory as they arrive. A revisited tab starts its trajectory again from its first frame. Windowing
// the frames is a later step.
import type { ResolvedConfig } from "../compile/config";
import type { Molecules } from "../compile/molecules";
import { estimateFrameCount } from "../motion/frame-count";
import type { FramesBatch } from "../motion/protocol";
import { openTrajectory } from "../scene/motion-client";
import type { Scene } from "../types";
import { note } from "./message";
import { playback } from "../playback/model";
import { bakeFailed, onBake, readEnded, rulesFor } from "./trajectory-bake";
import { attach } from "./trajectory-motion";
import type { TrajectoryRequest } from "./trajectory-head";
import {
  beginSession,
  counts,
  currentSession,
  failTrajectory,
  guarded,
  type Session,
  stopTrajectory,
} from "./trajectory-session";

// Starts the read of a trajectory's frames, for the scene compiled from its first frame (`atomCount` atoms per frame). The
// page calls it when the tab is shown, with the stage's showScene. Any trajectory on show is stopped first.
export function startTrajectory(
  request: TrajectoryRequest,
  doc: Scene,
  config: ResolvedConfig,
  atomCount: number,
  showScene: (doc: Scene) => void,
  molecules: Molecules | null,
): void {
  stopTrajectory();
  const fileName = request.file.name;
  const rules = guarded(fileName, () => rulesFor(doc, config, atomCount));
  if (rules === undefined) return;
  beginSession({
    fileName,
    request,
    frameZero: doc,
    config,
    molecules,
    configVersion: 0,
    whole: null,
    wholeRun: 0,
    wander: null,
    headAtoms: atomCount,
    showScene,
    read: {
      atomCount: null,
      base: new Float64Array(0),
      // The frame store owns the frames: the read's batches are pushed into it (onFrames).
      frames: playback.frames.frames,
      progress: 0,
      consumed: null,
      indexed: null,
      done: false,
    },
    bake: { rules, bakedRules: rules, arrived: false, owed: rules === null ? 0 : 1, pairs: null, pairsVersion: 0 },
  });
  playback.frames.setReading(true);
  playback.frames.begin(request.binary === undefined ? "text" : "binary");
  counts.fileReads += 1;
  openTrajectory(
    request.file,
    request.options,
    rules,
    "read",
    {
      onFrames,
      onDone,
      onBake,
      onBakeFailed: (message) => bakeFailed(fileName, message),
      onIndex,
      onError: (message) => failTrajectory(fileName, message),
    },
    request.binary ?? null,
    config.cell.periodic,
    request.kept ?? null,
  );
}

// A batch from the worker: its frames are kept in file order. The first batch brings frame 1's Structure, for its atom count.
function onFrames(batch: FramesBatch): void {
  const current = currentSession();
  if (current === null) return;
  if (batch.structure !== null) current.read.atomCount = batch.structure.atoms.length;
  if (batch.base !== null) current.read.base = batch.base;
  for (const frame of batch.frames) current.read.frames.push(frame);
  playback.frames.appendTimesteps(batch.frames.map((frame) => frame.timestep));
  current.read.progress = batch.progress;
  current.read.consumed = batch.consumed;
  showStreaming(current);
  attach();
}

// While the file streams, the slider spans the whole run: the file's exact count once its index is in, else an estimate from
// the file's size and the bytes per frame so far (motion/frame-count.ts). The loaded part is the frames here (the buffered
// range). The estimate is never below the frames here.
function showStreaming(current: Session): void {
  const arrived = current.read.frames.length;
  if (current.read.indexed !== null) {
    playback.frames.setExactFrames(current.read.indexed);
  } else {
    const total = estimateFrameCount({
      arrived,
      consumed: current.read.consumed,
      fileSize: current.request.file.size,
      share: current.read.progress,
    });
    playback.frames.setEstimatedFrames(total);
  }
  playback.frames.setLoaded(arrived);
}

// The file's exact frame count, from its index (trajectory/read-job.ts postIndex): it replaces the estimate, and it is the count the
// read ends with. The readout keeps its "…" while the bar is loading (playback/model.ts), whatever the count is.
function onIndex(frames: number): void {
  const current = currentSession();
  // Once the read has ended its count is final (onDone), so a late index does not change it.
  if (current === null || current.read.done) return;
  current.read.indexed = frames;
  playback.frames.setExactFrames(frames);
}

// The end of the file: the frame count is final, and a note says a cut-short last frame was dropped (R15).
function onDone(text: string | null): void {
  const current = currentSession();
  if (current === null) return;
  const count = current.read.frames.length;
  playback.frames.setExactFrames(count);
  playback.frames.setLoaded(count);
  playback.frames.setReading(false);
  current.read.done = true;
  if (text !== null) note({ title: "The last frame was cut short", detail: text, kind: "warning" });
  readEnded(current);
}
