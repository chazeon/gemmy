import { type RunDelta } from "./run-delta";

// Publication reserves enough pieces for the exact anchors that are final at this watermark.
// W selects the anchor's block. The debounce decides when it can be published.
export function includePublishedReach(reaches: number[], bonds: RunDelta["bonds"]): void {
  for (const { record, writes } of bonds) {
    const rule = record.rule;
    if (Array.isArray(writes)) {
      for (const { firstLength } of writes)
        if (firstLength !== undefined && firstLength > reaches[rule]) reaches[rule] = firstLength;
    } else if (writes.lengths !== null) {
      for (let i = writes.offset; i < writes.offset + writes.length; i++) {
        if (writes.lengths[i] > reaches[rule]) reaches[rule] = writes.lengths[i];
      }
    }
  }
}
