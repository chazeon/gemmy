// The address writer and decoder (web/src/build/selection/address.ts) over the hand-built scene: each instance's address
// comes back to the same instance, a link to a periodic copy reopens on that copy, and the links that changes 22 retires
// clear the selection.
import { describe, expect, it } from "vitest";
import { addressOf, type Decoded, decodeAddress } from "@/build/selection/address";
import { scene } from "./fixture";

const BOND_56 = "5@0,0,0|6@0,0,0|0";
const BOND_56_COPY = "5@0,0,0|6@1,0,0|0";
const BOND_56_RULE_1 = "5@0,0,0|6@0,0,0|1";

describe("the address round trip", () => {
  it("writes an atom as its ref and reads it back", () => {
    const doc = scene();
    expect(addressOf(doc, "atoms", "5@0,0,0")).toBe("atom 5");
    expect(decodeAddress("atom 5", doc)).toEqual({ collection: "atoms", entity: "5", instance: "5@0,0,0" });
  });

  it("writes a bond with its endpoints' refs and reads it back", () => {
    const doc = scene();
    expect(addressOf(doc, "bonds", BOND_56)).toBe("bond 5 6");
    expect(decodeAddress("bond 5 6", doc)).toEqual({ collection: "bonds", entity: "5|6|0,0,0|0", instance: BOND_56 });
  });

  it("writes a polyhedron with its center's ref and its stored name, and reads it back, a name with spaces included", () => {
    const doc = scene();
    expect(addressOf(doc, "polyhedra", "5@0,0,0|1|0|0")).toBe("polyhedron 5 Fe O6");
    expect(decodeAddress("polyhedron 5 Fe O6", doc)).toEqual({
      collection: "polyhedra",
      entity: "5|1",
      instance: "5@0,0,0|1|0|0",
    });
    expect(decodeAddress("polyhedron 5 FeO6", doc)?.instance).toBe("5@0,0,0|0|0|0");
  });

  it("reads back each addressed instance of the fixture that is first of its own kind", () => {
    const doc = scene();
    for (const [collection, instance] of [
      ["atoms", "5@0,0,0"],
      ["atoms", "6@0,0,0"],
      ["bonds", BOND_56],
      ["bonds", BOND_56_COPY],
      ["polyhedra", "5@0,0,0|0|0|0"],
    ] as const) {
      const address = addressOf(doc, collection, instance);
      expect(address).not.toBeNull();
      expect(decodeAddress(address!, doc)?.instance).toBe(instance);
    }
  });

  it("writes a bond's endpoints in their stored order, whatever the key's order", () => {
    const doc = scene();
    const reversed = {
      ...doc,
      bonds: [{ ...doc.bonds[0]!, points: [doc.bonds[0]!.points[1], doc.bonds[0]!.points[0]] as [string, string] }],
    };
    expect(addressOf(reversed, "bonds", BOND_56)).toBe("bond 6 5");
  });

  it("writes nothing for an instance the document does not have", () => {
    const doc = scene();
    expect(addressOf(doc, "atoms", "9@0,0,0")).toBeNull();
    expect(addressOf(doc, "bonds", "5@0,0,0|7@0,0,0|0")).toBeNull();
    expect(addressOf(doc, "polyhedra", "7@0,0,0|0|0|0")).toBeNull();
  });
});

describe("a link to a periodic copy", () => {
  it("reopens on the copy, which is not first in pickable order", () => {
    const doc = scene();
    const copy = decodeAddress("atom 6+1_0_0", doc);
    expect(copy?.instance).toBe("6@1,0,0");
    expect(doc.atoms.findIndex((atom) => atom.key === "6@1,0,0")).toBeGreaterThan(
      doc.atoms.findIndex((atom) => atom.key === "6@0,0,0"),
    );
    expect(decodeAddress("bond 5 6+1_0_0", doc)?.instance).toBe(BOND_56_COPY);
  });

  it("writes the copy's own refs, so the link names the copy and not the first image", () => {
    expect(addressOf(scene(), "bonds", BOND_56_COPY)).toBe("bond 5 6+1_0_0");
  });
});

describe("links that clear", () => {
  it("clears a v5 bond link written in the other order (change 22)", () => {
    const doc = scene();
    expect(decodeAddress("bond 6 5", doc)).toBeNull();
    expect(decodeAddress("bond 6+1_0_0 5", doc)).toBeNull();
  });

  it("clears a ring or centroid link that names a v5 point id (change 22)", () => {
    const doc = scene();
    expect(decodeAddress("bond p3 5", doc)).toBeNull();
    expect(decodeAddress("bond 5 p3", doc)).toBeNull();
    expect(decodeAddress("atom p3", doc)).toBeNull();
  });

  it("clears an atom image that is not drawn", () => {
    expect(decodeAddress("atom 9", scene())).toBeNull();
  });

  it("clears a text that is no address", () => {
    expect(decodeAddress("cluster 5 6", scene())).toBeNull();
    expect(decodeAddress("atom", scene())).toBeNull();
  });
});

describe("two rules on one pair", () => {
  it("resolve to the first in pickable order", () => {
    const doc = scene();
    expect(doc.bonds.find((bond) => bond.key === BOND_56_RULE_1)).toBeDefined();
    const found: Decoded | null = decodeAddress("bond 5 6", doc);
    expect(found?.instance).toBe(BOND_56);
    expect(found?.entity).toBe("5|6|0,0,0|0");
  });

  it("give the second rule the same address, so it cannot be reached from its link", () => {
    expect(addressOf(scene(), "bonds", BOND_56_RULE_1)).toBe("bond 5 6");
  });
});
