// The committed sample of a run publication (phase-4 contract R38.7, R41.1): the one document the sample shows, and the reserved
// pieces the drawn frame shows for each dashed or dotted bond. SVG, the scene JSON, the card and picking read only this. The document
// is the sampler's (engine/sample.ts) at the sample, which the drawn frame matches (R37.4), or a static scene's loaded document; each
// bond's count is the layout's own count (reservedCountOn), the one the drawing uses.
import { sampleRun } from "@/build/engine/sample";
import { type CommittedSample } from "@/build/engine/types";
import { type Scene } from "@/core/model/scene";
import { type RunPublication } from "./run-publication";
import { type SitePayload, withoutBringers } from "./site-bringers";
import { maskedRecords, recordHidden } from "./slot-mask";
import { reservedCountOn } from "./slot-update";

export interface CommittedDocument {
  document: Scene;
  // Each dashed or dotted bond drawn on the sample's frame, by its key, with the count of its reserved pieces on that frame.
  pieces: Map<string, number>;
}

// The document and the pieces of a publication at a committed sample.
export function commitSample(publication: RunPublication, sample: CommittedSample): CommittedDocument {
  const { layout, store } = publication;
  const source = { layout, frames: store.frames, sample };
  const records = sample.recordsK ?? sample.k;
  const pieces = new Map<string, number>();
  for (const slot of layout.slots) {
    if (slot.kind !== "instance" || slot.gate === undefined) continue;
    if (recordHidden(layout, { collection: slot.collection, key: slot.owner }, records)) continue;
    const count = reservedCountOn(source, slot);
    if (count !== null) pieces.set(slot.owner, count);
  }
  // Keep the static document's own coordinates. A trajectory samples its engine run.
  const document =
    publication.loaded === null
      ? sampleRun(store.sampled(records), store.frames, {
          ...sample,
          hidden: (collection, key) => recordHidden(layout, { collection, key }, records),
        })
      : maskedRecords(layout, publication.loaded, records);
  if (layout.ranged) {
    document.atoms = document.atoms.map((atom) => withoutBringers(atom as typeof atom & SitePayload));
  }
  return { document, pieces };
}
