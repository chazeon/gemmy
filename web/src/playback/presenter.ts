// The presenter: the one sink of what a trajectory shows. Each frame tick (render/loop.ts) it takes one snapshot of the
// play head, the scene on show and the selection (Shown, model.ts), and draws from that snapshot
// (docs/plans/trajectory-clean-design.md §6):
//   1. the points move, and the selection's highlight follows them, when the head's frame or share changed, or a new
//      motion came with the scene;
//   2. the readout's frame is the gate's (ui/readout-gate.ts: 160 ms apart while playing, at once when paused);
//   3. the card is described from the drawn positions when the readout frame, the scene version, the selection, the play
//      state or (paused) the drawn share changed;
//   4. a redraw is asked for when the points moved.
// A bake, a recompile, a seek or a selection each change one of these inputs, and the next tick draws from the new snapshot.
import { signal } from "@preact/signals-core";
import { playheadInto } from "../compile/motion";
import { type LoadedMotion, type LoadedScene, loaded, requestRender } from "../state";
import { describe } from "../ui/readout";
import { type ReadoutGate, gateFrame } from "../ui/readout-gate";
import { followSelection, rebindSelection, selection } from "../ui/picking";
import { releasePivot } from "../ui/pivot";
import { attach, displayedFrame, drawHead } from "../ui/trajectory-motion";
import { bakePending, currentSession } from "../ui/trajectory-session";
import { type CardKey, type Shown, cardChanged, playback } from "./model";

// The frame the readout shows, counted from 1; null with no trajectory on show.
export const readoutFrame = signal<number | null>(null);

// The snapshot of a tick, reused from tick to tick: the frame loop allocates nothing per frame.
type Reusable<T> = { -readonly [K in keyof T]: T[K] };
const shown: Reusable<Shown> = {
  scene: loaded.peek(),
  sceneVersion: 0,
  t: 0,
  k: 0,
  alpha: 0,
  playing: false,
  selection: null,
};

// The gate's state: the frame shown and when (ms), so a frame held while playing stays for READOUT_INTERVAL_MS.
let gate: ReadoutGate | null = null;

// The scene on show as the last tick saw it, and its motion; the version is counted up each time either changes.
let sceneSeen: LoadedScene | null = null;
let motionSeen: LoadedMotion | null = null;
let versions = 0;

// The card's last description: what it was described for, so it is described again only when one of those changed.
let card: CardKey | null = null;
const cardNow: Reusable<CardKey> = { readout: null, version: 0, selection: null, playing: false, k: 0, alpha: 0 };

// Each frame tick, from render/loop.ts: the motion of the scene on show is given once it can have one, and the presenter
// draws the snapshot of the head, the scene and the selection.
export function presentFrame(): void {
  attach();
  const scene = loaded.value;
  // A new scene on the stage: the selection is found again in it, and released when its object is gone. A scene on its way
  // to a bake is frame 0's, so the selection waits for the bake's scene (bakePending) before it is resolved.
  if (scene !== sceneSeen && !bakePending() && rebindSelection()) releasePivot();
  const frames = currentSession()?.read.frames.length ?? 0;
  // The trajectory on this scene has stopped (a failed read, ui/trajectory-session.ts): the scene is drawn at its rest
  // positions, and the highlight copies them now, since movePoints has no motion to move to.
  if (scene === sceneSeen && motionSeen !== null && scene.motion === null) followSelection();
  shown.scene = scene;
  shown.sceneVersion = versionOf(scene);
  shown.t = playback.t.peek();
  playheadInto(shown, shown.t, frames);
  shown.playing = playback.playing.peek();
  shown.selection = selection.peek();
  present(shown, performance.now());
}

// The one draw of a snapshot (steps 1 to 4 of the header).
export function present(shown: Shown, now: number): void {
  const moved = movePoints(shown);
  const frame = readoutOf(shown, now);
  readoutFrame.value = frame;
  describeCard(shown, frame);
  if (moved) requestRender();
}

// Step 1: the drawn points at the head's time, written into the meshes, when the frame or the share changed (attach drew
// a new motion's points already). The selection's highlight then copies them.
function movePoints(shown: Shown): boolean {
  const motion = shown.scene.motion;
  const session = currentSession();
  const data = shown.scene.data;
  if (motion === null || session === null || data === undefined) return false;
  if (motion.shownFrame === shown.k && motion.shownAlpha === shown.alpha) return false;
  drawHead(shown.scene, data, motion, session, shown.t);
  followSelection();
  return true;
}

// Step 2: the frame the readout shows, held by the gate while playing. With no trajectory on show there is no frame.
function readoutOf(shown: Shown, now: number): number | null {
  if (shown.scene.motion === null) {
    gate = null;
    return null;
  }
  gate = gateFrame(gate, shown.k + 1, shown.playing, now);
  return gate.frame;
}

// Step 3: the card, described at the drawn positions, when what it shows has changed (cardChanged).
function describeCard(shown: Shown, readout: number | null): void {
  cardNow.readout = readout;
  cardNow.version = shown.sceneVersion;
  cardNow.selection = shown.selection;
  cardNow.playing = shown.playing;
  cardNow.k = shown.k;
  cardNow.alpha = shown.alpha;
  if (!cardChanged(card, cardNow)) return;
  card = { ...cardNow };
  describe(shown.selection, displayedFrame());
}

// The scene's version: a new scene, or a new motion on it, is a new version.
function versionOf(scene: LoadedScene): number {
  if (scene !== sceneSeen || scene.motion !== motionSeen) {
    sceneSeen = scene;
    motionSeen = scene.motion;
    versions += 1;
  }
  return versions;
}
