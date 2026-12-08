// The committed sample (phase-4 contract R38.7): its document is the sampler's at the sample, and its pieces give each dashed or
// dotted bond the count of reserved pieces the drawn frame shows.
import { describe, expect, it } from "vitest";
import { type RunScene } from "@/build/engine/run-types";
import { sampleRun } from "@/build/engine/sample";
import { type CommittedSample } from "@/build/engine/types";
import { packFrames } from "@/build/trajectory/drawing-frames";
import { commitSample } from "@/view/draw-data/committed-sample";
import { publicationOf } from "@/view/draw-data/run-publication";
import { layoutOfRun } from "@/view/draw-data/slot-layout";
import { drawFrame, reservedCountOn } from "@/view/draw-data/slot-update";
import { frameOf } from "../support/run-frames";
import { RunStore } from "../support/run-store";
import { ATOM_POINTS, smallRun } from "./slot-fixture";

const FRAMES = [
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

// The small run's dashed bond (two materials, on frame 1), or the same bond dotted.
function runWithBondStyle(lineStyle: "dashed" | "dotted"): RunScene {
  const base = smallRun();
  const bond = base.bonds[1];
  const payload = { ...bond.segments[0].payload, line_style: lineStyle };
  return { ...base, bonds: [base.bonds[0], { ...bond, segments: [{ run: { start: 1, end: 2 }, payload }] }] };
}

const BOND = `${ATOM_POINTS[1]}|${ATOM_POINTS[2]}|1`;

// The publication of a run over the frames, its layout and its store (the store holds the frames a sample reads).
function publicationFor(run: RunScene) {
  const store = new RunStore(run);
  store.replace(run);
  store.frames.add(packFrames(FRAMES));
  const tags = { read: 1, configRevision: 0, styleRevision: 0, frames: FRAMES.length };
  const ruleIds = { bonds: [], polyhedra: [], clusters: [] };
  return publicationOf(tags, { topologyRevision: 0, store, layout: layoutOfRun(run, 0), ruleIds, loaded: null });
}

const SAMPLES: CommittedSample[] = [
  { topologyRevision: 0, styleRevision: 0, k: 0, alphaEff: 0.5 },
  { topologyRevision: 0, styleRevision: 0, k: 1, alphaEff: 0 },
];

describe("the committed sample of a run publication", () => {
  it("gives the sampler's document at the sample", () => {
    const run = smallRun();
    const publication = publicationFor(run);
    for (const sample of SAMPLES) {
      expect(commitSample(publication, sample).document).toEqual(sampleRun(run, publication.store.frames, sample));
    }
  });

  for (const lineStyle of ["dashed", "dotted"] as const) {
    it(`gives a ${lineStyle} bond the count of pieces the drawn frame shows, and none where the bond is not drawn`, () => {
      const publication = publicationFor(runWithBondStyle(lineStyle));
      const { layout } = publication;
      expect(commitSample(publication, SAMPLES[0]).pieces.has(BOND)).toBe(false);
      const { pieces } = commitSample(publication, SAMPLES[1]);
      const count = pieces.get(BOND);
      if (count === undefined) throw new Error("the bond is drawn on frame 1");
      expect(count).toBeGreaterThan(0);
      drawFrame(layout, FRAMES, SAMPLES[1]);
      // A dash is drawn once in each of the bond's two halves; a dot once, in one half (R35.2).
      const halves = lineStyle === "dashed" ? 2 : 1;
      const shown = layout.slots.filter(
        (slot, index) =>
          slot.kind === "instance" && slot.owner === BOND && slot.gate !== undefined && layout.shown[index],
      );
      expect(shown.length).toBe(count * halves);
    });
  }

  it("gives no pieces on frame 0, where only the solid bond is drawn", () => {
    const publication = publicationFor(smallRun());
    expect([...commitSample(publication, SAMPLES[0]).pieces.keys()]).toEqual([]);
  });
});

it("uses a streamed bond's first length after that frame has left the window", () => {
  const run = runWithBondStyle("dashed");
  const anchored = run.bonds[1].segments[0];
  anchored.run = { start: 0, end: 2, firstLength: 2 };
  const { layout } = publicationFor(run);
  const slot = layout.slots.find(
    (candidate) => candidate.kind === "instance" && candidate.owner === BOND && candidate.gate !== undefined,
  );
  if (slot?.kind !== "instance") throw new Error("the dashed bond has no slot");
  const sample = SAMPLES[1];
  const frames = {
    at(index: number) {
      expect(index).toBe(sample.k);
      return FRAMES[index];
    },
  };
  expect(reservedCountOn({ layout, frames, sample }, slot)).toBe(slot.gate!.countOf(2));
});
