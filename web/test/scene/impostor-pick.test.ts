import { Group, OrthographicCamera, PerspectiveCamera, Ray, Raycaster, Vector2, Vector3 } from "three";
import { expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { layoutOfRun } from "@/view/draw-data/slot-layout";
import { installSlots } from "@/view/scene/slot-meshes";
import { cylinderHit, ownerOf, pickProxies } from "@/view/scene/slot-pick";
import { ATOM_POINTS, smallRun } from "../draw-data/slot-fixture";
import { driftSource } from "../support/run-drift";
import { runSourceOf } from "../support/run-frames";
import { plainLook } from "../support/slot-look";

it("picks the curved atom surface and misses the corners of its carrier quad", () => {
  const layout = layoutOfRun(smallRun(), 0);
  const meshes = installSlots(layout, new Group(), plainLook());
  const input = {
    frames: driftSource([0]).frames,
    sample: { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0 },
  };
  const proxies = pickProxies(meshes, layout, input);
  const group = layout.instanceGroups[0];
  const matrix = group.matrices.view();
  const radius = matrix[0];
  const ray = new Raycaster(new Vector3(matrix[12], matrix[13], matrix[14] + 2 * radius), new Vector3(0, 0, -1));
  expect(meshes.instances[0].geometry.index!.count).toBe(6);
  const hit = ray.intersectObject(proxies.instances[0])[0];
  expect(hit.distance).toBeCloseTo(radius, 6);
  expect(ownerOf({ meshes, layout, input }, hit)?.collection).toBe("atoms");
  ray.ray.origin.x += 0.8 * radius;
  ray.ray.origin.y += 0.8 * radius;
  expect(ray.intersectObject(proxies.instances[0])).toHaveLength(0);
});

it.each(["perspective", "orthographic"])("picks only the visible sphere between the %s clip planes", (kind) => {
  const camera =
    kind === "perspective" ? new PerspectiveCamera(45, 1, 2, 6) : new OrthographicCamera(-1, 1, 1, -1, 2, 6);
  camera.position.set(5, 5, 9);
  camera.updateMatrixWorld();
  const layout = layoutOfRun(smallRun(), 0);
  const meshes = installSlots(layout, new Group(), plainLook());
  const { frames } = runSourceOf(
    parseSceneConfig({}),
    ["C", "C", "C"],
    [
      [
        [0.5, 0.5, 0.7],
        [0.5, 0.5, 0.4],
        [0.5, 0.5, 0.1],
      ],
    ],
  );
  const input = { frames, sample: { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0 } };
  const proxies = pickProxies(meshes, layout, input);
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2(), camera);
  const hits = ray.intersectObject(proxies.instances[0]);
  expect(hits.map((hit) => ownerOf({ meshes, layout, input }, hit)?.key)).toEqual([ATOM_POINTS[1]]);
});

it("picks cylinder sides and end caps, and misses beyond the finite ends", () => {
  const hit = (origin: [number, number, number], direction: [number, number, number]) =>
    cylinderHit(new Ray(new Vector3(...origin), new Vector3(...direction)));
  expect(hit([0, 0, 3], [0, 0, -1])).toBeCloseTo(2);
  expect(hit([0, 3, 0], [0, -1, 0])).toBeCloseTo(2.5);
  expect(hit([0, 1, 3], [0, 0, -1])).toBeNull();
  expect(hit([2, 3, 0], [0, -1, 0])).toBeNull();
  expect(hit([0, 0, 0], [0, 0, 1])).toBeNull();
});
