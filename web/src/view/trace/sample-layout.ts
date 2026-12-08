// The committed sample as the traced SVG reads it (phase-4 contract R38.7): the document of the sample drawn through the same layout
// and update as the canvas draws a run (a one-frame run of the document, view/draw-data/slot-from-scene.ts), with each dashed or
// dotted bond's reserved pieces at the count the canvas showed on that frame. The count of a bond's pieces is set by the length at
// the start of its segment, which a document of one frame cannot know, so the committed pieces say it, and so does the reserve.

import { type CommittedSample } from "@/build/engine/types";
import { type Vec3 } from "@/core/model/ids";
import { type CommittedDocument } from "@/view/draw-data/committed-sample";
import { MATRIX_SIZE, withCount, writeForm } from "@/view/draw-data/forms";
import { reachOfCount } from "@/view/draw-data/slot-forms";
import { oneFrameRunOf } from "@/view/draw-data/slot-from-scene";
import { layoutOfRun } from "@/view/draw-data/slot-layout";
import { type SlotLayout, type SolidSlot } from "@/view/draw-data/slot-types";
import { drawFrame } from "@/view/draw-data/slot-update";

// The one frame of a document: its first, whole.
const ONLY_FRAME: CommittedSample = { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0 };

// A bond's reserved pieces are drawn where the bond's count is past their index and their gate takes it: the rule of
// view/draw-data/slot-update.ts, with the count the committed sample gives.
function applyReservedCounts(layout: SlotLayout, pieces: ReadonlyMap<string, number>): void {
  const positions = layout.positions.view();
  layout.slots.forEach((slot, index) => {
    if (slot.kind !== "instance" || slot.gate === undefined) return;
    const count = pieces.get(slot.owner)!;
    const matrices = layout.instanceGroups[slot.group].matrices.view();
    const drawn = slot.gate.index < count && slot.gate.takes(count);
    if (drawn) writeForm(withCount(slot.form, count), positions, matrices, slot.index * MATRIX_SIZE);
    else matrices.fill(0, slot.index * MATRIX_SIZE, (slot.index + 1) * MATRIX_SIZE);
    layout.shown[index] = drawn;
  });
}

// The layout of a committed document, drawn at its pieces. A document of one frame can only guess the reach each rule's bonds reserve
// pieces for (the longest bond), so the reach is raised to the committed counts' own (R43.2): the SVG draws every piece the canvas did.
export function layoutOfSample(sampled: CommittedDocument): SlotLayout {
  const { run, frames } = oneFrameRunOf(sampled.document);
  for (const bond of sampled.document.bonds) {
    const count = sampled.pieces.get(bond.key);
    if (count !== undefined) run.bondReach[bond.rule] = Math.max(run.bondReach[bond.rule], reachOfCount(bond, count));
  }
  const layout = layoutOfRun(run, 0);
  drawFrame(layout, frames, ONLY_FRAME);
  applyReservedCounts(layout, sampled.pieces);
  return layout;
}

const AXES = 3;
const ENDS_PER_EDGE = 2;
const CORNERS_PER_TRIANGLE = 3;

// The numbers of a buffer from `first` for `count` of `size` numbers each, as vectors.
function vectorsOf(buffer: Float32Array, first: number, count: number): Vec3[] {
  return Array.from({ length: count }, (_, index) => {
    const at = (first + index) * AXES;
    return [buffer[at], buffer[at + 1], buffer[at + 2]];
  });
}

// The hard edges a solid slot draws on the sample, as pairs of ends: its edge buffer holds zeros where an edge is not hard.
export function slotEdges(layout: SlotLayout, slot: SolidSlot): [Vec3, Vec3][] {
  const ends = vectorsOf(
    layout.solidGroups[slot.group].edges.view(),
    slot.edgeFirst * ENDS_PER_EDGE,
    slot.edgeCount * ENDS_PER_EDGE,
  );
  const edges: [Vec3, Vec3][] = [];
  for (let edge = 0; edge < slot.edgeCount; edge++) {
    const pair: [Vec3, Vec3] = [ends[ENDS_PER_EDGE * edge], ends[ENDS_PER_EDGE * edge + 1]];
    if (pair.some((end) => end.some((x) => x !== 0))) edges.push(pair);
  }
  return edges;
}

// The triangles of a solid slot on the sample, as three corners each.
export function slotTriangles(layout: SlotLayout, slot: SolidSlot): Vec3[][] {
  const corners = vectorsOf(layout.solidGroups[slot.group].positions.view(), slot.first, slot.vertexCount);
  return Array.from({ length: slot.vertexCount / CORNERS_PER_TRIANGLE }, (_, t) =>
    corners.slice(CORNERS_PER_TRIANGLE * t, CORNERS_PER_TRIANGLE * (t + 1)),
  );
}
