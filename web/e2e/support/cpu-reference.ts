// The CPU reference draw (phase-4 contract R49.5): the drawn sample placed on the CPU, by the sampler's math (view/draw-data/slot-update.ts),
// and drawn with the plain toon materials and the instance-matrix outline. The page never draws this way; the browser spec
// (e2e/placement.spec.ts) shows it in place of the placed meshes and compares the two pictures, so the shader's placement is held to the
// sampler's. It is test support that ships in the page because the spec drives the real renderer.
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  type Material,
  Mesh,
  type Object3D,
} from "three";
import { MATRIX_SIZE } from "@/view/draw-data/forms";
import { type SlotLayout } from "@/view/draw-data/slot-types";
import { drawFrame } from "@/view/draw-data/slot-update";
import { outlineMaterial, edgeMaterial as placedEdges, root } from "@/view/render/draw";
import { ImpostorMaterial } from "@/view/render/impostor";
import { isGhost } from "@/view/render/materials";
import { toon } from "@/view/render/toon-materials";
import { type DrawInput } from "@/view/scene/slot-meshes";
import { type DrawnMeshes } from "@/view/state";

const POSITION_SIZE = 3;
const GHOST_ORDER = 1; // after the opaque atoms and bonds inside, as the placed meshes

let shown: Group | null = null;
const referenceToon: Material[] = [];
const edgeMaterial = new LineBasicMaterial({ color: placedEdges.color });

function placed(meshes: DrawnMeshes): Object3D[] {
  const shells = meshes.solidShells.filter((shell): shell is Mesh => shell !== null);
  return [...meshes.instances, ...meshes.shells, ...meshes.solids, ...shells, ...meshes.solidEdges];
}

function addInstances(group: Group, meshes: DrawnMeshes, layout: SlotLayout): void {
  layout.instanceGroups.forEach((instances, index) => {
    const drawn = meshes.instances[index];
    const unit = drawn.geometry.userData.unit as BufferGeometry;
    const matrices = new InstancedBufferAttribute(instances.matrices.view(), MATRIX_SIZE);
    const base = toon(instances.material, layout.run.materials);
    const shape = drawn.userData.impostor;
    const materials: Material[] = [base, outlineMaterial];
    if (shape) {
      const analytic = new ImpostorMaterial(base, { shape });
      referenceToon.push(analytic);
      materials.splice(0, materials.length, analytic);
    }
    for (const material of materials) {
      const mesh = new InstancedMesh(unit, material, instances.count);
      mesh.instanceMatrix = matrices;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
  });
}

function addSolids(group: Group, meshes: DrawnMeshes, layout: SlotLayout): void {
  layout.solidGroups.forEach((solids, index) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(solids.positions.view(), POSITION_SIZE));
    geometry.setAttribute("normal", new BufferAttribute(solids.normals.view(), POSITION_SIZE));
    const ghost = isGhost(layout.run.materials[solids.material]);
    const triangles = new Mesh(geometry, toon(solids.material, layout.run.materials, { faces: true, ghost }));
    triangles.frustumCulled = false;
    if (ghost) triangles.renderOrder = GHOST_ORDER;
    group.add(triangles);
    const outline = meshes.solidShells[index];
    if (outline !== null) {
      const shell = new Mesh(geometry, outlineMaterial);
      shell.frustumCulled = false;
      group.add(shell);
    }
    const edges = new BufferGeometry();
    edges.setAttribute("position", new BufferAttribute(solids.edges.view(), POSITION_SIZE));
    const lines = new LineSegments(edges, edgeMaterial);
    lines.frustumCulled = false;
    group.add(lines);
  });
}

// Draws the sample on the CPU in place of the placed meshes, which are hidden meanwhile. It shows until hideReference.
export function showReference(meshes: DrawnMeshes, layout: SlotLayout, input: DrawInput): void {
  hideReference(meshes);
  drawFrame(layout, input.frames, input.sample);
  const group = new Group();
  addInstances(group, meshes, layout);
  addSolids(group, meshes, layout);
  root.add(group);
  shown = group;
  for (const mesh of placed(meshes)) mesh.visible = false;
}

// Takes the reference away and shows the placed meshes again.
export function hideReference(meshes: DrawnMeshes): void {
  if (shown !== null) root.remove(shown);
  shown = null;
  for (const material of referenceToon.splice(0)) material.dispose();
  for (const mesh of placed(meshes)) mesh.visible = true;
}
