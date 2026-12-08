// The objects the traced SVG draws, and the meshes that carry their ids. Each drawn instance of an instanced group is one object
// (an atom, a bond piece, an arrow part), and each solid slot drawn on the sample is one object (a polyhedron's or cluster's
// triangles of one material). They come from the layout of the committed sample (trace/sample-layout.ts), so the table lines up
// with what the canvas draws. An object's id is its table index plus one: id 0 is the background of the id render.
import * as THREE from "three";
import { type Vec3 } from "@/core/model/ids";
import { type Bond } from "@/core/model/scene";
import { MATRIX_SIZE } from "@/view/draw-data/forms";
import { type InstanceShape } from "@/view/draw-data/slot-forms";
import { type SlotLayout, type SolidSlot } from "@/view/draw-data/slot-types";
import { arrowShapes, instanced } from "@/view/render/draw";
import { type ImpostorShape, impostorQuad } from "@/view/render/impostor";
import { isGhost } from "@/view/render/materials";

interface Common {
  material: string | null; // the material id; null for the triad's parts
  alpha: number; // below 1 for a ghost polyhedron, drawn with this fill opacity
  outlined: boolean; // gets an outline in the SVG (the live view's outline shell)
  center: Vec3; // scene position, for the back-to-front sort
}

// What an instance is: a sphere, a cylinder, a cone, or a dot (a small sphere, a dotted bond's piece).
export type InstanceKind = InstanceShape | "dot";

// An instance of one shape: an atom, a bond, a dot, or an arrow part. Its matrix is the 16 numbers of the instance (a
// sphere's radius, a cylinder's axis, see candidates.ts).
export interface InstanceObject extends Common {
  kind: InstanceKind;
  matrix: number[];
  bond?: Bond; // the bond a bond piece comes from (a dash, a dot or a solid cylinder)
}

// A polyhedron or cluster slot: `slot` is its index in the layout's slots.
export interface PolyhedronObject extends Common {
  kind: "polyhedron";
  slot: number;
}

export type TracedObject = InstanceObject | PolyhedronObject;

// What a mesh is for: a solid (drawn by the id, band and depth passes), its outline shell, a thin shape, or a line set.
type Role = "solid" | "shell" | "thin" | "line";

// A mesh's userData: its role, and the shape it draws (a polyhedron's faces take the polygon offset in the passes).
export interface MeshRole {
  role: Role;
  shape?: string;
  impostor?: ImpostorShape;
}

export const roleOf = (mesh: THREE.Object3D): MeshRole => mesh.userData as MeshRole;

export interface IdMeshes {
  objects: TracedObject[];
  meshes: THREE.Mesh[]; // each carries the per-object id as the attribute `objectId`; its material is set by the pass
  shells: THREE.Mesh[]; // the live view's outline shells of the outlined objects (the mask pass only)
  thin: THREE.Mesh[]; // the objects not kept in the passes (thin bonds, dots): drawn as lines, in the line pass only
}

// What the objects are made from: the layout of the committed sample, and the bonds of its document by key.
export interface TraceSource {
  layout: SlotLayout;
  bonds: ReadonlyMap<string, Bond>;
}

// How the passes decide the objects: which are kept in the id, band and depth passes (the others, thin shapes, are drawn as lines
// and get no pixels), and which are hidden (no pixels, no line). A hidden object's id is still reserved.
export interface ObjectRules {
  keep: (obj: TracedObject) => boolean;
  hidden: (obj: TracedObject) => boolean;
}

// An instance of a group that is kept or dropped, with the id it was given.
interface Entry {
  id: number;
  matrix: number[];
  outlined: boolean;
}

const PLACEHOLDER = new THREE.MeshBasicMaterial();

// Builds the table and the meshes of every object drawn on the sample. `material` is a placeholder: the passes swap in their own
// shader.
export function buildIdMeshes(source: TraceSource, rules: ObjectRules): IdMeshes {
  const objects: TracedObject[] = [];
  const parts: MeshParts = { meshes: [], shells: [], thin: [] };
  source.layout.instanceGroups.forEach((_, group) => {
    addInstanceGroup({ at: { source, group }, objects, parts, rules });
  });
  addSolids({ layout: source.layout, objects, parts, material: PLACEHOLDER });
  return { objects, ...parts };
}

type MeshParts = Omit<IdMeshes, "objects">;

// The translation column of a matrix (16 numbers, column-major): where the instance sits.
function instanceCenter(matrix: readonly number[]): Vec3 {
  return [matrix[12], matrix[13], matrix[14]];
}

// One instanced group: its objects (in table order), its kept instances as a mesh (and its outline shell), and the rest as thin
// meshes.
function addInstanceGroup({
  at,
  objects,
  parts,
  rules,
}: {
  at: { source: TraceSource; group: number };
  objects: TracedObject[];
  parts: MeshParts;
  rules: ObjectRules;
}): void {
  const { layout, bonds } = at.source;
  const group = layout.instanceGroups[at.group];
  const matrices = group.matrices.view();
  const kept: Entry[] = [];
  const dropped: Entry[] = [];
  group.slots.forEach((slotIndex, matrixIndex) => {
    if (!layout.shown[slotIndex]) return;
    const slot = layout.slots[slotIndex];
    if (slot.kind !== "instance") return;
    const matrix = Array.from(matrices.subarray(MATRIX_SIZE * matrixIndex, MATRIX_SIZE * (matrixIndex + 1)));
    const obj: TracedObject = {
      kind: slot.form.kind === "dot" ? "dot" : group.shape,
      material: group.material,
      alpha: 1,
      outlined: slot.gate === undefined, // a dash or a dot has no outline
      center: instanceCenter(matrix),
      matrix,
      bond: slot.collection === "bonds" ? bonds.get(slot.owner) : undefined,
    };
    objects.push(obj); // its id is reserved even when it is hidden: the table index gives the id
    if (rules.hidden(obj)) return; // hidden: no pixels, no line
    (rules.keep(obj) ? kept : dropped).push({ id: objects.length, matrix, outlined: obj.outlined });
  });
  const shape = group.shape === "sphere" && group.collection === "bonds" ? "dot" : group.shape;
  const impostor = group.collection === "arrows" ? undefined : (group.shape as ImpostorShape);
  const outlined = impostor ? [] : kept.filter((entry) => entry.outlined);
  if (kept.length) {
    const mesh = instanceSet(shape, kept, impostor);
    mesh.userData = { shape, role: "solid", impostor } satisfies MeshRole;
    parts.meshes.push(mesh);
    if (outlined.length) {
      // The live view's outline shell of the outlined instances: the same geometry and matrices, drawn back-face (see passes.ts).
      const shell = instanceSet(shape, outlined);
      shell.userData = { shape, role: "shell" } satisfies MeshRole;
      parts.shells.push(shell);
    }
  }
  if (dropped.length) {
    const mesh = instanceSet(shape, dropped, impostor);
    mesh.userData = { shape, role: "thin", impostor } satisfies MeshRole;
    parts.thin.push(mesh);
  }
}

// One instanced mesh of the given instances of a group. Each instance carries its table id as objectId.
function instanceSet(shape: InstanceKind, entries: Entry[], impostor?: ImpostorShape): THREE.Mesh {
  const ids = Float32Array.from(entries, (entry) => entry.id);
  const geometry = impostor ? impostorQuad() : arrowShapes[shape as "cone" | "cylinder"]();
  if (impostor)
    geometry.setAttribute(
      "gemOutlined",
      new THREE.InstancedBufferAttribute(
        Float32Array.from(entries, (e) => Number(e.outlined)),
        1,
      ),
    );
  geometry.setAttribute("objectId", new THREE.InstancedBufferAttribute(ids, 1));
  return instanced(
    geometry,
    PLACEHOLDER,
    entries.flatMap((entry) => entry.matrix),
  );
}

// The mean of the points of a solid slot: where it sits, for the back-to-front sort.
function slotCenter(layout: SlotLayout, slot: SolidSlot): Vec3 {
  const positions = layout.positions.view();
  const sum: Vec3 = [0, 0, 0];
  for (const point of slot.points) for (let axis = 0; axis < 3; axis++) sum[axis] += positions[3 * point + axis];
  return sum.map((total) => total / slot.points.length) as Vec3;
}

// The solids: one object each, numbered after the instanced objects in layout order. A group's triangles carry their object's id.
function addSolids({
  layout,
  objects,
  parts,
  material,
}: {
  layout: SlotLayout;
  objects: TracedObject[];
  parts: MeshParts;
  material: THREE.Material;
}): void {
  for (const group of layout.solidGroups) {
    const style = layout.run.materials[group.material];
    const drawn = group.slots.filter((slotIndex) => layout.shown[slotIndex]);
    const triangles = drawn.map((slotIndex) => layout.slots[slotIndex] as SolidSlot);
    if (triangles.length === 0) continue;
    const corners = group.positions.view();
    const positions = new Float32Array(triangles.reduce((total, slot) => total + slot.vertexCount * 3, 0));
    const ids = new Float32Array(positions.length / 3);
    let written = 0;
    drawn.forEach((slotIndex, which) => {
      const slot = triangles[which];
      objects.push({
        kind: "polyhedron",
        material: group.material,
        alpha: style.alpha,
        outlined: !isGhost(style),
        center: slotCenter(layout, slot),
        slot: slotIndex,
      });
      positions.set(corners.subarray(slot.first * 3, (slot.first + slot.vertexCount) * 3), written * 3);
      ids.fill(objects.length, written, written + slot.vertexCount);
      written += slot.vertexCount;
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("objectId", new THREE.BufferAttribute(ids, 1));
    geometry.computeVertexNormals(); // not indexed, so each face keeps its own normal, as the live view
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData = { shape: "polyhedron", role: "solid" } satisfies MeshRole;
    parts.meshes.push(mesh);
    // A see-through polyhedron (alpha < 1) has no shell in the live view.
    if (!isGhost(style)) {
      const shell = new THREE.Mesh(geometry, material);
      shell.userData = { shape: "polyhedron", role: "shell" } satisfies MeshRole;
      parts.shells.push(shell);
    }
  }
}
