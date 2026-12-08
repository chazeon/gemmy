// The CPU draw of a slot layout at a committed sample. The live canvas does not use
// it: the vertex shader places what moves (view/render/placement-glsl.ts). It is what the exports and the picks draw from, on demand,
// and the reference the browser tests compare the shader's frame with. At a committed sample (frame k and alpha), each
// record's segment is the one whose half-open interval holds k. The point positions, the cell and the display box come from the
// sampler's exported math (engine/sample.ts), the same functions sampleRun uses, so a drawn frame and an exported document agree.
// The update writes the instance matrices, the solid vertices and edges, and the outlines into the layout's buffers. It builds no
// document, and it allocates the sampled points, the outline vectors and each drawn solid's edge flags.
import { Matrix4, Vector3 } from "three";
import { type SampleFrames, type SegmentRun } from "@/build/engine/run-types";
import { atomPointPosition, centroid, rowsOf, sampledBox, sampledCell } from "@/build/engine/sample";
import { type FrameCell, fractionsOf } from "@/build/engine/transform";
import { type AtomImage, type CommittedSample } from "@/build/engine/types";
import { type Growable } from "@/core/lib/growable";
import { type Vec3 } from "@/core/model/ids";
import { type CellBox } from "@/core/model/scene-shapes";
import { type End, type Form, MATRIX_SIZE, withCount, writeForm } from "./forms";
import { hardEdgeIndices } from "./hard-edges";
import { outwardFaces } from "./outward-faces";
import { type PieceGate } from "./slot-forms";
import { recordHidden, visibilityChanged } from "./slot-mask";
import { type InstanceSlot, type PointRecord, type SlotCursor, type SlotLayout, type SolidSlot } from "./slot-types";
import { acquireSolid, releaseSolid, solidShown } from "./solid-slots";

// The twelve edges of a box, as pairs of its eight corners: corner c is origin + the vectors weighted by c's bits.
const BOX_EDGES: [number, number][] = [];
for (let corner = 0; corner < 8; corner++) {
  for (const bit of [4, 2, 1]) if ((corner & bit) === 0) BOX_EDGES.push([corner, corner | bit]);
}
// The numbers of a point, and the points of an edge and of a triangle.
const AXES = 3;
const ENDS_PER_EDGE = 2;
const CORNERS_PER_TRIANGLE = 3;

// Whether a record's segments draw the variant on frame k.
function drawnOn(cursor: SlotCursor, variant: string, k: number): boolean {
  return cursor.at(k)?.payload.includes(variant) ?? false;
}

function writeVector(out: Float32Array | Float64Array, at: number, vector: Vec3): void {
  out[at] = vector[0];
  out[at + 1] = vector[1];
  out[at + 2] = vector[2];
}

// What a sample is drawn from: the layout, the run's frames and the committed sample.
export interface DrawSource {
  layout: SlotLayout;
  frames: SampleFrames;
  sample: CommittedSample;
}

interface FrameState extends DrawSource {
  cell: FrameCell;
  changed: ChangedGroups;
}

// The groups a frame changed: an instance group or a solid group whose buffers the frame wrote a different value into (a slot drawn
// on the frame, or one drawn on the frame before it, which the frame zeroes). The meshes refresh the bounds of these.
export interface ChangedGroups {
  instances: Set<number>;
  solids: Set<number>;
}

// A provisional layout contains one frame of records even when coordinates use the file frame index.
const frameOf = (sample: CommittedSample) => sample.recordsK ?? sample.k;

// The points on frame k: each atom point is placed from its frame's fractions, and each computed point at its members' centroid.
// Returns the layout's position buffer, which every later write reads.
function placePoints(state: FrameState): Float64Array {
  const { layout, frames, sample, cell } = state;
  const positions = layout.positions.view();
  const placed = (point: PointRecord) => point.cursor.at(frameOf(sample)) !== null;
  layout.points.forEach((point, index) => {
    if (point.image === null || !placed(point)) return;
    writeVector(positions, AXES * index, atomPointPosition(point.image, frames, sample, cell));
  });
  layout.points.forEach((point, index) => {
    if (point.image !== null || !placed(point)) return;
    const members = point.members.map((member) => pointIn(positions, member));
    writeVector(positions, AXES * index, centroid(members));
  });
  return positions;
}

function pointIn(positions: Float64Array, index: number): Vec3 {
  return [positions[AXES * index], positions[AXES * index + 1], positions[AXES * index + 2]];
}

// The instance matrices: a slot drawn on frame k is written at its form, any other slot is zero (it draws nothing).
function writeInstances(state: FrameState, positions: Float64Array): void {
  const { layout, changed } = state;
  const matrices = layout.instanceGroups.map((group) => group.matrices.view());
  layout.slots.forEach((slot, index) => {
    if (slot.kind !== "instance") return;
    const form = formOn(state, slot);
    writeInstance(slot, form, { positions, matrices: matrices[slot.group] });
    if (form !== null || layout.shown[index]) changed.instances.add(slot.group);
    layout.shown[index] = form !== null;
  });
}

// The form an instance takes on frame k, or null when it draws nothing there. A reserved piece of a bond (a dash or a dot) is drawn
// when the bond's count on the frame, from its length there, is past its index and its gate takes that count.
function formOn(state: DrawSource, slot: InstanceSlot): Form | null {
  const frame = frameOf(state.sample);
  const segment = slot.cursor.at(frame);
  if (segment === null || !segment.payload.includes(slot.variant)) return null;
  if (recordHidden(state.layout, { collection: slot.collection, key: slot.owner }, frame)) return null;
  if (slot.gate === undefined) return slot.form;
  const count = countOnSegment(state, slot.gate, segment.run);
  if (slot.gate.index >= count || !slot.gate.takes(count)) return null;
  return withCount(slot.form, count);
}

// The count a bond's reserved pieces have on a segment: the gate counts the bond's length on the segment's first frame.
function countOnSegment(source: DrawSource, gate: PieceGate, run: SegmentRun): number {
  return gate.countOf(run.firstLength ?? lengthAtFrame(source, gate.ends, run.start));
}

// The count a bond with reserved pieces has on the sample's frame, or null when no segment of its covers the frame. The committed
// sample reads it (committed-sample.ts), so the SVG draws the pieces the drawn frame shows.
export function reservedCountOn(source: DrawSource, slot: InstanceSlot): number | null {
  const segment = slot.cursor.at(source.sample.recordsK ?? source.sample.k);
  if (segment === null || slot.gate === undefined) return null;
  return countOnSegment(source, slot.gate, segment.run);
}

// The length between a bond's two ends on a frame, at that frame's own positions (alpha 0).
export function lengthAtFrame(source: DrawSource, ends: [number, number], frame: number): number {
  const { layout, frames, sample } = source;
  const at: CommittedSample = {
    topologyRevision: sample.topologyRevision,
    styleRevision: sample.styleRevision,
    k: frame,
    alphaEff: 0,
  };
  const cell = sampledCell(layout.run, at, frames);
  const [a, b] = ends.map((index) => atomPointPosition(layout.points[index].image as AtomImage, frames, at, cell));
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

interface InstanceTarget {
  positions: Float64Array;
  matrices: Float32Array;
}

function writeInstance(slot: InstanceSlot, form: Form | null, target: InstanceTarget): void {
  const at = slot.index * MATRIX_SIZE;
  if (form !== null) writeForm(form, target.positions, target.matrices, at);
  else target.matrices.fill(0, at, at + MATRIX_SIZE);
}

// The solid triangles and edges: a polyhedron's or cluster's slot is drawn on frame k when its owner's material and its topology's
// face key both hold on k. An undrawn solid collapses to zero, so it draws nothing.
function writeSolids(state: FrameState, positions: Float64Array): void {
  const { layout, changed } = state;
  for (const [index, group] of layout.solidGroups.entries()) {
    group.positions.view().fill(0);
    group.normals.view().fill(0);
    group.edges.view().fill(0);
    if (group.vertexCount > 0) changed.solids.add(index);
    for (const slotIndex of group.slots) {
      if (slotIndex === -1 || !layout.shown[slotIndex]) continue;
      const slot = layout.slots[slotIndex] as SolidSlot;
      writeSolid(slot, true, {
        positions,
        vertices: group.positions.view(),
        normals: group.normals.view(),
        edges: group.edges.view(),
      });
    }
  }
}

// The standalone CPU sampler needs the same buffer ownership, even when no GPU draw preceded it.
function placeSolidSlots(layout: SlotLayout, frame: number): void {
  const appearing: number[] = [];
  layout.slots.forEach((slot, index) => {
    if (slot.kind !== "solid") return;
    const active = solidShown(slot, frame);
    if (active && slot.cell === -1) appearing.push(index);
    if (!active && slot.cell !== -1) releaseSolid(layout, slot);
    layout.shown[index] = active && !recordHidden(layout, { collection: slot.collection, key: slot.owner }, frame);
  });
  for (const index of appearing) acquireSolid(layout, layout.slots[index] as SolidSlot, index);
}

interface SolidTarget {
  positions: Float64Array;
  vertices: Float32Array;
  normals: Float32Array;
  edges: Float32Array;
}

function writeSolid(slot: SolidSlot, drawn: boolean, target: SolidTarget): void {
  writeTriangles(slot, drawn, target);
  writeEdges(slot, target, drawn ? hardEdgeFlags(slot, target.positions) : new Uint8Array(slot.edgeCount));
}

function writeTriangles(
  slot: Pick<SolidSlot, "first" | "vertexCount" | "corners">,
  drawn: boolean,
  target: Omit<SolidTarget, "edges">,
): void {
  for (let v = 0; v < slot.vertexCount; v += CORNERS_PER_TRIANGLE) {
    const first = (slot.first + v) * AXES;
    const span = CORNERS_PER_TRIANGLE * AXES;
    if (!drawn) {
      target.vertices.fill(0, first, first + span);
      target.normals.fill(0, first, first + span);
      continue;
    }
    const normal = triangleNormal(target.positions, slot.corners, v);
    for (let corner = 0; corner < CORNERS_PER_TRIANGLE; corner++) {
      const at = first + corner * AXES;
      writePointOf({ out: target.vertices, at, positions: target.positions }, slot.corners[v + corner]);
      writeVector(target.normals, at, [normal.x, normal.y, normal.z]);
    }
  }
}

// The unit normal of the triangle at vertex v of a slot's corners, as the cross product of its two edges (zero when degenerate).
const triangle = { a: new Vector3(), b: new Vector3(), c: new Vector3(), normal: new Vector3() };

function loadPoint(target: Vector3, positions: Float64Array, index: number): void {
  target.set(positions[AXES * index], positions[AXES * index + 1], positions[AXES * index + 2]);
}

function triangleNormal(positions: Float64Array, corners: Int32Array, v: number): Vector3 {
  loadPoint(triangle.a, positions, corners[v]);
  loadPoint(triangle.b, positions, corners[v + 1]);
  loadPoint(triangle.c, positions, corners[v + 2]);
  triangle.b.sub(triangle.a);
  triangle.c.sub(triangle.a);
  return triangle.normal.crossVectors(triangle.b, triangle.c).normalize();
}

// Where a point's numbers go: its destination array, the index of its first number, and the positions it is read from.
interface PointWrite {
  out: Float32Array;
  at: number;
  positions: Float64Array;
}

function writePointOf(write: PointWrite, index: number): void {
  const { out, at, positions } = write;
  out[at] = positions[AXES * index];
  out[at + 1] = positions[AXES * index + 1];
  out[at + 2] = positions[AXES * index + 2];
}

// The edges a frame draws: a unique edge is written at its ends when `shown` flags it, and zeroed otherwise.
function writeEdges(slot: SolidSlot, target: SolidTarget, shown: Uint8Array): void {
  const span = ENDS_PER_EDGE * AXES;
  for (let e = 0; e < slot.edgeCount; e++) {
    const first = (slot.edgeFirst + e) * span;
    if (shown[e] === 0) {
      target.edges.fill(0, first, first + span);
      continue;
    }
    for (let end = 0; end < ENDS_PER_EDGE; end++) {
      const at = first + end * AXES;
      writePointOf({ out: target.edges, at, positions: target.positions }, slot.edgeEnds[ENDS_PER_EDGE * e + end]);
    }
  }
}

// The flag of each unique edge on this frame: 1 when it is a hard edge of the solid's faces at the drawn positions, else 0.
function hardEdgeFlags(slot: SolidSlot, positions: Float64Array): Uint8Array {
  const vertices = Array.from(slot.points, (index) => pointIn(positions, index));
  const hard = new Set(hardEdgeIndices(outwardFaces(vertices, slot.faces)).map(([i, j]) => cornerPairKey(i, j)));
  const flags = new Uint8Array(slot.edgeCount);
  for (let e = 0; e < slot.edgeCount; e++) {
    const i = slot.edgeCorners[ENDS_PER_EDGE * e];
    const j = slot.edgeCorners[ENDS_PER_EDGE * e + 1];
    flags[e] = hard.has(cornerPairKey(i, j)) ? 1 : 0;
  }
  return flags;
}

function cornerPairKey(i: number, j: number): string {
  return i < j ? `${i}-${j}` : `${j}-${i}`;
}

// The twelve edges of a box, two ends each, three numbers an end.
export function writeBoxEdges(box: CellBox, out: Float32Array): void {
  BOX_EDGES.forEach(([from, to], edge) => {
    writeVector(out, edge * ENDS_PER_EDGE * AXES, cornerOf(box, from));
    writeVector(out, (edge * ENDS_PER_EDGE + 1) * AXES, cornerOf(box, to));
  });
}

// Corner c of a box: its origin plus the box's vectors, weighted by the bits of c.
function cornerOf(box: CellBox, corner: number): Vec3 {
  const weights = [(corner >> 2) & 1, (corner >> 1) & 1, corner & 1];
  const point: Vec3 = [box.origin[0], box.origin[1], box.origin[2]];
  for (let axis = 0; axis < AXES; axis++) {
    point[axis] += weights.reduce((sum, weight, row) => sum + weight * box.vectors[row][axis], 0);
  }
  return point;
}

// The outlines at the effective sample. The unit cell is drawn from the origin, as sampleRun's cell is (its origin is zero; the
// source origin is data, not an offset). The display box follows the atoms with a visible sphere on frame k: an atom's sphere is
// a drawn instance of its own, so a hidden sphere (no atom record on the frame) does not widen the box (sampleRun's rule).
function writeOutlines(state: FrameState, positions: Float64Array): void {
  const { layout, sample, cell } = state;
  writeBoxEdges({ origin: [0, 0, 0], vectors: rowsOf(cell.lattice) }, layout.cellOutline);
  const visible: Vec3[] = [];
  for (const slot of layout.slots) {
    if (slot.kind !== "instance" || slot.form.kind !== "sphere") continue;
    if (drawnOn(slot.cursor, slot.variant, frameOf(sample))) {
      visible.push(fractionsOf(pointIn(positions, slot.form.center.point), cell.lattice));
    }
  }
  writeBoxEdges(sampledBox(layout.run, cell.lattice, visible), layout.displayOutline);
}

// Pads a growable array with zeros to `size` numbers.
function padTo<A extends Float32Array | Float64Array>(array: Growable<A>, size: number, make: (n: number) => A): void {
  if (array.length < size) array.append(make(size - array.length));
}

// Gives the CPU path its buffers: the layout holds only references, so the matrices, vertices, edges and positions are made
// (zeroed) up to the slots the layout has now. A buffer already long enough is left as it is.
function ensureSampleBuffers(layout: SlotLayout): void {
  padTo(layout.positions, AXES * layout.points.length, (n) => new Float64Array(n));
  for (const group of layout.instanceGroups)
    padTo(group.matrices, MATRIX_SIZE * group.count, (n) => new Float32Array(n));
  for (const group of layout.solidGroups) {
    padTo(group.positions, AXES * group.vertexCount, (n) => new Float32Array(n));
    padTo(group.normals, AXES * group.vertexCount, (n) => new Float32Array(n));
    padTo(group.edges, ENDS_PER_EDGE * AXES * group.edgeCount, (n) => new Float32Array(n));
  }
}

// Sample only a requested point, including the members of a computed point.
function pointSampler({ layout, frames, sample }: DrawSource): (index: number) => Vec3 {
  const cell = sampledCell(layout.run, sample, frames);
  const placed = (image: AtomImage) => atomPointPosition(image, frames, sample, cell);
  return (index) => {
    const { image, members } = layout.points[index];
    return image === null ? centroid(members.map((member) => placed(layout.points[member].image!))) : placed(image);
  };
}

// A sphere needs one point, an arrow uses one or two, and a bond uses its two ends.
const formPositions = new Float64Array(2 * AXES);
const formMatrix = new Float32Array(MATRIX_SIZE);

function localForm(form: Form, point: (index: number) => Vec3): Form {
  const local = (end: End, index: number): End => {
    writeVector(formPositions, index * AXES, point(end.point));
    return { ...end, point: index };
  };
  switch (form.kind) {
    case "sphere":
      return { ...form, center: local(form.center, 0) };
    case "arrow":
      return { ...form, tail: local(form.tail, 0), tip: local(form.tip, 1) };
    default:
      return { ...form, a: local(form.a, 0), b: local(form.b, 1) };
  }
}

// One instance's matrix, used for picking and the selection highlight.
export function instanceMatrixOn(source: DrawSource, slot: InstanceSlot): Matrix4 | null {
  const form = formOn(source, slot);
  if (form === null) return null;
  writeForm(localForm(form, pointSampler(source)), formPositions, formMatrix, 0);
  return new Matrix4().fromArray(formMatrix);
}

// One solid's triangles and normals, in buffers sized to this solid alone.
export function solidVerticesOn(
  source: DrawSource,
  slot: SolidSlot,
): { vertices: Float32Array; normals: Float32Array } {
  const sample = pointSampler(source);
  const positions = new Float64Array(AXES * slot.points.length);
  const local = new Map<number, number>();
  slot.points.forEach((point, index) => {
    local.set(point, index);
    writeVector(positions, AXES * index, sample(point));
  });
  const corners = slot.corners.map((point) => local.get(point)!);
  const target = {
    positions,
    vertices: new Float32Array(AXES * slot.vertexCount),
    normals: new Float32Array(AXES * slot.vertexCount),
  };
  writeTriangles({ first: 0, vertexCount: slot.vertexCount, corners }, true, target);
  return { vertices: target.vertices, normals: target.normals };
}

// Writes every buffer of the layout for a committed sample: its frame k at its effective alpha, which the caller gives. Returns the
// groups the frame changed, and records which slots it draws (the layout's `shown`).
export function drawFrame(layout: SlotLayout, frames: SampleFrames, sample: CommittedSample): ChangedGroups {
  const k = frameOf(sample);
  if (layout.shownAt !== k || visibilityChanged(layout)) {
    placeSolidSlots(layout, k);
    // The GPU must reconsider instances if the CPU sampled another frame.
    layout.shownAt = null;
  }
  ensureSampleBuffers(layout);
  const cell = sampledCell(layout.run, sample, frames);
  const changed: ChangedGroups = { instances: new Set(), solids: new Set() };
  const state: FrameState = { layout, frames, sample, cell, changed };
  const positions = placePoints(state);
  writeInstances(state, positions);
  writeSolids(state, positions);
  writeOutlines(state, positions);
  return changed;
}
