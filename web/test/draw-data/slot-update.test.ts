// The per-frame update of a slot layout (phase-4 contract §8.5 4c.4, decision 4): at several (k, alpha), the drawn instance
// matrices, solid vertices, edges and outlines equal what sampleRun gives at the same committed sample, and a slot whose record
// does not draw on the frame draws nothing.
import { describe, expect, it } from "vitest";
import { type RunOptions } from "@/build/engine/run";
import { type RunScene } from "@/build/engine/run-types";
import { sampleRun } from "@/build/engine/sample";
import { effectiveSample } from "@/build/engine/transform";
import { DASH, DOT } from "@/core/config";
import { dashCount, dashFractions, dotCount, dotShare } from "@/core/geom/dashes";
import { type Frame } from "@/core/model/frames";
import { type Vec3 } from "@/core/model/ids";
import { hardEdgeIndices } from "@/view/draw-data/hard-edges";
import { outwardFaces } from "@/view/draw-data/outward-faces";
import { layoutOfRun } from "@/view/draw-data/slot-layout";
import { type InstanceSlot, type SolidSlot } from "@/view/draw-data/slot-types";
import { drawFrame } from "@/view/draw-data/slot-update";
import { compileRun } from "../support/oracle/compile-run";
import { driftSource } from "../support/run-drift";
import { frameOf } from "../support/run-frames";
import { expectDrawnAs } from "./slot-check";
import { ATOM_POINTS, quadRun, smallRun } from "./slot-fixture";

const RUN: RunOptions = { hysteresis: 0.2, debounce: 0, history: true };

describe("the per-frame update of the drift run", () => {
  const source = driftSource([0, 1, 2, 3, 4, 5]);
  const run: RunScene = compileRun(source, RUN);
  const frames = source.frames;
  const layout = layoutOfRun(run, 0);

  it("draws what sampleRun gives at each frame and alpha, the stepping intervals included", () => {
    expect(run.frameCount).toBe(6);
    for (let k = 0; k < run.frameCount - 1; k++) {
      for (const alpha of [0, 0.5]) {
        const from = run.lattice.subarray(9 * k, 9 * k + 9);
        const to = run.lattice.subarray(9 * (k + 1), 9 * (k + 1) + 9);
        const { alphaEff } = effectiveSample(k, alpha, from, to);
        const sample = { topologyRevision: 0, styleRevision: 0, k, alphaEff };
        expectDrawnAs(layout, sampleRun(run, frames, sample), frames, sample);
      }
    }
    const last = { topologyRevision: 0, styleRevision: 0, k: run.frameCount - 1, alphaEff: 0 };
    expectDrawnAs(layout, sampleRun(run, frames, last), frames, last);
    // The comparisons above are not vacuous: something is drawn in the last frame.
    expect(layout.solidGroups.some((group) => group.positions.view().some((value) => value !== 0))).toBe(true);
    expect(layout.instanceGroups.some((group) => group.matrices.view().some((value) => value !== 0))).toBe(true);
  });
});

// The small run with its own frames: the arrow's tail on frame 0 and its tip on frame 1, the bond in one material on frame 0 and
// the bond in two on frame 1, and the cluster's triangle.
describe("the per-frame update of the small run", () => {
  const run = smallRun();
  const frames: Frame[] = [
    frameOf(0, [
      [0.2, 0.2, 0.2],
      [0.4, 0.4, 0.4],
      [0.6, 0.6, 0.6],
    ]),
    frameOf(1, [
      [0.2, 0.2, 0.2],
      [0.5, 0.4, 0.4],
      [0.6, 0.6, 0.6],
    ]),
  ];
  const layout = layoutOfRun(run, 0);

  it("draws each variant on its frame and the outlines at the sample", () => {
    for (const sample of [
      { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0.5 },
      { topologyRevision: 0, styleRevision: 0, k: 1, alphaEff: 0 },
    ]) {
      expectDrawnAs(layout, sampleRun(run, frames, sample), frames, sample);
    }
  });

  it("gives the cluster's triangle its three corners, at the three atoms", () => {
    drawFrame(layout, frames, { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0 });
    const solid = layout.slots.find((slot) => slot.kind === "solid") as SolidSlot;
    expect(ATOM_POINTS.map((key) => layout.pointIndex.get(key))).toEqual([0, 1, 2]);
    expect([...solid.corners]).toEqual([0, 1, 2]);
  });
});

function pairKey(i: number, j: number): string {
  return i < j ? `${i}-${j}` : `${j}-${i}`;
}

// A cluster over four atoms, its hull a quad split along the diagonal 0-2: flat on frame 0, where the diagonal is no hard edge,
// and folded on frame 1, where it is. Each frame's drawn edges are checked against hardEdgeIndices at that frame's positions.
describe("the hard edges of a cluster's faces", () => {
  const frames: Frame[] = [
    frameOf(0, [
      [0.2, 0.2, 0.5],
      [0.4, 0.2, 0.5],
      [0.4, 0.4, 0.5],
      [0.2, 0.4, 0.5],
    ]),
    frameOf(1, [
      [0.2, 0.2, 0.5],
      [0.4, 0.2, 0.5],
      [0.4, 0.4, 0.5],
      [0.2, 0.4, 0.7],
    ]),
  ];
  const layout = layoutOfRun(quadRun(), 0);
  const slot = layout.slots.find((candidate): candidate is SolidSlot => candidate.kind === "solid") as SolidSlot;

  it("draws the hard edges of each frame, and zeroes the other edges", () => {
    const hardCounts: number[] = [];
    for (const k of [0, 1]) {
      drawFrame(layout, frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
      const positions = layout.positions.view();
      const positionOf = (index: number): Vec3 => [
        positions[3 * index],
        positions[3 * index + 1],
        positions[3 * index + 2],
      ];
      const faces = outwardFaces(Array.from(slot.points, positionOf), slot.faces);
      const hard = new Set(hardEdgeIndices(faces).map(([i, j]) => pairKey(i, j)));
      hardCounts.push(hard.size);
      const edges = layout.solidGroups[slot.group].edges.view();
      for (let e = 0; e < slot.edgeCount; e++) {
        const i = slot.edgeCorners[2 * e];
        const j = slot.edgeCorners[2 * e + 1];
        const first = (slot.edgeFirst + e) * 6;
        const drawn = Array.from(edges.subarray(first, first + 6));
        if (!hard.has(pairKey(i, j))) {
          expect(drawn).toEqual([0, 0, 0, 0, 0, 0]);
          continue;
        }
        const ends = [...positionOf(slot.points[i]), ...positionOf(slot.points[j])];
        ends.forEach((value, n) => {
          expect(drawn[n]).toBeCloseTo(value, 5);
        });
      }
    }
    // The diagonal is no hard edge on frame 0 and is one on frame 1, so the set of drawn edges changes.
    expect(hardCounts).toEqual([4, 5]);
  });
});

// The small run's bond in two segments: the first over frame 0 (3.46 A), the second over frame 1 (3.00 A). A segment's count is fixed from
// its first frame, so the first has four dashes (or dots) at every (k, alpha) of its segment, and the second has three dashes.
function runWithBond(lineStyle: "dashed" | "dotted"): RunScene {
  const base = smallRun();
  const second = base.bonds[1];
  const payload = { ...second.segments[0].payload, line_style: lineStyle };
  const segments = [
    { run: { start: 0, end: 1 }, payload },
    { run: { start: 1, end: 2 }, payload },
  ];
  return { ...base, bonds: [{ ...second, segments }] };
}

const TWO_LENGTHS: Frame[] = [
  frameOf(0, [
    [0.2, 0.2, 0.2],
    [0.4, 0.4, 0.4],
    [0.6, 0.6, 0.6],
  ]),
  frameOf(1, [
    [0.2, 0.2, 0.2],
    [0.5, 0.4, 0.4],
    [0.6, 0.6, 0.6],
  ]),
];
const LENGTH_FIRST = 10 * Math.hypot(0.2, 0.2, 0.2); // frame 0
const LENGTH_SECOND = 10 * Math.hypot(0.1, 0.2, 0.2); // frame 1

// The count v5 gives a bond of this length: its dashes, or its dots.
function countFor(lineStyle: "dashed" | "dotted", radius: number, length: number): number {
  const dash = Math.max(DASH.length * radius, DASH.min);
  const gap = (dash * DASH.gap) / DASH.length;
  if (lineStyle === "dashed") return dashCount(length, dash, gap);
  return dotCount(length, Math.max(DOT.spacing * radius, DOT.spacingMin));
}

// A piece's center and length on a bond of these ends at a fixed count, from v5's spread (core/geom/dashes.ts). Null when the piece
// draws nothing there: its index is past the count, or a dot's material is the other one.
function expectedPiece(
  form: InstanceSlot["form"],
  material: string,
  ends: [Vec3, Vec3],
  bondRadius: number,
  secondMaterial: string,
  count: number,
): { center: Vec3; length: number } | null {
  const [a, b] = ends;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const at = (share: number): Vec3 => [0, 1, 2].map((axis) => a[axis] + (b[axis] - a[axis]) * share) as Vec3;
  if (form.kind === "dash") {
    if (form.index >= count) return null;
    const dash = Math.max(DASH.length * bondRadius, DASH.min);
    const gap = (dash * DASH.gap) / DASH.length;
    const { dashFraction, periodFraction } = dashFractions(length, dash, gap, count);
    const from = Math.max(form.index * periodFraction, form.stretch.from);
    const to = Math.max(from, Math.min(form.index * periodFraction + dashFraction, form.stretch.to));
    return { center: at((from + to) / 2), length: (to - from) * length };
  }
  if (form.kind === "dot") {
    const share = dotShare(form.index, count);
    if (form.index >= count || share >= 0.5 !== (material === secondMaterial)) return null;
    return { center: at(share), length: form.radius };
  }
  throw new Error("a bond's reserved piece is a dash or a dot");
}

describe("the reserved pieces of dashed and dotted bonds", () => {
  for (const lineStyle of ["dashed", "dotted"] as const) {
    it(`fixes a ${lineStyle} bond's count per segment, and stretches its pieces with the bond inside it`, () => {
      const run = runWithBond(lineStyle);
      const layout = layoutOfRun(run, 0);
      const payload = run.bonds[0].segments[0].payload as { radius: number; materials: [string, string] };
      const ids = [ATOM_POINTS[1], ATOM_POINTS[2]].map((key) => layout.pointIndex.get(key) as number);
      let drawn = 0;
      let zeroed = 0;
      // Frame 0's segment at alpha 0 and 0.5 (the length changes within it), then frame 1's segment, which has its own count.
      for (const sample of [
        { k: 0, alphaEff: 0 },
        { k: 0, alphaEff: 0.5 },
        { k: 1, alphaEff: 0 },
      ]) {
        drawFrame(layout, TWO_LENGTHS, { topologyRevision: 0, styleRevision: 0, ...sample });
        const positions = layout.positions.view();
        const at = (index: number): Vec3 => [positions[3 * index], positions[3 * index + 1], positions[3 * index + 2]];
        const ends: [Vec3, Vec3] = [at(ids[0]), at(ids[1])];
        const measured = Math.hypot(ends[1][0] - ends[0][0], ends[1][1] - ends[0][1], ends[1][2] - ends[0][2]);
        const segmentLength = sample.k === 0 ? LENGTH_FIRST : LENGTH_SECOND;
        const count = countFor(lineStyle, payload.radius, segmentLength);
        // The bond stretches within the first segment, so its count is fixed while its length changes.
        if (sample.alphaEff === 0.5) expect(Math.abs(measured - LENGTH_FIRST)).toBeGreaterThan(0.05);
        for (const slot of layout.slots) {
          if (slot.kind !== "instance" || slot.owner !== run.bonds[0].key) continue;
          const group = layout.instanceGroups[slot.group];
          const matrix = Array.from(group.matrices.view().subarray(slot.index * 16, slot.index * 16 + 16));
          const expected = expectedPiece(slot.form, group.material, ends, payload.radius, payload.materials[1], count);
          if (expected === null) {
            expect(matrix.every((value) => value === 0)).toBe(true);
            zeroed++;
            continue;
          }
          drawn++;
          expected.center.forEach((value, axis) => {
            expect(matrix[12 + axis]).toBeCloseTo(value, 5);
          });
          expect(Math.hypot(matrix[4], matrix[5], matrix[6])).toBeCloseTo(expected.length, 5);
        }
      }
      // Not vacuous: pieces are drawn, and reserved ones are zeroed (the second segment's count is lower for dashes, and
      // every count is below the reserve for dots).
      expect(drawn).toBeGreaterThan(0);
      expect(zeroed).toBeGreaterThan(0);
    });
  }
});

// The small run with a source origin, and a hidden sphere: atom 1 has its sphere on frame 0 only. The cell is drawn from the origin,
// the source origin being data, and the display box leaves the hidden atom out, as sampleRun does.
describe("the outlines of a run with a source origin and a hidden sphere", () => {
  const base = smallRun();
  const run: RunScene = {
    ...base,
    origin: Float64Array.from([0.3, 0.2, 0.1, 0.3, 0.2, 0.1]),
    atoms: base.atoms.map((atom, index) =>
      index === 1 ? { ...atom, segments: [{ run: { start: 0, end: 1 }, payload: atom.segments[0].payload }] } : atom,
    ),
  };
  const frames: Frame[] = [
    frameOf(0, [
      [0.2, 0.2, 0.2],
      [0.4, 0.4, 0.4],
      [0.6, 0.6, 0.6],
    ]),
    frameOf(1, [
      [0.2, 0.2, 0.2],
      [0.5, 0.4, 0.4],
      [0.6, 0.6, 0.6],
    ]),
  ];
  const layout = layoutOfRun(run, 0);

  it("draws each frame as sampleRun has it, and the hidden sphere is out of the display box", () => {
    const samples = [
      { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0.5 },
      { topologyRevision: 0, styleRevision: 0, k: 1, alphaEff: 0 },
    ];
    for (const sample of samples) {
      expectDrawnAs(layout, sampleRun(run, frames, sample), frames, sample);
    }
    const hidden = sampleRun(run, frames, samples[1]);
    expect(hidden.atoms.map((atom) => atom.key)).not.toContain(ATOM_POINTS[1]);
    expect(hidden.origin[0]).toBeCloseTo(0.3, 9);
    expect(hidden.cell.origin).toEqual([0, 0, 0]);
  });
});

it("reuses the solid region across consecutive records and on a backward seek", () => {
  const run = quadRun();
  const original = run.clusters[0];
  const { payload } = original.segments[0];
  run.clusters = [
    { ...original, segments: [{ run: { start: 0, end: 1 }, payload }] },
    { ...original, key: "next", segments: [{ run: { start: 1, end: 2 }, payload }] },
  ];
  const frames = [0, 1].map((k) =>
    frameOf(k, [
      [0.2, 0.2, 0.5],
      [0.4, 0.2, 0.5],
      [0.4, 0.4, 0.5],
      [0.2, 0.4, 0.5],
    ]),
  );
  const layout = layoutOfRun(run, 0);
  for (const k of [0, 1, 0]) {
    const sample = { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 };
    expectDrawnAs(layout, sampleRun(run, frames, sample), frames, sample);
    const [group] = layout.solidGroups;
    expect(group.vertexCount).toBe(6);
    expect(group.edgeCount).toBe(5);
    expect(group.slots.map((index) => layout.slots[index].owner)).toEqual([run.clusters[k].key]);
  }
});
