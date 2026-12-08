import { type Shift } from "@/build/rules/lattice";
import { type RunFrame } from "./run-images";

// The distance of atoms i and j on frame k at image shift S (Float64, from the frame's fractions).
export function pairDistance(
  { fractions, lattice }: RunFrame,
  { i, j, S }: { i: number; j: number; S: Shift },
): number {
  const a = 3 * i;
  const b = 3 * j;
  const x = fractions[b] + S[0] - fractions[a];
  const y = fractions[b + 1] + S[1] - fractions[a + 1];
  const z = fractions[b + 2] + S[2] - fractions[a + 2];
  return Math.hypot(
    x * lattice[0] + y * lattice[3] + z * lattice[6],
    x * lattice[1] + y * lattice[4] + z * lattice[7],
    x * lattice[2] + y * lattice[5] + z * lattice[8],
  );
}
