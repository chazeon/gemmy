// The modules the node tests run (tests/viewer_bundle.py bundles this file). No DOM here; three.js math (Color,
// Vector3) is fine, since three is a dev dependency and bundles for node.
import { type Attempt, beginAttempt, beginShow, invalidateAttempts } from "../src/ui/attempts";
import { groupFiles } from "../src/scene/drop";
export * from "../src/camera/framing";
export * from "../src/export/settings";
export * from "../src/scene/bounds";
export { makeView, vec3 } from "../src/export/view";
export * from "../src/geom/dashes";
export * from "../src/geom/vector";
export * from "../src/render/instancing";
export { alongMatrix, MATRIX_SIZE } from "../src/render/forms";
export { hardEdges } from "../src/render/hard-edges";
export { isGhost } from "../src/render/materials";
export { polyhedronGroups } from "../src/render/polyhedra";
export * from "../src/render/triad-layout";
export * from "../src/trace/buffers";
export * from "../src/trace/curves";
export * from "../src/trace/candidates";
export * from "../src/trace/ellipse";
export * from "../src/trace/measure";
export * from "../src/trace/field";
export * from "../src/trace/intersect";
export * from "../src/trace/stretch";
export { GEMMY, LOOK } from "../src/config";
export * from "../src/scene/source";
export * from "../src/scene/drop";
export * from "../src/scene/gist";
export * from "../src/scene/read";
export * from "../src/bytes/source";
export * from "../src/camera/viewhash";
export * from "../src/camera/view-state";
export * from "../src/ui/tab-model";
export { loadNote } from "../src/ui/load-note";
export { STAY, clearNote, countedNotes, fadingNote, line, note, setStanding, timed } from "../src/ui/message";
export * from "../src/ui/type-presets";
export * from "../src/ui/type-presets-file";
export * from "../src/ui/type-list";
export * from "../src/structure/types";
export * from "../src/structure/elements";
export * from "../src/scene/examples";
export * from "../src/scene/drawn";
export { compilerLoadMessage, compilerUrl, motionUrl, retryHref, scriptReplyProblem } from "../src/scene/compiler";
export { cellAt } from "../src/compile/motion";
export { loaded } from "../src/state";
export { describe, readout } from "../src/ui/readout";
// The viewer's pure load helpers (ui/attempts.ts, ui/load-budgets.ts, ui/structure-load.ts), run by tests/test_ts_load.py.
export * from "../src/ui/attempts";
export {
  baseAtomBudgetProblem,
  sidecarBudgetProblem,
  MAX_ATOMS_IN_PAGE,
} from "../src/ui/load-budgets";
export { namedMessage } from "../src/errors";
// The trajectory session's bake state (ui/trajectory-session.ts), run by tests/test_ts_playback.py.
export { bakePending, beginSession } from "../src/ui/trajectory-session";

// Test-only: a tab that loads and is closed. Each step is "load" (a new attempt) or "close" (the tab is closed); the
// result is whether each attempt is still current after the steps.
export function attemptStory(steps: string[]): boolean[] {
  const tab = { attempt: 0 };
  let open = true;
  const isOpen = () => open;
  const attempts: Attempt[] = [];
  for (const step of steps) {
    if (step === "load") attempts.push(beginAttempt(tab, isOpen));
    else if (step === "close") {
      open = false;
      invalidateAttempts(tab);
    }
  }
  return attempts.map((attempt) => attempt.current());
}

// Test-only: a page's show requests, one per step; each is current after the steps (only the latest is).
export function showStory(steps: string[]): boolean[] {
  const shows = { count: 0 };
  const requests = steps.map(() => beginShow(shows));
  return requests.map((request) => request.current());
}

// Test-only: the dropped names grouped as the page groups them (structures by name, the rest as sidecars).
export function groupNames(names: string[]) {
  const groups = groupFiles(names, (name) => name);
  return { structures: groups.structures.map((group) => group.file), others: groups.others };
}

// The format a head points to (the format card's preselection, tests/test_view_format.py).
export { formatGuessOf } from "../src/ui/trajectory-head";

// The View folders' header summaries (react/style-panel/view-nodes.ts), read by tests/test_view_style_panel.py.
export { boxesSummary, objectsSummary } from "../src/react/style-panel/view-summaries";
// The style panel's pure helpers (tests/test_view_style_panel.py).
export {
  applier,
  chosenName,
  defaultBondNames,
  defaultClusterAtoms,
  defaultPair,
  distanceDomain,
  distancesBetween,
  distancesWithin,
  firstShellWindow,
  pairDistances,
} from "../src/ui/style-panel-model";
export { elementPairKey } from "../src/compile/pair-distances";
export { pairOf } from "../src/compile/config-edit-bonds";
export { parseSceneConfig } from "../src/compile/config";
export { ConfigError } from "../src/compile/config-errors";

// The style sections' descriptions (react/style-panel/pane-model.ts): plain data, read by tests/test_view_style_pane.py.
export { styleTargetOf } from "../src/react/style-panel/style-target";
export { flattenPane, isChangedFromDefault, structureKey } from "../src/react/style-panel/pane-model";
export { bondDefaultKey, ringDefaultKey } from "../src/ui/structure-model";
// A color as the hex text the color fields show (react/style-panel/color-hex.ts).
export { fromHex, toHex } from "../src/react/style-panel/color-hex";
export { selectionNodes } from "../src/react/style-panel/selection-nodes";
import { type AtomColors, atomsNodes } from "../src/react/style-panel/atoms-nodes";
import type { Apply } from "../src/ui/style-panel-model";
import type { SceneConfig } from "../src/compile/config";

// The Atoms section's nodes for these labels (each its own count and element from `colors`), as the section builds them with
// no filter and the Elements tab chosen.
export function atomsNodesOf(
  config: SceneConfig,
  names: string[],
  apply: Apply,
  colors: AtomColors,
  options: { filter?: string; tab?: "elements" | "labels" } = {},
) {
  return atomsNodes({
    config,
    labels: names.map((label) => ({ label, element: colors.elementOf(label), count: colors.countOf(label) })),
    apply,
    colors,
    filter: options.filter ?? "",
    onFilter: () => {},
    tab: options.tab ?? "elements",
    onTab: () => {},
  });
}
import { bondsNodes as bondsNodesOf } from "../src/react/style-panel/bonds-nodes";
import { Coloring } from "../src/compile/style-resolve";
export { Coloring };
import { parseSceneConfig as parseConfig } from "../src/compile/config";

// The Bonds section's nodes without the scheme row that opens it, for the tests of the rules (not tabbed).
// The Bonds section; a test that does not look at the rule dots leaves `coloring` out (no scheme, no label).
type BondsArgs = Omit<Parameters<typeof bondsNodesOf>[0], "coloring"> & { coloring?: Coloring };
export function bondsNodes(input: BondsArgs) {
  return bondsNodesOf({ coloring: new Coloring(input.config, {}, new Map()), ...input });
}
export function bondsRuleNodes(input: BondsArgs) {
  return bondsNodes(input).slice(1);
}

// The colors of a Shapes section with no scheme and no label: a shape with no color of its own is the built-in gray.
export function noColoring(): Coloring {
  return new Coloring(parseConfig({}), {}, new Map());
}
export { cellNodes } from "../src/react/style-panel/cell-nodes";
export { motionNodes } from "../src/react/style-panel/motion-nodes";
export { newShapeDraft } from "../src/react/style-panel/shape-add-nodes";
export { namesFromText } from "../src/react/style-panel/shape-titles";
export { shapesNodes } from "../src/react/style-panel/shapes-nodes";

// The adapter's commit gate and value check (react/style-panel/tweakpane-commit.ts), read by tests/test_view_style_pane.py.
export { WriteGate, sameValue } from "../src/react/style-panel/tweakpane-commit";

// The range histogram's geometry (react/style-panel/range-histogram-layout.ts), read by tests/test_ts_range_histogram.py.
export {
  bandBox,
  barBoxes,
  decimalsOf,
  fractionOf,
  isHistogram,
  isRangeValue,
  movedWindow,
  snapToStep,
  valueAt,
} from "../src/react/style-panel/range-histogram-layout";

// ---- playback ----
// The trajectory's playback state (playback/model.ts), read by tests/test_ts_playback.py.
export {
  FRAMES_PER_SECOND,
  SPEEDS,
  cardChanged,
  createPlayback,
  mirrorToPage,
  motionOf,
  played,
  playback,
} from "../src/playback/model";
export { effect } from "@preact/signals-core";
// ---- end playback ----

// ---- animate ----
// The motion frame's pure core (render/motion-frame.ts), run by tests/test_ts_animate.py.
export { MotionFrame, scenePositions } from "../src/render/motion-frame";
// ---- end animate ----
export { estimateFrameCount, type StreamingRead } from "../src/motion/frame-count";
// ---- readout ----
// The frame readout's pure rules (ui/readout-gate.ts), run by tests/test_ts_readout.py.
export { gateFrame, mutedDigits, padFrame, replacedDigits, replayGate } from "../src/ui/readout-gate";
// ---- end readout ----

// ---- The frame scanner (web/src/scan), run by tests/test_ts_scan.py. Test-only.
export { createScanner } from "../src/scan/driver";
export { frameText } from "../src/scan/frame-text";
export { splitLines } from "../src/scan/lines";
export { fieldCount, matchHeader, dumpHeader, isBlank } from "../src/scan/classify";
export { FrameError } from "../src/scan/log";
export { commentValue } from "../src/scan/extxyz";
export { dumpMachine } from "../src/scan/dump";
import { createScanner as makeScanner } from "../src/scan/driver";
import { frameText as canonicalText } from "../src/scan/frame-text";
import type { FrameRef, ScanCursor } from "../src/scan/types";

interface ScanJob {
  readonly name: string;
  readonly base64: string;
  // Ascending split offsets: the pushes are the slices between them, the last one final. Omitted: one final push.
  readonly splits?: number[];
  // Resume: the first push is bytes [0, resume) (not final); a scanner resumed from its cursor reads the rest.
  readonly resume?: number;
}

function jobFrames(bytes: Uint8Array, refs: FrameRef[]) {
  return refs.map((ref) => ({
    number: ref.number,
    timestep: ref.timestep,
    start: ref.start,
    end: ref.end,
    header: ref.header === null ? null : [ref.header.start, ref.header.end],
    canonical: canonicalText(
      bytes.subarray(ref.start, ref.end),
      ref,
      ref.header === null ? null : bytes.subarray(ref.header.start, ref.header.end),
    ),
  }));
}

// Test-only boundary: a framing error becomes the job's result, and the other jobs go on.
export function scanJob(job: ScanJob): unknown {
  const bytes = Uint8Array.from(atob(job.base64), (char) => char.charCodeAt(0));
  try {
    if (job.resume !== undefined) {
      const first = makeScanner(job.name);
      const early = first.push(bytes.subarray(0, job.resume), false);
      const cursor: ScanCursor = first.cursor;
      const second = makeScanner(job.name, cursor);
      const late = second.push(bytes.subarray(cursor.offset), true);
      return {
        frames: jobFrames(bytes, [...early, ...late]),
        droppedTail: second.end?.droppedTail ?? false,
        cursorOffset: cursor.offset,
      };
    }
    const scanner = makeScanner(job.name);
    const points = [0, ...(job.splits ?? []), bytes.length];
    const refs: FrameRef[] = [];
    for (let k = 0; k + 1 < points.length; k++) {
      refs.push(...scanner.push(bytes.subarray(points[k], points[k + 1]), k + 2 === points.length));
    }
    return { frames: jobFrames(bytes, refs), droppedTail: scanner.end?.droppedTail ?? false };
  } catch (error) {
    const framing = error as { frame?: number | null; text?: string };
    if (framing.text === undefined) throw error;
    return { error: { frame: framing.frame ?? null, text: framing.text } };
  }
}
export { ruleTabsOf, withElementPairs } from "../src/react/style-panel/rule-tabs";
export { atomsHeaderText, atomsHeaderTitle, compactCount } from "../src/ui/atoms-summary";
