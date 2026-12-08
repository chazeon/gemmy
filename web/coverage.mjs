// `npm --prefix web run coverage` (docs/testing.md "Coverage"): the node bridge's test files (the Python parity tests that
// run TypeScript through tests/ts_bundle.py and tests/viewer_bundle.py), then the Vitest suite and the Playwright suite,
// all with GEMMY_COVERAGE=1, then the merged report (coverage-report.mjs) and its summary per area of web/src. The report
// is written even when a suite fails; the run exits with the first failing status. Arguments after `--` go to Playwright
// (`npm --prefix web run coverage -- e2e/trajectory.spec.ts:485`). Not part of scripts/check.sh, which it never replaces.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const bin = (name) => path.join(here, "node_modules", ".bin", name);
const env = { ...process.env, GEMMY_COVERAGE: "1" };

// Runs one phase with its output shown, and prints its wall time.
function phase(name, command, args, cwd = here) {
  const started = Date.now();
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit" });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`coverage phase ${name} ${seconds}s exit ${result.status ?? "signal"}`);
  return result.status ?? 1;
}

// The bridge's test files: the Python tests that import the node bundle helpers (tests/ts_bundle.py, tests/viewer_bundle.py).
function bridgeTests() {
  const tests = path.join(root, "tests");
  return readdirSync(tests)
    .filter((name) => /^test_.*\.py$/.test(name))
    .filter((name) => /\b(ts_bundle|viewer_bundle)\b/.test(readFileSync(path.join(tests, name), "utf8")))
    .map((name) => path.join("tests", name));
}

const started = Date.now();
// Stale data must not stand in for this run's: the Vitest report, the bridge's V8 data and bundles (each of them is
// rebuilt by its phase; the Playwright raw data is cleared by its global setup).
rmSync(path.join(here, "coverage", "vitest"), { recursive: true, force: true });
rmSync(path.join(here, "coverage", "bridge-raw"), { recursive: true, force: true });
rmSync(path.join(here, "coverage", "bridge-bundles"), { recursive: true, force: true });
const statuses = [
  phase("bridge", "uv", ["run", "pytest", "-q", ...bridgeTests()], root),
  phase("vitest", bin("vitest"), ["run"]),
  phase("playwright", bin("playwright"), ["test", ...process.argv.slice(2).filter((arg) => arg !== "--")]),
];
// The merge holds every test's V8 entries and their sources at once, so it needs more heap than Node's default: the
// default heap ran out on the full browser suite (2026-12-01). 16 GB is the setting; the real need is not measured.
statuses.push(
  phase("report", process.execPath, ["--max-old-space-size=16384", path.join(here, "coverage-report.mjs")]),
);
console.log(`coverage wall time ${((Date.now() - started) / 1000).toFixed(1)}s`);
process.exitCode = statuses.find((status) => status !== 0) ?? 0;
