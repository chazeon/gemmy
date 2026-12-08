// The viewer's shared state, as signals (@preact/signals-core). A reader takes `.value` (inside an effect or a computed
// that tracks the change) or `.peek()` (where no tracking is wanted, such as a hot loop). Each signal is written by the
// module that owns it: view/scene/load.ts writes the scene, view/camera/view.ts and view/render/draw.ts the camera, lens and fit.
import { signal } from "@preact/signals-core";
import * as THREE from "three";
import { GEMMY } from "@/core/config";
import { type Vec3 } from "@/core/model/ids";
import { type Projection } from "@/core/model/page-constants";
import { type RunPublication } from "@/view/draw-data/run-publication";

type Camera = THREE.OrthographicCamera | THREE.PerspectiveCamera;

// Slot meshes in layout order. Shells belong to arrows and opaque solids.
export interface DrawnMeshes {
  readonly instances: THREE.Mesh[];
  readonly shells: THREE.Mesh[];
  readonly solids: THREE.Mesh[];
  readonly solidShells: (THREE.Mesh | null)[];
  readonly solidEdges: THREE.LineSegments[];
  // The unit cell's outline, from the origin, and the display box's (solid, lighter): their buffers are the layout's.
  readonly cellBox: THREE.LineSegments;
  readonly displayBox: THREE.LineSegments;
}

// The scene on show (`loaded`), replaced whole when a scene loads. Before the first load it is the empty stage: it has no
// publication, and its groups are empty, so the picking and the readout find nothing there.
export interface LoadedScene {
  // What is installed: the run (or the one frame of a loaded scene) the meshes draw, with its store, layout and rule ids. The
  // drawn sample, picking, the card and the exports read only this (R37.1).
  publication: RunPublication | undefined;
  center: Vec3;
  extent: number;
  lattice: THREE.Vector3[];
  atomGroup: THREE.Group;
  bondGroup: THREE.Group; // the bonds (picking takes them; the Bonds toggle hides them)
  arrowGroup: THREE.Group; // the arrows: not bonds, so the Bonds toggle leaves them on show
  polyGroup: THREE.Group; // the polyhedra and the clusters
  unitCell: THREE.LineSegments | null; // the unit cell's outline, from the origin
  displayBox: THREE.LineSegments | null; // the display box's outline (solid, lighter)
  drawn: DrawnMeshes;
}

const EMPTY_SCENE: LoadedScene = {
  publication: undefined, // no scene yet
  center: [0, 0, 0],
  extent: 1,
  lattice: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)],
  atomGroup: new THREE.Group(),
  bondGroup: new THREE.Group(),
  arrowGroup: new THREE.Group(),
  polyGroup: new THREE.Group(),
  unitCell: null,
  displayBox: null,
  drawn: {
    instances: [],
    shells: [],
    solids: [],
    solidShells: [],
    solidEdges: [],
    cellBox: new THREE.LineSegments(),
    displayBox: new THREE.LineSegments(),
  },
};
export const loaded = signal<LoadedScene>(EMPTY_SCENE);

// The Show toggles of the dock's View section (Atoms, Bonds and Shapes in one row; Unit cell, Display box and Axes) (app/react/style-panel/view-nodes.ts), and the outlines (app/stage/stage.ts binds each to
// what it shows). The axes toggle is read by the triad's drawing (view/render/triad3d.ts, view/render/triad.ts) and by the SVG export.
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
// The projection in use, written with the lens by each camera move (view/camera/view.ts commit).
export const projection = signal<Projection>("ortho");
// The zoom readout's text ("100%", or "" until the stage has a size): the frame loop writes it (view/render/loop.ts), and the
// lens row shows it (app/react/lens-row.tsx).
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
