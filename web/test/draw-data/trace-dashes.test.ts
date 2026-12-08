// The dashes of a dashed bond, as the canvas decides them and as the SVG export traces them, checked in-process: the canvas's
// reserved pieces are the committed sample's (view/draw-data/committed-sample.ts), and the SVG's layout draws exactly those
// (view/trace/sample-layout.ts, R43.2), on a bond at rest and on one stretched to twice its length. The scene is the benzene
// fixture's golden with one dashed bond.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type Bond, type Scene } from "@/core/model/scene";
import { commitSample } from "@/view/draw-data/committed-sample";
import { NO_RULE_IDS, publicationOfScene } from "@/view/draw-data/run-publication";
import { layoutOfSample } from "@/view/trace/sample-layout";

const FIXTURES = fileURLToPath(new URL("../../../tests/fixtures/", import.meta.url));
const FIRST = { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0 };

// The benzene fixture with its first bond dashed (the rest of the scene is the fixture's own).
function benzeneDashed(): { scene: Scene; dashed: Bond } {
  const scene = JSON.parse(readFileSync(`${FIXTURES}benzene/scene.golden.json`, "utf-8")) as Scene;
  const dashed = scene.bonds[0];
  dashed.line_style = "dashed";
  return { scene, dashed };
}

// The scene with the bond's far end moved to twice its distance from the near end (a stretched frame).
function stretched(scene: Scene, dashed: Bond): Scene {
  const [near, far] = dashed.points.map((key) => scene.points.find((point) => point.key === key)!);
  const moved = far.position.map((x, axis) => near.position[axis] + 2 * (x - near.position[axis]));
  const points = scene.points.map((point) => (point === far ? { ...point, position: moved } : point));
  return { ...scene, points } as Scene;
}

// The dashes of the bond the canvas draws (its committed pieces) and the SVG layout's.
function dashesOf(scene: Scene, dashed: Bond): { canvas: number; svg: number } {
  const sampled = commitSample(publicationOfScene(scene, NO_RULE_IDS), FIRST);
  const layout = layoutOfSample(sampled);
  const svg = layout.slots.filter(
    (slot, index) => slot.kind === "instance" && slot.owner === dashed.key && layout.shown[index],
  ).length;
  return { canvas: sampled.pieces.get(dashed.key) ?? 0, svg };
}

describe("the dashes of a dashed bond", () => {
  it("the SVG layout draws the canvas's committed pieces on a bond at rest", () => {
    const { scene, dashed } = benzeneDashed();
    const { canvas, svg } = dashesOf(scene, dashed);
    expect(canvas).toBeGreaterThan(0);
    expect(svg).toBe(canvas);
  });

  it("a stretched bond's SVG layout draws its committed pieces too", () => {
    const { scene, dashed } = benzeneDashed();
    const long = dashesOf(stretched(scene, dashed), dashed);
    expect(long.canvas).toBeGreaterThan(0);
    expect(long.svg).toBe(long.canvas);
  });
});
