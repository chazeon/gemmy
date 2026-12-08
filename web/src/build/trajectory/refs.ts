// A trajectory frame's ref, of either kind: a text format's frame is its byte range (read/scan/types.ts FrameRef), a binary
// format's a step (read/binary/steps.ts StepRef).
import { type StepRef } from "@/read/binary/steps";
import { type FrameRef } from "@/read/scan/types";

export type Ref = FrameRef | StepRef;

// The weight of a ref in bytes, which the batch cutter fills a batch by.
export function refWeight(ref: Ref): number {
  return "start" in ref ? ref.end - ref.start : ref.bytes;
}
