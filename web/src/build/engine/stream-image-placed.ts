// Place retained unit images, skipping far members and Cartesian cuts. Several units can contribute
// one image, and any contribution can mark it a copy. Cuts can change even without a unit event.

import { type Vec3 } from "@/core/model/ids";
import { DirtyIds } from "./dirty-ids";
import { type ImageIds } from "./interval-ids";
import { type PlacedChange } from "./interval-mirror";
import { grown } from "./machines/grow";
import { PlacementLimits } from "./placement-limits";
import { type FrameBuffer, type StreamFrame } from "./stream-frames";
import { type ImageRuns } from "./stream-image-runs";
import { type RetainedImage, type Unit } from "./stream-image-types";
import { type ImageUnits } from "./stream-image-units";
import { type PlacementContext } from "./types";
import { type CartesianLimits, imageWithinLimits } from "./window";

export class ImagePlacement {
  // The placed changes of each frame the placement has reached, in the order the whole-run form gives (by atom, then n).
  readonly changes = new Map<number, PlacedChange[]>();
  // Frames before this one are placed.
  done = 0;
  private count = new Int32Array(64);
  private copies = new Int32Array(64);
  private published = new Uint8Array(64);
  private readonly moved = new DirtyIds();
  private readonly todo = new DirtyIds();

  get touched(): number {
    return this.todo.touched;
  }

  private readonly ids: ImageIds;
  private readonly cuts: PlacementLimits | null;
  private readonly liveUnits = new Set<number>();
  private nextContributors = new Map<number, boolean>();
  private certified = true;

  private readonly context: PlacementContext;
  private readonly limits: CartesianLimits;
  private readonly source: ImageUnits;
  private readonly runs: ImageRuns;

  constructor(parts: {
    context: PlacementContext;
    limits: CartesianLimits;
    units: ImageUnits;
    runs: ImageRuns;
    images: ImageIds;
  }) {
    const { context, limits, units, runs } = parts;
    this.context = context;
    this.limits = limits;
    this.source = units;
    this.runs = runs;
    this.ids = parts.images;
    this.cuts = [...limits.low, ...limits.high].some(Number.isFinite) ? new PlacementLimits(limits) : null;
  }

  // Places the frames before `through`, in order.
  advance(through: number, frames: FrameBuffer): void {
    for (; this.done < through; this.done++) this.frame(this.done, frames);
  }

  private frame(k: number, frames: FrameBuffer): void {
    const { todo, moved } = this;
    for (const id of this.source.touched.get(k) ?? []) todo.add(id);
    for (const event of this.runs.events.get(k) ?? []) {
      if (event.on)
        event.unit.retained.set(event.key, { shift: event.shift, members: null, siteIds: new Int32Array(0) });
      else event.unit.retained.delete(event.key);
      todo.add(event.unit.id);
    }
    const frame = frames.at(k);
    const inside = this.cuts === null || this.cuts.contains(frame);
    if (!inside || !this.certified) for (const id of this.liveUnits) todo.add(id);
    this.certified = inside;
    todo.drain((id) => this.place(this.source.units[id], { k, frame }));
    this.source.touched.delete(k);
    this.runs.events.delete(k);
    const changes: PlacedChange[] = [];
    moved.drain((site) => {
      const next = this.count[site] === 0 ? 0 : this.copies[site] === 0 ? 1 : 2;
      if (this.published[site] === next) return;
      this.published[site] = next;
      changes.push({ site, copy: next === 0 ? null : next === 2 });
    });
    if (changes.length > 0) this.changes.set(k, changes);
  }

  // The images the unit gives on frame k, against those it gave before.
  private place(unit: Unit, { k, frame }: { k: number; frame: StreamFrame }): void {
    while (unit.cursor + 1 < unit.snaps.length && unit.snaps[unit.cursor + 1].from <= k) unit.cursor += 1;
    if (unit.cursor > 8) {
      unit.snaps.splice(0, unit.cursor);
      unit.cursor = 0;
    }
    const snap = unit.snaps[unit.cursor];
    const now = this.nextContributors;
    if (snap?.live) {
      const cell = { lattice: frame.lattice, translation: frame.translation };
      for (const image of unit.retained.values()) {
        const { shift } = image;
        const copy = shift[0] !== snap.wrap[0] || shift[1] !== snap.wrap[1] || shift[2] !== snap.wrap[2];
        const ids = this.idsFor(unit, image, snap.members);
        for (let at = 0; at < ids.length; at++) {
          const atom = snap.members[at];
          if (frame.far[atom] === 1) continue;
          const id = ids[at];
          if (this.cuts !== null) {
            const fraction: Vec3 = [
              frame.fractions[3 * atom],
              frame.fractions[3 * atom + 1],
              frame.fractions[3 * atom + 2],
            ];
            if (!imageWithinLimits(fraction, this.ids.at(id).n, cell, this.limits)) {
              this.certified = false;
              continue;
            }
          }
          now.set(id, copy);
        }
      }
    }
    for (const [id, copy] of unit.contrib) {
      const kept = now.get(id);
      if (kept === copy) continue;
      this.change(id, kept === undefined ? -1 : 0, Number(kept === true) - Number(copy));
    }
    for (const [id, copy] of now) if (!unit.contrib.has(id)) this.change(id, 1, Number(copy));
    this.nextContributors = unit.contrib;
    this.nextContributors.clear();
    unit.contrib = now;
    if (snap?.live && unit.retained.size > 0) this.liveUnits.add(unit.id);
    else this.liveUnits.delete(unit.id);
  }

  // A retained unit image already knows its member ids until its membership changes.
  private idsFor(unit: Unit, image: RetainedImage, members: Int32Array): Int32Array {
    if (image.members === members) return image.siteIds;
    const { offset } = this.context;
    const { shift } = image;
    const ids = Int32Array.from(members, (atom) => {
      const n: Vec3 = unit.centered
        ? [offset[3 * atom] + shift[0], offset[3 * atom + 1] + shift[1], offset[3 * atom + 2] + shift[2]]
        : shift;
      this.cuts?.include(n);
      return this.ids.intern(atom, n);
    });
    image.members = members;
    image.siteIds = ids;
    return ids;
  }

  private change(id: number, count: number, copies: number): void {
    if (id >= this.count.length) {
      this.count = grown(this.count, id + 1);
      this.copies = grown(this.copies, id + 1);
      this.published = grown(this.published, id + 1);
    }
    this.count[id] += count;
    this.copies[id] += copies;
    this.moved.add(id);
  }
}
