// What the canvas shows now, as the stage knows it (phase-4 contract §6.4, R38.7, R41): the installed publication, the meshes that
// draw it, and the committed sample the last frame was drawn at. Picking, the card, the address and the exports read only this.
// The stage's motion publishes it after it draws a frame (`publishDrawn`); the document of the sample is made when something asks
// for it (`committedDocument`), so a playing frame that nothing reads costs no sampling.
import { signal } from "@preact/signals-core";
import { type CommittedSample } from "@/build/engine/types";
import { type CommittedDocument, commitSample } from "@/view/draw-data/committed-sample";
import { type RunPublication } from "@/view/draw-data/run-publication";
import { type DrawnMeshes } from "@/view/state";

// A drawn frame: the publication it came from, the meshes it was written into and the sample it shows.
export interface Drawn {
  readonly publication: RunPublication;
  readonly meshes: DrawnMeshes;
  readonly sample: CommittedSample;
}

// The frame on the canvas: null before the first scene is drawn. A signal, so the dock and the card follow a new scene.
export const drawn = signal<Drawn | null>(null);

// The document of the drawn frame, kept until the next frame is published.
let sampled: { of: Drawn; document: CommittedDocument } | null = null;

// A frame was drawn: it is what the canvas shows from now on. The sample is copied, so the caller may reuse its object.
export function publishDrawn(frame: Drawn): void {
  drawn.value = { ...frame, sample: { ...frame.sample } };
}

// The document and reserved pieces of the frame on the canvas, sampled now: null before any frame is drawn. The same frame gives
// the same object, so the card, the address and an export that read it in one turn see one document.
export function committedDocument(): CommittedDocument | null {
  const now = drawn.peek();
  if (now === null) return null;
  if (sampled?.of !== now) sampled = { of: now, document: commitSample(now.publication, now.sample) };
  return sampled.document;
}
