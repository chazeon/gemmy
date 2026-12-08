// The budgets of a structure load. A structure is read whole and capped at the scene cap (read.ts). A sidecar is a config,
// label or displacement file: small text, so each one is capped far lower, and the set is capped too. The atoms are
// counted in the unit cell: the largest committed example has about 2,000 atoms, so 200,000 leaves about a hundredfold
// margin, and a larger cell stays out of the page, whose neighbor search runs on its main thread (a window past [0, 1]
// is bounded by MAX_BOX_SITES in build/rules/lattice.ts). Pure, so the node tests cover them.
import { MEGABYTE } from "@/core/bytes/source";

export const MAX_SIDECAR_BYTES = 20 * MEGABYTE;
const MAX_SIDECARS_BYTES = 50 * MEGABYTE;
export const MAX_ATOMS_IN_PAGE = 200_000;

// The structure's atom budget: the page refuses a structure this big, whatever its window.
export function baseAtomBudgetProblem(fileName: string, atoms: number): string | null {
  if (atoms <= MAX_ATOMS_IN_PAGE) return null;
  return `${fileName} has ${atoms} atoms; the page compiles at most ${MAX_ATOMS_IN_PAGE}. Run gemmy compile.`;
}

// The sidecar budget problem, or null when the sidecars fit.
export function sidecarBudgetProblem(sizes: readonly number[]): string | null {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total <= MAX_SIDECARS_BYTES) return null;
  const totalMb = (total / MEGABYTE).toFixed(1);
  return `The dropped config and label files are ${totalMb} MB together; the page reads at most ${MAX_SIDECARS_BYTES / MEGABYTE} MB of them.`;
}
