// Highlights the selected record over its sampled pieces. Meshes share their source geometry.
import * as THREE from "three";
import { ImpostorMaterial } from "@/view/render/impostor";
import { type DrawnPiece, piecesOf, type RecordRef } from "@/view/scene/slot-pick";
import { type Drawn } from "./committed";

const HIGHLIGHT_GLOW = 0.55; // emissive as a fraction of the object's own color
const PULL_FORWARD = -1; // pulled slightly forward, so the highlight wins the depth test against the original
const GHOST_RENDER_ORDER = 2; // a see-through solid is drawn over its own blended faces
const FLOATS_PER_TRIANGLE = 3 * 3; // three vertices of three numbers each

type Lit = THREE.MeshToonMaterial;

interface Part {
  readonly piece: DrawnPiece;
  readonly mesh: THREE.Mesh;
}

let parts: Part[] = [];

function highlightMaterial(base: Lit): Lit {
  const material = base.clone();
  material.emissive = base.color.clone().multiplyScalar(HIGHLIGHT_GLOW);
  Object.assign(material, { polygonOffset: true, polygonOffsetFactor: PULL_FORWARD, polygonOffsetUnits: PULL_FORWARD });
  return material;
}

function instancePart(piece: Extract<DrawnPiece, { kind: "instance" }>): Part {
  const unit = piece.mesh.geometry.userData.unit as THREE.BufferGeometry;
  const base = piece.mesh.material as Lit | ImpostorMaterial;
  const material =
    base instanceof ImpostorMaterial
      ? new ImpostorMaterial(
          { ...base.style, emissive: base.color.clone().multiplyScalar(HIGHLIGHT_GLOW) },
          {
            shape: piece.mesh.userData.impostor,
            highlight: true,
          },
        )
      : highlightMaterial(base);
  const mesh = new THREE.InstancedMesh(unit, material, 1);
  mesh.frustumCulled = false;
  return { piece, mesh };
}

function facesPart(piece: Extract<DrawnPiece, { kind: "faces" }>): Part {
  const base = piece.mesh.material as Lit;
  const geometry = new THREE.BufferGeometry();
  for (const name of ["position", "normal"]) {
    geometry.setAttribute(
      name,
      new THREE.Float32BufferAttribute(new Float32Array(piece.count * FLOATS_PER_TRIANGLE), 3),
    );
  }
  const mesh = new THREE.Mesh(geometry, highlightMaterial(base));
  mesh.renderOrder = base.transparent ? GHOST_RENDER_ORDER : 0;
  return { piece, mesh };
}

function copyPart({ piece, mesh }: Part): void {
  if (piece.kind === "instance") {
    const copy = mesh as THREE.InstancedMesh;
    copy.setMatrixAt(0, piece.matrix);
    copy.instanceMatrix.needsUpdate = true;
    return;
  }
  const numbers = { position: piece.vertices, normal: piece.normals };
  for (const name of ["position", "normal"] as const) {
    const attribute = mesh.geometry.getAttribute(name) as THREE.BufferAttribute;
    attribute.array.set(numbers[name]);
    attribute.needsUpdate = true;
  }
  mesh.geometry.computeBoundingSphere();
}

function sameShape(part: Part, piece: DrawnPiece): boolean {
  if (part.piece.kind !== piece.kind || part.piece.mesh !== piece.mesh) return false;
  return piece.kind === "instance" || (part.piece as typeof piece).count === piece.count;
}

function clear(): void {
  for (const { mesh } of parts) {
    mesh.removeFromParent();
    (mesh.material as THREE.Material).dispose();
    if (mesh instanceof THREE.InstancedMesh)
      mesh.dispose(); // frees its instance matrices on the GPU
    else mesh.geometry.dispose(); // a faces copy owns its geometry; an instance copy shares the group's
  }
  parts = [];
}

export function highlightRecord(frame: Drawn | null, record: RecordRef | null): void {
  const pieces =
    frame === null || record === null
      ? []
      : piecesOf(
          {
            meshes: frame.meshes,
            layout: frame.publication.layout,
            input: { frames: frame.publication.store.frames, sample: frame.sample },
          },
          record,
        );
  if (pieces.length === parts.length && pieces.every((piece, index) => sameShape(parts[index], piece))) {
    parts = pieces.map((piece, index) => ({ piece, mesh: parts[index].mesh }));
    parts.forEach(copyPart);
    return;
  }
  clear();
  if (frame === null) return;
  parts = pieces.map((piece) => (piece.kind === "instance" ? instancePart(piece) : facesPart(piece)));
  for (const part of parts) {
    copyPart(part);
    part.piece.mesh.parent?.add(part.mesh); // in its collection's group, which the Show flags hide
  }
}

export const isLit = (): boolean => parts.length > 0;

export const litMesh = (): THREE.Mesh | null => parts[0]?.mesh ?? null;
