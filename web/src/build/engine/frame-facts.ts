// The facts of one frame (phase-4 contract §5.2, "Frame facts", R11.1 to R11.3): the sites, the placed images, the neighbor
// graph, the pair test and the hull at a center image. The stages of assemble-frame.ts read only these, so a structure and a
// run's frame compile the same way. structureFacts builds them from the geometry as compileStructureFrame always has.

import { type LabelMap } from "@/build/compile/labels";
import { type CheckedRef, type CheckedRefs, checkRefs, type FileAtoms, resolveCenter } from "@/build/compile/selection";
import { baseSitesOf } from "@/build/compile/sites";
import { type PolyhedronRule, type SceneConfig } from "@/build/config/config";
import { wholeMoleculesOf } from "@/build/config/config-kind";
import { bondCutoff, buildNeighborGraph, type NeighborGraph } from "@/build/rules/bonds";
import { BOX_AXES, type LatticeRows, resolveBox, snapCoordinate } from "@/build/rules/lattice";
import { type PairTest, windowTest } from "@/build/rules/pair-test";
import { findPolyhedra, type PolyhedronSpec } from "@/build/rules/polyhedra";
import { image, type PointKey, pointKey, type Site, sameShift } from "@/build/rules/sites";
import { type Vec3 } from "@/core/model/ids";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import { type WindowBounds } from "./centering";
import { placementContext } from "./context";
import { membershipCutoff, placementGroups } from "./groups";
import { type FrameCell } from "./transform";
import { type PlacementContext } from "./types";
import {
  type AxisKind,
  atomShiftTests,
  type CartesianLimits,
  centerShiftTests,
  edgeBand,
  imageWithinLimits,
  type Window,
} from "./window";

export type Periodic = readonly [boolean, boolean, boolean];

// A center's hull before style: the spec, or null when it has none.
export interface Hull {
  spec: PolyhedronSpec | null;
  // `warning` is the message the rule book gives for a center whose ligands have no hull (null otherwise).
  warning: string | null;
  // The hull's identity in its polyhedron key (§6.2): the covering epoch occurrence (0 | 0 for a structure).
  occurrence: HullId;
}

// A hull occurrence's ligand and face identities (run-epochs.ts); a structure's hull is 0 | 0.
export interface HullId {
  epoch: string;
  hull: string;
}

export interface FrameFacts {
  // The frame's sites by atom index, unshifted: the origin of every image. Far atoms have none.
  byIndex: Map<number, Site>;
  // The file's atoms as a ref names them: their count and the far ones.
  file: FileAtoms;
  cell: LatticeRows;
  periodic: Periodic;
  window: Window;
  // The shift that wrapped each atom into the cell on frame 1 (3·N ints): the assembler's refs read it.
  wrapShift: Int32Array;
  // The placed images in order, each with its copy flag: the window's images of a structure, the images a run holds on
  // this frame.
  placed: Site[];
  // The neighbor graph on the frame's unwrapped basis, each list sorted by (index, shift).
  graph: NeighborGraph;
  // Whether a rule draws a pair (the rule's window, or a run's machine on this frame).
  test: PairTest;
  // The config's refs, checked against this structure (change 19): the frame's compile reads its refs from here only.
  refs: CheckedRefs;
  // The site a ref names: the atom wrapped into the cell, shifted by the ref (R11.3 for a run, through frame 1's wrap).
  resolveRef(ref: CheckedRef): Site;
  // The hull at a center image for a polyhedron rule, before style and before the copy gate (stage 6 applies that).
  hullAt(center: Site, rule: PolyhedronRule): Hull;
}

// The window (§2): its bounds per axis, and each axis's kind. A periodic axis repeats. An open axis is cut when the config
// names its box range, else uncut (it admits always).
export function windowFor(config: SceneConfig, periodic: Periodic): Window {
  const ranges = resolveBox(config.cell.box);
  const kinds = BOX_AXES.map((axis, k): AxisKind => {
    if (periodic[k]) return "periodic";
    return config.cell.box[axis] === undefined ? "uncut" : "cut";
  }) as [AxisKind, AxisKind, AxisKind];
  return {
    low: ranges.map(([lo]) => lo) as Vec3,
    high: ranges.map(([, hi]) => hi) as Vec3,
    kinds,
  };
}

// The window's bounds per axis for centering: [low, high] as fractions, null on an uncut open axis.
export function boundsOf(window: Window): WindowBounds {
  return window.kinds.map((kind, axis) => (kind === "uncut" ? null : ([window.low[axis], window.high[axis]] as const)));
}

// The Cartesian limits per axis, inclusive; an axis the config leaves out is unlimited (§2, "Cartesian limits").
export function limitsOf(config: SceneConfig): CartesianLimits {
  const limits = config.cell.cartesian_limits ?? {};
  const bounds = (axis: "x" | "y" | "z"): [number, number] => limits[axis] ?? [-Infinity, Infinity];
  const [x, y, z] = [bounds("x"), bounds("y"), bounds("z")];
  return { low: [x[0], y[0], z[0]], high: [x[1], y[1], z[1]] };
}

// The images inside the window, in file order, each atom's in test order (§2, §3). A placement group (two or more atoms,
// finite, with cells.whole_molecules on) is placed by its center: each member is shown at its offset from the center's
// image, cut by the limits one by one. Every other atom is placed alone.
function placedImages(
  base: { baseSites: Site[]; cell: LatticeRows; periodic: Periodic },
  context: PlacementContext,
  place: { config: SceneConfig; structure: Structure; window: Window; frame: FrameCell },
): Site[] {
  const { config, structure, window, frame } = place;
  const eps = config.cell.eps;
  const band = edgeBand(frame.lattice, eps, 0, 0);
  const limits = limitsOf(config);
  const wholeMolecules = wholeMoleculesOf(config, structure);
  const membersOf = new Map<number, Site[]>();
  for (const site of base.baseSites) {
    const group = context.group[site.index];
    membersOf.set(group, [...(membersOf.get(group) ?? []), site]);
  }
  const byAtom = new Map<number, Site[]>();
  const add = (atom: number, site: Site) => byAtom.set(atom, [...(byAtom.get(atom) ?? []), site]);
  const grouped = new Set<number>();
  for (const [groupId, members] of membersOf) {
    if (!wholeMolecules || context.groups[groupId].infinite || members.length < 2) continue;
    for (const member of members) grouped.add(member.index);
    const center = centerOf(members, context.offset);
    const ownWrap = wrapShiftOf(center, base.periodic, eps);
    for (const test of centerShiftTests(center, window, eps, band)) {
      if (!test.starts) continue;
      // A copy is an image the group's own wrap does not give (R12.3): the center's shift decides it for all members.
      const copy = !sameShift(test.shift, ownWrap);
      for (const member of members) {
        const shift = [0, 1, 2].map((axis) => context.offset[3 * member.index + axis] + test.shift[axis]) as Vec3;
        if (!imageWithinLimits(member.fractional, shift, frame, limits)) continue;
        add(member.index, { ...image(member, shift, base.cell), copy });
      }
    }
  }
  for (const site of base.baseSites) {
    if (grouped.has(site.index)) continue;
    // An atom alone is a copy when its shift is not the one that wraps it into the cell (R12.3).
    const wrap = wrapShiftOf(site.fractional, base.periodic, eps);
    for (const test of atomShiftTests(site.fractional, window, eps, band)) {
      if (!test.starts || !imageWithinLimits(site.fractional, test.shift, frame, limits)) continue;
      add(site.index, { ...image(site, test.shift, base.cell), copy: !sameShift(test.shift, wrap) });
    }
  }
  return base.baseSites.flatMap((site) => byAtom.get(site.index) ?? []);
}

// The shift that wraps a point into the cell on the periodic axes: -floor(snap(f)), as the reference's wrapShift (context.ts).
function wrapShiftOf(f: Vec3, periodic: Periodic, eps: number): Vec3 {
  return [0, 1, 2].map((axis) => (periodic[axis] ? -Math.floor(snapCoordinate(f[axis], eps)) : 0)) as Vec3;
}

// The mean of p + o over a group's members, in fractions (§3): p is the snapped fraction, o the member's offset.
function centerOf(members: Site[], offset: Int32Array): Vec3 {
  const center: Vec3 = [0, 0, 0];
  for (const member of members) {
    for (let axis = 0; axis < 3; axis++) {
      center[axis] += (member.fractional[axis] + offset[3 * member.index + axis]) / members.length;
    }
  }
  return center;
}

// The hull of one center and rule on the frame, from the graph and the pair test through the rule book (findPolyhedra).
// findPolyhedra's index is its own list's, so the config's index is put in its place.
function hullFromGraph(
  center: Site,
  rule: PolyhedronRule,
  ruleIndex: number,
  frame: { byIndex: Map<number, Site>; graph: NeighborGraph; cell: LatticeRows; test: PairTest },
): Hull {
  const warnings: string[] = [];
  const [spec] = findPolyhedra([center], frame.byIndex, frame.graph, [rule], frame.cell, frame.test, warnings);
  return {
    spec: spec === undefined ? null : { ...spec, ruleIndex },
    warning: warnings[0] ?? null,
    occurrence: { epoch: "0", hull: "0" },
  };
}

// The facts of a structure's frame: the window and placement on frame 1, the neighbor graph of the cell, the window test
// and the hulls built on demand through the rule book (memoized per center and rule).
export function structureFacts(
  structure: Structure,
  source: NeighborSource,
  config: SceneConfig,
  labels: LabelMap,
): FrameFacts {
  const refs = checkRefs(config, structure.pbc, structure.madeUpCorner !== null);
  const base = baseSitesOf(structure, source, config, labels);
  const graph = buildNeighborGraph(source, bondCutoff(config, true));
  const window = windowFor(config, base.periodic);
  const frame: FrameCell = { lattice: Float64Array.from(base.cell.flat()), translation: [0, 0, 0] };
  const placement = placementGroups({
    structure,
    config,
    periodic: base.periodic,
    neighbors: source.neighbors(membershipCutoff(config.bonds)),
  });
  const context = placementContext({
    kind: "structure",
    config,
    structure,
    periodic: base.periodic,
    placement,
    bounds: boundsOf(window),
    frames: [],
    far: [],
    partition: null,
  });
  const placed = placedImages(base, context, { config, structure, window, frame });
  const hulls = new Map<string, Hull>();
  const { byIndex, file, cell, periodic } = base;
  return {
    byIndex,
    file,
    cell,
    periodic,
    window,
    wrapShift: context.wrapShift,
    placed,
    graph,
    test: windowTest,
    refs,
    resolveRef: (ref) => resolveCenter(ref, byIndex, file, cell, periodic),
    hullAt(center, rule) {
      const ruleIndex = config.polyhedra.indexOf(rule);
      const key: PointKey = `${pointKey(center)}|${ruleIndex}`;
      let hull = hulls.get(key);
      if (hull === undefined) {
        hull = hullFromGraph(center, rule, ruleIndex, { byIndex, graph, cell, test: windowTest });
        hulls.set(key, hull);
      }
      return hull;
    },
  };
}
