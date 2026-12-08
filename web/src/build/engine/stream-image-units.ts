// A unit is one atom or a molecule placed by its center. Its raw image runs start at the
// window boundary and hold in the wider band. Debounce resolves short runs and gaps.
// Cache each axis's integer shift bounds. Run the full image tests when bounds or membership
// change, a wrap crosses a face, or a position lies too close to a boundary for the cache.

import { type Vec3 } from "@/core/model/ids";
import { shiftIdentity } from "./interval-ids";
import { grown } from "./machines/grow";
import { windowedHold } from "./machines/hysteresis";
import { candidatesOf, membersByGroup, unitPlan } from "./run-images";
import { type FrameBuffer, type StreamFrame } from "./stream-frames";
import { type ImageRuns } from "./stream-image-runs";
import { newUnit, type Unit } from "./stream-image-types";
import { groupChanged, type PartitionStream, type PartitionVersion } from "./stream-partition";
import { type PlacementContext } from "./types";
import { edgeBand, type ShiftTest, type Window } from "./window";

const NEAR = 1e-9;
const AXES = 3;
// Per axis: the lower and upper hold shifts, then the lower and upper start shifts.
const SHIFTS_PER_AXIS = 4;
const RANGE_WORDS = AXES * SHIFTS_PER_AXIS;
const STATE_WORDS = RANGE_WORDS + AXES; // A wrap-floor word per axis follows the shift ranges.
const INTERIOR_WORDS = 2 * AXES; // One open interval per axis certifies reuse.

export interface ImageInput {
  context: PlacementContext;
  standalone?: boolean;
  wholeMolecules: boolean;
  window: Window;
  eps: number;
  hysteresis: number;
  holdWindow: number;
  // The largest visible geometry rule's max_distance (§1.4).
  maxDistance: number;
}

// The window's bounds shifted by the margins, per axis: the hold bounds (band), the start bounds (eps), each with the half-open
// form a center takes on a periodic axis.
interface Bounds {
  lowH: Vec3;
  highH: Vec3;
  highHc: Vec3;
  lowS: Vec3;
  highS: Vec3;
  highSc: Vec3;
}

function boundsOf(window: Window, eps: number, band: Vec3): Bounds {
  const axes = (make: (axis: number) => number): Vec3 => [make(0), make(1), make(2)];
  return {
    lowH: axes((a) => window.low[a] - band[a]),
    highH: axes((a) => window.high[a] + band[a]),
    highHc: axes((a) => window.high[a] + band[a] - 2 * eps),
    lowS: axes((a) => window.low[a] - eps),
    highS: axes((a) => window.high[a] + eps),
    highSc: axes((a) => window.high[a] + eps - 2 * eps),
  };
}

function nearInteger(v: number): boolean {
  return Math.abs(v - Math.round(v)) < NEAR;
}

// One frame's inputs of a unit's test.
interface Tested {
  k: number;
  frame: StreamFrame;
  bounds: Bounds | null;
  band: Vec3;
  reuseRanges: boolean;
}

export class ImageUnits {
  // Every unit made so far: the atoms placed alone first, then the fragments as they appear.
  readonly units: Unit[] = [];
  // The units touched on a frame, for the placement of their images.
  readonly touched = new Map<number, number[]>();
  // Frames before this one are read.
  rawDone = 0;
  tested = 0;
  private readonly groupMembers: Int32Array[];
  private readonly centered: number[];
  private readonly unitOfAtom: Int32Array;
  private readonly fragments = new Map<number, Unit>();
  private readonly fragmentsOfGroup = new Map<number, Unit[]>();
  private version: PartitionVersion | null = null;
  // Each unit's ranges (twelve) and floors (three) on the frame before.
  private state = new Int32Array(0);
  private readonly scratch = new Int32Array(RANGE_WORDS);
  // For each unit, three intervals in which none of the integer ranges can change.
  private interiors = new Float64Array(0);
  private previousBand: Vec3 | null = null;

  constructor(
    private readonly input: ImageInput,
    private readonly runs: ImageRuns,
  ) {
    const { context, wholeMolecules } = input;
    const byGroup = membersByGroup(context.group, context.groups.length);
    this.groupMembers = byGroup.map((list) => Int32Array.from(list));
    const plan = unitPlan(context, wholeMolecules, byGroup);
    this.centered = plan.centered;
    this.unitOfAtom = new Int32Array(context.atomCount).fill(-1);
    for (const atom of plan.alone) {
      this.addUnit({ key: atom, centered: false, members: Int32Array.of(atom) });
      this.unitOfAtom[atom] = this.units.length - 1;
    }
  }

  private addUnit(own: { key: number; centered: boolean; members: Int32Array }): Unit {
    const id = this.units.length;
    const unit = newUnit({ id, ...own });
    this.units.push(unit);
    // A single preview tests the frame once, so it has no previous boundary state.
    if (this.input.standalone) return unit;
    if (STATE_WORDS * (id + 1) > this.state.length) this.state = grown(this.state, STATE_WORDS * (id + 1));
    if (INTERIOR_WORDS * (id + 1) > this.interiors.length)
      this.interiors = grown(this.interiors, INTERIOR_WORDS * (id + 1));
    return unit;
  }

  // Reads the frames before `through`, in order.
  advance(through: number, frames: FrameBuffer, partition: PartitionStream): void {
    for (; this.rawDone < through; this.rawDone++) {
      const k = this.rawDone;
      const frame = frames.at(k);
      const version = partition.versionAt(k);
      if (version !== this.version) this.repartition(version);
      for (const { atom } of frame.farChanges) {
        const at = this.unitOfAtom[atom];
        if (at >= 0) this.units[at].dirty = true;
      }
      const band = edgeBand(frame.lattice, this.input.eps, this.input.hysteresis, this.input.maxDistance);
      const bounds = this.input.standalone ? null : boundsOf(this.input.window, this.input.eps, band);
      this.tested += this.units.length;
      const reuseRanges = this.previousBand !== null && sameVec(this.previousBand, band);
      this.previousBand = band;
      const tested = { k, frame, bounds, band, reuseRanges };
      for (const unit of this.units) {
        if (bounds === null) this.slow(unit, tested);
        else if (unit.centered) this.testFragment(unit, tested);
        else this.testAlone(unit, tested);
      }
      this.runs.endFrame(k + 1);
    }
  }

  // The partition changed: the fragments of each centered group it changed are made again, the ones that are gone have no members.
  private repartition(version: PartitionVersion): void {
    const before = this.version;
    this.version = version;
    for (const g of this.centered) {
      const members = this.groupMembers[g];
      if (before !== null && !groupChanged(before, version, members)) continue;
      const parts = new Map<number, number[]>();
      for (const atom of members) {
        const key = version.atoms[atom];
        const list = parts.get(key) ?? [];
        parts.set(key, list);
        list.push(atom);
      }
      const known = this.fragmentsOfGroup.get(g) ?? [];
      this.fragmentsOfGroup.set(g, known);
      for (const unit of known) {
        if (!parts.has(unit.key) && unit.members.length > 0) {
          unit.members = new Int32Array(0);
          unit.dirty = true;
        }
      }
      for (const [key, list] of parts) {
        let unit = this.fragments.get(key);
        if (unit === undefined) {
          unit = this.addUnit({ key, centered: true, members: Int32Array.from(list) });
          this.fragments.set(key, unit);
          known.push(unit);
        } else if (unit.members.length !== list.length || list.some((atom, i) => (unit as Unit).members[i] !== atom)) {
          unit.members = Int32Array.from(list);
          unit.dirty = true;
        }
        for (const atom of list) this.unitOfAtom[atom] = unit.id;
      }
    }
  }

  // An atom placed alone: its position is its fraction and t(k).
  private testAlone(unit: Unit, at: Tested): void {
    const { frame } = at;
    const atom = unit.members[0];
    if (frame.far[atom] === 1) {
      if (unit.dirty) this.slow(unit, at);
      return;
    }
    const x0 = frame.fractions[3 * atom] + frame.translation[0];
    const x1 = frame.fractions[3 * atom + 1] + frame.translation[1];
    const x2 = frame.fractions[3 * atom + 2] + frame.translation[2];
    this.test(unit, at, [x0, x1, x2]);
  }

  // A fragment: its position is the mean of its live members' p + o, and t(k).
  private testFragment(unit: Unit, at: Tested): void {
    const { frame } = at;
    const { offset } = this.input.context;
    let live = 0;
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    for (const atom of unit.members) {
      if (frame.far[atom] === 1) continue;
      live += 1;
      s0 += frame.fractions[3 * atom] + offset[3 * atom];
      s1 += frame.fractions[3 * atom + 1] + offset[3 * atom + 1];
      s2 += frame.fractions[3 * atom + 2] + offset[3 * atom + 2];
    }
    if (live === 0) {
      if (unit.dirty || unit.valid) this.slow(unit, at);
      return;
    }
    const x0 = s0 / live + frame.translation[0];
    const x1 = s1 / live + frame.translation[1];
    const x2 = s2 / live + frame.translation[2];
    this.test(unit, at, [x0, x1, x2]);
  }

  // The unit's ranges on this frame against the frame before's: the full tests run when anything moved or is near a boundary.
  private test(unit: Unit, at: Tested, x: Vec3): void {
    const [x0, x1, x2] = x;
    const { window } = this.input;
    const { scratch, state } = this;
    const base = STATE_WORDS * unit.id;
    const interior = INTERIOR_WORDS * unit.id;
    const { interiors } = this;
    if (
      at.reuseRanges &&
      unit.valid &&
      !unit.dirty &&
      at.k < unit.expiry &&
      interiors[interior] < x0 &&
      x0 < interiors[interior + 1] &&
      interiors[interior + 2] < x1 &&
      x1 < interiors[interior + 3] &&
      interiors[interior + 4] < x2 &&
      x2 < interiors[interior + 5]
    )
      return;
    const around = { centered: unit.centered, bounds: at.bounds!, interior };
    const near = this.rangesOf(0, x0, around) | this.rangesOf(1, x1, around) | this.rangesOf(2, x2, around);
    const floors = [
      window.kinds[0] === "periodic" ? Math.floor(x0) : 0,
      window.kinds[1] === "periodic" ? Math.floor(x1) : 0,
      window.kinds[2] === "periodic" ? Math.floor(x2) : 0,
    ];
    let same = unit.valid && !unit.dirty && near === 0 && at.k < unit.expiry;
    for (let i = 0; same && i < RANGE_WORDS; i++) if (scratch[i] !== state[base + i]) same = false;
    for (let i = 0; same && i < AXES; i++) if (floors[i] !== state[base + RANGE_WORDS + i]) same = false;
    if (same) return;
    for (let i = 0; i < RANGE_WORDS; i++) state[base + i] = scratch[i];
    for (let i = 0; i < AXES; i++) state[base + RANGE_WORDS + i] = floors[i];
    this.slow(unit, at);
  }

  // The ranges of shifts on one axis into the scratch array: the hold range, then the start range (first and last each); returns
  // 1 when some bound lies within NEAR of a shifted position, 0 otherwise.
  private rangesOf(axis: number, x: number, around: { centered: boolean; bounds: Bounds; interior: number }): number {
    const { centered, bounds, interior } = around;
    const inside = interior + 2 * axis;
    const out = this.scratch;
    const shiftRow = SHIFTS_PER_AXIS * axis;
    const kind = this.input.window.kinds[axis];
    if (kind === "uncut") {
      this.interiors[inside] = -Infinity;
      this.interiors[inside + 1] = Infinity;
      out.fill(0, shiftRow, shiftRow + SHIFTS_PER_AXIS);
      return 0;
    }
    if (kind === "cut") return this.cutAxis(axis, x, { bounds, inside, shiftRow });
    const holdLow = bounds.lowH[axis] - x;
    const startLow = bounds.lowS[axis] - x;
    const highHold = centered ? bounds.highHc[axis] : bounds.highH[axis];
    const highStart = centered ? bounds.highSc[axis] : bounds.highS[axis];
    const holdHigh = highHold - x;
    const startHigh = highStart - x;
    out[shiftRow] = Math.ceil(holdLow);
    out[shiftRow + 1] = centered ? Math.ceil(holdHigh) - 1 : Math.floor(holdHigh);
    out[shiftRow + 2] = Math.ceil(startLow);
    out[shiftRow + 3] = centered ? Math.ceil(startHigh) - 1 : Math.floor(startHigh);
    const near = nearInteger(holdLow) || nearInteger(startLow) || nearInteger(holdHigh) || nearInteger(startHigh);
    // Each range can change at bound minus an integer. The wrap can change at an integer.
    // Stay away from both by the boundary tolerance and the roundoff in the subtraction.
    const margin =
      NEAR +
      8 *
        Number.EPSILON *
        Math.max(
          Math.abs(x),
          Math.abs(highHold),
          Math.abs(highStart),
          Math.abs(bounds.lowH[axis]),
          Math.abs(bounds.lowS[axis]),
        );
    const floor = Math.floor(x);
    this.interiors[inside] = near
      ? Infinity
      : margin +
        Math.max(
          floor,
          bounds.lowH[axis] - out[shiftRow],
          highHold - out[shiftRow + 1] - 1,
          bounds.lowS[axis] - out[shiftRow + 2],
          highStart - out[shiftRow + 3] - 1,
        );
    this.interiors[inside + 1] = near
      ? -Infinity
      : Math.min(
          floor + 1,
          bounds.lowH[axis] - out[shiftRow] + 1,
          highHold - out[shiftRow + 1],
          bounds.lowS[axis] - out[shiftRow + 2] + 1,
          highStart - out[shiftRow + 3],
        ) - margin;
    return near ? 1 : 0;
  }

  private cutAxis(
    axis: number,
    x: number,
    { bounds, inside, shiftRow }: { bounds: Bounds; inside: number; shiftRow: number },
  ): number {
    this.interiors[inside] = Infinity;
    this.interiors[inside + 1] = -Infinity;
    const { lowH, highH, lowS, highS } = bounds;
    this.scratch[shiftRow] = lowH[axis] <= x && x <= highH[axis] ? 0 : 1;
    this.scratch[shiftRow + 1] = 0;
    this.scratch[shiftRow + 2] = lowS[axis] <= x && x <= highS[axis] ? 0 : 1;
    this.scratch[shiftRow + 3] = 0;
    return Number(
      Math.abs(x - lowH[axis]) < NEAR ||
        Math.abs(x - highH[axis]) < NEAR ||
        Math.abs(x - lowS[axis]) < NEAR ||
        Math.abs(x - highS[axis]) < NEAR,
    );
  }

  // The full tests of a unit on a frame (run-images.ts candidatesOf), and what they change: its raw runs and its snapshot.
  private slow(unit: Unit, at: Pick<Tested, "k" | "frame" | "band">): void {
    const { k, frame, band } = at;
    const { context, window, eps } = this.input;
    const members = Array.from(unit.members);
    const cell = { lattice: frame.lattice, translation: frame.translation };
    const found = candidatesOf({ key: unit.key, members, centered: unit.centered }, frame, frame.far, context, cell, {
      window,
      eps,
      band,
    });
    const dirty = unit.dirty;
    unit.dirty = false;
    unit.valid = found !== null;
    if (found === null) unit.far = true;
    else {
      if (unit.far) unit.farEnd = k;
      unit.far = false;
    }
    this.setRuns(unit, k, found?.tests ?? []);
    const wrap: Vec3 = found === null ? [0, 0, 0] : wrapOf(found.position, window);
    const last = unit.snaps[unit.snaps.length - 1];
    const live = found !== null;
    const changed =
      last === undefined || last.live !== live || last.members !== unit.members || !sameVec(last.wrap, wrap);
    if (changed) {
      unit.snaps.push({ from: k, members: unit.members, wrap, live });
    }
    if (changed || dirty) {
      const touched = this.touched.get(k) ?? [];
      this.touched.set(k, touched);
      touched.push(unit.id);
    }
  }

  // Unchanged ranges preserve all start/hold decisions, up to the first expiry in the band.
  private setRuns(unit: Unit, k: number, tests: readonly ShiftTest[]): void {
    const { holdWindow } = this.input;
    const now = new Set<number | bigint>();
    unit.expiry = Infinity;
    for (const test of tests) {
      const key = shiftIdentity(test.shift);
      const old = unit.open.find((run) => run.key === key);
      const last = old?.lastStart === Infinity ? k - 1 : (old?.lastStart ?? -Infinity);
      const age = test.holds ? k - last : Infinity;
      if (!windowedHold(test.starts, age, holdWindow)) continue;
      const run = old ?? this.runs.open(unit, test.shift, k);
      run.lastStart = test.starts ? Infinity : last;
      if (!test.starts) unit.expiry = Math.min(unit.expiry, last + holdWindow);
      now.add(key);
    }
    for (const run of [...unit.open]) if (!now.has(run.key)) this.runs.close(unit, run, k);
  }
}

function wrapOf(position: Vec3, window: Window): Vec3 {
  return [0, 1, 2].map((axis) => (window.kinds[axis] === "periodic" ? -Math.floor(position[axis]) : 0)) as Vec3;
}

function sameVec(a: Vec3, b: Vec3): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}
