// The mesh groups of a slot layout and their bounds (phase-4 contract R37.3): a group is keyed by its collection, shape and material,
// so dots never share the atoms' mesh and arrow lines never share the bonds' mesh, and the picker's proxies of a drawn sample are
// bounded over the instances the sample draws (R41.3).
import { Group, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { type RunScene } from "@/build/engine/run-types";
import { layoutOfRun } from "@/view/draw-data/slot-layout";
import { drawSlots, installSlots } from "@/view/scene/slot-meshes";
import { pickProxies } from "@/view/scene/slot-pick";
import { frameOf } from "../support/run-frames";
import { plainLook } from "../support/slot-look";
import { smallRun } from "./slot-fixture";

const MATRIX = 16;

// The small run with its second bond dotted (R35.2): its atoms, its dots, its arrow and its bond cylinders share materials, so each
// group is told apart by its collection, shape and material.
function dottedRun(): RunScene {
  const base = smallRun();
  const payload = base.bonds[1].segments[0].payload;
  const lineStyle = "dotted" as const;
  const dotted = {
    ...base.bonds[1],
    segments: [{ run: { start: 1, end: 2 }, payload: { ...payload, line_style: lineStyle } }],
  };
  return { ...base, bonds: [base.bonds[0], dotted] };
}

describe("the mesh groups of a run", () => {
  const layout = layoutOfRun(dottedRun(), 0);
  const groupOf = (collection: string, shape: string, material: string) =>
    layout.instanceGroups.findIndex(
      (group) => group.collection === collection && group.shape === shape && group.material === material,
    );

  it("keys each instance group by collection, shape and material", () => {
    const keys = layout.instanceGroups.map((group) => `${group.collection}|${group.shape}|${group.material}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("keeps the atoms' spheres, the dots, the arrow's shaft and the bond cylinders in separate groups", () => {
    const groups = [
      groupOf("atoms", "sphere", "m1"),
      groupOf("bonds", "sphere", "m1"),
      groupOf("arrows", "cylinder", "m1"),
      groupOf("bonds", "cylinder", "m1"),
    ];
    for (const group of groups) expect(group).toBeGreaterThanOrEqual(0);
    expect(new Set(groups).size).toBe(4);
  });

  it("keys each solid group by collection and material", () => {
    const keys = layout.solidGroups.map((group) => `${group.collection}|${group.material}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("the bounds of the proxies of a drawn sample", () => {
  const frames = [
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

  it("bounds each instance group over the instances it draws, at each frame", () => {
    const layout = layoutOfRun(smallRun(), 0);
    const meshes = installSlots(layout, new Group(), plainLook());
    for (const k of [0, 1]) {
      const input = { frames, sample: { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 } };
      drawSlots(meshes, layout, input);
      const proxies = pickProxies(meshes, layout, input);
      layout.instanceGroups.forEach((group, g) => {
        const sphere = proxies.instances[g].boundingSphere;
        if (sphere === null) throw new Error("the proxy has no bounds");
        // A group the frame draws nothing in has an empty sphere, so the picker has nothing to hit.
        if (sphere.isEmpty()) {
          expect(group.slots.some((slot) => layout.shown[slot])).toBe(false);
          return;
        }
        expect(Number.isNaN(sphere.center.x)).toBe(false);
        const matrices = group.matrices.view();
        for (const slotIndex of group.slots) {
          if (!layout.shown[slotIndex]) continue;
          const slot = layout.slots[slotIndex];
          if (slot.kind !== "instance") continue;
          const at = slot.index * MATRIX;
          expect(sphere.containsPoint(new Vector3(matrices[at + 12], matrices[at + 13], matrices[at + 14]))).toBe(true);
        }
      });
    }
  });

  it("empties the bounds of a group its later frame does not draw, so the picker never hits it", () => {
    // The arrow's shaft is drawn in m1 on frame 0 (its tail anchor) and in m3 on frame 1 (its tip anchor).
    const layout = layoutOfRun(smallRun(), 0);
    const meshes = installSlots(layout, new Group(), plainLook());
    const shaftM1 = layout.instanceGroups.findIndex(
      (group) => group.collection === "arrows" && group.shape === "cylinder" && group.material === "m1",
    );
    const at = (k: number) => ({ frames, sample: { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 } });
    drawSlots(meshes, layout, at(0));
    expect(pickProxies(meshes, layout, at(0)).instances[shaftM1].boundingSphere?.isEmpty()).toBe(false);
    drawSlots(meshes, layout, at(1));
    expect(pickProxies(meshes, layout, at(1)).instances[shaftM1].boundingSphere?.isEmpty()).toBe(true);
  });
});
