// Pick the committed sample with CPU-sampled instance matrices and solid vertices.
import {
  BufferAttribute,
  BufferGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  type Intersection,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Ray,
  type Raycaster,
  Sphere,
  Vector3,
  Vector4,
} from "three";
import { MATRIX_SIZE } from "@/view/draw-data/forms";
import { slotsOf } from "@/view/draw-data/slot-lookup";
import { visibilityRevision } from "@/view/draw-data/slot-mask";
import { type Collection, type SlotLayout, type SolidSlot } from "@/view/draw-data/slot-types";
import { type DrawSource, drawFrame, instanceMatrixOn, solidVerticesOn } from "@/view/draw-data/slot-update";
import { type DrawnMeshes } from "@/view/state";
import { type DrawInput } from "./slot-meshes";

// Selected instances carry their sample matrix. Selected faces carry positions and normals.
export type DrawnPiece =
  | { kind: "instance"; mesh: Mesh; instance: number; matrix: Matrix4 }
  | { kind: "faces"; mesh: Mesh; first: number; count: number; vertices: Float32Array; normals: Float32Array };

// A record: its collection and key, which a record's pieces are listed under.
export interface RecordRef {
  collection: Collection;
  key: string;
}

// The record a hit lands on, and the piece of it that was hit.
export interface Owned extends RecordRef {
  piece: DrawnPiece;
}

// Each vertex of a triangle, as the solid group's buffer counts them.
const VERTICES_PER_FACE = 3;

// What a ray is cast at: the proxies of the groups, in the layout's group order. A proxy remembers the mesh that draws its group.
export interface PickProxies {
  instances: InstancedMesh[];
  solids: Mesh[];
}

// The proxies are the same material for every group: a ray tests the front faces only, as the drawn meshes show them.
const PROXY_MATERIAL = new MeshBasicMaterial();

// The quad is only a rasterization bound. Pick its front surface in unit coordinates.
const UNIT_SPHERE = new Sphere(new Vector3(), 1);
// Unit cylinder: the entry must be in both its infinite side and its end planes.
export function cylinderHit({ origin: p, direction: d }: Ray): number | null {
  const a = d.x * d.x + d.z * d.z;
  const c = p.x * p.x + p.z * p.z - 1;
  const b = p.x * d.x + p.z * d.z;
  const root = Math.sqrt(b * b - a * c);
  const sideEntry = a > 0 ? (-b - root) / a : c <= 0 ? -Infinity : Infinity;
  const sideExit = a > 0 ? (-b + root) / a : Infinity;
  const cap = -p.y / d.y;
  const span = 0.5 / Math.abs(d.y);
  const entry = Math.max(sideEntry, d.y === 0 ? (Math.abs(p.y) <= 0.5 ? -Infinity : Infinity) : cap - span);
  const exit = Math.min(sideExit, d.y === 0 ? Infinity : cap + span);
  return entry >= 0 && entry <= exit && Number.isFinite(entry) ? entry : null;
}

class ImpostorProxy extends InstancedMesh {
  override raycast(raycaster: Raycaster, hits: Intersection[]): void {
    if (!raycaster.ray.intersectsSphere(this.boundingSphere!.clone().applyMatrix4(this.matrixWorld))) return;
    const matrix = new Matrix4();
    const inverse = new Matrix4();
    const local = new Ray();
    const point = new Vector3();
    const { camera } = raycaster;
    const projection =
      camera === null ? null : new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const clip = new Vector4();
    const shown = this.userData.shown as (instance: number) => boolean;
    for (let instanceId = 0; instanceId < this.count; instanceId++) {
      if (!shown(instanceId)) continue;
      this.getMatrixAt(instanceId, matrix);
      matrix.premultiply(this.matrixWorld);
      local.copy(raycaster.ray).applyMatrix4(inverse.copy(matrix).invert());
      if (this.userData.draw.userData.impostor === "cylinder") {
        const t = cylinderHit(local);
        if (t === null) continue;
        local.at(t, point);
      } else if (!local.intersectSphere(UNIT_SPHERE, point) || point.dot(local.direction) >= 0) continue;
      point.applyMatrix4(matrix);
      // Match the shader's clip test at the surface hit, in homogeneous coordinates.
      if (projection !== null) {
        clip.set(point.x, point.y, point.z, 1).applyMatrix4(projection);
        if (clip.w <= 0 || Math.abs(clip.z) > clip.w) continue;
      }
      const distance = raycaster.ray.origin.distanceTo(point);
      if (distance >= raycaster.near && distance <= raycaster.far)
        hits.push({ distance, point: point.clone(), object: this, instanceId });
    }
  }
}

// The proxies of each drawn scene, and the sample they were made for.
interface Made {
  layout: SlotLayout;
  sample: DrawInput["sample"];
  slots: number;
  visibility: number;
  proxies: PickProxies;
}
const made = new WeakMap<DrawnMeshes, Made>();

function sameSample(a: DrawInput["sample"], b: DrawInput["sample"]): boolean {
  return (
    a.k === b.k &&
    a.alphaEff === b.alphaEff &&
    a.topologyRevision === b.topologyRevision &&
    a.styleRevision === b.styleRevision
  );
}

// Bound each visible instance by the sum of its matrix column lengths.
function instanceBoundsOf(layout: SlotLayout, group: number): Sphere {
  const { matrices, slots } = layout.instanceGroups[group];
  const numbers = matrices.view();
  const bounds = new Sphere().makeEmpty();
  const instance = new Sphere();
  slots.forEach((slotIndex, matrix) => {
    if (!layout.shown[slotIndex]) return;
    const at = matrix * MATRIX_SIZE;
    const column = (c: number) => Math.hypot(numbers[at + 4 * c], numbers[at + 4 * c + 1], numbers[at + 4 * c + 2]);
    instance.center.set(numbers[at + 12], numbers[at + 13], numbers[at + 14]);
    instance.radius = column(0) + column(1) + column(2);
    bounds.union(instance);
  });
  return bounds;
}

function makeProxies(meshes: DrawnMeshes, layout: SlotLayout, input: DrawInput): PickProxies {
  drawFrame(layout, input.frames, input.sample);
  // A pending block can add layout groups before the presenter installs their meshes.
  const instances = meshes.instances.map((draw, index) => {
    const group = layout.instanceGroups[index];
    const PickMesh = draw.userData.impostor ? ImpostorProxy : InstancedMesh;
    const proxy = new PickMesh(draw.geometry.userData.unit, PROXY_MATERIAL, group.count);
    proxy.instanceMatrix = new InstancedBufferAttribute(group.matrices.view(), MATRIX_SIZE);
    proxy.boundingSphere = instanceBoundsOf(layout, index);
    proxy.matrixWorld.copy(draw.matrixWorld);
    proxy.matrixWorldAutoUpdate = false;
    proxy.userData = {
      draw,
      collection: group.collection,
      shown: (instance: number) => layout.shown[group.slots[instance]],
    };
    return proxy;
  });
  const solids = meshes.solids.map((draw, index) => {
    const group = layout.solidGroups[index];
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(group.positions.view(), 3));
    geometry.setAttribute("normal", new BufferAttribute(group.normals.view(), 3));
    geometry.computeBoundingSphere();
    const proxy = new Mesh(geometry, PROXY_MATERIAL);
    proxy.matrixWorld.copy(draw.matrixWorld);
    proxy.matrixWorldAutoUpdate = false;
    proxy.userData = { draw, collection: group.collection };
    return proxy;
  });
  return { instances, solids };
}

// The proxies of the drawn sample, made when asked and kept until the sample or the layout changes.
export function pickProxies(meshes: DrawnMeshes, layout: SlotLayout, input: DrawInput): PickProxies {
  const known = made.get(meshes);
  const visibility = visibilityRevision(layout);
  if (
    known?.layout === layout &&
    known.slots === layout.slots.length &&
    known.proxies.instances.length === meshes.instances.length &&
    known.proxies.solids.length === meshes.solids.length &&
    known.visibility === visibility &&
    sameSample(known.sample, input.sample)
  ) {
    for (const proxy of [...known.proxies.instances, ...known.proxies.solids])
      proxy.matrixWorld.copy(proxy.userData.draw.matrixWorld);
    return known.proxies;
  }
  const proxies = makeProxies(meshes, layout, input);
  made.set(meshes, { layout, sample: { ...input.sample }, slots: layout.slots.length, visibility, proxies });
  return proxies;
}

// The layout slot that holds a vertex of a solid group: the last slot that starts at or before it, if the vertex lies in it.
function solidSlotAt(layout: SlotLayout, group: number, vertex: number): number | undefined {
  const { slots, slotStarts } = layout.solidGroups[group];
  let low = 0;
  let high = slots.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (slotStarts[middle] <= vertex) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  if (found < 0 || slots[found] === -1) return undefined;
  const slotIndex = slots[found];
  const slot = layout.slots[slotIndex] as SolidSlot;
  return vertex < slot.first + slot.vertexCount ? slotIndex : undefined;
}

// The piece of a slot at the sample, or null when it is not drawn there.
function pieceOf(
  meshes: DrawnMeshes,
  layout: SlotLayout,
  at: { slotIndex: number; input: DrawInput },
): DrawnPiece | null {
  const { slotIndex, input } = at;
  if (!layout.shown[slotIndex]) return null;
  const slot = layout.slots[slotIndex];
  const mesh = (slot.kind === "instance" ? meshes.instances : meshes.solids)[slot.group];
  if (mesh === undefined) return null;
  const source: DrawSource = { layout, frames: input.frames, sample: input.sample };
  if (slot.kind === "instance") {
    const matrix = instanceMatrixOn(source, slot);
    return matrix === null ? null : { kind: "instance", mesh, instance: slot.index, matrix };
  }
  return {
    kind: "faces",
    mesh,
    first: slot.first / VERTICES_PER_FACE,
    count: slot.vertexCount / VERTICES_PER_FACE,
    ...solidVerticesOn(source, slot),
  };
}

// The drawn sample a query is about: the meshes that draw it, their layout, and the frames and sample they were drawn from.
export interface DrawnSample {
  meshes: DrawnMeshes;
  layout: SlotLayout;
  input: DrawInput;
}

export function ownerOf({ meshes, layout, input }: DrawnSample, hit: Intersection): Owned | null {
  const proxies = made.get(meshes)?.proxies;
  if (proxies === undefined) return null;
  const instanced = proxies.instances.indexOf(hit.object as InstancedMesh);
  let slotIndex: number | undefined;
  if (instanced >= 0 && hit.instanceId !== undefined)
    slotIndex = layout.instanceGroups[instanced].slots[hit.instanceId];
  const solid = proxies.solids.indexOf(hit.object as Mesh);
  if (solid >= 0 && hit.faceIndex !== undefined)
    slotIndex = solidSlotAt(layout, solid, hit.faceIndex * VERTICES_PER_FACE);
  if (slotIndex === undefined) return null;
  const piece = pieceOf(meshes, layout, { slotIndex, input });
  if (piece === null) return null;
  const slot = layout.slots[slotIndex];
  return { collection: slot.collection, key: slot.owner, piece };
}

export function piecesOf({ meshes, layout, input }: DrawnSample, record: RecordRef): DrawnPiece[] {
  const slots = slotsOf(layout, record);
  return slots.flatMap((slotIndex) => pieceOf(meshes, layout, { slotIndex, input }) ?? []);
}
