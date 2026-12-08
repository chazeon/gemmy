// Playwright Test for the viewer's browser suite (docs/plans/release-2.md D8). The tests are in e2e/; the hosted site is
// built once in e2e/global-setup.ts and served from the run's output folder.
import { cpus } from "node:os";
import { defineConfig } from "@playwright/test";
import { chromeLaunchOptions } from "./e2e/chrome";

const workers = Number(process.env.GEMMY_BROWSER_WORKERS) || Math.max(1, Math.floor(cpus().length / 2));

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers,
  // Deadlines, sized for the slowest machine we run on (the loaded desktop: the scheme and setup specs take about 11 s
  // in all). A blown deadline means something is stuck (a lost message, a real bug), never a busy machine: fix the test
  // or the viewer, do not raise the number. The expect deadline is the wait for one condition; the test deadline is the
  // whole test, setup included.
  timeout: 60_000,
  expect: { timeout: 20_000 },
  // Retries only detect flakiness: a test that passes on retry is reported as flaky in the summary and must be fixed.
  retries: process.env.CI ? 1 : 0,
  outputDir: "test-results",
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  // GEMMY_E2E_REPORT names the html report's folder (scripts/check.sh gives each of its two runs its own).
  reporter: [["list"], ["html", { open: "never", outputFolder: process.env.GEMMY_E2E_REPORT || "playwright-report" }]],
  use: { launchOptions: chromeLaunchOptions() },
  projects: [
    // Tests tagged @timing measure wall time, so they are kept out of the parallel run.
    { name: "default", grepInvert: /@timing/ },
    // The timing tests: one worker by default; scripts/check.sh pins them to reserved cores with GEMMY_TIMING_WORKERS.
    { name: "timing", grep: /@timing/, workers: Number(process.env.GEMMY_TIMING_WORKERS) || 1 },
  ],
});
