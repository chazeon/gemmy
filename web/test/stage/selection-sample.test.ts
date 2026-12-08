import { describe, expect, it } from "vitest";
import { readoutOf } from "@/app/stage/readout";
import { selectedCopy, selectedScene } from "@/app/stage/selection-sample";
import { sampleRun } from "@/build/engine/sample";
import { findSelection, selectionOf } from "@/build/selection/live";
import { packFrames } from "@/build/trajectory/drawing-frames";
import { publicationOf } from "@/view/draw-data/run-publication";
import { layoutOfRun } from "@/view/draw-data/slot-layout";
import { compileRun } from "../support/oracle/compile-run";
import { driftSource } from "../support/run-drift";
import { RunStore } from "../support/run-store";

describe("sampling the card from the selected record", () => {
  it("matches the document's readouts for atoms, bonds and polyhedra throughout the run", () => {
    const source = driftSource([0, 1, 2, 3, 4, 5, 6, 7]);
    const run = compileRun(source, { history: true, hysteresis: 0.2, debounce: 2 });
    const store = new RunStore(run);
    store.replace(run);
    store.frames.add(packFrames(source.frames));
    const ruleIds = { bonds: ["hydrogen"], polyhedra: ["octahedron"], clusters: [] };
    const publication = publicationOf(
      { read: 1, configRevision: 1, styleRevision: 1, frames: run.frameCount },
      { store, layout: layoutOfRun(run, 1), topologyRevision: 1, ruleIds, loaded: null },
    );
    for (let k = 0; k < run.frameCount; k++) {
      const sample = { k, alphaEff: 0, topologyRevision: 1, styleRevision: 1 };
      const doc = sampleRun(run, store.frames, sample);
      const frame = { publication, sample, meshes: null! };
      for (const collection of ["atoms", "bonds", "polyhedra"] as const) {
        for (const { key: instance } of doc[collection]) {
          const at = { collection, instance };
          const selected = selectionOf(doc, ruleIds, at);
          expect(selectedCopy(frame, selected)?.instance).toBe(instance);
          const limited = selectedScene(frame, at);
          expect(readoutOf(limited, at)).toEqual(readoutOf(doc, at));
          if (collection === "bonds") expect(limited.points).toHaveLength(2);
        }
      }
    }
  });
});

it("uses the first drawn copy in document order when the selected copy is absent", () => {
  const source = driftSource([0]);
  const run = compileRun(source, { history: true, hysteresis: 0.2, debounce: 2 });
  const original = run.atoms[0];
  const point = run.points.find(({ key }) => key === original.segments[0].payload.point)!;
  const entity = original.key.split("@")[0];
  const keys = [`${entity}@3,0,0`, `${entity}@2,0,0`];
  run.points.push(
    ...keys.map((key, i) => ({
      ...point,
      key,
      image: { ...point.image!, n: [3 - i, 0, 0] as [number, number, number] },
    })),
  );
  run.atoms = keys.map((key) => ({
    key,
    segments: original.segments.map((segment) => ({ ...segment, payload: { ...segment.payload, point: key } })),
  }));
  const store = new RunStore(run);
  store.replace(run);
  const ruleIds = { bonds: ["hydrogen"], polyhedra: ["octahedron"], clusters: [] };
  const sample = { k: 0, alphaEff: 0, topologyRevision: 1, styleRevision: 1 };
  const publication = publicationOf(
    { read: 1, configRevision: 1, styleRevision: 1, frames: 1 },
    { store, layout: layoutOfRun(run, 1), topologyRevision: 1, ruleIds, loaded: null },
  );
  const selected = { collection: "atoms" as const, entity, instance: original.key };
  const doc = sampleRun(run, source.frames, sample);
  expect(findSelection(doc, ruleIds, selected)?.instance).toBe(keys[0]);
  expect(selectedCopy({ publication, sample, meshes: null! }, selected)).toEqual(findSelection(doc, ruleIds, selected));
});
