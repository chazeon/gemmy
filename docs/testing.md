# Testing

How gemmy is tested, which test goes where, what to run when, and the rules every test keeps. Read this before writing,
moving or running tests.

## Test kinds

| Kind | Runner | Where | What it is for |
|---|---|---|---|
| Python | pytest | `tests/<area>/test_*.py` | the Python package: CLI, compile, readers, scene and settings contracts, Blender render glue |
| Python–TS parity | pytest | `tests/<area>/test_ts_*.py` that compare both | the two compilers, readers and scanners agree; these stay in pytest |
| TypeScript unit | Vitest | `web/test/<area>/*.test.ts` | TS logic, in-process: readers, compile, bake, playback, UI models, CPU sets |
| Browser | Playwright Test | `web/e2e/*.spec.ts` | what only a browser has: layout, real input, the page's wiring across modules, real-frame timing |

Some TS tests still run through the Python bridge (`tests/ts_bundle.py`, `tests/viewer_bundle.py`,
bundles in `web/test/entries/`); each moves to Vitest with its entry, and the bridge goes when its last user moves. A test
that needs two node processes stays in pytest (`tests/<area>/test_ts_chemfiles.py`, the regression for the old shared temp file).

### Where tests live

Tests are grouped by area. A pytest file sits in `tests/<area>/`, a Vitest file in `web/test/<area>/`, where `<area>` is
the area in [tests/areas.toml](../tests/areas.toml) that lists it. The folder is named after the area; the `py-` prefix
is dropped (`py-readers` is `readers/`) except where a viewer area has the same name (`py-compile`, `py-config`,
`py-render` keep it). `always/` holds the static checks every run includes. Each area's test list is its folder glob
(`"web/test/engine/**"`), so a new test file goes in its area's folder and needs no row in the map.

Two kinds of file stay out of the area folders. A file two areas both use (the golden test, the flat cloud test)
sits in one area's folder, and the other area lists it by path. Helpers stay where they are: `tests/*.py` that are not
tests (`conftest.py`, `golden.py`, `ts_bundle.py`, ...), `web/test/support/`, `web/test/entries/`, `web/test/fixtures/`.
Helpers are imported by module name (pytest's `pythonpath` includes `tests/`).

### Placing a new test

- It reads a computed answer (colors, counts, parsed atoms, a config edit, a decision) → Vitest, not the browser.
- It needs layout, real pointer or keyboard input, focus, a download, a worker in the page, or real frames → Playwright,
  and one thin "wiring" test per feature is enough when the logic itself is covered in Vitest.
- It checks what an image looks like → assert the state that produces it (a DOM attribute, computed style, draw or
  instance count, material color, uniform) instead of pixels. Pixels only when the image itself is the subject (a shader
  regression), with a tolerance and one reference GPU.
- It compares Python with TS → a parity test in pytest.

## Commands

    scripts/check.sh                    # format, lint, types, main pytest, Vitest (the viewer is built first)
    scripts/check.sh --browser          # also the Playwright suite
    scripts/check.sh --browser-only     # only the Playwright suite (viewer still built): a branch that changes only browser tests
    scripts/check.sh --browser --no-timing   # leave out the timing tests (explicit opt-out)
    scripts/check.sh --timing-only      # only the timing tests (on demand)
    scripts/check.sh --slow             # also the heavy examples and hosted site build (pytest -m slow), and the scanner tests at GEMMY_SCAN_EXAMPLES=3000
    scripts/check.sh --blender          # the real-Blender suite (bpy, separate Python 3.13 environment)
    scripts/check.sh --affected[=<ref>] [--browser]   # only the tests the change affects (default ref release-2)
    npm --prefix web test               # Vitest only
    npm --prefix web run e2e            # Playwright only
    uv run pytest -q tests/<area>/test_<name>.py    # one pytest file

The desktop runner (owner's Linux box, untracked script in the main checkout):

    bash .claude/tools/remote-check.sh <worktree> --browser [--browser-only]

It copies the worktree to the desktop. Browser runs use the one-slot queue (`TS_SOCKET=/tmp/gemmy-check.tsp`), and non-browser runs execute directly. It prints a `phase <name> <n>s` line per step and a runner total, and exits with the check's real status. Read the summary lines
(`passed`, `failed`, `flaky`, `check exit status`), not the exit code alone.

## Test selection

| When | Run |
|---|---|
| Iterating on a change | the area's tests only, on the Mac: its Vitest files, its pytest files, its Playwright spec |
| Before merging a branch | one check on the desktop with `--affected` (below): only the affected tests; a shared change makes it the full check. A change to `check.sh` itself is shared, so its branch runs full |
| After merging into the integration branch | one full check, everything: the safety net |
| A batch of independent green branches | merge them together, one full check, land; a red names its branch by its test files |

**Affected tests.** `scripts/check.sh --affected[=<ref>]` runs only the tests a change affects. The change is the committed
diff `<ref>...HEAD` (default ref `release-2`) plus the uncommitted and untracked files. The map is `tests/areas.toml`:
each area lists its `sources`, the areas it `depends_on`, and the pytest, Vitest and Playwright files that prove it. `tests/always/test_affected.py` checks the dependency map, and `tests/always/test_ts_boundaries.py` checks source imports against the layers in `docs/architecture.md`. `tests/always/test_positional_params.py` holds the rule that no function takes more than three positional parameters. Its allowlists record each listed function's positional count and only shrink: a count may not grow, and it must be lowered when the function shrinks (the TypeScript side runs under node).
`scripts/affected.py` takes
the changed areas and every area that depends on them, and prints the files each runner gets; a changed test file always
runs. Lint, types and the viewer build always run. Vitest and pytest run only the selected files, and Playwright only the
selected specs (with `--browser`). A UI change therefore never runs the scanner, reader, compile or parity tests.

Two cases run the full check instead: a file in `[shared]` (the build, `check.sh`, the test infrastructure,
the scene and settings contracts, the worker protocol, `web/vendor/`, the package and lock files), and a file no area
owns. A new source or test file needs a map change only if no existing glob covers it: `tests/always/test_affected.py` fails until it is listed. `--affected` is an
explicit opt-in; the default is the full check.

**The default is the full check.** Leaving anything out is always an explicit flag, chosen by whoever runs it (owner,
2026-12-01): a small change opts out on purpose, never by default.

**Timing tests** (tagged `@timing`, run in the Playwright `timing` project): the seven tests whose assertion depends on real elapsed time or frame intervals. They run with `--browser` or `--browser-only` unless `--no-timing` is set. `--no-timing` leaves them out (iterating on a
change that cannot affect frame pacing); `--timing-only` runs only them (chasing a pacing regression). A branch that
touches `render/`, `playback/`, the player bar, the trajectory runtime or the e2e harness never uses `--no-timing` for its
pre-merge check, and the check after every merge is always full.

## Test rules

- **Wait on state, never on time.** `expect(...).toPass()` / `expect.poll` on the state the next step reads. A
  `waitForTimeout` only when elapsed time is what is tested, with a comment saying so.
- **No wall-clock limit as a pass condition.** Assert complexity by counting work (a spy on the call that would repeat),
  and prove the count fails on the old code. Timing belongs in benchmarks.
- **Control time in unit tests** with fake timers (`vi.useFakeTimers()`), never the real clock.
- **Small and independent.** Each test reaches its own starting state on a fresh page; one slow step fails one test.
- **Deadlines are set in `web/playwright.config.ts`** (60 s per test, 20 s per `expect`) for the slowest machine. A blown
  deadline means something is stuck, never that the machine was busy.
- **A test that passes only on retry is a defect.** Root-cause it the same day; never raise a timeout to hide it.
- **Write nothing outside the run's output folder.** Downloads via `page.waitForEvent("download")` into
  `testInfo.outputPath()`; the global teardown fails the run if `~/Downloads` gained a file. Temp files are removed.
- **Tests import the real types** (worker messages, page test hooks), so drift fails at type-check time.
- **Coverage before deletion.** Moving or deleting a test needs a row per old test in `web/e2e/MIGRATED.md` (or the
  move's commit message) naming what covers it now. A test that asserts nothing (an empty loop) is deleted, not kept.
- **Synthetic data only** in `tests/fixtures/` and `web/test/`; never research data.

## Machines

- **Mac** (development): single test files, Vitest, lint and types. At most one Chrome suite at a time.
- **Desktop** (Linux, 8 P-cores + 12 E-cores, RTX 4090): every full check, through the runner and its queue. Never kill
  processes by name, pattern or port; never touch the owner's own Chromium.
- **CPU pinning** (Linux only, env overrides win): `GEMMY_PIN=0` turns it off; `GEMMY_TIMING_CPUS`,
  `GEMMY_BROWSER_CPUS`, `GEMMY_TIMING_WORKERS`, `GEMMY_BROWSER_WORKERS`, `MAIN_CPUS`, `MAIN_WORKERS`, `VITEST_WORKERS`
  (Vitest's `--maxWorkers`, default 4: unset, it starts one per CPU and took 33 s in a full run where it takes 2 s alone). The layout
  (`web/e2e/support/cpu-sets.ts`): the timing project on P-cores 0-7 with 4 workers; the default project (16 workers),
  main pytest (10 workers), Vitest, lint and types share CPUs 8-27.

## Coverage

On demand only: it is not in `scripts/check.sh`, and nothing in the normal check changes or slows down without its
variables. It is slower than a check (the browser runs instrumented, so the timing tests measure the instrumentation).

    npm --prefix web run coverage                    # Python–TS bridge, Vitest and Playwright with coverage, then the merged report
    npm --prefix web run coverage -- e2e/trajectory.spec.ts:485   # arguments after -- go to Playwright
    uv run pytest --cov=gemmy --cov-report=html:coverage/python --cov-report=term   # Python, separately

`npm --prefix web run coverage` prints each phase's wall time and exit status, then the summary: statements, branches,
functions and lines per area of `web/src` (its band and area, as `build/config` or `view/page`; a file directly in a band, `core/errors.ts`, is its own area), with the total. Its phases run in this order: the bridge (the
Python tests that run TypeScript in node, below), Vitest, Playwright, then the report. It exits with the first failing
phase's status; the report is written either way.

- **TypeScript** (`web/src/**/*.{ts,tsx}`, merged): three sources. The Vitest suite, in-process (`web/coverage/vitest/`). The
  Playwright suite: each page of a test, and each web worker those pages start, with Chromium's V8 precise coverage
  through the page's CDP session. Each worker's own workers are covered too, one level down each: the parse pool
  (`parse-worker.ts`) is started by the motion worker. The page's session and
  each worker's session auto-attach (`Target.setAutoAttach`, flattened off: Playwright's CDP session cannot address a
  flattened child). A worker that ends another (the motion worker ends its parse workers when a read ends) first has
  its coverage taken: a hook in the worker's `Worker.prototype.terminate` (coverage only, at most 3 s) waits for the
  take. The takes of one worker script add up (each take resets the counts). The entries go to `web/coverage/e2e-raw/`
  (one file per test; each script's source once, under `web/coverage/e2e-raw/sources/`). The bridge: the Python parity tests
  (`tests/*/test_*.py` that import `ts_bundle` or `viewer_bundle`) run the TypeScript in node; under the variable each node
  process writes its V8 data to `web/coverage/bridge-raw/`, and each bundle is kept in `web/coverage/bridge-bundles/` with
  an inline source map (`tests/node_coverage.py`). The merged report is `web/coverage/report/index.html`, with
  `lcov.info` and `coverage-summary.json` beside it.
- **Python** (`src/gemmy`): pytest-cov, its own report in `coverage/python/index.html` (repo root) and the terminal
  summary. Not merged with the TypeScript report.
- Each suite's raw data is under `web/coverage/` or `coverage/`, both ignored by git. `GEMMY_COVERAGE=1` alone turns
  the coverage on in each suite: Vitest adds the V8 collection, Playwright collects and builds the coverage viewer
  (`build.mjs` unminified with inline source maps, in the run's folder; `GEMMY_VIEWER_DIR` points `gemmy view` at it),
  and the bridge's node processes write V8 data. Without it the bundles are built as before (no source map) and no
  coverage file is written.
- **Not collected**: the scanner's node process (`tests/scan_cli.py`, the scan area's Python tests); a page that closes
  itself (`window.close()`); a worker the page ends before the page closes (the terminate hook runs in the workers, not
  in the page, so that worker's counts are lost; the workers a worker ends are taken). Chromium only (Firefox and WebKit
  are not a target).

## Timings

Measured on the desktop on 2026-12-01 (release-2 at b7981850). Full check 76 s, phases side by side after a 1 s viewer build: main pytest 48 s, Vitest 33 s (1,319 tests; 2 s alone on
the Mac, so the desktop time is CPU sharing), types 11 s, Playwright timing 14 s (6), Playwright default 75 s (240, 2
skipped, 0 flaky). The runner adds about 2 s (copy, sync). The default Playwright project is the floor.

## Planned

- Delete vacuous and duplicate browser tests, and assert state instead of SVG strings.
- Move 122 logic tests from the browser suite to Vitest.
- Split the longest golden and layout runs.
- Move the parity tests' TS half to Vitest, then remove the Python bridge.

The target is about 40-45 s for the full check, and well under 20 s for an affected-only check of a typical change.

## See also

- [architecture.md](architecture.md): the areas and layers that [tests/areas.toml](../tests/areas.toml) maps tests onto.
- [ui.md](ui.md): the UI rules the browser suite holds.
- [design/read.md](design/read.md), [design/cascade.md](design/cascade.md): the parts whose fixtures are language-neutral
  JSON read by both test runners.

## References

- [plans/release-2.md](plans/release-2.md), "the browser suite moves to Playwright Test" (decided 2026-12-01): why the
  browser tests run on Playwright Test.
- [plans/release-2.md](plans/release-2.md), "TS tests on Vitest; checks run the affected tests" (decided 2026-12-01):
  why TS tests run on Vitest, why parity tests stay in pytest, and the affected-test selection.
