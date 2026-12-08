import { type PolyhedronRule } from "@/build/config/config";
import { blockStart, hullBlockPhase } from "@/build/engine/frame-block";
import {
  compareLigands,
  frameHull,
  type Hull,
  hullOccurrence,
  type Ligand,
  ligandPointsOf,
  type Occurrence,
  setKey,
} from "@/build/engine/run-epochs";
import { sameFaces } from "@/build/rules/canonical-faces";
import { MIN_POLYGON_CORNERS } from "@/build/rules/hull";
import { type Vec3 } from "@/core/model/ids";
import { type LinkRuns } from "../machines/links";

export interface EpochInput {
  frameCount: number;
  // The directed link runs (machines/links.ts), of any centers and rules.
  links: readonly LinkRuns[];
  // far[k][a] is 1 when atom a is far on frame k.
  far: readonly Uint8Array[];
  // Per frame: the fractions of every atom (3·N, atom-major) on the unwrapped basis.
  positions: readonly Float64Array[];
  // Per frame: the cell's rows (9 numbers, row-major).
  lattices: readonly Float64Array[];
  // The polyhedron rules by rule index: coordination bounds and topology mode.
  rules: readonly PolyhedronRule[];
  // Without history, each frame is its own span: one occurrence per frame, numbered epoch 0 and hull 0 (keys 0 | 0).
  perFrame: boolean;
  window: number;
}

// The occurrences of every (center atom, rule), keyed by centerRuleKey.
export type Epochs = Map<string, Occurrence[]>;

interface EpochSpan {
  start: number;
  end: number;
  ligands: Ligand[];
}

function centerRuleKey(center: number, rule: number): string {
  return `${center}#${rule}`;
}

// The occurrences of every (center atom, rule) that has a link.
export function epochsOf(input: EpochInput): Epochs {
  const groups = new Map<string, { center: number; rule: number; links: LinkRuns[] }>();
  for (const link of input.links) {
    const center = link.center.atom;
    const key = centerRuleKey(center, link.rule);
    const group = groups.get(key) ?? { center, rule: link.rule, links: [] };
    group.links.push(link);
    groups.set(key, group);
  }
  const out: Epochs = new Map();
  for (const [key, group] of groups) {
    out.set(key, occurrencesOf(group.center, group.rule, group.links, input));
  }
  return out;
}

// The occurrence that covers frame k, if any.
export function occurrenceAt(occurrences: readonly Occurrence[], k: number): Occurrence | undefined {
  return occurrences.find((occurrence) => occurrence.run.start <= k && k < occurrence.run.end);
}

function occurrencesOf(center: number, rule: number, links: LinkRuns[], input: EpochInput): Occurrence[] {
  const policy = input.rules[rule];
  const out: Occurrence[] = [];
  const sets = ligandSetsOf(center, links, input);
  const spans = input.perFrame ? frameSpans(sets) : epochSpans(sets);
  spans.forEach((span) => {
    const count = span.ligands.length;
    if (count < MIN_POLYGON_CORNERS || count < policy.min_coordination) return;
    if (policy.max_coordination !== null && count > policy.max_coordination) return;
    const hulls =
      policy.topology_mode === "topology_adaptive"
        ? adaptiveHulls(span, center, input)
        : lockedHulls(span, { center, rule }, input);
    for (const hull of hulls) out.push(hullOccurrence(span.ligands, hull, input.perFrame));
  });
  return out;
}

// The settled ligands of each frame: a link counts on frame k when its runs hold k and neither atom is far on k (R12.1).
function ligandSetsOf(center: number, links: readonly LinkRuns[], input: EpochInput): Ligand[][] {
  const sets: Ligand[][] = Array.from({ length: input.frameCount }, () => []);
  for (const link of links) {
    const ligand: Ligand = { atom: link.ligand.atom, shift: shiftOf(link) };
    for (const run of link.runs) {
      for (let k = run.start; k < run.end; k++) {
        if (input.far[k][center] === 0 && input.far[k][ligand.atom] === 0) sets[k].push(ligand);
      }
    }
  }
  for (const set of sets) set.sort(compareLigands);
  return sets;
}

function shiftOf(link: LinkRuns): Vec3 {
  const delta = (axis: number) => link.ligand.n[axis] - link.center.n[axis];
  return [delta(0), delta(1), delta(2)];
}

// Without history: each frame with ligands is a span of its own.
function frameSpans(sets: readonly Ligand[][]): EpochSpan[] {
  const spans: EpochSpan[] = [];
  sets.forEach((set, k) => {
    if (set.length > 0) spans.push({ start: k, end: k + 1, ligands: set });
  });
  return spans;
}

// Maximal runs of frames with one non-empty ligand set. A frame with no ligands, or a different set, closes the span.
function epochSpans(sets: readonly Ligand[][]): EpochSpan[] {
  const spans: EpochSpan[] = [];
  let open: EpochSpan | undefined;
  let openKey = "";
  for (let k = 0; k < sets.length; k++) {
    const set = sets[k];
    if (set.length === 0) {
      open = undefined;
      continue;
    }
    const key = setKey(set);
    if (open !== undefined && key === openKey) {
      open.end = k + 1;
    } else {
      open = { start: k, end: k + 1, ligands: set };
      openKey = key;
      spans.push(open);
    }
  }
  return spans;
}

// The ligand positions of frame k relative to the center: the same at every copy of the center.
function ligandPoints(span: EpochSpan, center: number, input: EpochInput, k: number): Vec3[] {
  return ligandPointsOf(span.ligands, center, { fractions: input.positions[k], lattice: input.lattices[k] });
}

// Topology locked: the first non-line frame in each block anchors that epoch's frames in the block.
function lockedHulls(span: EpochSpan, { center, rule }: { center: number; rule: number }, input: EpochInput): Hull[] {
  const { window } = input;
  const phase = hullBlockPhase(center, rule, window);
  const hulls: Hull[] = [];
  for (let start = span.start; start < span.end; ) {
    const end = Math.min(span.end, blockStart(start, window, phase) + window);
    for (let k = start; k < end; k++) {
      const { kind, faces } = frameHull(ligandPoints(span, center, input, k));
      if (kind === "line") continue;
      const previous = hulls[hulls.length - 1];
      if (previous !== undefined && previous.run.end === start && sameFaces(previous.faces, faces)) {
        previous.run.end = end;
      } else {
        hulls.push({ run: { start, end }, faces });
      }
      break;
    }
    start = end;
  }
  return hulls;
}

// Topology adaptive: each frame's own hull. Consecutive frames with equal faces form one occurrence; a frame with no
// faces (a line) ends it, and the next hull starts a new one (R12.6).
function adaptiveHulls(span: EpochSpan, center: number, input: EpochInput): Hull[] {
  const hulls: Hull[] = [];
  let open: Hull | undefined;
  for (let k = span.start; k < span.end; k++) {
    const { faces } = frameHull(ligandPoints(span, center, input, k));
    if (faces.length === 0) {
      open = undefined;
    } else if (open !== undefined && sameFaces(open.faces, faces)) {
      open.run.end = k + 1;
    } else {
      open = { run: { start: k, end: k + 1 }, faces };
      hulls.push(open);
    }
  }
  return hulls;
}
