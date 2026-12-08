// The page's view export, the TypeScript side (web/src/view/export/settings.ts, view/camera/framing.ts): the resolution keeps the aspect
// ratio, the hidden box and the rounding of the exported numbers, the projection switch keeps the framing at the target, and an
// orthographic view writes no lens. The checks against the Python settings and the Blender frame stay in
// tests/camera/test_view_export.py.
import { describe, expect, it } from "vitest";
import { orthoToPerspZoom, perspToOrthoZoom } from "@/view/camera/framing";
import { exportView, renderCommand, settingsJson, settingsToml } from "@/view/export/settings";
import { sceneBounds } from "@/view/scene/bounds";

// The scene's bounds read its points and its arrows only (view/scene/bounds.ts).
const SCENE = {
  points: [
    { key: "0@0,0,0", position: [0.0, 0.0, 0.0] },
    { key: "1@0,0,0", position: [4.0, 1.5, -2.0] },
  ],
  arrows: [],
};

type Quaternion = [number, number, number, number]; // x, y, z, w, three.js order

function qmul(a: Quaternion, b: Quaternion): Quaternion {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function axisAngle(axis: [number, number, number], degrees: number): Quaternion {
  const n = Math.hypot(...axis);
  const s = Math.sin((degrees * Math.PI) / 180 / 2) / n;
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos((degrees * Math.PI) / 180 / 2)];
}

// A page camera orientation made of successive turns (about world axes), like trackball dragging.
function cameraRotation(...turns: [[number, number, number], number][]): Quaternion {
  let q: Quaternion = [0.0, 0.0, 0.0, 1.0];
  for (const [axis, degrees] of turns) q = qmul(axisAngle(axis, degrees), q);
  return q;
}

const ROTATIONS: Record<string, Quaternion> = {
  default: cameraRotation([[1, 0, 0], 62], [[0, 0, 1], 125]), // a z-up view like "Rotated view"
  spun: cameraRotation([[0, 1, 0], 33], [[1, 0, 0], -71], [[0, 0, 1], 200], [[1, 1, 0], 17]),
  looking_down_z: cameraRotation([[0, 0, 1], 40]),
  upside_down: cameraRotation([[1, 0, 0], 100], [[0, 1, 0], 170]),
};

// A page view of the export fixture: the rotation's name, the zoom and the target, with the scene's own bounds.
function viewCase(name: string, width = 1000, height = 600, zoom = 1.7, target = [0.3, -0.2, 0.5], extra = {}) {
  const { center, extent } = sceneBounds(SCENE as never);
  return {
    name,
    quaternion: ROTATIONS[name],
    zoom,
    target,
    center,
    extent,
    box: true,
    displayBox: false,
    width,
    height,
    sceneFile: "my scene.json",
    ...extra,
  };
}

describe("view export, the TypeScript side", () => {
  it("resolution keeps the aspect ratio with 1600 on the larger side", () => {
    const wide = exportView(viewCase("default", 1000, 600) as never);
    const tall = exportView(viewCase("default", 500, 800) as never);
    expect(wide.resolution).toEqual([1600, 960]);
    expect(tall.resolution).toEqual([1000, 1600]);
  });

  it("a hidden box is exported as hidden, with the numbers rounded", () => {
    const view = exportView(viewCase("default", 1000, 600, 1.23456789, [1 / 3, 0, -0.0], { box: false }) as never);
    expect(view.cellBox).toBe(false);
    expect(view.zoom).toBe(1.235);
    for (const x of [...view.direction, ...view.up, ...view.target]) {
      expect(String(x).split(".").pop()?.length ?? 0).toBeLessThanOrEqual(4);
    }
    expect(settingsToml(view)).toContain("show = false");
  });

  it("switching projection keeps the framing at the target", () => {
    // Perspective to orthographic and back: the zoom round-trips at the scene's extent and the lens of the view.
    const view = exportView(
      viewCase("default", 1000, 600, 1.9, [0.3, -0.2, 0.5], { projection: "persp", lens: 50.0 }) as never,
    );
    const extent = viewCase("default").extent;
    const roundTrip = perspToOrthoZoom(extent, 50.0, orthoToPerspZoom(extent, 50.0, view.zoom));
    expect(roundTrip).toBeCloseTo(1.9, 9);
  });

  it("an orthographic view writes no lens", () => {
    const view = exportView(
      viewCase("default", 1000, 600, 1.7, [0.3, -0.2, 0.5], { projection: "ortho", lens: 50.0 }) as never,
    );
    const toml = settingsToml(view);
    const json = settingsJson(view);
    expect(toml).not.toContain("lens");
    expect(json).not.toContain("lens");
    expect(renderCommand(view, "my scene.json")).not.toContain("--camera.lens");
  });
});
