// Test-only (the interval engine's oracle cases): every case of the oracle, for the production producer today and the interval
// engine's producers later (docs/plans/phase-4-engine-review.md, step 1).
import { type OracleCase } from "./run-oracle";
import { atomCases } from "./run-oracle-cases-atoms";
import { cellCases } from "./run-oracle-cases-cells";
import { solidCases } from "./run-oracle-cases-solids";

export const ORACLE_CASES: readonly OracleCase[] = [...atomCases(), ...solidCases(), ...cellCases()];
