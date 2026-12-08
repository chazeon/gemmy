// The hooks the browser tests drive the page through: window.__gemmyPlayback (the playback store), window.__gemmyPlaybackState
// (its values, read once), window.__gemmyAtomPositions, window.__gemmyMotion (the
// drawn positions, the attachment count and the bake's state), window.__gemmyTrace (the dashed pieces) and
// window.__gemmyHighlight (the selected atom's highlight), window.__gemmyQuality (the moving quality's known-slow mark). The page sets them only on a test page (window.__gemmyTest, set
// before the page loads), so nothing a user sees reads them. The browser tests (web/e2e) drive them.
// Every probe here is read-only but failRead, which ends the read as a failed one, and setReadHold and releaseRead, which hold the next
// read after its first frames and let it go on, and __gemmyFileRead (hold, release), which holds a plain file's read at a byte count
// (core/bytes/source.ts); the production code keeps the state the probes read.
import * as THREE from "three";
import { configFileOf, makeSvg } from "@/app/shell/export";
import { committedDocument, drawn } from "@/app/stage/committed";
import { highlightedAtom } from "@/app/stage/picking";
import { addressWriteDue } from "@/app/stage/share";
import { stageReading } from "@/app/stage/stage";
import { activeModel } from "@/app/tab/structure-model";
import { type TabRuntime } from "@/app/tab/tab-runtime";
import { counts, failTrajectory, shownSession } from "@/app/tab/trajectory-session";
import { setPolyhedronVisible, setPolyhedronWindow } from "@/build/config/config-edit-polyhedra";
import { type ReadHold } from "@/build/motion/protocol";
import { type Vec3 } from "@/core/model/ids";
import { type Bond, type Scene } from "@/core/model/scene";
import { visibilityChanged } from "@/view/draw-data/slot-mask";
import { type LoadView, loadView } from "@/view/page/load-progress";
import { setStanding } from "@/view/page/message";
import { playback } from "@/view/playback/model";
import { renderer, scene } from "@/view/render/draw";
import { framesDrawnCount, nextFrame } from "@/view/render/loop";
import { stageQuality } from "@/view/render/stage-quality";
import { camera, loaded } from "@/view/state";
import { type TracedObject } from "@/view/trace/objects";
import { hideReference, showReference } from "./cpu-reference";
import { holdFileRead, lastSwap, readReleases, releaseFileRead, setReadHold } from "./edit-trace";
import { comparePictures, type PixelDiff } from "./pixel-diff";

// A read that fails while a trajectory is on show: the trajectory stops as a failed read stops it (the driver calls it).
function failRead(): void {
  failTrajectory(shownSession()!, "the read failed (a test)");
}

// The document of the frame the canvas shows (the committed sample: app/stage/committed.ts), or undefined before any is drawn.
function shownScene(): Scene | undefined {
  return committedDocument()?.document;
}

// The dashed bond pieces on the shown frame, as the canvas decided them (the reserved pieces of the committed sample) and as the SVG
// export traces them (app/shell/export.ts makeSvg, which traces the same sample).
function dashedPieces(): { canvas: number; svg: number } {
  const sampled = committedDocument();
  const dashed = new Set(
    sampled?.document.bonds.filter((bond) => bond.line_style === "dashed").map((bond) => bond.key),
  );
  let canvas = 0;
  for (const [key, count] of sampled?.pieces ?? []) if (dashed.has(key)) canvas += count;
  const svg = makeSvg().objects.filter(
    (object) => object.kind !== "polyhedron" && object.bond?.line_style === "dashed",
  ).length;
  return { canvas, svg };
}

// The SVG export as it would be written now (makeSvg): its path count, whether its display box and its axis triad are in it,
// and its objects (view/trace/objects.ts). The objects are the whole table, hidden ones included (the Bonds and Shapes toggles hide
// them in the drawing, not in the table). Each object carries its scene color as RGB (0 to 1); an arrow part takes no
// material, so its color is null.
export interface SvgExport {
  paths: number;
  displayBox: boolean;
  triad: boolean;
  objects: (TracedObject & { color: number[] | null })[];
}
function svgExport(): SvgExport {
  const result = makeSvg();
  const scene = shownScene();
  return {
    paths: result.paths,
    displayBox: result.displayBox,
    triad: result.triad,
    objects: result.objects.map((obj) => ({
      ...obj,
      color: obj.material === null || scene === undefined ? null : colorOf(scene, obj.material),
    })),
  };
}

// The drawn position of a point of the shown frame's document (its index in the document's points). Null when no frame is drawn, and
// past the document's last point: the driver walks the points until it gets null.
function drawnPositionOf(point: number): Vec3 | null {
  const position = shownScene()?.points[point]?.position;
  return position === undefined ? null : [...position];
}

// Whether the run has settled (the read is in and its settled run is installed), which the specs wait for.
function runSettled(): boolean {
  return shownSession()?.settled ?? false;
}

function windowEdit(delta = -0.05) {
  const session = shownSession()!;
  const config = shownConfig()!;
  const rule = config.polyhedra[0];
  (session.runtime as TabRuntime).edit(
    setPolyhedronWindow(config, 0, { min: rule.min_distance, max: rule.max_distance + delta }),
  );
}

function hullEye(visible: boolean) {
  (shownSession()!.runtime as TabRuntime).edit(setPolyhedronVisible(shownConfig()!, 0, visible));
}

function visibilityPending(): boolean {
  return visibilityChanged(drawn.peek()!.publication.layout);
}

function installedRun() {
  const run = shownSession()?.run;
  const revision = run?.publication?.configRevision;
  const blocks = revision === undefined ? undefined : run?.["exact"]?.["revisions"].get(revision)?.blocks;
  const frame = drawn.peek();
  return {
    revision,
    covered:
      blocks === undefined
        ? undefined
        : Array.from(blocks, (block) => block.liveFrames).reduce((sum, frames) => sum + frames, 0),
    drawnFrame: frame?.sample.k,
    drawnRevision: frame?.publication.configRevision,
  };
}

// The bonds drawn on the shown frame (the document of the committed sample has the bonds alive on it); null before a frame is drawn.
function drawnBondCount(): number | null {
  return shownScene()?.bonds.length ?? null;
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
  // The highlight is an instanced mesh of one instance (app/stage/highlight.ts): the atom's own matrix is the instance's.
  const instance = new THREE.Matrix4();
  (highlight as THREE.InstancedMesh).getMatrixAt(0, instance);
  const center = new THREE.Vector3().setFromMatrixPosition(instance.premultiply(highlight.matrixWorld));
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

// A material's base color in a document.
function colorOf(scene: Scene, material: string): number[] {
  return scene.materials[material].base_color;
}

// The label of a point of a document: the point's own, else its element.
function labelOf(scene: Scene, key: string): string {
  const point = scene.points.find((candidate) => candidate.key === key)!;
  return point.label ?? point.element;
}

// The elements of the atoms on show, in the document's order.
function atomElements(): string[] {
  const scene = shownScene();
  if (scene === undefined) return [];
  const points = new Map(scene.points.map((point) => [point.key, point]));
  return scene.atoms.map((atom) => points.get(atom.point)!.element);
}

// The positions of the atoms on show (scene coordinates, in the document's order).
function atomPositions(): number[][] {
  const scene = shownScene();
  if (scene === undefined) return [];
  const points = new Map(scene.points.map((point) => [point.key, point]));
  return scene.atoms.map((atom) => [...points.get(atom.point)!.position]);
}

// The references of the atoms on show ("5" or "5+1_0_0": the atom's index and its image), in the document's order.
function atomRefs(): string[] {
  const scene = shownScene();
  if (scene === undefined) return [];
  const points = new Map(scene.points.map((point) => [point.key, point]));
  return scene.atoms.map((atom) => points.get(atom.point)!.ref);
}

// The label, radius and color of the atoms on show, in the document's order.
function atomStyles(): { label: string; radius: number; color: number[] }[] {
  const scene = shownScene();
  if (scene === undefined) return [];
  return scene.atoms.map((atom) => ({
    label: labelOf(scene, atom.point),
    radius: atom.radius,
    color: colorOf(scene, atom.material),
  }));
}

// The name and color of the polyhedra and clusters on show (a ring is a cluster), in the document's order.
function shapeStyles(): { name: string; color: number[] }[] {
  const scene = shownScene();
  if (scene === undefined) return [];
  const polyhedra = scene.polyhedra.map((shape) => ({ name: shape.name, color: colorOf(scene, shape.material) }));
  const clusters = scene.clusters.map((shape) => ({
    name: scene.rules.clusters[shape.rule] ?? "",
    color: colorOf(scene, shape.material),
  }));
  return [...polyhedra, ...clusters];
}

// The materials of a bond: one for the whole bond, or one for each end.
function endMaterials(bond: Bond): [string, string] {
  return "materials" in bond ? bond.materials : [bond.material, bond.material];
}

// The labels and the drawn colors of the bonds on show: the half at the first point, and the half at the second (null: one piece).
function bondStyles(): { a_label: string; b_label: string; a: number[]; b: number[] | null }[] {
  const scene = shownScene();
  if (scene === undefined) return [];
  return scene.bonds.map((bond) => {
    const [first, second] = endMaterials(bond);
    return {
      a_label: labelOf(scene, bond.points[0]),
      b_label: labelOf(scene, bond.points[1]),
      a: colorOf(scene, first),
      b: "materials" in bond ? colorOf(scene, second) : null,
    };
  });
}

// The shown structure's config as the page holds it (the style panel's edits write to it).
function shownConfig() {
  return activeModel.value?.config.peek() ?? null;
}

// The config file the Export menu saves, as {name, text}.
function exportedConfigFile(format: "toml" | "json") {
  return configFileOf(activeModel.value!, format);
}

// Marks the shown structure known slow, so its moving quality applies from the next frame. The browser tests call it in
// place of a warm-up play, which would have to measure slow full frames; the rule itself is unchanged (view/render/moving-quality.ts).
function markSlow(): void {
  stageQuality.markKnownSlow();
}

// The picture the stage draws now, rendered at once and read back in the same task, so no frame comes between it and the next.
function pictureNow(): ImageData {
  const source = renderer.domElement;
  renderer.render(scene, camera.value);
  const copy = document.createElement("canvas");
  copy.width = source.width;
  copy.height = source.height;
  const context = copy.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(source, 0, 0);
  return context.getImageData(0, 0, copy.width, copy.height);
}

// The drawn sample as the shader places it against the same sample placed on the CPU (view/scene/cpu-reference.ts), both rendered in
// this task: how many pixels differ by more than a pixel's rounding, and the sample compared.
interface ReferenceComparison extends PixelDiff {
  sample: { k: number; alphaEff: number };
}
function compareWithCpuReference(): ReferenceComparison {
  const frame = drawn.peek()!;
  const placed = pictureNow();
  showReference(frame.meshes, frame.publication.layout, {
    frames: frame.publication.store.frames,
    sample: frame.sample,
  });
  const reference = pictureNow();
  hideReference(frame.meshes);
  return { ...comparePictures(placed, reference), sample: { k: frame.sample.k, alphaEff: frame.sample.alphaEff } };
}

// The page's test hooks, typed: the browser tests (web/e2e) import this type rather than writing their own shapes.
// Read the face material of the current polyhedra from the live meshes.
function polyhedronOpacity(): number | null {
  const { drawn, publication } = loaded.peek();
  const groups = publication?.layout.solidGroups;
  const mesh = drawn.solids.findLast(
    ({ material }, index) =>
      groups?.[index]?.collection === "polyhedra" && !Array.isArray(material) && material.transparent,
  );
  return mesh === undefined ? null : (mesh.material as THREE.Material).opacity;
}

export interface TestWindow {
  __gemmyTest?: boolean;
  __gemmyPlayback?: typeof playback;
  __gemmyPlaybackState?: typeof playbackState;
  __gemmyTrace?: { dashedPieces: typeof dashedPieces };
  __gemmySvg?: typeof svgExport;
  __gemmyHighlight?: typeof highlightReading;
  __gemmyAtomElements?: typeof atomElements;
  __gemmyAtomStyles?: typeof atomStyles;
  __gemmyAtomRefs?: typeof atomRefs;
  __gemmyShapeStyles?: typeof shapeStyles;
  __gemmyBondStyles?: typeof bondStyles;
  __gemmyExportConfig?: typeof exportedConfigFile;
  __gemmyAtomPositions?: typeof atomPositions;
  __gemmyFrames?: typeof framesDrawnCount;
  __gemmyConfig?: typeof shownConfig;
  __gemmyMessage?: { setStanding: typeof setStanding };
  __gemmyStage?: { reading: typeof stageReading; lastSwap: typeof lastSwap };
  __gemmyLoad?: { view: () => LoadView | null };
  __gemmyFileRead?: { hold: typeof holdFileRead; release: typeof releaseFileRead };
  __gemmyShare?: { pending: typeof addressWriteDue };
  __gemmyPolyhedronOpacity?: typeof polyhedronOpacity;
  __gemmyQuality?: { markSlow: typeof markSlow; nextFrame: typeof nextFrame; screenFrameMs: () => number };
  __gemmyCompareWithCpu?: typeof compareWithCpuReference;
  __gemmyMotion?: {
    positionOf: typeof drawnPositionOf;
    attachments: () => number;
    runSettled: typeof runSettled;
    windowEdit: typeof windowEdit;
    hullEye: typeof hullEye;
    visibilityPending: typeof visibilityPending;
    installedRun: typeof installedRun;
    drawnBondCount: typeof drawnBondCount;
    fileReads: () => number;
    failRead: () => void;
    setReadHold: (hold: ReadHold) => void;
    releaseRead: () => void;
  };
}

// Exposes the hooks when the page is a test page. The browser test entry calls it at startup.
export function exposeTestHooks(): void {
  const page = window as TestWindow;
  if (page.__gemmyTest !== true) return;
  page.__gemmyPlayback = playback;
  page.__gemmyPlaybackState = playbackState;
  page.__gemmyTrace = { dashedPieces };
  page.__gemmySvg = svgExport;
  page.__gemmyHighlight = highlightReading;
  page.__gemmyAtomElements = atomElements;
  page.__gemmyAtomStyles = atomStyles;
  page.__gemmyShapeStyles = shapeStyles;
  page.__gemmyBondStyles = bondStyles;
  page.__gemmyExportConfig = exportedConfigFile;
  page.__gemmyAtomPositions = atomPositions;
  page.__gemmyAtomRefs = atomRefs;
  page.__gemmyFrames = framesDrawnCount;
  page.__gemmyConfig = shownConfig;
  page.__gemmyMessage = { setStanding };
  page.__gemmyStage = { reading: stageReading, lastSwap };
  page.__gemmyLoad = { view: () => loadView.peek() };
  page.__gemmyFileRead = { hold: holdFileRead, release: releaseFileRead };
  page.__gemmyShare = { pending: addressWriteDue };
  page.__gemmyPolyhedronOpacity = polyhedronOpacity;
  page.__gemmyQuality = { markSlow, nextFrame, screenFrameMs: () => stageQuality.screenFrameMs() };
  page.__gemmyCompareWithCpu = compareWithCpuReference;
  page.__gemmyMotion = {
    positionOf: drawnPositionOf,
    attachments: () => counts.attachments,
    runSettled,
    windowEdit,
    hullEye,
    visibilityPending,
    installedRun,
    drawnBondCount,
    fileReads: () => counts.fileReads,
    failRead,
    setReadHold,
    releaseRead: () => {
      const worker = shownSession()?.worker;
      if (worker) readReleases.get(worker)?.();
    },
  };
}
