// Installs a layout as textured instance groups, triangle meshes, and lines. Updates upload written buffer spans.
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedBufferGeometry,
  type LineBasicMaterial,
  LineSegments,
  Mesh,
  type Material as ThreeMaterial,
} from "three";
import { type SampleFrames } from "@/build/engine/run-types";
import { type CommittedSample } from "@/build/engine/types";
import { writeOutlines } from "@/view/draw-data/slot-outlines";
import {
  CORNER_REF_FLOATS,
  EDGE_REF_FLOATS,
  INSTANCE_REF_FLOATS,
  LIVE_FLOATS,
  META_FLOATS,
  REF_SIZE,
} from "@/view/draw-data/slot-refs";
import { type Collection, type InstanceGroup, type SlotLayout, type SolidGroup } from "@/view/draw-data/slot-types";
import { updateVisibility } from "@/view/draw-data/slot-visibility";
import { impostorQuad } from "@/view/render/impostor";
import { isGhost } from "@/view/render/materials";
import { bindFrames, uploads } from "@/view/render/placement";
import { placedToon } from "@/view/render/toon-materials";
import { type DrawnMeshes } from "@/view/state";
import { bindAttribute, bindInterleaved } from "./gpu-buffers";

type ArrowShape = "cylinder" | "cone";
type RenderShape = ArrowShape | "quad";

export interface SlotLook {
  shapes: Record<ArrowShape, () => BufferGeometry>;
  outline: { instances: ThreeMaterial; solids: ThreeMaterial };
  edges: LineBasicMaterial;
  cellBox: LineBasicMaterial;
  displayBox: LineBasicMaterial;
}

export interface SlotMeshes extends DrawnMeshes {
  readonly parents: Record<Collection, Group>;
  readonly look: SlotLook;
  readonly geometries: Map<RenderShape, BufferGeometry>;
}

const VERTEX_SIZE = 3;
const VEC4 = REF_SIZE;

function unitShape(meshes: SlotMeshes, shape: RenderShape): BufferGeometry {
  const known = meshes.geometries.get(shape);
  if (known !== undefined) return known;
  const geometry = shape === "quad" ? impostorQuad() : meshes.look.shapes[shape]();
  meshes.geometries.set(shape, geometry);
  return geometry;
}

function addInstanceMesh(meshes: SlotMeshes, layout: SlotLayout, group: InstanceGroup): void {
  const impostor = group.collection === "arrows" ? undefined : (group.shape as "sphere" | "cylinder");
  const shape = impostor ? "quad" : (group.shape as ArrowShape);
  const geometry = new InstancedBufferGeometry();
  const unit = unitShape(meshes, shape);
  geometry.setIndex(unit.index);
  for (const name of ["position", "normal"]) geometry.setAttribute(name, unit.getAttribute(name));
  geometry.userData.unit = unit;
  const mesh = new Mesh(geometry, placedToon(group.material, layout.run.materials, { impostor }));
  mesh.frustumCulled = false;
  mesh.userData.impostor = impostor;
  meshes.instances.push(mesh);
  const parent = meshes.parents[group.collection];
  parent.add(mesh);
  if (!impostor) {
    const shell = new Mesh(geometry, meshes.look.outline.instances);
    shell.frustumCulled = false;
    meshes.shells.push(shell);
    parent.add(shell);
  }
}

function addSolidMesh(meshes: SlotMeshes, layout: SlotLayout, group: SolidGroup): void {
  const ghost = isGhost(layout.run.materials[group.material]);
  const triangles = new Mesh(
    new BufferGeometry(),
    placedToon(group.material, layout.run.materials, { faces: true, ghost }),
  );
  const edges = new LineSegments(new BufferGeometry(), meshes.look.edges);
  triangles.frustumCulled = false; // the geometry's positions are the vertices' meta, so they bound nothing
  edges.frustumCulled = false;
  if (ghost) triangles.renderOrder = 1; // after the opaque atoms and bonds inside
  meshes.solids.push(triangles);
  meshes.solidEdges.push(edges);
  const parent = meshes.parents[group.collection];
  parent.add(triangles, edges);
  if (ghost) {
    meshes.solidShells.push(null);
    return;
  }
  const shell = new Mesh(triangles.geometry, meshes.look.outline.solids);
  shell.frustumCulled = false;
  meshes.solidShells.push(shell);
  parent.add(shell);
}

function refreshInstance(mesh: Mesh, group: InstanceGroup): void {
  const geometry = mesh.geometry as InstancedBufferGeometry;
  bindInterleaved(geometry, group.refs, {
    stride: INSTANCE_REF_FLOATS,
    instanced: true,
    attributes: [
      { name: "gemEndA", offset: 0, size: VEC4 },
      { name: "gemEndB", offset: VEC4, size: VEC4 },
      { name: "gemShape", offset: 2 * VEC4, size: VEC4 },
    ],
  });
  bindAttribute(geometry, group.live, { name: "gemLive", size: LIVE_FLOATS, instanced: true });
  geometry.instanceCount = group.count;
}

function refreshSolid(triangles: Mesh, edges: LineSegments, group: SolidGroup): void {
  const geometry = triangles.geometry;
  bindAttribute(geometry, group.meta, { name: "position", size: META_FLOATS, instanced: false });
  bindInterleaved(geometry, group.cornerRefs, {
    stride: CORNER_REF_FLOATS,
    instanced: false,
    attributes: [
      { name: "gemCornerA", offset: 0, size: VEC4 },
      { name: "gemCornerB", offset: VEC4, size: VEC4 },
      { name: "gemCornerC", offset: 2 * VEC4, size: VEC4 },
    ],
  });
  geometry.setDrawRange(0, group.vertexCount);

  const edgeGeometry = edges.geometry;
  bindAttribute(edgeGeometry, group.edgeMeta, { name: "position", size: META_FLOATS, instanced: false });
  bindInterleaved(edgeGeometry, group.edgeRefs, {
    stride: EDGE_REF_FLOATS,
    instanced: false,
    attributes: [
      { name: "gemEdgeP", offset: 0, size: VEC4 },
      { name: "gemEdgeQ", offset: VEC4, size: VEC4 },
      { name: "gemEdgeOppA", offset: 2 * VEC4, size: VEC4 },
      { name: "gemEdgeOppB", offset: 3 * VEC4, size: VEC4 },
      { name: "gemEdgeInfo", offset: 4 * VEC4, size: VEC4 },
    ],
  });
  edgeGeometry.setDrawRange(0, 2 * group.edgeCount);
}

function attachOutline(outline: LineSegments, values: Float32Array): void {
  const attribute = outline.geometry.getAttribute("position") as BufferAttribute | undefined;
  if (attribute?.array !== values) outline.geometry.setAttribute("position", new BufferAttribute(values, VERTEX_SIZE));
  outline.geometry.getAttribute("position").needsUpdate = true;
  uploads.bytes += values.byteLength;
}

export function installSlots(layout: SlotLayout, parent: Group, look: SlotLook): SlotMeshes {
  const shapes = new Group(); // the polyhedra and the clusters, which the Shapes toggle hides together
  const parents: Record<Collection, Group> = {
    atoms: new Group(),
    bonds: new Group(),
    arrows: new Group(),
    polyhedra: shapes,
    clusters: shapes,
  };
  const meshes: SlotMeshes = {
    parents,
    look,
    instances: [],
    shells: [],
    solids: [],
    solidShells: [],
    solidEdges: [],
    cellBox: new LineSegments(new BufferGeometry(), look.cellBox),
    displayBox: new LineSegments(new BufferGeometry(), look.displayBox),
    geometries: new Map(),
  };
  parent.add(parents.atoms, parents.bonds, parents.arrows, shapes, meshes.cellBox, meshes.displayBox);
  refreshSlots(meshes, layout);
  return meshes;
}

export function refreshSlots(meshes: SlotMeshes, layout: SlotLayout): void {
  layout.instanceGroups.forEach((group, index) => {
    if (index === meshes.instances.length) addInstanceMesh(meshes, layout, group);
    refreshInstance(meshes.instances[index], group);
  });
  layout.solidGroups.forEach((group, index) => {
    if (index === meshes.solids.length) addSolidMesh(meshes, layout, group);
    refreshSolid(meshes.solids[index], meshes.solidEdges[index], group);
  });
  attachOutline(meshes.cellBox, layout.cellOutline);
  attachOutline(meshes.displayBox, layout.displayOutline);
}

export interface DrawInput {
  frames: SampleFrames;
  sample: CommittedSample;
}

// One drawn frame in the meshes (R49.1): the slots whose records change at the frame are looked at again, the frame's positions
// textures and uniforms are bound, the two outlines are written, and the spans the visibility wrote are uploaded.
export function drawSlots(meshes: SlotMeshes, layout: SlotLayout, input: DrawInput): void {
  const source = { layout, frames: input.frames, sample: input.sample };
  updateVisibility(source);
  bindFrames(source);
  writeOutlines(source);
  refreshSlots(meshes, layout);
}
