// GEMMY_COVERAGE=1: the coverage run (docs/testing.md "Coverage"). Read by the test object, the global setup (the coverage
// build of the viewer) and the merged report. Unset, nothing is collected.
export const COVERAGE_ENABLED = process.env.GEMMY_COVERAGE === "1";
