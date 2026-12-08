// The normalizer: the composing module over the ids, positions, unwrap and atom-table modules.
// `normalizeHead` reads frame 1 of a decoded run and fixes what every later frame is held to (the context); `normalizeBatch`
// turns the frames of a decoded run into model frames, one after another, carrying the last frame in the state so a read can
// go from one batch, or one header run, to the next. Every failure is a valid prefix plus an indexed failure.
// The batch entries (normalizeDecodedBatch, normalizeIndependentBatch, carryNormalizedBatch) are what the read and the parse
// call: a batch normalized in file order from the state, a batch normalized apart from the read, and a batch carried on from the
// state before it.
import { type AtomTable } from "@/core/model/atoms";
import { type InputConvention } from "@/core/model/config";
import { type Cell, type Frame, type FramePositions, type NativeBatch } from "@/core/model/frames";
import { type AtomId, type Bool3, type FrameIndex, type Vec3 } from "@/core/model/ids";
import { type ReadFailure, type ReadNote } from "@/core/model/trajectory";
import {
  type BatchHeader,
  type DecodedFrames,
  type DecodedRun,
  type DecodeResult,
  type NormalizationChoices,
  type NormalizeContext,
  type NormalizeState,
} from "../read-types";
import { type NeighborSource, type Structure } from "../structure";
import { type BondRuleWindow, unwrapForestOf } from "../unwrap-forest";
import { atomTableOf } from "./atom-table";
import { type IdFailure, type IdIndex, idIndexOf, placeRows } from "./ids";
import { cellOf, cellRule, isExact, madeUpCell, sourceFractions, storedPositions } from "./positions";
import { batchOffset, carriedInto, unwrapFrame, unwrapStep } from "./unwrap";

// The part of a config the read needs. The compile config (build/config/config.ts SceneConfig) has this shape.
export interface ConfigChoices {
  readonly cell: { readonly periodic?: readonly boolean[] | null };
  readonly input: { readonly convention: InputConvention | null };
  readonly bonds: readonly {
    readonly a: string;
    readonly b: string;
    readonly min_distance: number;
    readonly max_distance: number;
  }[];
}

export function normalizationChoices(config: ConfigChoices): NormalizationChoices {
  const periodic = config.cell.periodic ?? null;
  return {
    periodic: periodic === null ? null : [periodic[0], periodic[1], periodic[2]],
    convention: config.input.convention,
    bondRules: config.bonds.map(
      (rule): BondRuleWindow => ({ a: rule.a, b: rule.b, min: rule.min_distance, max: rule.max_distance }),
    ),
  };
}

// How a neighbor source is made for the forest. The page's is the wasm one; a test hands in a fake.
export type NeighborSourceMaker = (structure: Structure, periodic: Bool3) => NeighborSource;

type HeadResult =
  | { context: NormalizeContext; frame: Frame; state: NormalizeState; notes: ReadNote[]; structure: Structure }
  | { failure: ReadFailure };

// Frame 1 of a run: its id index, the atom table, the cell kind (the file's, else a box made up
// around the atoms, R27), the resolved periodic axes (the config's, else the file's; a made-up box is open on every axis),
// the convention, and the unwrap forest. Frame 1 is taken as read even when wrapped (R17). `structure` is frame 1 as the
// compile reads it (exact fractions, not stored); the forest reads the same structure. The caller gives the neighbor source
// (the page's is neighbors.ts's, a test's a fake).
export function normalizeHead(
  run: DecodedRun,
  choices: NormalizationChoices,
  name: string,
  neighbors: NeighborSourceMaker,
): HeadResult {
  const { frames, header } = run;
  const count = header.atomCount;
  let ids: IdIndex | null = null;
  if (frames.ids !== null) {
    const index = idIndexOf(frames.ids, count);
    if ("kind" in index) return failed(0, index);
    ids = index;
  }
  const own = cellOf(frames, 0);
  const cell = own ?? madeUpCell(frames, 0, count);
  const periodic: Bool3 =
    own === null ? [false, false, false] : (choices.periodic ?? [!!frames.pbc[0], !!frames.pbc[1], !!frames.pbc[2]]);
  const convention = choices.convention ?? "wrapped";
  const exact = canonicalFractions(run, 0, cell, null);
  const positions = storedPositions(exact, new Int32Array(exact.length), periodic);
  const atoms = atomTableOf(run);
  const frame = frameOf(frames, 0, 0, cell, positions);
  const structure = structureOf(name, atoms, exact, cell, frames, own !== null);
  const forest = unwrapForestOf(structure, neighbors(structure, periodic), choices.bondRules);
  const context: NormalizeContext = {
    atoms,
    ids,
    names: frames.names === null ? null : frames.names.slice(0, count),
    cellKind: own === null ? "made-up" : "file",
    madeUpBox: own === null ? cell : null,
    periodic,
    convention,
    forest,
  };
  return { context, frame, state: { last: frame, lastExact: frame }, notes: [], structure };
}

function failed(index: FrameIndex, failure: IdFailure): { failure: ReadFailure } {
  return { failure: { frame: index, stage: "normalize", text: `frame ${index + 1}: ${failure.text}` } };
}

// normalizeDecodedBatch with the frames kept native (R24.2): each with its origin, wrapped fractions and image flags.
export interface NativeBatchInput {
  decoded: DecodeResult;
  first: FrameIndex;
  context: NormalizeContext;
  state: NormalizeState;
}

export function normalizeDecodedNative({ decoded, first, context, state }: NativeBatchInput): {
  frames: Frame[];
  state: NormalizeState;
  failure: ReadFailure | null;
} {
  const run = normalizeRuns(decoded.runs, first, context, state);
  return { frames: run.frames, state: run.state, failure: run.failure ?? decoded.failure };
}

// normalizeIndependentBatch with the frames kept native (R24.2).
export function normalizeIndependentNative(
  decoded: DecodeResult,
  first: FrameIndex,
  context: NormalizeContext,
): NativeBatch | undefined {
  if (decoded.failure !== null) return undefined;
  const exactness = new Set(decoded.runs.map((run) => isExact(run.header, context.convention)));
  if (exactness.size !== 1) return undefined;
  const exact = exactness.has(true);
  const run = normalizeRuns(decoded.runs, first, context, { last: null, lastExact: null });
  if (run.failure !== null) return undefined;
  const { frames } = run;
  if (frames.length === 0) return undefined;
  if (!exact && frames.some((frame) => !sameCell(frame.cell, frames[0].cell))) return undefined;
  // The first frame has passed the normalizer, so it passes the check that finds its fractions.
  const moved = exact ? null : (movedFractions(decoded.runs[0], 0, context) as { moved: Float64Array }).moved;
  return { frames, last: frames[frames.length - 1], exact, moved };
}

// carryNormalizedBatch for a native batch (R24.2): the whole cells are added to each frame's image flags.
export function carryNativeBatch(
  batch: NativeBatch,
  state: NormalizeState,
  context: NormalizeContext,
): { offset: Int32Array | null; state: NormalizeState } | undefined {
  const carried = carriedBatch(batch, state, context);
  if (carried?.offset) for (const frame of batch.frames) addFlags(frame, carried.offset);
  return carried;
}

// The whole cells a batch is moved by to carry on from the state before it, and the state after it; the frames are not moved.
function carriedBatch(
  batch: Pick<NativeBatch, "last" | "moved">,
  state: NormalizeState,
  context: NormalizeContext,
): { offset: Int32Array | null; state: NormalizeState } | undefined {
  // An exact batch is anchored, so no frame before it moves it; its first frame is what the batch's own unwrap took it as.
  if (batch.moved === null) return { offset: null, state: { last: batch.last, lastExact: batch.last } };
  const before = state.last as Frame;
  if (!sameCell(before.cell, batch.last.cell)) return undefined;
  const previous = carriedInto(
    before.cell,
    unwrappedFractions(before),
    batch.last.cell,
    new Float64Array(batch.moved.length),
  );
  const unwrapped = unwrapStep(previous, batch.moved, context.periodic, context.forest);
  const cells = batchOffset(unwrapped, batch.moved);
  if (cells.every((count) => count === 0))
    return { offset: null, state: { last: batch.last, lastExact: state.lastExact } };
  const { fractions, imageFlags } = batch.last.positions;
  const flags = imageFlags.map((flag, k) => flag + cells[k]);
  const last: Frame = { ...batch.last, positions: { fractions, imageFlags: flags } };
  return { offset: cells, state: { last, lastExact: state.lastExact } };
}

// The frames of a decoded batch's runs, normalized in file order from `state`, each run from the state the one before it left. Its
// result is the frames before the first failure, the state after them, and that failure (null when none).
function normalizeRuns(
  runs: readonly DecodedRun[],
  first: FrameIndex,
  context: NormalizeContext,
  state: NormalizeState,
): { frames: Frame[]; state: NormalizeState; failure: ReadFailure | null } {
  const frames: Frame[] = [];
  let at = first;
  for (const run of runs) {
    const result = normalizeBatch(run, at, context, state);
    frames.push(...result.frames);
    state = result.state;
    if (result.failure !== null) return { frames, state, failure: result.failure };
    at += run.frames.count;
  }
  return { frames, state, failure: null };
}

// The frames of a run, normalized one after another from frame index `first`. A frame at or before the state's last frame is
// already normalized and is passed over, so the batch that holds frame 1 can be given whole. The first failing frame ends
// the batch, with the frames before it kept and the state at the last of them.
export function normalizeBatch(
  run: DecodedRun,
  first: FrameIndex,
  context: NormalizeContext,
  state: NormalizeState,
): { frames: Frame[]; state: NormalizeState; notes: ReadNote[]; failure: ReadFailure | null } {
  const { frames: decoded, header } = run;
  const done: Frame[] = [];
  const notes: ReadNote[] = [];
  let current = state;
  for (let f = 0; f < decoded.count; f++) {
    const index = first + f;
    if (current.last !== null && index <= current.last.index) continue;
    const checked = movedFractions(run, f, context);
    if ("text" in checked) {
      return {
        frames: done,
        state: current,
        notes,
        failure: { frame: index, stage: "normalize", text: `frame ${index + 1}: ${checked.text}` },
      };
    }
    const { cell, moved } = checked;
    const exact = isExact(header, context.convention);
    let unwrapped = moved;
    if (!exact && current.last !== null) {
      const result = unwrapFrame(
        current.last.cell,
        unwrappedFractions(current.last),
        cell,
        moved,
        context.periodic,
        context.forest,
      );
      unwrapped = result.unwrapped;
      if (result.halfCell.length > 0) notes.push({ kind: "half-cell", frame: index, atoms: result.halfCell });
    }
    if (checked.ignored) notes.push({ kind: "cell-ignored", frame: index });
    const frame = frameOf(
      decoded,
      f,
      index,
      cell,
      storedPositions(moved, batchOffset(unwrapped, moved), context.periodic),
    );
    done.push(frame);
    current = { last: frame, lastExact: exact ? frame : current.lastExact };
  }
  return { frames: done, state: current, notes, failure: null };
}

// The cells added to a native frame's image flags, per atom and axis.
function addFlags(frame: Frame, offset: Int32Array): void {
  const { imageFlags } = frame.positions;
  for (let k = 0; k < imageFlags.length; k++) imageFlags[k] += offset[k];
}

function sameCell(a: Cell, b: Cell): boolean {
  return a.lattice.every((value, k) => value === b.lattice[k]) && a.origin.every((value, k) => value === b.origin[k]);
}

// Frame f of a run as it comes to the unwrap: its cell as the model keeps it, whether that cell was ignored (R29), and its
// fractions of that cell in canonical atom order, moved to it from its own cell when the model's is the made-up box. Or the
// text of what differs from frame 1 (checkFrame).
export function movedFractions(
  run: DecodedRun,
  f: number,
  context: NormalizeContext,
): { cell: Cell; ignored: boolean; moved: Float64Array } | { text: string } {
  const checked = checkFrame(run.frames, run.header, f, context);
  if ("text" in checked) return checked;
  const { cell, ownCell, placed } = checked;
  const u = canonicalFractions(run, f, ownCell ?? cell, placed);
  return { cell, ignored: checked.ignored, moved: ownCell === null ? u : carriedInto(ownCell, u, cell, u) };
}

// The inputs of frameWithCells: frame f of a run, its index in the file, the normalizer's context, and its whole cells (3 per atom).
export interface FrameWithCells {
  readonly run: DecodedRun;
  readonly f: number;
  readonly index: FrameIndex;
  readonly context: NormalizeContext;
  readonly cells: Int32Array;
}

// Frame f of a run with its whole cells given: the frame as the normalizer stores it, from its own bytes (movedFractions) and the
// cells the image events give at its index. Nothing before the frame is read (the events carry the unwrap). Or the failure of
// what differs from frame 1.
export function frameWithCells(input: FrameWithCells): { frame: Frame } | { failure: ReadFailure } {
  const { run, f, index, context, cells } = input;
  const checked = movedFractions(run, f, context);
  if ("text" in checked)
    return { failure: { frame: index, stage: "normalize", text: `frame ${index + 1}: ${checked.text}` } };
  const positions = storedPositions(checked.moved, cells, context.periodic);
  return { frame: frameOf(run.frames, f, index, checked.cell, positions) };
}

// R16, R29 and the cell for frame f: the frame's cell as the model keeps it (its own, or the made-up box), the own cell when
// the frame's positions are measured in it but the model's cell is the box (R29 "ignored"), whether that was ignored, and the
// place of each row. Or the text of what differs.
function checkFrame(
  frames: DecodedFrames,
  header: BatchHeader,
  f: number,
  context: NormalizeContext,
): { cell: Cell; ownCell: Cell | null; ignored: boolean; placed: Int32Array | null } | { text: string } {
  const count = context.atoms.count;
  if (header.atomCount !== count) return { text: `it has ${header.atomCount} atoms, not frame 1's ${count}` };
  let placed: Int32Array | null = null;
  if (context.ids !== null) {
    if (frames.ids === null) return { text: "it has no ids, and frame 1 has" };
    const placing = placeRows(context.ids, frames.ids, count * f, count);
    if (placing !== null && "kind" in placing) return { text: placing.text };
    placed = placing;
  }
  const changed = firstChange(frames, f, count, context, placed);
  if (changed !== null) return { text: changed };
  const own = cellOf(frames, f);
  const rule = cellRule(context.cellKind, own);
  if (rule === "missing") return { text: "it has no cell, and frame 1 has one" };
  if (rule === "ignored") return { cell: context.madeUpBox as Cell, ownCell: own, ignored: true, placed };
  return { cell: own ?? (context.madeUpBox as Cell), ownCell: null, ignored: false, placed };
}

// The first atom of frame f whose name or type is not frame 1's, where the format stores them per frame.
function firstChange(
  frames: DecodedFrames,
  f: number,
  count: number,
  context: NormalizeContext,
  placed: Int32Array | null,
): string | null {
  const { atoms } = context;
  const perFrame = (length: number | undefined) => length === count * frames.count;
  const names = perFrame(frames.names?.length) ? frames.names : null;
  const types = perFrame(frames.types?.length) ? frames.types : null;
  let found: { atom: AtomId; what: string } | null = null;
  for (let row = 0; row < count; row++) {
    const atom = placed === null ? row : placed[row];
    if (found !== null && atom > found.atom) continue;
    const name = names?.[count * f + row];
    const type = types?.[count * f + row];
    if (name !== undefined && context.names !== null && name !== context.names[atom]) {
      found = { atom, what: `its name from ${context.names[atom]} to ${name}` };
    } else if (type !== undefined && atoms.type !== null && type !== atoms.type[atom]) {
      found = { atom, what: `its type from ${atoms.type[atom]} to ${type}` };
    }
  }
  if (found === null) return null;
  const id = atoms.sourceId === null ? "" : ` (id ${atoms.sourceId[found.atom]})`;
  return `atom ${found.atom}${id} changed ${found.what}`;
}

// Frame f's fractions of `cell` in canonical atom order: read in the decoder's row order, then each row moved to its atom.
function canonicalFractions(run: DecodedRun, f: number, cell: Cell, placed: Int32Array | null): Float64Array {
  const { frames, header } = run;
  const rows = new Float64Array(3 * header.atomCount);
  sourceFractions(frames, header, f, cell, rows);
  if (placed === null) return rows;
  const atoms = new Float64Array(rows.length);
  for (let row = 0; row < placed.length; row++) {
    const atom = 3 * placed[row];
    atoms[atom] = rows[3 * row];
    atoms[atom + 1] = rows[3 * row + 1];
    atoms[atom + 2] = rows[3 * row + 2];
  }
  return atoms;
}

// The frame's unwrapped fractions: its fraction plus its image flag, per axis.
function unwrappedFractions(frame: Frame): Float64Array {
  const { fractions, imageFlags } = frame.positions;
  const unwrapped = new Float64Array(fractions.length);
  for (let k = 0; k < unwrapped.length; k++) unwrapped[k] = fractions[k] + imageFlags[k];
  return unwrapped;
}

function frameOf(frames: DecodedFrames, f: number, index: FrameIndex, cell: Cell, positions: FramePositions): Frame {
  return {
    index,
    cell,
    rawPbc: [!!frames.pbc[3 * f], !!frames.pbc[3 * f + 1], !!frames.pbc[3 * f + 2]],
    timestep: frames.timesteps === null ? null : frames.timesteps[f],
    positions,
  };
}

// Frame 1 as the Structure the compile and the neighbor source read: the atom table's elements and labels, frame 1's cell and
// its exact fractions (sourceFractions, as read), and the residue each atom's residue record starts at. A made-up box carries
// its corner and no periodic axis (the head's rule).
function structureOf(
  name: string,
  atoms: AtomTable,
  fractions: Float64Array,
  cell: Cell,
  frames: DecodedFrames,
  own: boolean,
): Structure {
  const { lattice } = cell;
  return {
    comment: name,
    lattice: [
      [lattice[0], lattice[1], lattice[2]],
      [lattice[3], lattice[4], lattice[5]],
      [lattice[6], lattice[7], lattice[8]],
    ],
    pbc: own ? [!!frames.pbc[0], !!frames.pbc[1], !!frames.pbc[2]] : [false, false, false],
    madeUpCorner: own ? null : ([cell.origin[0], cell.origin[1], cell.origin[2]] as Vec3),
    origin: [frames.origin[0], frames.origin[1], frames.origin[2]],
    atoms: Array.from({ length: atoms.count }, (_, atom) => ({
      element: atoms.element[atom],
      styleKey: atoms.label[atom],
      fractional: Array.from(fractions.subarray(3 * atom, 3 * atom + 3)) as Vec3,
      residue:
        atoms.residue !== null && atoms.residue[atom] >= 0 ? atoms.residues[atoms.residue[atom]].firstAtom : undefined,
    })),
    partial: [],
  } as Structure;
}
