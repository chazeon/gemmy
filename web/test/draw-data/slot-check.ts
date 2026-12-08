// The shared checks of a slot layout's drawn buffers against sampleRun (test-only): the drift run and the small run, the one-frame
// run of a Scene, and the layout's update tests all compare the same way.
import { expect } from "vitest";
import { type RunFrames } from "@/build/engine/run-types";
import { type CommittedSample } from "@/build/engine/types";
import { type Vec3 } from "@/core/model/ids";
import { type Scene } from "@/core/model/scene";
import { type InstanceSlot, type SlotLayout, type SolidSlot } from "@/view/draw-data/slot-types";
import { drawFrame } from "@/view/draw-data/slot-update";

const DIGITS = 4; // for Float32 numbers

function close(actual: readonly number[], expected: readonly number[]): void {
  expected.forEach((value, axis) => {
    expect(actual[axis]).toBeCloseTo(value, DIGITS);
  });
}

// The point's position in the layout's buffer.
function pointIn(layout: SlotLayout, key: string): Vec3 {
  const index = layout.pointIndex.get(key) as number;
  const positions = layout.positions.view();
  return [positions[3 * index], positions[3 * index + 1], positions[3 * index + 2]];
}

function positionIn(doc: Scene, key: string): Vec3 {
  const point = doc.points.find((candidate) => candidate.key === key);
  if (!point) throw new Error(`no point ${key} in the document`);
  return point.position;
}

// The instance's matrix as the mesh holds it (sixteen numbers, column-major: the translation is entries 12 to 14).
function matrixOf(layout: SlotLayout, slot: InstanceSlot): number[] {
  const matrices = layout.instanceGroups[slot.group].matrices.view();
  return Array.from(matrices.subarray(slot.index * 16, slot.index * 16 + 16));
}

function translationOf(layout: SlotLayout, slot: InstanceSlot): number[] {
  return matrixOf(layout, slot).slice(12, 15);
}

// The ends of an outline (three numbers an end).
function endsOf(outline: Float32Array): Vec3[] {
  const ends: Vec3[] = [];
  for (let at = 0; at < outline.length; at += 3) ends.push([outline[at], outline[at + 1], outline[at + 2]]);
  return ends;
}

// The eight corners of a box: its origin and the three vectors, weighted by the corner's bits.
function cornersOf(box: { origin: Vec3; vectors: [Vec3, Vec3, Vec3] }): Vec3[] {
  return Array.from({ length: 8 }, (_, corner) => {
    const weights = [(corner >> 2) & 1, (corner >> 1) & 1, corner & 1];
    return [0, 1, 2].map((axis) =>
      weights.reduce((sum, weight, row) => sum + weight * box.vectors[row][axis], box.origin[axis]),
    ) as Vec3;
  });
}

// Every end of an outline is a corner of the box.
function expectOutlineOn(outline: Float32Array, box: { origin: Vec3; vectors: [Vec3, Vec3, Vec3] }): void {
  const corners = cornersOf(box);
  for (const end of endsOf(outline)) {
    const onACorner = corners.some((corner) => corner.every((value, axis) => Math.abs(value - end[axis]) < 1e-3));
    expect(onACorner).toBe(true);
  }
}

// The topology's face key, as the layout keys it: its points and faces.
function faceKeyOf(topology: { points: string[]; faces: [number, number, number][] }): string {
  return JSON.stringify([topology.points, topology.faces]);
}

// A solid slot draws when its owner's material and its topology's face key are the document's on the frame; else it is zero.
function expectSolidDrawn(layout: SlotLayout, slot: SolidSlot, doc: Scene): void {
  const owner = [...doc.polyhedra, ...doc.clusters].find((record) => record.key === slot.owner);
  const topology = owner && doc.topologies.find((candidate) => candidate.key === owner.topology);
  const drawn = owner?.material === slot.variant && topology !== undefined && faceKeyOf(topology) === slot.faceKey;
  if (!drawn) {
    expect(slot.cell).toBe(-1);
    return;
  }
  const vertices = layout.solidGroups[slot.group].positions.view();
  for (let v = 0; v < slot.vertexCount; v++) {
    const at = 3 * (slot.first + v);
    const actual = [vertices[at], vertices[at + 1], vertices[at + 2]];
    close(actual, positionIn(doc, layout.points[slot.corners[v]].key));
  }
}

// Checks one committed sample: the layout drawn at it, against sampleRun at it.
export function expectDrawnAs(layout: SlotLayout, doc: Scene, frames: RunFrames, sample: CommittedSample): void {
  drawFrame(layout, frames, sample);
  const atoms = new Set(doc.atoms.map((atom) => atom.key));
  const bonds = new Set(doc.bonds.map((bond) => bond.key));
  const arrows = new Set(doc.arrows.map((arrow) => arrow.key));
  for (const atom of doc.atoms) close(pointIn(layout, atom.key), positionIn(doc, atom.key));

  for (const slot of layout.slots) {
    if (slot.kind === "solid") {
      expectSolidDrawn(layout, slot, doc);
      continue;
    }
    const present = atoms.has(slot.owner) || bonds.has(slot.owner) || arrows.has(slot.owner);
    if (!present) {
      expect(matrixOf(layout, slot).every((value) => value === 0)).toBe(true);
      continue;
    }
    if (atoms.has(slot.owner)) close(translationOf(layout, slot), positionIn(doc, slot.owner));
    const bond = doc.bonds.find((record) => record.key === slot.owner);
    if (bond && "material" in bond && slot.form.kind === "cylinder" && slot.form.stretch.to === 1) {
      const [a, b] = bond.points.map((key) => positionIn(doc, key));
      close(
        translationOf(layout, slot),
        [0, 1, 2].map((axis) => (a[axis] + b[axis]) / 2),
      );
    }
  }
  expectOutlineOn(layout.cellOutline, { origin: doc.cell.origin, vectors: doc.cell.vectors });
  expectOutlineOn(layout.displayOutline, doc.display_box);
}
