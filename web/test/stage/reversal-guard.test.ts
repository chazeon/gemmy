import { expect, it } from "vitest";
import { ReversalGuard } from "@/view/render/reversal-guard";

it("counts only reversals in the trailing window and holds after the third", () => {
  const guard = new ReversalGuard();
  expect(guard.accept(0, 1)).toBe(true);
  expect(guard.accept(1000, -1)).toBe(true);
  expect(guard.accept(9500, 1)).toBe(true);
  expect(guard.accept(10_000, 1)).toBe(true);
  expect(guard.accept(11_000, -1)).toBe(true);
  expect(guard.locked).toBe(false);
  expect(guard.accept(12_000, 1)).toBe(true);
  expect(guard.locked).toBe(true);
  expect(guard.accept(30_000, -1)).toBe(false);
  guard.reset();
  expect(guard.accept(31_000, -1)).toBe(true);
});
