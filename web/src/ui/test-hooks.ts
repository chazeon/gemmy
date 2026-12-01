// The hooks the browser tests drive the page through: window.__gemmyPlayback (the playback store), window.__gemmyPlaybackState
// (its values, read once), window.__gemmyAtomPositions, window.__gemmyMotion (the
// drawn positions, the attachment count and the bake's state), window.__gemmyTrace (the dashed pieces) and
// window.__gemmyHighlight (the selected atom's highlight). The page sets them only on a test page (window.__gemmyTest, set
// before the page loads), so nothing a user sees reads them. The drivers are tests/browser/player.mjs and trajectory.mjs.
// Every probe here is read-only but failRead, which ends the read as a failed one, and setReadHold and releaseRead, which hold the next
// read after its first frames and let it go on; the production code keeps the state the probes read.
import * as THREE from "three";
import { activeModel } from "./structure-model";
import { aliveOn } from "../compile/baked";
import { type Playhead, playheadInto } from "../compile/motion";
import { pointIndexOf } from "../compile/point-index";
import { COORDS } from "../geom/axes";
import type { Placement } from "../render/placements";
import { drawnPosition } from "../scene/drawn";
import { camera, loaded } from "../state";
import type { Vec3 } from "../types";
import { releaseRead, setReadHold } from "../scene/motion-client";
import type { ReadHold } from "../motion/protocol";
import { configFileOf, makeSvg } from "./export";
import { highlightedAtom } from "./picking";
import { playback } from "../playback/model";
import { displayedPositions, shownFrameOrFirst, shownScene } from "./trajectory-motion";
import { setStanding } from "./message";
import { lastSwap, stageReading } from "./stage";
import { aliveOf, counts, currentSession, failTrajectory } from "./trajectory-session";

// A read that fails while a trajectory is on show: the trajectory stops as a failed read stops it (the driver calls it).
function failRead(): void {
  failTrajectory(currentSession()!.fileName, "the read failed (a test)");
}

// The dashed bond pieces on the shown frame, as the canvas decided them and as the SVG export traces them (ui/export.ts
// makeSvg, which traces the displayed scene at the displayed positions).
function dashedPieces(): { canvas: number; svg: number } {
  const canvas = (canvasPieces() ?? []).filter((piece) => piece.bond?.style === "dashed").length;
  const svg = makeSvg().objects.filter(
    (object) => object.kind !== "polyhedron" && object.bond?.style === "dashed",
  ).length;
  return { canvas, svg };
}

// The pieces the canvas draws on the shown frame (render/motion-frame.ts: decided at rest, hidden where their runs or
// their bond's length hide them), or null when no trajectory is on show.
function canvasPieces(): readonly Placement[] | null {
  const motion = loaded.value.motion;
  if (motion === null) return null;
  const frame = shownFrameOrFirst(motion);
  return motion.frame.instances.filter((_, i) => !motion.frame.hidden(i, motion.positions, frame));
}

// The drawn position of a scene point (its index in scene.points). Null when no trajectory is on show, and past the scene's
// last point: the driver walks the points until it gets null.
function drawnPositionOf(point: number): Vec3 | null {
  const scene = loaded.value;
  if (scene.motion === null || scene.data === undefined || point < 0 || point >= scene.data.points.length) return null;
  return drawnPosition(scene.data, scene.motion, point);
}

// Whether the bake is on show: the whole-run scene (and its alive table) replaced the frame-0 scene.
function bakeShown(): boolean {
  const session = currentSession();
  return session !== null && aliveOf(session) !== null;
}

// The bonds alive on the frame the play head is on, of the whole-run scene on show; null before the bake is shown.
function aliveBondCount(): number | null {
  const session = currentSession();
  const alive = session === null ? null : aliveOf(session);
  if (session === null || alive === null) return null;
  const head: Playhead = { k: 0, alpha: 0 };
  playheadInto(head, playback.t.peek(), session.read.frames.length);
  const frame = head.k;
  return alive.bonds.filter((runs) => aliveOn(runs, frame)).length;
}

// The longest bond drawn on the shown frame, with its two point ids and its frame-0 index (alive bonds of the whole-run
// scene, or every bond before the bake): a bond's length never passes its break distance, so a long one is a mapping bug.
function longestDrawnBond(): { length: number; bond: number; a: string; b: string } | null {
  const scene = shownScene();
  const positions = displayedPositions();
  if (scene === undefined || positions === null) return null;
  const indexOf = pointIndexOf(scene);
  let longest: { length: number; bond: number; a: string; b: string } | null = null;
  scene.primitives.bonds.forEach((bond, n) => {
    const a = (indexOf.get(bond.a_point_id) as number) * COORDS;
    const b = (indexOf.get(bond.b_point_id) as number) * COORDS;
    const length = Math.hypot(
      positions[a] - positions[b],
      positions[a + 1] - positions[b + 1],
      positions[a + 2] - positions[b + 2],
    );
    if (longest === null || length > longest.length)
      longest = { length, bond: n, a: bond.a_point_id, b: bond.b_point_id };
  });
  return longest;
}

// An atom's highlight: its center in the scene, and where the camera puts it on the screen (normalized device coordinates,
// the middle is 0, 0). Null with no atom selected.
interface HighlightReading {
  center: number[];
  ndc: number[];
}
function highlightReading(): HighlightReading | null {
  const highlight = highlightedAtom();
  if (highlight === null) return null;
  const center = new THREE.Vector3().setFromMatrixPosition(highlight.matrixWorld);
  const ndc = center.clone().project(camera.value);
  return { center: center.toArray(), ndc: [ndc.x, ndc.y] };
}

// The playback's values as the drivers read them: the frame count, the loaded frames, the head, its play state and its speed.
function playbackState() {
  const supply = playback.supply.peek();
  return {
    frameCount: supply.count,
    exactCount: supply.exact,
    loadedFrames: supply.loaded,
    reading: supply.reading,
    t: playback.t.peek(),
    playing: playback.playing.peek(),
    speed: playback.speed.peek(),
  };
}

// The elements of the atoms on show, in the scene's order.
function atomElements(): string[] {
  return shownScene()?.primitives.atoms.map((atom) => atom.element) ?? [];
}

// The positions of the atoms on show (scene coordinates, in the scene's order).
function atomPositions(): number[][] {
  const scene = shownScene();
  if (scene === undefined) return [];
  const points = new Map(scene.points.map((point) => [point.id, point.position] as const));
  return scene.primitives.atoms.map((atom) => [...(points.get(atom.point_id) as number[])]);
}

// The label, radius and color of the atoms on show, in the scene's order.
function atomStyles(): { label: string; radius: number; color: number[] }[] {
  const scene = shownScene();
  if (scene === undefined) return [];
  return scene.primitives.atoms.map((atom) => ({
    label: atom.label,
    radius: atom.radius,
    color: scene.materials[atom.material_id].base_color,
  }));
}

// The name and color of the polyhedra and rings on show (a ring is drawn as a polyhedron), in the scene's order.
function shapeStyles(): { name: string; color: number[] }[] {
  const scene = shownScene();
  if (scene === undefined) return [];
  return scene.primitives.polyhedra.map((shape) => ({
    name: shape.name,
    color: scene.materials[shape.material_id].base_color,
  }));
}

// The labels and the drawn colors of the bonds on show: the half at a, and the half at b (null: one piece).
function bondStyles(): { a_label: string; b_label: string; a: number[]; b: number[] | null }[] {
  const scene = shownScene();
  if (scene === undefined) return [];
  return scene.primitives.bonds.map((bond) => ({
    a_label: bond.a_label,
    b_label: bond.b_label,
    a: scene.materials[bond.material_id].base_color,
    b: bond.b_material_id ? scene.materials[bond.b_material_id].base_color : null,
  }));
}

// The shown structure's config as the page holds it (the style panel's edits write to it).
function shownConfig() {
  return activeModel.value?.config.peek() ?? null;
}

// The config file the Export menu saves, as {name, text}.
function exportedConfigFile(format: "toml" | "json") {
  return configFileOf(activeModel.value!, format);
}

// Puts a config back on the shown structure, as an undo of the edits since would: the tab follows it, scheme and all.
function restoreConfig(config: NonNullable<ReturnType<typeof shownConfig>>): void {
  activeModel.value!.config.value = config;
}

interface TestWindow {
  __gemmyTest?: boolean;
  __gemmyPlayback?: typeof playback;
  __gemmyPlaybackState?: typeof playbackState;
  __gemmyTrace?: { dashedPieces: typeof dashedPieces };
  __gemmyHighlight?: typeof highlightReading;
  __gemmyAtomElements?: typeof atomElements;
  __gemmyAtomStyles?: typeof atomStyles;
  __gemmyShapeStyles?: typeof shapeStyles;
  __gemmyBondStyles?: typeof bondStyles;
  __gemmyExportConfig?: typeof exportedConfigFile;
  __gemmyRestoreConfig?: typeof restoreConfig;
  __gemmyAtomPositions?: typeof atomPositions;
  __gemmyConfig?: typeof shownConfig;
  __gemmyMessage?: { setStanding: typeof setStanding };
  __gemmyStage?: { reading: typeof stageReading; lastSwap: typeof lastSwap };
  __gemmyMotion?: {
    positionOf: typeof drawnPositionOf;
    attachments: () => number;
    bakeShown: typeof bakeShown;
    aliveBondCount: typeof aliveBondCount;
    fileReads: () => number;
    longestBond: typeof longestDrawnBond;
    failRead: () => void;
    setReadHold: (hold: ReadHold) => void;
    releaseRead: () => void;
  };
}

// Exposes the hooks when the page is a test page. The player bar calls it when it loads.
export function exposeTestHooks(): void {
  const page = window as TestWindow;
  if (page.__gemmyTest !== true) return;
  page.__gemmyPlayback = playback;
  page.__gemmyPlaybackState = playbackState;
  page.__gemmyTrace = { dashedPieces };
  page.__gemmyHighlight = highlightReading;
  page.__gemmyAtomElements = atomElements;
  page.__gemmyAtomStyles = atomStyles;
  page.__gemmyShapeStyles = shapeStyles;
  page.__gemmyBondStyles = bondStyles;
  page.__gemmyExportConfig = exportedConfigFile;
  page.__gemmyRestoreConfig = restoreConfig;
  page.__gemmyAtomPositions = atomPositions;
  page.__gemmyConfig = shownConfig;
  page.__gemmyMessage = { setStanding };
  page.__gemmyStage = { reading: stageReading, lastSwap };
  page.__gemmyMotion = {
    positionOf: drawnPositionOf,
    attachments: () => counts.attachments,
    bakeShown,
    aliveBondCount,
    fileReads: () => counts.fileReads,
    longestBond: longestDrawnBond,
    failRead,
    setReadHold,
    releaseRead,
  };
}
