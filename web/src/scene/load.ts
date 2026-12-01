// Build (or rebuild) everything drawn from a scene document: atoms, bonds and arrows as instanced meshes, polyhedra as
// one triangle soup per material, and the two box outlines. The framing numbers come from scene/bounds.ts (the Blender frame).
import * as THREE from "three";
import { baseDistance } from "../camera/framing";
import { ZOOM_MAX, ZOOM_MIN } from "../camera/view-state";
import { instanceGroups } from "../render/instancing";
import { isGhost } from "../render/materials";
import { type PolyhedronGroup, polyhedronGroups } from "../render/polyhedra";
import { cellEdges } from "../geom/cell";
import {
  SHAPES,
  boxMaterial,
  controls,
  displayBoxMaterial,
  disposeScene,
  edgeMaterial,
  instanced,
  orthoCamera,
  outlineOf,
  root,
  toon,
} from "../render/draw";
import type { Cell, Scene, Vec3 } from "../types";
import type { Bounds } from "./bounds";
import { type DrawnMeshes, type LoadedScene, type PolyTarget, loaded } from "../state";

// The orthographic far plane, in structure sizes from the camera. Only the orthographic camera's far plane is fixed
// here: the perspective one moves with the camera (camera/view.ts syncClip).
const ORTHO_FAR_EXTENTS = 40;

// Replace whatever is on show with `doc`, framed by `bounds`. The caller (ui/stage.ts) clears the selection and resizes.
export function load(doc: Scene, bounds: Bounds): void {
  disposeScene();
  loaded.value = build(doc, bounds);
}

// The scene's objects, built into a new LoadedScene (not yet on show).
function build(doc: Scene, bounds: Bounds): LoadedScene {
  const extent = bounds.extent;
  const center = bounds.center;
  frame(center, extent);
  // Made once: the meshes below and the motion's polyhedra (ui/trajectory-motion.ts) read the same groups.
  const polyGroups = polyhedronGroups(doc);
  return {
    data: doc,
    points: new Map(doc.points.map((p) => [p.id, p])),
    polyhedra: doc.primitives.polyhedra,
    center,
    extent,
    // A scene without a cell keeps the lattice of the scene before it.
    lattice: doc.cell ? latticeOf(doc.cell) : loaded.peek().lattice,
    polyGroups,
    ...addObjects(doc, root, polyGroups),
    motion: null, // a trajectory is attached to the scene once its frames are here (ui/trajectory-motion.ts)
  };
}

// The objects a scene draws, added under `parent`: the structure's root on the stage, or the group of a thumbnail,
// which draws the scene apart from the stage. The atoms' and the bonds' groups are returned for the Atoms toggle and
// picking.
function addObjects(
  doc: Scene,
  parent: THREE.Object3D,
  polyGroups: PolyhedronGroup[],
): Pick<
  LoadedScene,
  "atomGroup" | "bondGroup" | "arrowGroup" | "polyGroup" | "polyTargets" | "unitCell" | "displayBox" | "drawn"
> {
  const { atomGroup, bondGroup, arrowGroup, instanced } = addAtomsBondsAndArrows(doc, parent);
  const { polyGroup, polyTargets, polyhedra } = addPolyhedra(doc, parent, polyGroups);
  const unitCell = addBoxEdges(doc.cell, parent, boxMaterial);
  const displayBox = addBoxEdges(doc.display_box, parent, displayBoxMaterial);
  return {
    atomGroup,
    bondGroup,
    arrowGroup,
    polyGroup,
    polyTargets,
    unitCell,
    displayBox,
    drawn: { instanced, polyhedra },
  };
}

// Puts the structure's center at the origin, and sets the camera's distance limits and far plane from its size.
function frame(center: Vec3, extent: number): void {
  root.position.set(-center[0], -center[1], -center[2]);
  orthoCamera.far = extent * ORTHO_FAR_EXTENTS;
  controls.minDistance = baseDistance(extent) / ZOOM_MAX;
  controls.maxDistance = baseDistance(extent) / ZOOM_MIN;
}

// The unit lattice vectors of the cell: the view buttons look along them.
function latticeOf(cell: Cell): THREE.Vector3[] {
  return cell.vectors.map((vec) => new THREE.Vector3(...vec).normalize());
}

type ShapeName = keyof typeof SHAPES;

// One InstancedMesh per (shape, material). Picking maps an instance back to its atom (`atoms`) or to its bond (`bonds`,
// undefined for an arrow's instance).
// An outline shell goes in the group of the mesh it outlines, so hiding that group (the Atoms toggle) hides it too.
// Returns the atoms' group and the bonds' group (the arrows are in the bonds' group too, with no bond).
function addAtomsBondsAndArrows(
  doc: Scene,
  parent: THREE.Object3D,
): { atomGroup: THREE.Group; bondGroup: THREE.Group; arrowGroup: THREE.Group; instanced: THREE.InstancedMesh[] } {
  const atomGroup = new THREE.Group();
  const bondGroup = new THREE.Group();
  const arrowGroup = new THREE.Group();
  const instancedMeshes: THREE.InstancedMesh[] = [];
  const shapes = new Map<ShapeName, THREE.BufferGeometry>();
  for (const g of instanceGroups(doc)) {
    const shapeName: ShapeName = g.shape;
    let shape = shapes.get(shapeName);
    if (!shape) {
      shape = SHAPES[shapeName]();
      shapes.set(shapeName, shape);
    }
    const mesh = instanced(shape, toon(g.material, doc.materials), g.matrices);
    const isAtom = g.shape === "sphere";
    const owner = isAtom ? atomGroup : g.arrow ? arrowGroup : bondGroup;
    owner.add(mesh);
    instancedMeshes.push(mesh);
    mesh.userData = isAtom ? { atoms: g.refs } : { bonds: g.bonds };
    if (g.outlined) owner.add(outlineOf(mesh));
  }
  parent.add(atomGroup, bondGroup, arrowGroup);
  return { atomGroup, bondGroup, arrowGroup, instanced: instancedMeshes };
}

// One triangle soup per material, with flat faces wound outwards, and its edges as one set of line segments. Materials
// with alpha < 1 are see-through ghosts drawn after the opaque atoms. A click gives a triangle, and owner[] says which
// polyhedron it is.
function addPolyhedra(
  doc: Scene,
  parent: THREE.Object3D,
  polyGroups: PolyhedronGroup[],
): { polyGroup: THREE.Group; polyTargets: PolyTarget[]; polyhedra: DrawnMeshes["polyhedra"] } {
  const polyGroup = new THREE.Group();
  const polyTargets = new Array<PolyTarget>(doc.primitives.polyhedra.length);
  const polyhedra: DrawnMeshes["polyhedra"] = [];
  for (const g of polyGroups) {
    const ghost = isGhost(doc.materials[g.material]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(g.positions, 3));
    geometry.computeVertexNormals(); // not indexed, so each face keeps its own normal
    const mesh = new THREE.Mesh(geometry, toon(g.material, doc.materials, { faces: true, ghost }));
    mesh.userData = { owner: g.owner };
    if (ghost) mesh.renderOrder = 1; // after the opaque atoms and bonds inside
    for (const [index, first, count] of g.ranges) {
      polyTargets[index] = { kind: "polyhedron", poly: doc.primitives.polyhedra[index], ghost, mesh, first, count };
    }
    const edgeGeometry = new THREE.BufferGeometry();
    edgeGeometry.setAttribute("position", new THREE.Float32BufferAttribute(g.edges, 3));
    const edges = new THREE.LineSegments(edgeGeometry, edgeMaterial);
    polyGroup.add(mesh, edges);
    polyhedra.push({ faces: mesh, edges });
    if (!ghost) polyGroup.add(outlineOf(mesh));
  }
  parent.add(polyGroup);
  return { polyGroup, polyTargets, polyhedra };
}

// The twelve edges of a box (the unit cell or the display box), drawn as line segments. None when the scene has no such box.
function addBoxEdges(
  box: Cell | null,
  parent: THREE.Object3D,
  material: THREE.LineBasicMaterial,
): THREE.LineSegments | null {
  if (!box) return null;
  const boxGeometry = new THREE.BufferGeometry();
  boxGeometry.setAttribute("position", new THREE.Float32BufferAttribute(cellEdges(box).flat(2), 3));
  const edges = new THREE.LineSegments(boxGeometry, material);
  parent.add(edges);
  return edges;
}
