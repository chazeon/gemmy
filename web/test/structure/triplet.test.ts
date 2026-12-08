// The read's triplet choice (R3, chooseTriplet) and the other text formats' triplets (tripletOfFormat). What the decoder reads
// under the hidden columns is checked in decode-fastatoms.test.ts, on the geometry fixtures.
import { beforeAll, describe, expect, it } from "vitest";
import { initStructureReader } from "@/read/structure/fastatoms";
import { chooseTriplet, tripletOfFormat } from "@/read/structure/triplet";

beforeAll(async () => {
  await initStructureReader();
});

describe("chooseTriplet: R3's precedence", () => {
  const cases: [string, string[], string | null, boolean | null, string | null][] = [
    // [label, columns, name, flags, wrapping]
    [
      "xu over every other",
      ["id", "xu", "yu", "zu", "xsu", "ysu", "zsu", "x", "y", "z", "ix", "iy", "iz"],
      "xu",
      false,
      "unwrapped",
    ],
    [
      "xsu before the flagged x",
      ["id", "xsu", "ysu", "zsu", "x", "y", "z", "ix", "iy", "iz"],
      "xsu",
      false,
      "unwrapped",
    ],
    [
      "x with flags before xs with flags",
      ["id", "x", "y", "z", "ix", "iy", "iz", "xs", "ys", "zs"],
      "x",
      true,
      "wrapped",
    ],
    ["xs with flags", ["id", "xs", "ys", "zs", "ix", "iy", "iz"], "xs", true, "wrapped"],
    ["x without flags", ["id", "type", "x", "y", "z"], "x", false, "wrapped"],
    ["xs without flags", ["id", "xs", "ys", "zs"], "xs", false, "wrapped"],
    ["incomplete xu falls to x", ["id", "xu", "yu", "x", "y", "z"], "x", false, "wrapped"],
    ["incomplete xsu falls to xs", ["id", "xsu", "ysu", "xs", "ys", "zs"], "xs", false, "wrapped"],
    ["x with flags missing one column is x without flags", ["x", "y", "z", "ix", "iy"], "x", false, "wrapped"],
    ["xs with flags missing one column is xs without flags", ["xs", "ys", "zs", "ix", "iy"], "xs", false, "wrapped"],
    ["one complete triplet only is no triplet", ["id", "xu", "yu", "zu"], "xu", false, "unwrapped"],
    ["no coordinate column", ["id", "type"], null, null, null],
    ["a lone x", ["x", "y"], null, null, null],
    ["nothing", [], null, null, null],
  ];
  for (const [label, columns, name, flags, wrapping] of cases) {
    it(label, () => {
      const chosen = chooseTriplet(columns);
      if (name === null) {
        expect(chosen).toBeNull();
        return;
      }
      expect(chosen?.triplet.name).toBe(name);
      expect(chosen?.flags).toBe(flags);
      expect(chosen?.triplet.wrapping).toBe(wrapping);
    });
  }

  it("a scaled name is scaled and the unscaled one is not", () => {
    expect(chooseTriplet(["xsu", "ysu", "zsu"])?.triplet.scaled).toBe(true);
    expect(chooseTriplet(["xu", "yu", "zu"])?.triplet.scaled).toBe(false);
  });
});

describe("tripletOfFormat: the other text formats", () => {
  it("an extended XYZ pos is Cartesian and cannot say whether it is wrapped (R30)", () => {
    expect(tripletOfFormat("extxyz", "cartesian")).toEqual({ name: "pos", scaled: false, wrapping: "unspecified" });
  });

  it("a POSCAR's Direct rows are scaled and wrapped", () => {
    expect(tripletOfFormat("vasp", "direct")).toEqual({ name: "xs", scaled: true, wrapping: "wrapped" });
  });

  it("a POSCAR's Cartesian rows are not scaled and wrapped", () => {
    expect(tripletOfFormat("vasp", "cartesian")).toEqual({ name: "x", scaled: false, wrapping: "wrapped" });
  });

  it("an XDATCAR follows its rows the same way", () => {
    expect(tripletOfFormat("xdatcar", "direct")).toEqual({ name: "xs", scaled: true, wrapping: "wrapped" });
    expect(tripletOfFormat("xdatcar", "cartesian")).toEqual({ name: "x", scaled: false, wrapping: "wrapped" });
  });

  it("a CIF's sites are fractional and wrapped in the cell", () => {
    expect(tripletOfFormat("cif", "cartesian")).toEqual({ name: "xs", scaled: true, wrapping: "wrapped" });
  });

  it("a format with no triplet here gives null", () => {
    expect(tripletOfFormat("lammps-data", "cartesian")).toBeNull();
  });
});
