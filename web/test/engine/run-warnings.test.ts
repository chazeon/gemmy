import { expect, it } from "vitest";
import { RunWarnings } from "@/build/engine/run-warnings";

it("keeps the earliest warning across chunks and exempts far atoms on frame 1", () => {
  const warnings = new RunWarnings();
  warnings.add(90, Uint8Array.of(1, 1, 0));
  warnings.add(40, Uint8Array.of(0, 1, 0), ["Geometry warning"]);
  warnings.add(0, Uint8Array.of(1, 0, 0));
  warnings.add(20, Uint8Array.of(0, 1, 0), ["Geometry warning"]);
  expect(warnings.messages().sort()).toEqual(["Atom 1 is far outside the cell from frame 21.", "Geometry warning"]);
});
