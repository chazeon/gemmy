import { type PageRunParts } from "@/app/tab/trajectory-run";
import { resolvedPeriodic } from "@/build/config/config";
import { compileStructureFrame } from "@/build/engine/assemble-frame";
import { type FrameWindowPort } from "@/build/engine/frame-window";
import { neighborSource } from "@/read/structure/neighbors";

export const unusedWindowPort: FrameWindowPort = { request: () => {}, changed: () => {} };

// Compile the opening scene as the page does. Harnesses wire the callbacks they observe.
export function pageRunParts(structure: PageRunParts["structure"], first: PageRunParts["first"]) {
  const source = neighborSource(structure, resolvedPeriodic(first.config.cell, structure.pbc));
  const compileOpening = (config: PageRunParts["first"]["config"]) =>
    compileStructureFrame(structure, source, config, first);
  return {
    structure,
    first,
    firstScene: compileOpening(first.config),
    compileOpening,
    windowPort: unusedWindowPort,
    onEvent: () => {},
    shownFrame: () => 0,
    targetFrame: () => 0,
    prioritize: () => {},
    replay: () => {},
  } satisfies Omit<PageRunParts, "read" | "revision" | "show">;
}
