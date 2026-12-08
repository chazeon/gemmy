// Style facts shared by the compiler and the installed exact columns.

import { type SceneConfig } from "@/build/config/config";
import { elementTableOf } from "@/build/schemes/color-schemes";
import { type StructureKind, schemeOfKind } from "@/build/schemes/structure-kind";
import {
  type RunArrow,
  type RunAtom,
  type RunBond,
  type RunCluster,
  type RunPolyhedron,
  type RunScene,
  type RunSegment,
} from "./run-types";
import { type ArrowFacts, type AtomFacts, type BondFacts, type ClusterFacts, type HullFacts } from "./style-facts";
import { paintArrow, paintAtom, paintBond, paintCluster, paintContextOf, paintHull } from "./style-paint";

// A segment of the unstyled run: the payload as it was resolved, and the facts it was resolved from.
export interface FactSegment<Payload, Facts> extends RunSegment<Payload> {
  facts: Facts;
}

// A styled record whose segments carry facts.
type WithFacts<R extends { segments: RunSegment<unknown>[] }, Facts> = Omit<R, "segments"> & {
  segments: FactSegment<R["segments"][number]["payload"], Facts>[];
};

// The run before the join: the records that have a look carry their facts on segments split where the facts change, and the
// run's structure kind is what the Auto scheme reads (frame 1's, R29.3). The materials are those of the payloads as they stand.
export interface UnstyledRun extends Omit<RunScene, "atoms" | "bonds" | "polyhedra" | "clusters" | "arrows"> {
  kind: StructureKind;
  bondWindow?: number;
  atoms: WithFacts<RunAtom, AtomFacts>[];
  bonds: WithFacts<RunBond, BondFacts>[];
  polyhedra: WithFacts<RunPolyhedron, HullFacts>[];
  clusters: WithFacts<RunCluster, ClusterFacts>[];
  arrows: WithFacts<RunArrow, ArrowFacts>[];
}

export const PAINTED_COLLECTIONS = ["atoms", "bonds", "polyhedra", "clusters", "arrows"] as const;
export type FragmentPaint = Pick<UnstyledRun, "kind" | "bondWindow">;

type Painted = (typeof PAINTED_COLLECTIONS)[number];
type PaintSegment<K extends Painted> = UnstyledRun[K][number]["segments"][number];

// The same resolvers paint worker records and the page's installed columns.
export function runPainter(config: SceneConfig, kind: StructureKind) {
  const ctx = paintContextOf(config, elementTableOf(schemeOfKind(config.scheme.atoms, kind)));
  return {
    materials: ctx.materials.materials,
    atoms: ({ payload, facts }: PaintSegment<"atoms">) => ({ ...payload, ...paintAtom(facts, ctx) }),
    bonds: ({ payload: { points, hidden }, facts }: PaintSegment<"bonds">) => ({
      points,
      ...((hidden || !config.bonds[facts.rule].visible) && { hidden: true as const }),
      ...paintBond(facts, ctx),
    }),
    polyhedra: ({ payload, facts }: PaintSegment<"polyhedra">) => ({ ...payload, ...paintHull(facts, ctx) }),
    clusters: ({ payload, facts }: PaintSegment<"clusters">) => ({ ...payload, ...paintCluster(facts, ctx) }),
    arrows: ({ payload, facts }: PaintSegment<"arrows">) => ({ ...payload, ...paintArrow(facts, ctx) }),
  };
}
