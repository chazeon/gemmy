// The normalizer (read/structure/normalize/normalize.ts) on hand-built decoded runs and a fake neighbor source: frame 1 as read,
// the unwrap from the frame before, anchors, rows placed by id (R16), the cell kind (R27, R29), config axes, the half-cell note
// and the state carried across batches.
import { describe, expect, it } from "vitest";
import { type Frame } from "@/core/model/frames";
import { type ReadFailure } from "@/core/model/trajectory";
import { normalizationChoices, normalizeBatch, normalizeHead } from "@/read/structure/normalize/normalize";
import {
  type BatchHeader,
  type DecodedRun,
  type NormalizationChoices,
  type NormalizeState,
} from "@/read/structure/read-types";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import { columnOfWords } from "@/read/structure/text-column";

const CUBE = [10, 0, 0, 0, 10, 0, 0, 0, 10];
const NO_CELL = new Array(9).fill(0);

interface Spec {
  frames: number[][]; // per frame, Cartesian (or scaled) coordinates in atom row order
  names?: string[];
  ids?: string[][]; // per frame, the ids as the file writes them
  lattice?: number[][]; // per frame; default the cube
  pbc?: number[];
  flags?: number[][];
  scaled?: boolean;
  wrapping?: "wrapped" | "unwrapped" | "unspecified";
  types?: number[][];
  perFrameNames?: string[][];
}

// A decoded run as an adapter gives it: only what the normalizer reads is filled.
function run(spec: Spec): DecodedRun {
  const count = spec.frames.length;
  const n = spec.frames[0].length / 3;
  const flat = <T>(rows: T[][]) => rows.flat();
  return {
    header: {
      format: "dump",
      atomCount: n,
      columns: null,
      triplet: { name: "x y z", scaled: spec.scaled ?? false, wrapping: spec.wrapping ?? "wrapped" },
      fields: {
        imageFlags: spec.flags !== undefined,
        ids: spec.ids !== undefined,
        timesteps: false,
        names: true,
        elements: false,
        types: spec.types !== undefined,
      },
    } as BatchHeader,
    frames: {
      count,
      failure: null,
      lattice: Float64Array.from(flat(spec.lattice ?? spec.frames.map(() => CUBE))),
      origin: new Float64Array(3 * count),
      pbc: Uint8Array.from(spec.pbc ?? new Array(3 * count).fill(1)),
      coords: Float64Array.from(flat(spec.frames)),
      imageFlags: spec.flags ? Int32Array.from(flat(spec.flags)) : null,
      ids: spec.ids ? columnOfWords(flat(spec.ids)) : null,
      names: spec.perFrameNames ? flat(spec.perFrameNames) : (spec.names ?? Array.from({ length: n }, () => "Ar")),
      elements: null,
      types: spec.types ? Int32Array.from(flat(spec.types)) : null,
      typeLabels: null,
      massComments: null,
      residues: null,
      residueOf: null,
      masses: null,
      partial: null,
      timesteps: null,
    },
  } as unknown as DecodedRun;
}

// A neighbor source over the atom table's own elements that gives these pairs (index, index, distance).
function fakeNeighbors(pairs: [number, number, number][] = []) {
  return (structure: Structure): NeighborSource => {
    const elements = structure.atoms.map((atom) => atom.element);
    return {
      symbols: elements,
      labels: structure.atoms.map((atom) => atom.styleKey),
      neighbors: (cutoff: number) => {
        const kept = pairs.filter(([, , d]) => d <= cutoff);
        return {
          i: Int32Array.from(kept, ([i]) => i),
          j: Int32Array.from(kept, ([, j]) => j),
          S: new Int32Array(3 * kept.length),
          d: Float64Array.from(kept, ([, , d]) => d),
        };
      },
    } as unknown as NeighborSource;
  };
}

const CHOICES: NormalizationChoices = { periodic: null, convention: null, bondRules: [] };
const PAIR_RULE = { a: "Ar", b: "Ar", min: 0, max: 3 };

function head(first: Spec, choices = CHOICES, pairs: [number, number, number][] = []) {
  const result = normalizeHead(run(first), choices, "test", fakeNeighbors(pairs));
  if ("failure" in result) throw new Error(result.failure.text);
  return result;
}

// Frame 1 from `first`, then each later run in turn, as the read does: runs hand the state on.
function normalizeAll(first: Spec, later: Spec[], choices = CHOICES, pairs: [number, number, number][] = []) {
  const opened = head(first, choices, pairs);
  let state: NormalizeState = opened.state;
  const frames: Frame[] = [opened.frame];
  const notes = [...opened.notes];
  let next = 1;
  let failure: ReadFailure | null = null;
  for (const spec of later) {
    const batch = normalizeBatch(run(spec), next, opened.context, state);
    frames.push(...batch.frames);
    notes.push(...batch.notes);
    state = batch.state;
    next += batch.frames.length;
    if (batch.failure !== null) {
      failure = batch.failure;
      break;
    }
  }
  return { context: opened.context, frames, notes, failure, state };
}

const unwrappedX = (frame: Frame, atom = 0) =>
  frame.positions.fractions[3 * atom] + frame.positions.imageFlags[3 * atom];

describe("normalizationChoices", () => {
  it("reads the axes, the convention and the bond rules from the config", () => {
    const choices = normalizationChoices({
      cell: { periodic: [true, false, true] },
      input: { convention: "unwrapped" },
      bonds: [{ a: "O", b: "H", min_distance: 0.5, max_distance: 1.2 }],
    });
    expect(choices).toEqual({
      periodic: [true, false, true],
      convention: "unwrapped",
      bondRules: [{ a: "O", b: "H", min: 0.5, max: 1.2 }],
    });
  });

  it("leaves the axes to the file when the config has none", () => {
    expect(normalizationChoices({ cell: {}, input: { convention: null }, bonds: [] }).periodic).toBeNull();
  });
});

describe("normalizeHead", () => {
  it("takes a wrapped frame 1 as read", () => {
    const { frame, context } = head({ frames: [[9.5, 5, 5, 0.5, 5, 5]] });
    expect(Array.from(frame.positions.fractions)).toEqual([0.95, 0.5, 0.5, 0.05, 0.5, 0.5].map(Math.fround));
    expect(Array.from(frame.positions.imageFlags)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(context.cellKind).toBe("file");
    expect(context.periodic).toEqual([true, true, true]);
    expect(context.convention).toBe("wrapped");
  });

  it("fails on a repeated id in frame 1", () => {
    const result = normalizeHead(
      run({ frames: [[1, 1, 1, 2, 2, 2]], ids: [["7", "7"]] }),
      CHOICES,
      "t",
      fakeNeighbors(),
    );
    expect(result).toEqual({ failure: { frame: 0, stage: "normalize", text: "frame 1: the id 7 appears twice" } });
  });

  it("keeps frame 1's rows in file order (nothing is sorted)", () => {
    const { frame, context } = head({ frames: [[1, 0, 0, 2, 0, 0]], ids: [["20", "10"]], names: ["B", "A"] });
    expect(Array.from(context.atoms.label)).toEqual(["B", "A"]);
    expect(Array.from(context.atoms.sourceId ?? [])).toEqual(["20", "10"]);
    expect(frame.positions.fractions[0]).toBeCloseTo(0.1, 6);
    expect(frame.positions.fractions[3]).toBeCloseTo(0.2, 6);
  });

  it("makes up an open box around a file with no cell (R27)", () => {
    const { frame, context } = head({ frames: [[1, 1, 1, 3, 1, 1]], lattice: [NO_CELL] });
    expect(context.cellKind).toBe("made-up");
    expect(context.periodic).toEqual([false, false, false]);
    expect(Array.from(frame.cell.origin)).toEqual([-1, -1, -1]);
    expect(Array.from(frame.cell.lattice)).toEqual([6, 0, 0, 0, 4, 0, 0, 0, 4]);
    expect(frame.positions.fractions[0]).toBeCloseTo(2 / 6, 6);
    expect(frame.positions.fractions[3]).toBeCloseTo(4 / 6, 6);
  });

  it("keeps a made-up box open when the config says periodic", () => {
    const { context } = head({ frames: [[1, 1, 1]], lattice: [NO_CELL] }, { ...CHOICES, periodic: [true, true, true] });
    expect(context.periodic).toEqual([false, false, false]);
  });

  it("folds the flags of an axis the config opens into the fraction", () => {
    const { frame, context } = head(
      { frames: [[2, 3, 4]], flags: [[1, 1, 0]] },
      { ...CHOICES, periodic: [false, true, true] },
    );
    expect(context.periodic).toEqual([false, true, true]);
    expect(Array.from(frame.positions.fractions)).toEqual([Math.fround(1.2), Math.fround(0.3), Math.fround(0.4)]);
    expect(Array.from(frame.positions.imageFlags)).toEqual([0, 1, 0]);
  });
});

describe("normalizeBatch", () => {
  it("unwraps a later wrapped frame from the frame before", () => {
    const { frames } = normalizeAll({ frames: [[9.8, 5, 5]] }, [
      {
        frames: [
          [0.2, 5, 5],
          [0.4, 5, 5],
        ],
      },
    ]);
    expect(unwrappedX(frames[0])).toBeCloseTo(0.98, 6);
    expect(unwrappedX(frames[1])).toBeCloseTo(1.02, 5);
    expect(unwrappedX(frames[2])).toBeCloseTo(1.04, 5);
    expect(frames[1].positions.imageFlags[0]).toBe(1);
    expect(frames[1].positions.fractions[0]).toBeCloseTo(0.02, 6);
  });

  it("takes an exact frame as an anchor, and unwraps the next wrapped one from it", () => {
    const first: Spec = { frames: [[9.8, 5, 5]] };
    const anchor: Spec = { frames: [[21.5, 5, 5]], wrapping: "unwrapped" };
    const wrapped: Spec = { frames: [[1.7, 5, 5]] };
    const opened = head(first);
    const one = normalizeBatch(run(anchor), 1, opened.context, opened.state);
    expect(unwrappedX(one.frames[0])).toBeCloseTo(2.15, 6);
    expect(one.state.lastExact).toBe(one.frames[0]);
    const two = normalizeBatch(run(wrapped), 2, opened.context, one.state);
    expect(unwrappedX(two.frames[0])).toBeCloseTo(2.17, 5);
    expect(two.frames[0].positions.imageFlags[0]).toBe(2);
    expect(two.state.lastExact).toBe(one.frames[0]);
  });

  it("reads an extended XYZ as exact under the unwrapped convention (R30)", () => {
    const choices: NormalizationChoices = { ...CHOICES, convention: "unwrapped" };
    const { frames } = normalizeAll(
      { frames: [[9.8, 5, 5]], wrapping: "unspecified" },
      [{ frames: [[10.2, 5, 5]], wrapping: "unspecified" }],
      choices,
    );
    expect(unwrappedX(frames[1])).toBeCloseTo(1.02, 5);
  });

  it("places shuffled rows by id", () => {
    const { frames, failure } = normalizeAll({ frames: [[1, 0, 0, 2, 0, 0]], ids: [["1", "2"]], names: ["A", "B"] }, [
      { frames: [[2.1, 0, 0, 1.1, 0, 0]], ids: [["2", "1"]], names: ["B", "A"] },
    ]);
    expect(failure).toBeNull();
    expect(frames[1].positions.fractions[0]).toBeCloseTo(0.11, 6);
    expect(frames[1].positions.fractions[3]).toBeCloseTo(0.21, 6);
  });

  it("fails on a missing id and keeps the frames before it", () => {
    const first: Spec = { frames: [[1, 0, 0, 2, 0, 0]], ids: [["1", "2"]], names: ["A", "B"] };
    const { frames, failure } = normalizeAll(first, [
      {
        frames: [
          [1, 0, 0, 2, 0, 0],
          [1, 0, 0, 2, 0, 0],
        ],
        ids: [
          ["1", "2"],
          ["1", "3"],
        ],
        names: ["A", "B"],
      },
    ]);
    expect(frames).toHaveLength(2);
    expect(failure).toEqual({ frame: 2, stage: "normalize", text: "frame 3: frame 1's ids do not include 3" });
  });

  it("fails on a repeated id", () => {
    const { failure } = normalizeAll({ frames: [[1, 0, 0, 2, 0, 0]], ids: [["1", "2"]] }, [
      { frames: [[1, 0, 0, 2, 0, 0]], ids: [["2", "2"]] },
    ]);
    expect(failure?.text).toBe("frame 2: the id 2 appears twice");
  });

  it("fails when the atom count changes", () => {
    const { frames, failure } = normalizeAll({ frames: [[1, 0, 0, 2, 0, 0]] }, [{ frames: [[1, 0, 0]] }]);
    expect(frames).toHaveLength(1);
    expect(failure).toEqual({ frame: 1, stage: "normalize", text: "frame 2: it has 1 atoms, not frame 1's 2" });
  });

  it("names the first atom whose name changed", () => {
    const { failure } = normalizeAll({ frames: [[1, 0, 0, 2, 0, 0]], perFrameNames: [["A", "B"]] }, [
      { frames: [[1, 0, 0, 2, 0, 0]], perFrameNames: [["A", "C"]] },
    ]);
    expect(failure?.text).toBe("frame 2: atom 1 changed its name from B to C");
  });

  it("names the first atom whose type changed", () => {
    const { failure } = normalizeAll({ frames: [[1, 0, 0, 2, 0, 0]], types: [[1, 2]] }, [
      { frames: [[1, 0, 0, 2, 0, 0]], types: [[1, 3]] },
    ]);
    expect(failure?.text).toBe("frame 2: atom 1 changed its type from 2 to 3");
  });

  it("fails on a frame with no cell when frame 1 has one (R29)", () => {
    const { frames, failure } = normalizeAll({ frames: [[1, 0, 0]] }, [{ frames: [[1, 0, 0]], lattice: [NO_CELL] }]);
    expect(frames).toHaveLength(1);
    expect(failure).toEqual({ frame: 1, stage: "normalize", text: "frame 2: it has no cell, and frame 1 has one" });
  });

  it("ignores a cell that appears after a cell-less frame 1, with a note (R29)", () => {
    const { frames, notes, context } = normalizeAll({ frames: [[1, 1, 1, 3, 1, 1]], lattice: [NO_CELL] }, [
      { frames: [[1, 1, 1, 3, 1, 1]], lattice: [CUBE] },
    ]);
    expect(notes).toEqual([{ kind: "cell-ignored", frame: 1 }]);
    expect(frames[1].cell).toBe(context.madeUpBox);
    expect(frames[1].positions.fractions[0]).toBeCloseTo(2 / 6, 6);
  });

  it("takes an ignored frame's scaled positions through its own cell into the made-up box", () => {
    const { frames } = normalizeAll({ frames: [[1, 1, 1, 3, 1, 1]], lattice: [NO_CELL] }, [
      { frames: [[0.1, 0.1, 0.1, 0.3, 0.1, 0.1]], lattice: [CUBE], scaled: true },
    ]);
    expect(frames[1].positions.fractions[0]).toBeCloseTo(2 / 6, 6);
    expect(frames[1].positions.fractions[3]).toBeCloseTo(4 / 6, 6);
    expect(frames[1].positions.fractions[1]).toBeCloseTo(2 / 4, 6);
  });

  it("lets an atom leave a made-up box without wrapping it", () => {
    const { frames } = normalizeAll({ frames: [[1, 1, 1, 3, 1, 1]], lattice: [NO_CELL] }, [
      { frames: [[1, 1, 1, 8, 1, 1]], lattice: [NO_CELL] },
    ]);
    expect(frames[1].positions.fractions[3]).toBeCloseTo(9 / 6, 6);
    expect(frames[1].positions.imageFlags[3]).toBe(0);
  });

  it("names the atoms of a bond that jumps about a cell (half-cell)", () => {
    const { notes, frames } = normalizeAll(
      { frames: [[5, 5, 5, 6, 5, 5]] },
      [{ frames: [[5, 5, 5, 9, 5, 5]] }],
      { ...CHOICES, bondRules: [PAIR_RULE] },
      [[0, 1, 1]],
    );
    expect(notes).toEqual([{ kind: "half-cell", frame: 1, atoms: [1] }]);
    expect(frames).toHaveLength(2);
  });

  it("gives the same frames from two batches as from one", () => {
    const first: Spec = { frames: [[9.5, 5, 5, 9.7, 5, 5]], names: ["Ar", "Ar"] };
    const rest = [
      [9.7, 5, 5, 9.9, 5, 5],
      [9.9, 5, 5, 0.1, 5, 5],
      [0.1, 5, 5, 0.3, 5, 5],
    ];
    const options = [{ ...CHOICES, bondRules: [PAIR_RULE] }, [[0, 1, 0.2]] as [number, number, number][]] as const;
    const one = normalizeAll(first, [{ frames: rest, names: ["Ar", "Ar"] }], ...options);
    const two = normalizeAll(
      first,
      [
        { frames: rest.slice(0, 1), names: ["Ar", "Ar"] },
        { frames: rest.slice(1), names: ["Ar", "Ar"] },
      ],
      ...options,
    );
    expect(two.frames).toEqual(one.frames);
    expect(two.state).toEqual(one.state);
  });

  it("passes over the frames the head already normalized", () => {
    const spec: Spec = {
      frames: [
        [1, 0, 0],
        [2, 0, 0],
      ],
    };
    const opened = head(spec);
    const batch = normalizeBatch(run(spec), 0, opened.context, opened.state);
    expect(batch.frames.map((f) => f.index)).toEqual([1]);
  });
});
