// The frame's covering hulls. The existing solid watch names the hulls that
// can change between draws, and only their centers and bonds need new flags.
import { coverageAt, HullCoverage } from "@/build/engine/coverage";
import { compareImages } from "@/build/engine/keys";
import { type HullPayload, type RunPolyhedron, segmentAt } from "@/build/engine/run-types";
import { type PublicationStore } from "./exact-store";
import { type Owner, type SlotLayout } from "./slot-types";

type Covers = (record: RunPolyhedron, hull: HullPayload, frame: number) => boolean;

export class SlotCoverage {
  private frame = -1;
  private other: { frame: number; coverage: HullCoverage } | null = null;
  private current = new HullCoverage();
  private readonly active = new Map<string, HullPayload>();

  constructor(
    private readonly store: PublicationStore,
    private readonly covers: Covers,
  ) {}

  at(frame: number): HullCoverage {
    if (this.frame === frame) return this.current;
    if (this.other?.frame !== frame) {
      this.other = {
        frame,
        coverage: coverageAt(this.store.sampled(frame).polyhedra, frame, (record, hull) =>
          this.covers(record, hull, frame),
        ),
      };
    }
    return this.other.coverage;
  }

  advance(layout: SlotLayout, frame: number, all: boolean): Set<Owner> {
    const dirty = new Set<Owner>();
    if (all) {
      this.active.clear();
      this.current = new HullCoverage();
      for (const { key, collection } of layout.solids.values()) if (collection === "polyhedra") this.update(key, frame);
    } else {
      const hulls = new Set<string>();
      const note = (owner: Owner) => {
        if (owner.collection === "polyhedra") hulls.add(owner.key);
      };
      layout.watch.between(this.frame, frame, note);
      layout.touched.forEach(note);
      for (const key of hulls) {
        for (const hull of this.update(key, frame)) if (hull !== undefined) this.mark(layout, hull, dirty);
      }
    }
    this.frame = frame;
    this.other = null;
    return dirty;
  }

  private update(key: string, frame: number): readonly [HullPayload | undefined, HullPayload | undefined] {
    const record = this.store.record("polyhedra", key, frame);
    const hull = record && segmentAt(record.segments, frame)?.payload;
    const next = record !== undefined && hull !== undefined && this.covers(record, hull, frame) ? hull : undefined;
    const before = this.active.get(key);
    if (before === next) return [undefined, undefined];
    if (before !== undefined) this.current.change(before, -1);
    if (next === undefined) this.active.delete(key);
    else {
      this.current.change(next, 1);
      this.active.set(key, next);
    }
    return [before, next];
  }

  private mark(layout: SlotLayout, { center, ligands }: HullPayload, dirty: Set<Owner>): void {
    const atom = layout.atoms.get(center);
    if (atom !== undefined) dirty.add(atom);
    for (const arrow of layout.arrows.values()) if (arrow.key.startsWith(`${center}|`)) dirty.add(arrow);
    const image = layout.points[layout.pointIndex.get(center)!].image!;
    for (const ligand of ligands) {
      const other = layout.points[layout.pointIndex.get(ligand)!].image!;
      const pair = compareImages(image, other) <= 0 ? `${center}|${ligand}` : `${ligand}|${center}`;
      for (let rule = 0; rule < layout.run.rules.bonds.length; rule++) {
        const bond = layout.bonds.get(`${pair}|${rule}`);
        if (bond !== undefined) dirty.add(bond);
      }
    }
  }
}
