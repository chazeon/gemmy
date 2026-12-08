// A loaded scene's publication (phase-4 contract R41.1): its committed sample is the loaded document itself, it serializes back to the
// text it was loaded from, and the positions the layout draws are the saved ones within Float32 precision.
import { describe, expect, it } from "vitest";
import { type RunOptions } from "@/build/engine/run";
import { sampleRun } from "@/build/engine/sample";
import { commitSample } from "@/view/draw-data/committed-sample";
import { NO_RULE_IDS, publicationOfScene } from "@/view/draw-data/run-publication";
import { drawFrame } from "@/view/draw-data/slot-update";
import { checkScene } from "@/view/scene/read";
import { compileRun } from "../support/oracle/compile-run";
import { driftSource } from "../support/run-drift";

const RUN: RunOptions = { hysteresis: 0.2, debounce: 0, history: true };
// A static publication is one frame, so its sample is frame 0.
const STATIC_SAMPLE = { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0 };
// The saved positions agree with the Float32 frame to this many digits (about 5e-5 A, the frame's precision on a cell of tens of A).
const POSITION_DIGITS = 4;

describe("a loaded scene's publication", () => {
  const source = driftSource([0, 1, 2, 3, 4, 5]);
  const saved = sampleRun(compileRun(source, RUN), source.frames, { ...STATIC_SAMPLE, k: 2 });
  const text = JSON.stringify(saved);
  const loaded = checkScene(JSON.parse(text));
  const publication = publicationOfScene(loaded, NO_RULE_IDS);

  it("commits the loaded document itself", () => {
    expect(commitSample(publication, STATIC_SAMPLE).document).toBe(loaded);
  });

  it("has no rule ids: it has no session behind its rules, so a pick finds no panel row (R43.1)", () => {
    expect(publication.ruleIds).toEqual({ bonds: [], polyhedra: [], clusters: [] });
  });

  it("keeps the session ids of the tab that compiled it", () => {
    const ids = { bonds: ["b1"], polyhedra: ["p1"], clusters: [] };
    expect(publicationOfScene(loaded, ids).ruleIds).toBe(ids);
  });

  it("serializes back to the text it was loaded from", () => {
    expect(JSON.stringify(commitSample(publication, STATIC_SAMPLE).document)).toBe(text);
  });

  it("draws every saved point at its saved position, within Float32 precision", () => {
    drawFrame(publication.layout, publication.store.frames, STATIC_SAMPLE);
    const positions = publication.layout.positions.view();
    expect(loaded.points.length).toBeGreaterThan(0);
    for (const point of loaded.points) {
      const index = publication.layout.pointIndex.get(point.key) as number;
      point.position.forEach((value, axis) => {
        expect(positions[3 * index + axis]).toBeCloseTo(value, POSITION_DIGITS);
      });
    }
  });
});
