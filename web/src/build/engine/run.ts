// The streaming engine's source, settings and frame-1 membership.

import { type VectorMap } from "@/build/compile/displacements";
import { applyLabelElements, applyLabels, type LabelMap } from "@/build/compile/labels";
import { type SceneConfig } from "@/build/config/config";
import { type Site } from "@/build/rules/sites";
import { type Frame } from "@/core/model/frames";
import { type Vec3 } from "@/core/model/ids";
import { type NeighborPairs, type Structure } from "@/read/structure/structure";
import { type MachineOptions } from "./machines/hysteresis";
import { type FrameCandidates, type FramePairs, type PairSearch } from "./run-candidates";
import { type FrameSource } from "./run-facts";
import { pairDistance } from "./run-graph";

export interface StreamSource {
  config: SceneConfig;
  structure: Structure;
  labels: LabelMap;
  vectors: VectorMap | undefined;
  search: PairSearch;
}

// The run's options: hysteresis h, debounce m in frames, and whether the run keeps history.
// With history disabled, the run uses zero hysteresis and debounce.
export interface RunOptions {
  hysteresis: number;
  debounce: number;
  history: boolean;
  captureHeld?: (frame: number) => boolean;
  paintAnchors?: boolean;
}

// The history-free settings: no hysteresis, no debounce.
export const NO_HISTORY: MachineOptions = { hysteresis: 0, debounce: 0, window: 1 };

export function machineOptionsOf(config: SceneConfig, options: RunOptions): MachineOptions {
  return options.history
    ? { hysteresis: options.hysteresis, debounce: options.debounce, window: config.motion.window }
    : NO_HISTORY;
}

export interface PreparedFrame {
  index: number;
  source: FrameSource;
  candidates: FrameCandidates;
}

// The run's frames as the stages read them: unwrapped fractions (each atom's fraction plus its image flag) and the origin.
export function frameSourceOf(frame: Frame): FrameSource {
  const { fractions, imageFlags } = frame.positions;
  const origin: Vec3 = [frame.cell.origin[0], frame.cell.origin[1], frame.cell.origin[2]];
  const unwrapped = new Float64Array(fractions.length);
  for (let k = 0; k < fractions.length; k++) unwrapped[k] = fractions[k] + imageFlags[k];
  return {
    lattice: frame.cell.lattice,
    fractions: unwrapped,
    origin,
  };
}

// Frame 1's sites: each atom's element and label, the label file's overrides and the config's label elements applied.
export function sitesOf(structure: Structure, labels: LabelMap, config: SceneConfig): Site[] {
  const sites = structure.atoms.map(
    (atom, index): Site => ({
      index,
      element: atom.element,
      label: atom.styleKey || atom.element,
      fractional: atom.fractional,
      position: [0, 0, 0],
      shift: [0, 0, 0],
      copy: false,
    }),
  );
  return applyLabelElements(applyLabels(sites, labels), config.labels.elements);
}

// Frame 1's candidates in both directions, at the exact distance used by the membership bond rules.
export function membershipPairs(frame: FrameSource, pairs: FramePairs): NeighborPairs {
  const count = pairs.distance.length;
  const i = new Int32Array(2 * count);
  const j = new Int32Array(2 * count);
  const S = new Int32Array(6 * count);
  const d = new Float64Array(2 * count);
  for (let p = 0; p < count; p++) {
    const a = pairs.i[p];
    const b = pairs.j[p];
    const x = pairs.shift[3 * p];
    const y = pairs.shift[3 * p + 1];
    const z = pairs.shift[3 * p + 2];
    // The two adjacent records are the forward pair and its reverse, with negated cell shifts.
    const forward = 2 * p;
    const reverse = forward + 1;
    i[forward] = j[reverse] = a;
    j[forward] = i[reverse] = b;
    const shift = 3 * forward;
    S[shift] = x;
    S[shift + 1] = y;
    S[shift + 2] = z;
    S[shift + 3] = -x;
    S[shift + 4] = -y;
    S[shift + 5] = -z;
    d[forward] = d[reverse] = pairDistance(frame, { i: a, j: b, S: [x, y, z] });
  }
  return { i, j, S, d };
}
