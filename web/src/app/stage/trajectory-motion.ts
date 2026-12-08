// The motion of the trajectory on show (phase-4 contract R36, R37, R38.3). The page installs each publication of the run on the
// stage (run-install.ts); the presenter (app/stage/presenter.ts) asks for the sample at the play head's time (sampleAt) and draws it
// (drawSample), which publishes the committed sample (committed.ts): `{topologyRevision, styleRevision, k, alphaEff}`, bound to the publication it
// was drawn from, so to its run, its frames and its rule ids. The card, picking and the exports read only that binding
// (committed.ts).

import { SteppingIntervals } from "@/build/engine/transform";
import { type CommittedSample } from "@/build/engine/types";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { type Playhead } from "@/view/playback/head";
import { drawSlots, type SlotMeshes } from "@/view/scene/slot-meshes";
import { loaded } from "@/view/state";
import { publishDrawn } from "./committed";

// Which of a store's frame intervals step: a run's frames only grow, so the answer is kept per store.
const stepping = new WeakMap<RunPublication["store"]["frames"], SteppingIntervals>();

function steppingOf(frames: RunPublication["store"]["frames"]): SteppingIntervals {
  let intervals = stepping.get(frames);
  if (intervals === undefined) {
    intervals = new SteppingIntervals((k) => frames.at(k).cell.lattice);
    stepping.set(frames, intervals);
  }
  return intervals;
}

// The sample the geometry is drawn at for a play head: its frame, and the share it is drawn at (zero on an interval that steps,
// R36), under the publication's revisions. A paused head is at share zero already (the draw time floors it).
export function sampleAt(publication: RunPublication, head: Playhead, playing = false): CommittedSample {
  const frames = publication.store.frames;
  frames.follow(head.k, playing);
  const exact = publication.exactSample?.(head.k);
  const ready = exact?.k ?? frames.nearest(head.k);
  const alpha = ready === head.k && frames.has(ready + 1) && (exact?.interpolate ?? true) ? head.alpha : 0;
  const { k, alphaEff } = steppingOf(frames).at(ready, alpha, frames.length);
  return {
    topologyRevision: publication.topologyRevision,
    styleRevision: publication.styleRevision,
    k,
    alphaEff,
    recordsK: exact?.recordsK,
  };
}

// Draws the publication's geometry at a sample and commits it: the meshes' buffers, then the binding the readers see, in one step.
export function drawSample(publication: RunPublication, sample: CommittedSample): void {
  publication.prepareDraw?.();
  drawSlots(loaded.peek().drawn as SlotMeshes, publication.layout, { frames: publication.store.frames, sample });
  publishDrawn({ publication, meshes: loaded.peek().drawn, sample });
}
