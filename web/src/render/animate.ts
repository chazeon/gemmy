// Moves what is drawn with the points (docs/plans/motion.md §8 step 5). The topology is fixed: no bond or polyhedron forms
// or breaks here, the atoms, bonds, dashes, dots, arrows and polyhedra follow their points. The frame's buffers are
// written by motion-frame.ts; this file copies them into the meshes scene/load.ts built.
import * as THREE from "three";
import type { DrawnMeshes } from "../state";
import type { MotionFrame } from "./motion-frame";

// Marks the buffers as dynamic once, then applies the frame to the meshes. The frame and the meshes must come from the
// same scene: their group lists are matched by position.
export function attachMotion(drawn: DrawnMeshes, frame: MotionFrame): void {
  if (drawn.instanced.length !== frame.groups.length || drawn.polyhedra.length !== frame.polyhedra.length) {
    throw new Error(
      `motion: the frame has ${frame.groups.length} instance groups and ${frame.polyhedra.length} polyhedron groups, ` +
        `the meshes ${drawn.instanced.length} and ${drawn.polyhedra.length}`,
    );
  }
  for (const mesh of drawn.instanced) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (const poly of drawn.polyhedra) {
    for (const name of ["position", "normal"]) setUsage(poly.faces.geometry, name);
    setUsage(poly.edges.geometry, "position");
  }
  applyMotion(drawn, frame);
}

// Copies the frame's buffers into the meshes and flags them for upload. Call it after each frame.update().
export function applyMotion(drawn: DrawnMeshes, frame: MotionFrame): void {
  drawn.instanced.forEach((mesh, group) => {
    mesh.instanceMatrix.array.set(frame.groups[group].matrices);
    mesh.instanceMatrix.needsUpdate = true;
    // Instanced meshes are not frustum-culled (render/draw.ts), so no bounding sphere is needed to draw them. Setting it
    // to null makes three recompute it lazily when something asks (a pick), instead of on every frame.
    mesh.boundingSphere = null;
  });
  drawn.polyhedra.forEach((poly, group) => {
    const buffers = frame.polyhedra[group];
    setAttribute(poly.faces.geometry, "position", buffers.positions);
    setAttribute(poly.faces.geometry, "normal", buffers.normals);
    poly.faces.geometry.computeBoundingSphere(); // the polyhedra are culled, so their sphere is kept current
    setAttribute(poly.edges.geometry, "position", buffers.edges);
    poly.edges.geometry.computeBoundingSphere();
  });
}

// Marks a geometry's attribute as one that changes every frame, so the driver keeps it in a dynamic buffer.
function setUsage(geometry: THREE.BufferGeometry, name: string): void {
  (geometry.getAttribute(name) as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
}

function setAttribute(geometry: THREE.BufferGeometry, name: string, values: Float32Array): void {
  const attribute = geometry.getAttribute(name) as THREE.BufferAttribute;
  attribute.array.set(values);
  attribute.needsUpdate = true;
}
