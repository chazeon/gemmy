// The viewer's shared state, as signals (@preact/signals-core). A reader takes `.value` (inside an effect or a computed
// that tracks the change) or `.peek()` (where no tracking is wanted, such as a hot loop). Each signal is written by the
// module that owns it: scene/load.ts writes the scene, camera/view.ts and render/draw.ts the camera, lens and fit.
import { signal } from "@preact/signals-core";
import * as THREE from "three";
import { GEMMY } from "./config";
import type { Projection } from "./camera/framing";
import type { MotionMap } from "./compile/motion";
import type { MotionFrame } from "./render/motion-frame";
import type { PolyhedronGroup } from "./render/polyhedra";
import type { AtomPrimitive, BondPrimitive, Point, PolyhedronPrimitive, Scene, Vec3 } from "./types";

type Camera = THREE.OrthographicCamera | THREE.PerspectiveCamera;
// One pickable thing: an instanced atom, a bond, or a polyhedron (its triangles are a range of its material's merged
// mesh). A bond is every instance of the bond in its mesh: one for a solid bond, several for a dashed or dotted one.
export type Target =
  | { kind: "atom"; atom: AtomPrimitive; mesh: THREE.InstancedMesh; index: number }
  | { kind: "bond"; bond: BondPrimitive; mesh: THREE.InstancedMesh; indices: number[] }
  | { kind: "polyhedron"; poly: PolyhedronPrimitive; ghost: boolean; mesh: THREE.Mesh; first: number; count: number };

export type PolyTarget = Extract<Target, { kind: "polyhedron" }>;

// The scene on show (`loaded`), replaced whole when a scene loads. Before the first load it is the empty stage: its
// data is undefined, and its groups are empty, so the picking and the readout find nothing there.
// The meshes that draw the scene on show, in the order instanceGroups and polyhedronGroups list them. render/animate.ts
// moves them with the points.
export interface DrawnMeshes {
  instanced: THREE.InstancedMesh[];
  polyhedra: { faces: THREE.Mesh; edges: THREE.LineSegments }[];
}

// A trajectory on the scene on show (ui/trajectory-motion.ts): which points move and how, the meshes' buffers, and the frame
// and share the positions were last written for (-1 and NaN before the first write). Written in place.
export interface LoadedMotion {
  map: MotionMap;
  frame: MotionFrame;
  positions: Float32Array; // the points as drawn (scene.points order), the card's and the export's positions
  cell: Float64Array; // the trajectory's lattice at the shown time, row-major (compile/motion.ts cellAt): the frame the positions are in
  shownFrame: number;
  shownAlpha: number;
}

export interface LoadedScene {
  data: Scene | undefined;
  points: Map<string, Point>;
  polyhedra: PolyhedronPrimitive[];
  center: Vec3;
  extent: number;
  lattice: THREE.Vector3[];
  atomGroup: THREE.Group;
  bondGroup: THREE.Group; // the bonds (picking takes them; the Bonds toggle hides them)
  arrowGroup: THREE.Group; // the displacement arrows: not bonds, so the Bonds toggle leaves them on show
  polyGroup: THREE.Group;
  unitCell: THREE.LineSegments | null; // the unit cell's outline, from the origin
  displayBox: THREE.LineSegments | null; // the display box's outline (solid, lighter); null when the scene has none
  polyTargets: PolyTarget[]; // one pickable target per polyhedron, in scene order
  polyGroups: PolyhedronGroup[]; // the scene's polyhedra per material (render/polyhedra.ts), made once with the scene
  drawn: DrawnMeshes;
  motion: LoadedMotion | null; // null for a scene with no trajectory
}

const EMPTY_SCENE: LoadedScene = {
  data: undefined, // no scene yet
  points: new Map(),
  polyhedra: [],
  center: [0, 0, 0],
  extent: 1,
  lattice: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)],
  atomGroup: new THREE.Group(),
  bondGroup: new THREE.Group(),
  arrowGroup: new THREE.Group(),
  polyGroup: new THREE.Group(),
  unitCell: null,
  displayBox: null,
  polyTargets: [],
  polyGroups: [],
  drawn: { instanced: [], polyhedra: [] },
  motion: null,
};
export const loaded = signal<LoadedScene>(EMPTY_SCENE);

// The Show toggles of the dock's View section (Atoms, Bonds and Shapes in one row; Unit cell, Display box and Axes) (react/style-panel/view-nodes.ts), and the outlines (ui/stage.ts binds each to
// what it shows). The axes toggle is read by the triad's drawing (render/triad3d.ts, render/triad.ts) and by the SVG export.
// Bonds hides every bond and arrow (the bond group); Shapes hides every polyhedron and cluster. Neither is remembered.
export const showAtoms = signal(true);
export const showBonds = signal(true);
export const showShapes = signal(true);
export const showUnitCell = signal(true);
export const showDisplayBox = signal(false);
export const showAxes = signal(true);
export const outlines = signal(true);

// The camera on show, the lens in mm, and the zoom of the last fit; the view is "fitted" while the zoom still equals
// it. The placeholder is replaced when draw.ts (imported first by main.ts) puts its orthographic camera on show.
export const camera = signal<Camera>(new THREE.OrthographicCamera());
export const lens = signal<number>(GEMMY.defaultLens);
export const fitValue = signal(1);
// The projection in use, written with the lens by each camera move (camera/view.ts commit).
export const projection = signal<Projection>("ortho");
// The zoom readout's text ("100%", or "" until the stage has a size): the frame loop writes it (render/loop.ts), and the
// lens row shows it (react/lens-row.tsx).
export const zoomLabel = signal("");

// A redraw is wanted: requestRender sets the flag, the frame loop clears it when it draws.
let dirty = true;
export function requestRender(): void {
  dirty = true;
}
export function takeDirty(): boolean {
  const was = dirty;
  dirty = false;
  return was;
}
