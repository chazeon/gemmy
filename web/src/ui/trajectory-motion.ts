// The motion of the trajectory on show. attach gives the scene its motion once it can have one: its points move with their
// atoms, and bonds and polyhedra follow their points (render/animate.ts). The presenter (playback/presenter.ts) moves the
// points to the play head each frame. The readers of the drawn positions (displayedPositions, displayedFrame, shownScene)
// are here too.
import { cellAt, type Playhead, playheadInto } from "../compile/motion";
import type { Drawn } from "../scene/drawn";
import { applyMotion, attachMotion } from "../render/animate";
import { motionMap } from "../compile/motion-points";
import { bondBreakLengths } from "../compile/motion-rules";
import { COORDS } from "../geom/axes";
import { drawnScene, MotionFrame, scenePositions } from "../render/motion-frame";
import { type LoadedMotion, type LoadedScene, loaded } from "../state";
import { playback } from "../playback/model";
import type { Scene } from "../types";
import { aliveOf, counts, currentSession, guarded, type Session, sceneOnShow } from "./trajectory-session";

// The frame a scene's points have before any frame is drawn (LoadedMotion.shownFrame).
const NO_FRAME_SHOWN = -1;

// The frame index the points are drawn on: a scene with no frame drawn yet reads as the first frame.
export function shownFrameOrFirst(motion: LoadedMotion): number {
  return Math.max(motion.shownFrame, 0);
}

// The positions the meshes show, 3 per scene point in scene.points order, or null when no trajectory is on show (then
// the scene's own point positions are what is drawn). Read it, do not write it: the next frame overwrites it.
export function displayedPositions(): Float32Array | null {
  return loaded.value.motion?.positions ?? null;
}

// The displayed frame: the positions and the cell they are in (the card's fractional coordinates), or null with no trajectory.
export function displayedFrame(): Drawn | null {
  return loaded.value.motion;
}

// The scene as it is drawn on the shown frame (render/motion-frame.ts drawnScene): the pieces the canvas hides on that frame are
// left out, with the canvas's own positions and break lengths (the frame-0 topology's, before the bake). The scene itself when
// no motion is on show. The SVG export reads it, since it traces the scene's primitives rather than the meshes.
export function shownScene(): Scene | undefined {
  const { data, motion } = loaded.value;
  const session = currentSession();
  if (data === undefined || motion === null || session === null || sceneOnShow(session) !== data) return data;
  const alive = aliveOf(session);
  const bondBreak = alive === null ? bondBreakLengths(data, session.config) : null;
  return drawnScene(data, alive, shownFrameOrFirst(motion), motion.positions, bondBreak);
}

// Draws the play head's time onto a scene's motion: its points and cell at `t`, and the meshes they move (render/animate.ts).
// The presenter draws it when the head moves (playback/presenter.ts); attach draws it at once, so a scene is never on stage
// with a motion whose positions are unwritten (an export reads them).
export function drawHead(scene: LoadedScene, data: Scene, motion: LoadedMotion, session: Session, t: number): void {
  const head: Playhead = { k: 0, alpha: 0 };
  const frames = session.read.frames;
  playheadInto(head, t, frames.length);
  scenePositions(data, motion.map, frames, t, motion.positions);
  cellAt(frames, t, motion.cell);
  motion.frame.update(motion.positions, head.k);
  applyMotion(scene.drawn, motion.frame);
  motion.shownFrame = head.k;
  motion.shownAlpha = head.alpha;
}

// Gives the scene on show its motion: the points it draws move with their atoms from now on, drawn at the play head's time.
// It is done once per scene (the scene's motion is null until then), and only for the scene the session compiled.
export function attach(): void {
  const current = currentSession();
  const scene = loaded.value;
  if (current === null || current.read.atomCount === null || scene.data === undefined) return;
  if (scene.data !== sceneOnShow(current) || scene.motion !== null) return;
  const data = scene.data;
  const atomCount = current.read.atomCount;
  // The map and the frame reject a scene or a config they cannot read, and that failure is the file's to report. The
  // frame-0 topology hides a bond stretched past its break length; the whole-run scene's alive table says it.
  const built = guarded(current.fileName, () => {
    const map = motionMap(data, atomCount);
    const alive = aliveOf(current);
    const bondBreak = alive === null ? bondBreakLengths(data, current.config) : null;
    return { map, frame: new MotionFrame(data, alive, bondBreak, scene.polyGroups) };
  });
  if (built === undefined) return;
  attachMotion(scene.drawn, built.frame);
  counts.attachments += 1;
  const motion: LoadedMotion = {
    map: built.map,
    frame: built.frame,
    positions: new Float32Array(data.points.length * COORDS),
    cell: new Float64Array(COORDS * COORDS),
    shownFrame: NO_FRAME_SHOWN,
    shownAlpha: Number.NaN,
  };
  scene.motion = motion;
  drawHead(scene, data, motion, current, playback.t.peek());
}
