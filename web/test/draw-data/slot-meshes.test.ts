// Installing a slot layout into three.js meshes (phase-4 contract decision 4, R49, layer 6): the instance meshes and the solid geometry
// are over the layout's buffers, a drawn frame writes the live state of the slots it draws, and growth by a stream's deltas adds
// slots and re-attaches what it changed without a new layout.
import { Group, InstancedBufferGeometry, type InterleavedBufferAttribute } from "three";
import { describe, expect, it } from "vitest";
import { type RunOptions } from "@/build/engine/run";
import { Growable } from "@/core/lib/growable";
import { createSlotLayout, layoutOfRun } from "@/view/draw-data/slot-layout";
import { INSTANCE_REF_FLOATS, LIVE_FLOATS, LIVE_SHOWN } from "@/view/draw-data/slot-refs";
import { type SlotLayout } from "@/view/draw-data/slot-types";
import { lengthAtFrame } from "@/view/draw-data/slot-update";
import { bindAttribute, bindInterleaved } from "@/view/scene/gpu-buffers";
import { drawSlots, installSlots, refreshSlots, type SlotMeshes } from "@/view/scene/slot-meshes";
import { growFixtureLayout } from "../support/exact-inspect";
import { openIntervalStream } from "../support/interval-diagnostics";
import { compileRun } from "../support/oracle/compile-run";
import { openRunStream } from "../support/oracle/run-stream";
import { driftConfig, driftSource } from "../support/run-drift";
import { RunStore } from "../support/run-store";
import { plainLook } from "../support/slot-look";
import { MATERIAL, quadRun } from "./slot-fixture";

const RUN: RunOptions = { hysteresis: 0.2, debounce: 0, history: true };

// Each instance group's mesh holds the group's instances, and shares the group's buffer.
function expectMeshesFollow(meshes: SlotMeshes, layout: SlotLayout): void {
  expect(meshes.instances.length).toBe(layout.instanceGroups.length);
  layout.instanceGroups.forEach((group, index) => {
    const mesh = meshes.instances[index];
    const geometry = mesh.geometry as InstancedBufferGeometry;
    expect(geometry.instanceCount).toBe(group.count);
    expect(group.refs.length / INSTANCE_REF_FLOATS).toBe(group.count);
    expect((geometry.getAttribute("gemEndA") as InterleavedBufferAttribute).data.array).toBe(group.refs.storage());
    expect(geometry.getAttribute("gemLive").array).toBe(group.live.storage());
  });
  expect(meshes.solids.length).toBe(layout.solidGroups.length);
  layout.solidGroups.forEach((group, index) => {
    const geometry = meshes.solids[index].geometry;
    expect(geometry.getAttribute("position").array).toBe(group.meta.storage());
    expect((geometry.getAttribute("gemCornerA") as InterleavedBufferAttribute).data.array).toBe(
      group.cornerRefs.storage(),
    );
    expect(geometry.drawRange.count).toBe(group.vertexCount);
    expect(meshes.solidEdges[index].geometry.drawRange.count).toBe(2 * group.edgeCount);
  });
}

describe("installing a slot layout", () => {
  const source = driftSource([0, 1, 2, 3, 4, 5]);
  const run = compileRun(source, RUN);
  const layout = layoutOfRun(run, 0);

  it("makes one mesh per instance group and shells for displacement arrows over the layout's own buffers, and the two box outlines", () => {
    const root = new Group();
    const meshes = installSlots(layout, root, plainLook());
    expectMeshesFollow(meshes, layout);
    const arrows = meshes.instances.filter((mesh) => !mesh.userData.impostor);
    expect(meshes.shells.map((shell) => shell.geometry)).toEqual(arrows.map((mesh) => mesh.geometry));
    expect(meshes.solidShells.length).toBe(layout.solidGroups.length);
    // The meshes are in the groups of their collections, and the box outlines are the layout's own buffers.
    const grouped = root.children.filter((child) => child instanceof Group);
    expect(grouped.length).toBe(4);
    expect(meshes.cellBox.geometry.getAttribute("position").array.buffer).toBe(layout.cellOutline.buffer);
    expect(meshes.displayBox.geometry.getAttribute("position").array.buffer).toBe(layout.displayOutline.buffer);
  });

  it("puts each mesh in the group of its collection, so a Show toggle hides the collection whole", () => {
    const root = new Group();
    const meshes = installSlots(layout, root, plainLook());
    layout.instanceGroups.forEach((group, index) => {
      expect(meshes.instances[index].parent).toBe(meshes.parents[group.collection]);
    });
    expect(meshes.shells.every((shell) => shell.parent === meshes.parents.arrows)).toBe(true);
    layout.solidGroups.forEach((group, index) => {
      expect(meshes.solids[index].parent).toBe(meshes.parents[group.collection]);
      expect(meshes.solidEdges[index].parent).toBe(meshes.parents[group.collection]);
    });
  });

  it("shows a drawn frame in the live attributes: an atom's sphere is shown, and one the frame does not draw is not", () => {
    const root = new Group();
    const meshes = installSlots(layout, root, plainLook());
    drawSlots(meshes, layout, {
      frames: source.frames,
      sample: { topologyRevision: 0, styleRevision: 0, k: 2, alphaEff: 0 },
    });
    const sphere = layout.slots.find((slot) => slot.kind === "instance" && slot.form.kind === "sphere");
    if (sphere?.kind !== "instance") throw new Error("no sphere slot");
    const live = meshes.instances[sphere.group].geometry.getAttribute("gemLive");
    expect(live.array[LIVE_FLOATS * sphere.index + LIVE_SHOWN]).toBe(1);
    const drawn = layout.slots.flatMap((slot, index) =>
      slot.kind === "instance" && layout.shown[index] ? [slot] : [],
    );
    for (const slot of layout.slots) {
      if (slot.kind !== "instance") continue;
      const flag =
        meshes.instances[slot.group].geometry.getAttribute("gemLive").array[LIVE_FLOATS * slot.index + LIVE_SHOWN];
      expect(flag === 1).toBe(layout.shown[layout.slots.indexOf(slot)]);
    }
    expect(drawn.length).toBeGreaterThan(0);
  });
});

describe("the solid meshes of see-through and opaque materials", () => {
  it("outlines an opaque solid and draws a see-through one as a ghost, after the opaque meshes, with no outline", () => {
    const opaque = quadRun();
    const ghost = { ...opaque, materials: { m2: { ...MATERIAL, alpha: 0.4 } } };
    const solid = (run: typeof opaque) => {
      const layout = layoutOfRun(run, 0);
      return installSlots(layout, new Group(), plainLook());
    };
    const solidOpaque = solid(opaque);
    expect(solidOpaque.solidShells[0]).not.toBeNull();
    expect(solidOpaque.solids[0].renderOrder).toBe(0);
    const solidGhost = solid(ghost);
    expect(solidGhost.solidShells[0]).toBeNull();
    expect(solidGhost.solids[0].renderOrder).toBe(1);
  });
});

describe("growing an installed layout", () => {
  it("adds meshes for new groups and re-attaches the buffers growth reallocated, without a new layout", () => {
    const source = driftSource([0, 1, 2, 3, 4, 5]);
    const { stream, header, delta } = openRunStream(source, source.frames[0]);
    const layout = createSlotLayout(header, 0);
    const store = new RunStore(header);
    store.apply(delta);
    growFixtureLayout(layout, store, delta);
    const root = new Group();
    const meshes = installSlots(layout, root, plainLook());
    const second = stream.push(source.frames.slice(1, 4));
    const third = stream.push(source.frames.slice(4, 6));
    store.apply(second);
    growFixtureLayout(layout, store, second);
    refreshSlots(meshes, layout);
    expectMeshesFollow(meshes, layout);
    store.apply(third);
    growFixtureLayout(layout, store, third);
    refreshSlots(meshes, layout);
    expectMeshesFollow(meshes, layout);
  });
});

it.each([
  (geometry: InstancedBufferGeometry, data: Growable<Float32Array>) =>
    bindAttribute(geometry, data, { name: "instance", size: 1, instanced: true }),
  (geometry: InstancedBufferGeometry, data: Growable<Float32Array>) =>
    bindInterleaved(geometry, data, {
      stride: 1,
      instanced: true,
      attributes: [{ name: "instance", offset: 0, size: 1 }],
    }),
])("invalidates Three's cached cap when an instanced attribute grows", (bind) => {
  const geometry: InstancedBufferGeometry & { _maxInstanceCount?: number } = new InstancedBufferGeometry();
  const data = new Growable(Float32Array);
  data.append([1]);
  bind(geometry, data);
  const initial = geometry.getAttribute("instance");
  geometry._maxInstanceCount = initial.count;
  data.append(new Float32Array(initial.count));
  bind(geometry, data);
  expect(geometry.getAttribute("instance")).not.toBe(initial);
  expect(geometry.getAttribute("instance").count).toBeGreaterThan(initial.count);
  expect(geometry._maxInstanceCount).toBeUndefined();
});

it.each(["dashed", "dotted"] as const)("uses the actual segment-start length for a streamed %s bond", (style) => {
  const base = driftConfig();
  const config = { ...base, bonds: base.bonds.map((bond) => ({ ...bond, style })) };
  const source = driftSource([0, 1, 2, 3, 4, 5, 6, 7], config);
  const { stream, header, delta } = openIntervalStream(source, source.frames[0], RUN);
  const store = new RunStore(header);
  store.apply(delta);
  store.apply(stream.push(source.frames.slice(1)));
  store.apply(stream.finish());
  const run = store.view();
  const layout = layoutOfRun(run, 0);
  const draw = { layout, frames: source.frames, sample: { k: 0, alphaEff: 0, topologyRevision: 0, styleRevision: 0 } };
  expect(run.bonds.length).toBeGreaterThan(0);
  for (const bond of run.bonds) {
    for (const { run: span, payload } of bond.segments) {
      expect(payload.line_style).toBe(style);
      const ends = payload.points.map((key) => layout.points.findIndex((point) => point.key === key)) as [
        number,
        number,
      ];
      expect(span.firstLength).toBeCloseTo(lengthAtFrame(draw, ends, span.start), 9);
    }
  }
});
