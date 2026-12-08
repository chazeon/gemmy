// The atom-identity module (web/src/read/structure/atom-identity.ts): a ref is read and written the same way both ways, and a
// reference that is not an index or an image is refused. Each test is written so that two hand-written copies disagreeing
// would fail it.
import { describe, expect, it } from "vitest";
import { parseSiteRef, SelectionError, siteRef } from "@/read/structure/atom-identity";

describe("refs", () => {
  it("reads a bare index and an image", () => {
    expect(parseSiteRef(5)).toEqual([5, null]);
    expect(parseSiteRef("5")).toEqual([5, null]);
    expect(parseSiteRef("5+1_0_-1")).toEqual([5, [1, 0, -1]]);
  });

  it("refuses a reference that is not an index or an image", () => {
    for (const bad of ["x", "5+1_0", "5+a_b_c", ""]) expect(() => parseSiteRef(bad)).toThrow(SelectionError);
  });

  it("writes the shift from the wrapped atom, and a zero shift is the bare index", () => {
    expect(siteRef({ index: 5, shift: [1, 0, -1] }, [0, 0, 0])).toBe("5+1_0_-1");
    expect(siteRef({ index: 5, shift: [2, 1, 0] }, [1, 1, 0])).toBe("5+1_0_0");
    expect(siteRef({ index: 5, shift: [3, 0, 0] }, [3, 0, 0])).toBe("5");
  });

  it("round trips: a ref read back is written the same", () => {
    for (const ref of ["5", "5+1_0_-1", "12+0_0_2"]) {
      const [index, shift] = parseSiteRef(ref);
      expect(siteRef({ index, shift: shift ?? [0, 0, 0] }, [0, 0, 0])).toBe(ref);
    }
  });
});
