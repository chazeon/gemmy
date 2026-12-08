// The reach of a bond rule (phase-4 contract R35.2, R37.8): the larger of its hold distance and the longest length the settled
// runs draw its bonds at. A gap the debounce fills draws the bond on frames beyond the hold distance, and a dashed bond there
// must have the dashes its slot reserved.
import { describe, expect, it } from "vitest";
import { parseSceneConfig } from "@/build/config/config";
import { type RunOptions } from "@/build/engine/run";
import { sampleRun } from "@/build/engine/sample";
import { layoutOfRun } from "@/view/draw-data/slot-layout";
import { openIntervalStream } from "../support/interval-diagnostics";
import { compileRun } from "../support/oracle/compile-run";
import { runSourceOf } from "../support/run-frames";

const CONFIG = parseSceneConfig({
  cells: { whole_molecules: false },
  motion: { keep_centered: false },
  bonds: [{ a: "H", b: "H", match: "elements", min: 0, max: 1.0, style: "dashed", radius: 0.02 }],
});

// An H pair 0.9 A apart on frames 1, 4 and 5, and 1.5 A apart (past the hold distance 1.2 A) on frames 2 and 3.
function pairAt(angstrom: number): [number, number, number][] {
  return [
    [0.2, 0.2, 0.2],
    [0.2 + angstrom / 10, 0.2, 0.2],
  ];
}
const SPACING = [0.9, 1.5, 1.5, 0.9, 0.9];
const OPTIONS: RunOptions = { hysteresis: 0.2, debounce: 3, history: true };

describe("a bond rule's reach", () => {
  const source = runSourceOf(CONFIG, ["H", "H"], SPACING.map(pairAt));
  const run = compileRun(source, OPTIONS);

  it("grows to the length a filled gap draws the bond at, beyond the hold distance", () => {
    const [reach] = run.bondReach;
    expect(reach).toBeGreaterThan(1.2);
    expect(reach).toBeCloseTo(1.5, 6);
    // The bond is drawn on the gap's frames, at that length.
    const drawn = SPACING.map((_, k) => {
      const doc = sampleRun(run, source.frames, { topologyRevision: 0, styleRevision: 0, k, alphaEff: 0 });
      return doc.bonds.length;
    });
    expect(drawn).toEqual([1, 1, 1, 1, 1]);
  });

  it("is the hold distance when no gap is filled, and without history", () => {
    const tight = compileRun(source, { ...OPTIONS, debounce: 0 });
    expect(tight.bondReach[0]).toBeCloseTo(1.2, 6);
    expect(compileRun(source, { hysteresis: 0, debounce: 0, history: false }).bondReach[0]).toBeCloseTo(1.0, 6);
  });

  it("reserves the dashes of the longest drawn bond: more than the hold distance would give", () => {
    const dashesOf = (reach: number) => {
      const layout = layoutOfRun({ ...run, bondReach: [reach] }, 0);
      return layout.slots.filter((slot) => layout.bonds.has(slot.owner)).length;
    };
    expect(dashesOf(run.bondReach[0])).toBeGreaterThan(dashesOf(1.2));
  });
});

it("publishes the reserve for a block anchor in a debounce-filled gap", () => {
  const config = { ...CONFIG, motion: { ...CONFIG.motion, window: 2 } };
  const source = runSourceOf(config, ["H", "H"], SPACING.map(pairAt));
  const { stream, header } = openIntervalStream(source, source.frames[0], OPTIONS);
  expect(header.bondReach[0]).toBeCloseTo(1.2, 6);
  stream.push(source.frames.slice(1));
  stream.finish();
  expect(header.bondReach[0]).toBeCloseTo(1.5, 6);
});
