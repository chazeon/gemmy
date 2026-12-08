// The normalizer's unwrap (read/structure/normalize/unwrap.ts) on the geometry fixtures' numbers: a cell that changes (box-flip,
// changing-cell), a pair only a config rule bonds (rule-only-bond), a molecule across a face, a bond that jumps (half-cell),
// an open axis, and the forest without rules.
import { describe, expect, it } from "vitest";
import { type Cell } from "@/core/model/frames";
import { carriedInto, HALF_CELL_WARNING, unwrapFrame } from "@/read/structure/normalize/unwrap";
import { type NeighborSource, type Structure } from "@/read/structure/structure";
import { type BondRuleWindow, unwrapForestOf } from "@/read/structure/unwrap-forest";

const cellOf = (lattice: number[]): Cell => ({ lattice: Float64Array.from(lattice), origin: new Float64Array(3) });
const cubic = (length: number) => cellOf([length, 0, 0, 0, length, 0, 0, 0, length]);
const ALL: [boolean, boolean, boolean] = [true, true, true];

// A structure of atoms with these elements, and a neighbor source that gives the listed pairs (index, index, distance).
function molecules(elements: string[], pairs: [number, number, number][]) {
  const structure = {
    atoms: elements.map((element) => ({ element, styleKey: element, fractional: [0, 0, 0] })),
  } as unknown as Structure;
  const source = {
    symbols: elements,
    labels: elements,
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
  return { structure, source };
}

const ARGON_RULE: BondRuleWindow = { a: "Ar", b: "Ar", min: 2.5, max: 4.0 };
const near = (values: Float64Array, expected: number[]) => {
  expected.forEach((value, k) => {
    expect(values[k]).toBeCloseTo(value, 10);
  });
};

describe("carriedInto", () => {
  it("keeps the Cartesian position across a tilt flip (box-flip)", () => {
    const before = cellOf([10, 0, 0, 4.9, 10, 0, 0, 0, 10]);
    const after = cellOf([10, 0, 0, -5.1, 10, 0, 0, 0, 10]);
    near(carriedInto(before, Float64Array.of(0.2, 0.7, 0.5), after, new Float64Array(3)), [0.9, 0.7, 0.5]);
  });

  it("follows a cell origin", () => {
    const before = { lattice: cubic(10).lattice, origin: Float64Array.of(-5, 0, 0) };
    near(carriedInto(before, Float64Array.of(0.5, 0.5, 0.5), cubic(10), new Float64Array(3)), [0, 0.5, 0.5]);
  });
});

describe("unwrapFrame", () => {
  it("does not jump a cell when LAMMPS flips the tilt (box-flip)", () => {
    const { structure, source } = molecules(["Ar"], []);
    const forest = unwrapForestOf(structure, source, []);
    const before = cellOf([10, 0, 0, 4.9, 10, 0, 0, 0, 10]);
    const after = cellOf([10, 0, 0, -5.1, 10, 0, 0, 0, 10]);
    const { unwrapped, halfCell } = unwrapFrame(
      before,
      Float64Array.of(0.2, 0.7, 0.5),
      after,
      Float64Array.of(0.9, 0.7, 0.5),
      ALL,
      forest,
    );
    near(unwrapped, [0.9, 0.7, 0.5]);
    expect(halfCell).toEqual([]);
  });

  it("steps through the new cell when the box grows (changing-cell)", () => {
    const { structure, source } = molecules(["Ar"], []);
    const forest = unwrapForestOf(structure, source, []);
    const { unwrapped } = unwrapFrame(
      cubic(10),
      Float64Array.of(0.5, 0.5, 0.5),
      cubic(11),
      Float64Array.of(0.5, 0.5, 0.5),
      ALL,
      forest,
    );
    near(unwrapped, [0.5, 0.5, 0.5]);
  });

  it("walks a pair only a config rule bonds as one molecule (rule-only-bond)", () => {
    const { structure, source } = molecules(["Ar", "Ar"], [[0, 1, 3.0]]);
    const first = Float64Array.of(0.1, 0.5, 0.5, 0.4, 0.5, 0.5);
    const second = Float64Array.of(0.56, 0.5, 0.5, 0.92, 0.5, 0.5);
    const withRule = unwrapForestOf(structure, source, [ARGON_RULE]);
    near(unwrapFrame(cubic(10), first, cubic(10), second, ALL, withRule).unwrapped, [0.56, 0.5, 0.5, 0.92, 0.5, 0.5]);
    const alone = unwrapForestOf(structure, source, []);
    expect(unwrapFrame(cubic(10), first, cubic(10), second, ALL, alone).unwrapped[3]).toBeCloseTo(-0.08, 10);
  });

  it("matches a rule by label as well as by element, in either order", () => {
    const { structure, source } = molecules(["Ar", "Ar"], [[0, 1, 3.0]]);
    const labeled = { ...source, labels: ["Ar1", "Ar2"] } as unknown as NeighborSource;
    const rule = { a: "Ar2", b: "Ar1", min: 2.5, max: 4.0 };
    expect(unwrapForestOf(structure, labeled, [rule]).parent).toEqual(Int32Array.of(-1, 0));
    expect(unwrapForestOf(structure, labeled, [{ ...rule, max: 2.9 }]).parent).toEqual(Int32Array.of(-1, -1));
  });

  it("keeps a molecule split across a face whole (molecule-across-face)", () => {
    const { structure, source } = molecules(["C", "C"], [[0, 1, 1.4]]);
    const forest = unwrapForestOf(structure, source, []);
    const first = Float64Array.of(0.92, 0.5, 0.5, 0.06, 0.5, 0.5);
    const { unwrapped } = unwrapFrame(
      cubic(10),
      first,
      cubic(10),
      Float64Array.of(0.02, 0.5, 0.5, 0.16, 0.5, 0.5),
      ALL,
      forest,
    );
    near(unwrapped, [1.02, 0.5, 0.5, 0.16, 0.5, 0.5]);
  });

  it("names the atom of a bond that jumps (dissociation)", () => {
    const { structure, source } = molecules(["C", "C"], [[0, 1, 1.4]]);
    const forest = unwrapForestOf(structure, source, []);
    const before = Float64Array.of(0.4, 0.5, 0.5, 0.54, 0.5, 0.5);
    const apart = unwrapFrame(
      cubic(10),
      before,
      cubic(10),
      Float64Array.of(0.4, 0.5, 0.5, 0.85, 0.5, 0.5),
      ALL,
      forest,
    );
    expect(apart.halfCell).toEqual([1]);
    const stretched = unwrapFrame(
      cubic(10),
      before,
      cubic(10),
      Float64Array.of(0.4, 0.5, 0.5, 0.7, 0.5, 0.5),
      ALL,
      forest,
    );
    expect(stretched.halfCell).toEqual([]);
    expect(HALF_CELL_WARNING).toBe(0.25);
  });

  it("takes an open axis as read and ignores it for the half-cell note", () => {
    const { structure, source } = molecules(["C", "C"], [[0, 1, 1.4]]);
    const forest = unwrapForestOf(structure, source, []);
    const before = Float64Array.of(0.4, 1.5, 0.5, 0.54, 1.6, 0.5);
    const { unwrapped, halfCell } = unwrapFrame(
      cubic(10),
      before,
      cubic(10),
      Float64Array.of(0.4, 0.2, 0.5, 0.54, 0.9, 0.5),
      [true, false, true],
      forest,
    );
    near(unwrapped, [0.4, 0.2, 0.5, 0.54, 0.9, 0.5]);
    expect(halfCell).toEqual([]);
  });
});

describe("unwrapForestOf", () => {
  it("is the same with no rules, or with a rule the default windows already cover", () => {
    const { structure, source } = molecules(
      ["C", "C", "C"],
      [
        [0, 1, 1.4],
        [1, 2, 1.4],
        [0, 2, 2.4],
      ],
    );
    const plain = unwrapForestOf(structure, source, []);
    const covered = unwrapForestOf(structure, source, [{ a: "C", b: "C", min: 1.0, max: 1.5 }]);
    expect(Array.from(plain.parent)).toEqual([-1, 0, 1]);
    expect(covered).toEqual(plain);
  });
});
