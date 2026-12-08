// The run publication (phase-4 contract R37.1): the tags of a message and the page's parts, as one unit.
import { describe, expect, it } from "vitest";
import { packFrames } from "@/build/trajectory/drawing-frames";
import { publicationOf } from "@/view/draw-data/run-publication";
import { createSlotLayout } from "@/view/draw-data/slot-layout";
import { growFixtureLayout } from "../support/exact-inspect";
import { openRunStream } from "../support/oracle/run-stream";
import { driftSource } from "../support/run-drift";
import { RunStore } from "../support/run-store";

describe("a run publication", () => {
  it("holds the message's read, revisions and frame count with the store, the layout and the rule ids", () => {
    const source = driftSource([0, 1]);
    const { header, delta } = openRunStream(source, source.frames[0]);
    const store = new RunStore(header);
    store.apply(delta, packFrames([source.frames[0]]));
    const layout = createSlotLayout(header, 3);
    growFixtureLayout(layout, store, delta);
    const ruleIds = { bonds: ["bond-1"], polyhedra: ["polyhedron-2"], clusters: [] };
    const tags = { read: 4, configRevision: 5, styleRevision: 3, frames: 1 };
    const publication = publicationOf(tags, { topologyRevision: 2, store, layout, ruleIds, loaded: null });
    expect(publication).toEqual({ ...tags, topologyRevision: 2, store, layout, ruleIds, loaded: null });
    expect(publication.layout.run).toEqual(store.view());
  });
});
