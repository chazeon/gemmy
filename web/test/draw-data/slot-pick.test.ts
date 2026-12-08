// The picker's queries over the proxies of a drawn sample (phase-4 contract R37.3, R38.6, R49.4): a hit's record and piece, nothing for
// an inactive piece, and every drawn piece of a record, a split bond's across its two meshes included.
import { Group, Raycaster, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { columnsOfRun } from "@/build/motion/column-delta";
import { ExactStore } from "@/view/draw-data/exact-store";
import { buildLayoutNow, createSlotLayout, layoutOfRun } from "@/view/draw-data/slot-layout";
import { setSlotMask } from "@/view/draw-data/slot-mask";
import { drawSlots, installSlots, type SlotMeshes } from "@/view/scene/slot-meshes";
import { ownerOf, pickProxies, piecesOf } from "@/view/scene/slot-pick";
import { DrawingStore } from "../support/drawing-store";
import { rangeOf } from "../support/range-replies";
import { frameOf } from "../support/run-frames";
import { plainLook } from "../support/slot-look";
import { ATOM_POINTS, QUAD_CLUSTER, quadRun, smallRun } from "./slot-fixture";

const SAMPLE = (k: number) => ({ topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
const inputOf = (frames: typeof SMALL_FRAMES, k: number) => ({ frames, sample: SAMPLE(k) });
const SMALL_FRAMES = [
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
// The quad cluster flat at z = 5 on frame 0: its hull is two triangles, the first over the point (3.5, 2.5).
const QUAD_FRAMES = [
  frameOf(0, [
    [0.2, 0.2, 0.5],
    [0.4, 0.2, 0.5],
    [0.4, 0.4, 0.5],
    [0.2, 0.4, 0.5],
  ]),
];

// A downward ray from above (z = 12) at (x, y): the hits on the proxies of the sample, nearest first.
function hitsAt(proxies: ReturnType<typeof pickProxies>, x: number, y: number, group: "instances" | "solids") {
  const raycaster = new Raycaster(new Vector3(x, y, 12), new Vector3(0, 0, -1));
  return raycaster.intersectObjects(proxies[group], false);
}

// Draws a sample and makes its proxies.
function drawn(meshes: SlotMeshes, layout: ReturnType<typeof layoutOfRun>, input: ReturnType<typeof inputOf>) {
  drawSlots(meshes, layout, input);
  return pickProxies(meshes, layout, input);
}

describe("the record a hit lands on", () => {
  it("picks an atom when a hidden bond belongs only to another exact block", () => {
    const run = smallRun();
    const store = new ExactStore(run, new DrawingStore());
    const layout = createSlotLayout(run, 0, { ranged: true });
    const tags = { read: 1, frames: 2, configRevision: 1, styleRevision: 1 };
    for (const from of [0, 1]) {
      buildLayoutNow(layout, store, store.adopt(rangeOf(run, tags, { from, to: from + 1 })));
    }
    const config = parseSceneConfig({
      bonds: [true, false].map((visible) => ({ a: "C", b: "C", min: 0, max: 4, visible })),
    });
    const ids = { bonds: ["a-b", "b-c"], polyhedra: [], clusters: [] };
    const look = { config, ids };
    setSlotMask({ layout, store, installed: look, requested: look });
    const meshes = installSlots(layout, new Group(), plainLook());
    const input = inputOf(SMALL_FRAMES, 0);
    const proxies = pickProxies(meshes, layout, input);
    const hit = hitsAt(proxies, 2, 2, "instances").find(({ object }) => object.userData.collection === "atoms")!;
    expect(ownerOf({ meshes, layout, input }, hit)?.key).toBe(ATOM_POINTS[0]);
  });

  it("maps an instance hit to its atom and its piece", () => {
    const layout = layoutOfRun(smallRun(), 0);
    const meshes = installSlots(layout, new Group(), plainLook());
    const input = inputOf(SMALL_FRAMES, 0);
    const proxies = drawn(meshes, layout, input);
    const atoms = proxies.instances[layout.instanceGroups.findIndex((group) => group.collection === "atoms")];
    const hit = hitsAt(proxies, 2, 2, "instances").find((candidate) => candidate.object === atoms);
    if (hit === undefined) throw new Error("the ray misses the atom");
    const owned = ownerOf({ meshes, layout, input }, hit);
    expect(owned?.collection).toBe("atoms");
    expect(owned?.key).toBe(ATOM_POINTS[0]);
    expect(owned?.piece.kind).toBe("instance");
  });

  it("picks the committed meshes while another block grows the layout", () => {
    const first = smallRun();
    const next = smallRun();
    next.atoms[0].segments[0].payload.material = "unused";
    const layout = createSlotLayout(first, 0, { ranged: true });
    const build = (run: typeof first) => {
      const store = new ExactStore(run, new DrawingStore());
      const tables = store.adopt({ from: 0, to: run.frameCount, publisher: 0, delta: columnsOfRun(run) });
      buildLayoutNow(layout, store, tables);
    };
    build(first);
    const meshes = installSlots(layout, new Group(), plainLook());
    const input = inputOf(SMALL_FRAMES, 0);
    drawSlots(meshes, layout, input);
    build(next);
    expect(layout.instanceGroups.length).toBeGreaterThan(meshes.instances.length);
    expect(pickProxies(meshes, layout, input).instances).toHaveLength(meshes.instances.length);
    drawSlots(meshes, layout, input);
    expect(pickProxies(meshes, layout, input).instances).toHaveLength(layout.instanceGroups.length);
  });

  it("maps a solid face hit to its cluster and the face range of its group", () => {
    const layout = layoutOfRun(quadRun(), 0);
    const meshes = installSlots(layout, new Group(), plainLook());
    const input = inputOf(QUAD_FRAMES, 0);
    const proxies = drawn(meshes, layout, input);
    const hit = hitsAt(proxies, 3.5, 2.5, "solids")[0];
    if (hit === undefined) throw new Error("the ray misses the cluster");
    const owned = ownerOf({ meshes, layout, input }, hit);
    expect(owned?.collection).toBe("clusters");
    expect(owned?.key).toBe(QUAD_CLUSTER);
    expect(owned?.piece).toMatchObject({ kind: "faces", mesh: meshes.solids[0], first: 0, count: 2 });
  });

  it("gives nothing for a piece the shown frame no longer draws", () => {
    // The arrow is drawn in m1 on frame 0 (tail anchor) and in m3 on frame 1 (tip anchor): its m1 head is hit on frame 0 only.
    const layout = layoutOfRun(smallRun(), 0);
    const meshes = installSlots(layout, new Group(), plainLook());
    const proxies = drawn(meshes, layout, inputOf(SMALL_FRAMES, 0));
    const head =
      proxies.instances[
        layout.instanceGroups.findIndex(
          (group) => group.collection === "arrows" && group.shape === "cone" && group.material === "m1",
        )
      ];
    const hit = hitsAt(proxies, 4, 4, "instances").find((candidate) => candidate.object === head);
    if (hit === undefined) throw new Error("the ray misses the arrow head");
    expect(ownerOf({ meshes, layout, input: inputOf(SMALL_FRAMES, 0) }, hit)?.collection).toBe("arrows");
    drawSlots(meshes, layout, inputOf(SMALL_FRAMES, 1));
    expect(ownerOf({ meshes, layout, input: inputOf(SMALL_FRAMES, 1) }, hit)).toBeNull();
  });
});

describe("the pieces a record draws", () => {
  it("lists one instance for an atom, and none for a record not drawn on the frame", () => {
    const layout = layoutOfRun(smallRun(), 0);
    const meshes = installSlots(layout, new Group(), plainLook());
    drawSlots(meshes, layout, inputOf(SMALL_FRAMES, 0));
    const atom = { collection: "atoms" as const, key: ATOM_POINTS[0] };
    const pieces = piecesOf({ meshes, layout, input: inputOf(SMALL_FRAMES, 0) }, atom);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].kind).toBe("instance");
    const second = { collection: "bonds" as const, key: `${ATOM_POINTS[1]}|${ATOM_POINTS[2]}|1` };
    expect(piecesOf({ meshes, layout, input: inputOf(SMALL_FRAMES, 0) }, second)).toEqual([]);
  });

  it("lists a two-material bond's dashes in each of its two meshes", () => {
    const layout = layoutOfRun(smallRun(), 0);
    const meshes = installSlots(layout, new Group(), plainLook());
    drawSlots(meshes, layout, inputOf(SMALL_FRAMES, 1));
    const bond = { collection: "bonds" as const, key: `${ATOM_POINTS[1]}|${ATOM_POINTS[2]}|1` };
    const pieces = piecesOf({ meshes, layout, input: inputOf(SMALL_FRAMES, 1) }, bond);
    expect(new Set(pieces.map((piece) => piece.mesh)).size).toBe(2);
    for (const piece of pieces) {
      expect(piece.kind).toBe("instance");
      if (piece.kind === "instance") expect(piece.instance).toBeGreaterThanOrEqual(0);
    }
  });

  it("lists a cluster's triangles as face ranges of its solid group", () => {
    const layout = layoutOfRun(quadRun(), 0);
    const meshes = installSlots(layout, new Group(), plainLook());
    drawSlots(meshes, layout, inputOf(QUAD_FRAMES, 0));
    const pieces = piecesOf(
      { meshes, layout, input: inputOf(QUAD_FRAMES, 0) },
      { collection: "clusters", key: QUAD_CLUSTER },
    );
    expect(pieces).toHaveLength(1);
    expect(pieces[0]).toMatchObject({ kind: "faces", mesh: meshes.solids[0], first: 0, count: 2 });
    // The triangles' vertices are the sampler's: the first corner of the first triangle is atom 0, at (2, 2, 5).
    if (pieces[0].kind === "faces") expect(Array.from(pieces[0].vertices.subarray(0, 3))).toEqual([2, 2, 5]);
  });
});
