// The references a layout writes and the live state its visibility writes (phase-4 contract R49.1, R49.2), checked against the CPU draw:
// the shader's arithmetic (test/support/shader-model.ts), run over the layout's own buffers, places every instance, solid vertex and
// edge end where the CPU path (view/draw-data/slot-update.ts, the reference) does, at several samples, including between frames with a
// changing cell and a keep-centered translation. A piece the CPU draws is drawn, with the same matrix; a piece it does not draw is
// not. The browser spec checks the real shader against the canvas.
import { Group, Matrix4 } from "three";
import { describe, expect, it } from "vitest";
import { type RunOptions } from "@/build/engine/run";
import { type RunFrames, type RunScene } from "@/build/engine/run-types";
import { type CommittedSample } from "@/build/engine/types";
import { type Frame } from "@/core/model/frames";
import { layoutOfRun } from "@/view/draw-data/slot-layout";
import { type SlotLayout } from "@/view/draw-data/slot-types";
import { drawFrame, solidVerticesOn } from "@/view/draw-data/slot-update";
import { bindFrames, placementUniforms, uploads } from "@/view/render/placement";
import { drawSlots, installSlots } from "@/view/scene/slot-meshes";
import { compileRun } from "../support/oracle/compile-run";
import { driftSource } from "../support/run-drift";
import { frameOf } from "../support/run-frames";
import { Placement } from "../support/shader-model";
import { plainLook } from "../support/slot-look";
import { QUAD_POINTS, quadRun, smallRun } from "./slot-fixture";

const RUN: RunOptions = { hysteresis: 0.2, debounce: 0, history: true };
const MATRIX = 16;
const TOLERANCE = 1e-3; // the shader works in Float32

function sampleAt(k: number, alphaEff: number): CommittedSample {
  return { topologyRevision: 0, styleRevision: 0, k, alphaEff };
}

// Draws a sample the way the page does (visibility, frames bound), then the CPU path over the same layout, and compares each piece.
function expectPlacedAsCpu(layout: SlotLayout, frames: RunFrames, sample: CommittedSample): void {
  const meshes = installSlots(layout, new Group(), plainLook());
  drawSlots(meshes, layout, { frames, sample });
  const gpuShown = [...layout.shown];
  const live = layout.instanceGroups.map((group) => Float32Array.from(group.live.view()));
  const placement = new Placement(layout);
  drawFrame(layout, frames, sample);
  expect(layout.shown).toEqual(gpuShown); // both say the same slots are drawn

  let drawn = 0;
  layout.slots.forEach((slot, index) => {
    if (slot.kind === "instance") {
      const group = layout.instanceGroups[slot.group];
      const cpu = Array.from(group.matrices.view().subarray(slot.index * MATRIX, (slot.index + 1) * MATRIX));
      expect(live[slot.group][4 * slot.index] === 1).toBe(gpuShown[index]);
      if (!gpuShown[index]) {
        expect(cpu.every((value) => value === 0)).toBe(true);
        return;
      }
      const gpu = placement.instance(slot.group, slot.index);
      if (gpu.hidden) return; // the shader draws nothing for a piece with no length, where the CPU's matrix is flat
      drawn += 1;
      const want = new Matrix4().fromArray(cpu).toArray();
      gpu.matrix.toArray().forEach((value, i) => {
        expect(value).toBeCloseTo(want[i], 3);
      });
      return;
    }
    if (!gpuShown[index]) {
      expect(slot.cell).toBe(-1);
      return;
    }
    const group = layout.solidGroups[slot.group];
    expect(group.slots[slot.cell]).toBe(index);
    const vertices = group.positions.view();
    const normals = group.normals.view();
    const edges = group.edges.view();
    for (let v = slot.first; v < slot.first + slot.vertexCount; v++) {
      const gpu = placement.solidVertex(slot.group, v);
      expect(gpu.hidden).toBe(!gpuShown[index]);
      if (gpu.hidden) continue;
      drawn += 1;
      [gpu.position.x, gpu.position.y, gpu.position.z].forEach((value, axis) => {
        expect(Math.abs(value - vertices[3 * v + axis])).toBeLessThan(TOLERANCE);
      });
      [gpu.normal.x, gpu.normal.y, gpu.normal.z].forEach((value, axis) => {
        expect(Math.abs(value - normals[3 * v + axis])).toBeLessThan(TOLERANCE);
      });
    }
    for (let e = slot.edgeFirst; e < slot.edgeFirst + slot.edgeCount; e++) {
      for (let end = 0; end < 2; end++) {
        const gpu = placement.edgeEnd(slot.group, 2 * e + end);
        const cpu = Array.from(edges.subarray(6 * e + 3 * end, 6 * e + 3 * end + 3));
        const flat = cpu.every((value) => value === 0);
        expect(gpu.hidden).toBe(flat);
        if (!flat) {
          [gpu.position.x, gpu.position.y, gpu.position.z].forEach((value, axis) => {
            expect(Math.abs(value - cpu[axis])).toBeLessThan(TOLERANCE);
          });
        }
      }
    }
  });
  expect(drawn).toBeGreaterThan(0);
}

describe("GPU placement of the drift run", () => {
  const source = driftSource([0, 1, 2, 3, 4, 5]);
  const run: RunScene = compileRun(source, RUN);

  it("places every piece as the CPU path does, at each frame and between frames", () => {
    for (let k = 0; k < run.frameCount - 1; k++) {
      for (const alpha of [0, 0.4]) expectPlacedAsCpu(layoutOfRun(run, 0), source.frames, sampleAt(k, alpha));
    }
  });
});

// The small run on two frames with a growing cell and a translation: its bonds, dashes, arrow (tail then tip) and cluster centroid.
describe("GPU placement of the small run", () => {
  function frames(): Frame[] {
    const first = frameOf(0, [
      [0.2, 0.2, 0.2],
      [0.4, 0.4, 0.4],
      [0.6, 0.6, 0.6],
    ]);
    const second = frameOf(1, [
      [0.2, 0.2, 0.2],
      [0.5, 0.4, 0.4],
      [0.6, 0.6, 0.6],
    ]);
    return [first, second];
  }

  it("places the pieces of each frame, and between them with a cell that grows and a translation that moves", () => {
    const run = smallRun();
    const lattice = Float64Array.from(run.lattice);
    for (let i = 9; i < 18; i++) lattice[i] *= 1.1;
    const moving: RunScene = { ...run, lattice, translation: Float64Array.from([0, 0, 0, 0.1, -0.05, 0.02]) };
    for (const alpha of [0, 0.3, 0.9]) expectPlacedAsCpu(layoutOfRun(moving, 0), frames(), sampleAt(0, alpha));
    expectPlacedAsCpu(layoutOfRun(moving, 0), frames(), sampleAt(1, 0));
  });
});

describe("GPU placement of a folding cluster", () => {
  it("draws the quad's two triangles, and the hard edge only where the faces are not coplanar", () => {
    const flat = frameOf(0, [
      [0.2, 0.2, 0.5],
      [0.4, 0.2, 0.5],
      [0.4, 0.4, 0.5],
      [0.2, 0.4, 0.5],
    ]);
    const folded = frameOf(1, [
      [0.2, 0.2, 0.5],
      [0.4, 0.2, 0.5],
      [0.4, 0.4, 0.7],
      [0.2, 0.4, 0.5],
    ]);
    for (const alpha of [0, 0.5, 1]) {
      expectPlacedAsCpu(layoutOfRun(quadRun(), 0), [flat, folded], sampleAt(0, alpha === 1 ? 0.99 : alpha));
    }
  });
});

it("binds the new centroids when a replacement retains the same frames and centroid count", () => {
  const frames = [0, 1].map((k) =>
    frameOf(k, [
      [0.2, 0.2, 0.5],
      [0.4, 0.2, 0.5],
      [0.4, 0.4, 0.5],
      [0.2 + k * 0.2, 0.4, 0.5],
    ]),
  );
  const first = quadRun();
  const second = quadRun();
  second.points.find((point) => point.image === null)!.members = QUAD_POINTS.slice(0, 3);
  const sample = sampleAt(0, 0.5);
  const firstLayout = layoutOfRun(first, 0);
  const secondLayout = layoutOfRun(second, 1);
  const texel = () =>
    [placementUniforms.gemFrameA, placementUniforms.gemFrameB].map(({ value }) => value.image.data[16]);
  bindFrames({ layout: firstLayout, frames, sample });
  expect(texel()[0]).toBeCloseTo(0.3);
  expect(texel()[1]).toBeCloseTo(0.35);
  bindFrames({ layout: secondLayout, frames, sample });
  expect(texel()[0]).toBeCloseTo(1 / 3);
  expect(texel()[1]).toBeCloseTo(1 / 3);
  const bound = uploads.textures;
  bindFrames({ layout: secondLayout, frames, sample });
  expect(uploads.textures).toBe(bound);
  bindFrames({ layout: layoutOfRun(second, 2), frames, sample });
  expect(texel()[0]).toBeCloseTo(1 / 3);
  expect(texel()[1]).toBeCloseTo(1 / 3);
});

it("binds the current atom frames while a solid buffer region changes owner", () => {
  const run = quadRun();
  const [first, second, third, fourth] = QUAD_POINTS;
  const [cluster] = run.clusters;
  const { payload } = cluster.segments[0];
  run.clusters = [
    { ...cluster, segments: [{ run: { start: 0, end: 1 }, payload }] },
    { ...cluster, key: "next", segments: [{ run: { start: 1, end: 2 }, payload: { ...payload, topology: "next" } }] },
  ];
  run.topologies.push({
    key: "next",
    segments: [
      {
        run: { start: 1, end: 2 },
        payload: {
          kind: "hull",
          points: [second, third, fourth, first],
          faces: [
            [0, 1, 2],
            [0, 2, 3],
          ],
        },
      },
    ],
  });
  const frames = [0, 1].map((k) =>
    frameOf(k, [
      [0.2, 0.2, 0.5],
      [0.4, 0.2, 0.5],
      [0.4, 0.4, 0.5],
      [0.2 + k * 0.2, 0.4, 0.5],
    ]),
  );
  const layout = layoutOfRun(run, 1);
  const meshes = installSlots(layout, new Group(), plainLook());
  for (const k of [0, 1, 0]) {
    const sample = sampleAt(k, 0);
    drawSlots(meshes, layout, { frames, sample });
    const placement = new Placement(layout);
    const [group] = layout.solidGroups;
    expect(group.slots).toHaveLength(1);
    const slot = layout.slots[group.slots[0]];
    if (slot.kind !== "solid") throw new Error("expected a solid slot");
    expect(slot.owner).toBe(run.clusters[k].key);
    const { vertices } = solidVerticesOn({ layout, frames, sample }, slot);
    for (let i = 0; i < slot.vertexCount; i++) {
      const { position, hidden } = placement.solidVertex(slot.group, slot.first + i);
      expect(hidden).toBe(false);
      position.toArray().forEach((value, axis) => {
        expect(value).toBeCloseTo(vertices[3 * i + axis], 4);
      });
    }
  }
});
