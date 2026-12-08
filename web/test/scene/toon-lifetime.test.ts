import { type MeshToonMaterial } from "three";
import { expect, it, vi } from "vitest";
import { ExactStore } from "@/view/draw-data/exact-store";
import { NO_RULE_IDS, publicationOf } from "@/view/draw-data/run-publication";
import { layoutOfRun } from "@/view/draw-data/slot-layout";
import { load } from "@/view/scene/load";
import { loaded } from "@/view/state";
import { smallRun } from "../draw-data/slot-fixture";
import { DrawingStore } from "../support/drawing-store";
import { driftSource } from "../support/run-drift";

vi.mock("@/view/camera/rig", () => ({ orthoCamera: {}, controls: {} }));
vi.mock("@/view/render/draw", async () => {
  const { Group } = await import("three");
  const { disposeToonMaterials } = await import("@/view/render/toon-materials");
  const { plainLook } = await import("../support/slot-look");
  const look = plainLook();
  const root = new Group();
  return {
    root,
    arrowShapes: look.shapes,
    boxMaterial: look.cellBox,
    displayBoxMaterial: look.displayBox,
    placedOutline: look.outline,
    edgeMaterial: look.edges,
    disposeScene(lookChanged = true) {
      root.clear();
      if (lookChanged) disposeToonMaterials();
    },
  };
});

it("retains toon programs on geometry swaps and disposes them on paint or teardown", () => {
  const first = driftSource([0]).frames[0];
  const coordinates = DrawingStore.fromFrame(first);
  const show = (topologyRevision: number, styleRevision: number, frames = coordinates) => {
    const run = smallRun();
    if (styleRevision === 2) run.materials.m1 = { ...run.materials.m1, base_color: [1, 0, 0, 1] };
    const store = new ExactStore(run, frames);
    const publication = publicationOf(
      { read: 1, configRevision: topologyRevision, styleRevision, frames: 2 },
      {
        topologyRevision,
        store,
        layout: layoutOfRun(run, styleRevision, store),
        ruleIds: NO_RULE_IDS,
        loaded: null,
      },
    );
    load({ ...publication, exactSample: (k) => ({ k, interpolate: false }) }, { center: [0, 0, 0], extent: 1 });
    return loaded.peek().drawn.instances[0].material as MeshToonMaterial;
  };
  const original = show(1, 1);
  const disposed = vi.fn();
  original.addEventListener("dispose", disposed);
  for (let revision = 2; revision <= 5; revision++) expect(show(revision, 1)).toBe(original);
  expect(disposed).not.toHaveBeenCalled();
  const painted = show(5, 2);
  expect(painted).not.toBe(original);
  expect(painted.color.getHex()).toBe(0xff0000);
  expect(disposed).toHaveBeenCalledOnce();
  const teardown = vi.fn();
  painted.addEventListener("dispose", teardown);
  expect(show(1, 2, DrawingStore.fromFrame(first))).not.toBe(painted);
  expect(teardown).toHaveBeenCalledOnce();
});
