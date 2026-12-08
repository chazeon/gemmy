// The interval engine's oracle (docs/plans/phase-4-engine-review.md, step 1) run against today's production path: every fixture is
// built to trigger one counterexample of the review's record table (or one of the extra cases), and for each the production stream,
// applied with `applyDelta` and with `RunStore`, equals the per-frame compile on every history-off prefix, the settled run equals
// `compileRun` with history on at the same h and m, and the edits equal a fresh compile. The harness is `test/support/run-oracle.ts`;
// step 4 runs the same cases (`ORACLE_CASES`) against its producers.
import { describeOracle, describeTriggers, PRODUCTION } from "../support/run-oracle";
import { ORACLE_CASES } from "../support/run-oracle-cases";

describeTriggers(ORACLE_CASES);
describeOracle(ORACLE_CASES, PRODUCTION);
