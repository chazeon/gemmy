#!/usr/bin/env bash
# Run before every commit: format check, lint, tests. Options, in any order:
#   --blender       the real-Blender suite (pytest -m blender, bpy in a separate Python 3.13 environment)
#   --browser       the viewer in headless Chrome: the Playwright suite (web/e2e), its two projects as two runs. The full
#                   suite, timing tests included, unless one of the two options below leaves something out
#   --no-timing     --browser without the timing project: only the default project. For iterating on small changes
#   --timing-only   only the timing project (the viewer is still built): no lint, main pytest, Vitest or default project.
#                   For chasing a pacing regression on demand. Cannot be combined with --no-timing
#   --browser-only  only the browser phase (the viewer is still built): no lint or main tests. For a branch that changes
#                   only browser tests or their specs. Combines with --no-timing (default project only)
#   --slow          the heavy examples and the hosted site build (pytest -m slow, about a minute)
#   --affected[=REF] only the tests the change affects (tests/areas.toml, scripts/affected.py), against REF (default
#                   release-2). Lint, types and the viewer build always run; a shared or unowned change runs the full
#                   check. Combines with --browser (its Playwright specs are affected too). Opt-in: the default is full
# Test order is shuffled by pytest-randomly under a seed the run prints; GEMMY_TEST_SEED=<seed> replays one order.
# Where taskset exists (Linux), the browser phase is pinned (web/e2e/support/cpu-sets.ts): the timing project runs on its
# reserved P-cores, and the default project runs beside the lint, Vitest and main pytest steps on the rest of the CPUs.
# Elsewhere (macOS) the steps run one after another, as the Playwright config's own worker counts run them.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

want_blender=0 want_browser=0 browser_only=0 want_slow=0 no_timing=0 timing_only=0 affected=0 affected_ref=release-2
for option in "$@"; do
  case "$option" in
    --blender) want_blender=1 ;;
    --browser) want_browser=1 ;;
    --browser-only) want_browser=1; browser_only=1 ;;
    --no-timing) want_browser=1; no_timing=1 ;;
    --timing-only) want_browser=1; timing_only=1; browser_only=1 ;;
    --slow) want_slow=1 ;;
    --affected) affected=1 ;;
    --affected=*) affected=1; affected_ref=${option#--affected=} ;;
    *) echo "check.sh: unknown option $option" >&2; exit 2 ;;
  esac
done
if (( no_timing && timing_only )); then echo "check.sh: --no-timing and --timing-only cannot be combined" >&2; exit 2; fi

# Strict mode: a missing node, fastatoms or Chrome fails the run instead of skipping (tests/strict.py). Only bpy may skip.
export GEMMY_STRICT=1
# The fastatoms group (the binding the reader tests need in strict mode). `uv run` would sync the default groups and drop
# it, so the sync happens here and UV_NO_SYNC keeps uv run from undoing it (the blender run has its own environment).
uv sync --quiet --group fastatoms
export UV_NO_SYNC=1

# The affected selection (scripts/affected.py): the test files each runner gets. A shared or unowned change prints FULL,
# and the run is the full check, exactly as without the option. The selector's summary goes to stderr, above the run.
pytest_files=() vitest_files=() e2e_specs=()
if (( affected )); then
  selection=$(uv run python scripts/affected.py "$affected_ref")
  if [[ $selection == FULL ]]; then
    echo "check.sh: --affected: a shared or unowned change, so the full check runs" >&2
    affected=0
  else
    eval "$selection"
    read -ra pytest_files <<< "$AFFECTED_PYTEST" || true
    # Vitest filters from web/, where its config is: web/test/x.test.ts is test/x.test.ts there.
    read -ra vitest_files <<< "${AFFECTED_VITEST//web\/test\//test/}" || true
    read -ra e2e_specs <<< "$AFFECTED_E2E" || true
    echo "affected: pytest ${#pytest_files[@]} files, vitest ${#vitest_files[@]} files, e2e ${#e2e_specs[@]} specs"
  fi
fi
# A runner with an empty affected list is skipped, never run as a whole: an empty argument list means every test.
runs_pytest=1 runs_vitest=1 runs_e2e=1
if (( affected )); then
  (( ${#pytest_files[@]} )) || runs_pytest=0
  (( ${#vitest_files[@]} )) || runs_vitest=0
  (( ${#e2e_specs[@]} )) || runs_e2e=0
fi

SEED=${GEMMY_TEST_SEED:-$RANDOM}
echo "test seed: $SEED"
has_node=0
if command -v node >/dev/null && command -v npm >/dev/null; then has_node=1; fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
bg_pids=()
bg_names=()

# Starts a lint, type or test step in the background. Its output goes to its own log, which is printed only on failure,
# and it writes its wall time to a file for the phase line.
background() {
  local name=$1
  shift
  (
    t0=$(date +%s)
    rc=0
    "$@" >"$tmp/$name.log" 2>&1 || rc=$?
    echo $(( $(date +%s) - t0 )) >"$tmp/$name.secs"
    exit "$rc"
  ) &
  bg_pids+=("$!")
  bg_names+=("$name")
}

# Waits for the background steps; returns 1 when any failed.
collect_background() {
  local i name failed=0 esc
  esc=$(printf '\033')
  for i in "${!bg_pids[@]}"; do
    name=${bg_names[$i]}
    if ! wait "${bg_pids[$i]}"; then
      failed=1
      echo "--- $name failed:"
      cat "$tmp/$name.log"
    else
      # A passing run prints its log only as the summary: a flaky test (passed on retry) exits 0 and shows here. Playwright
      # prints its counts indented, pytest its own line ("N passed in Ts"), Vitest its "Tests" line.
      # Vitest writes color codes even into a redirected log, so the escapes go before the match. The ESC byte is built
      # with printf: GNU and BSD sed both take it, where \x1b is not portable across the two.
      sed -E "s/$esc\[[0-9;]*m//g" "$tmp/$name.log" \
        | grep -E "^ +[0-9]+ (passed|failed|flaky|skipped|did not run)|^[0-9]+ (passed|failed)|^ +Tests +[0-9]+ (passed|failed)" \
        | sed "s/^/$name: /" || true
    fi
    echo "phase $name $(cat "$tmp/$name.secs")s"
  done
  return "$failed"
}

# The viewer's dev tools; the node tests skip without them. Every run needs them, browser-only runs included.
if [[ $has_node == 1 && ! -d web/node_modules ]]; then npm ci --prefix web; fi
# The built viewer (src/gemmy/viewer) is not committed: build it first, so the tests and the browser phase read a fresh one.
if [[ $has_node == 1 ]]; then
  t0=$(date +%s)
  npm --prefix web run build --silent
  echo "phase viewer-build $(( $(date +%s) - t0 ))s"
fi

# The CPU sets of the browser phase. PIN=1 when Linux has taskset: the timing project gets TIMING_CPUS (one worker per
# reserved core), everything else DEFAULT_CPUS. Unpinned, the variables stay empty and the browser phase runs as one run.
PIN=0 TIMING_CPUS= DEFAULT_CPUS= TIMING_WORKERS= DEFAULT_WORKERS=
if (( want_browser )); then
  if [[ $has_node == 0 ]]; then echo "check.sh: --browser needs node and npm" >&2; exit 1; fi
  cpu_sets=$(NODE_NO_WARNINGS=1 node web/e2e/support/cpu-sets.ts)
  echo "cpu sets: $cpu_sets"
  eval "$cpu_sets"
fi

# Runs its command on the main CPU set (lint, types, Vitest, main pytest) when the browser phase is pinned; elsewhere it
# just runs the command.
on_default() {
  if (( PIN )); then taskset -c "$MAIN_CPUS" "$@"; else "$@"; fi
}

# The number of CPUs in a list such as 8-27 or 0-3,9.
cpu_count() {
  local total=0 part
  local IFS=,
  for part in $1; do
    if [[ $part == *-* ]]; then total=$(( total + ${part#*-} - ${part%-*} + 1 )); else total=$(( total + 1 )); fi
  done
  echo "$total"
}

# The two Playwright projects as two runs at once: the timing project on its reserved CPUs, the default project on the
# rest. Each run has its own output, report and run folder, so the two do not collide. Their exit codes are collected
# by collect_background.
start_browser_runs() {
  local web="$PWD/web"
  # The affected specs (none in a full run) narrow both projects; --pass-with-no-tests keeps a project with no tagged
  # test in the affected set (the timing project) from failing the run.
  if (( ! no_timing && runs_e2e )); then
    background e2e-timing taskset -c "$TIMING_CPUS" \
      env GEMMY_E2E_RUN_DIR="$web/test-results/e2e-run-timing" GEMMY_E2E_REPORT=playwright-report/timing \
        GEMMY_TIMING_WORKERS="$TIMING_WORKERS" GEMMY_BROWSER_WORKERS="$DEFAULT_WORKERS" \
      npx --prefix web playwright test --config="$web/playwright.config.ts" --project=timing --pass-with-no-tests \
        --workers="$TIMING_WORKERS" --output="$web/test-results/timing" ${e2e_specs[@]+"${e2e_specs[@]}"}
  fi
  if (( ! timing_only && runs_e2e )); then
    background e2e-default taskset -c "$DEFAULT_CPUS" \
      env GEMMY_E2E_RUN_DIR="$web/test-results/e2e-run-default" GEMMY_E2E_REPORT=playwright-report/default \
        GEMMY_TIMING_WORKERS="$TIMING_WORKERS" GEMMY_BROWSER_WORKERS="$DEFAULT_WORKERS" \
      npx --prefix web playwright test --config="$web/playwright.config.ts" --project=default --pass-with-no-tests \
        --workers="$DEFAULT_WORKERS" --output="$web/test-results/default" ${e2e_specs[@]+"${e2e_specs[@]}"}
  fi
}

main_failed=0
if (( PIN )); then
  # Pinned: the lint, type, Vitest and main pytest steps run on the main CPUs beside the two Playwright runs, which never
  # touch the timing CPUs. By default the main CPUs are the default set, and the pytest workers about half its CPUs.
  # VITEST_WORKERS caps Vitest's workers (default 4): unset, Vitest starts one per visible CPU, which on the shared CPUs
  # of a full run made it take 33 s where it takes 2 s alone.
  MAIN_CPUS=${MAIN_CPUS:-$DEFAULT_CPUS}
  main_workers=${MAIN_WORKERS:-$(( $(cpu_count "$MAIN_CPUS") / 2 ))}
  (( main_workers >= 1 )) || main_workers=1
  VITEST_WORKERS=${VITEST_WORKERS:-4}
  echo "main steps: cpus $MAIN_CPUS, pytest workers $main_workers, vitest workers $VITEST_WORKERS"
  if (( browser_only == 0 )); then
    background ruff-format on_default uv run ruff format --check .
    background ruff-check on_default uv run ruff check .
    if [[ $has_node == 1 ]]; then
      background viewer-types on_default npm --prefix web run check
      background viewer-lint on_default npm --prefix web run lint
      if (( runs_vitest )); then
        background vitest on_default npm --prefix web test -- --maxWorkers="$VITEST_WORKERS" ${vitest_files[@]+"${vitest_files[@]}"}
      fi
    fi
    if (( runs_pytest )); then
      background main-pytest on_default uv run pytest -q -n "$main_workers" -p randomly --randomly-seed="$SEED" ${pytest_files[@]+"${pytest_files[@]}"}
    fi
  fi
  start_browser_runs
  collect_background || main_failed=1
  if (( main_failed )); then
    echo "check.sh: a run failed (its output is above)" >&2
    exit 1
  fi
  if (( browser_only == 0 )); then
    if [[ $has_node == 1 ]]; then
      echo "viewer: types ok, built into src/gemmy/viewer"
    else
      echo "viewer: skipped (node not found: the viewer is not built and its tests skip)"
    fi
  fi
elif (( browser_only == 0 )); then
  # Unpinned: the lint and type steps run alongside the main pytest run, as before.
  background ruff-format uv run ruff format --check .
  background ruff-check uv run ruff check .
  if [[ $has_node == 1 ]]; then
    background viewer-types npm --prefix web run check
    background viewer-lint npm --prefix web run lint
    if (( runs_vitest && affected )); then
      background vitest npm --prefix web test -- "${vitest_files[@]}"
    elif (( runs_vitest )); then
      background vitest npm --prefix web test
    fi
  fi
  t0=$(date +%s)
  if (( runs_pytest )); then
    uv run pytest -q -n auto -p randomly --randomly-seed="$SEED" ${pytest_files[@]+"${pytest_files[@]}"} || main_failed=1
    echo "phase main-pytest $(( $(date +%s) - t0 ))s"
  fi
  collect_background || main_failed=1
  if (( main_failed )); then
    echo "check.sh: the main run failed" >&2
    exit 1
  fi
  if [[ $has_node == 1 ]]; then
    echo "viewer: types ok, built into src/gemmy/viewer"
  else
    echo "viewer: skipped (node not found: the viewer is not built and its tests skip)"
  fi
fi

if (( want_blender )); then
  env -u UV_NO_SYNC UV_PROJECT_ENVIRONMENT=.venv-blender uv run --python 3.13 --group blender pytest -q -m blender
fi
if (( want_browser && ! PIN )); then
  # Unpinned: one Playwright run, which takes its worker counts from web/playwright.config.ts; the options narrow it to
  # one project.
  t0=$(date +%s)
  if (( runs_e2e )); then
    if (( timing_only )); then
      npm --prefix web run e2e -- --project=timing --pass-with-no-tests ${e2e_specs[@]+"${e2e_specs[@]}"}
    elif (( no_timing )); then
      npm --prefix web run e2e -- --project=default --pass-with-no-tests ${e2e_specs[@]+"${e2e_specs[@]}"}
    else
      npm --prefix web run e2e -- --pass-with-no-tests ${e2e_specs[@]+"${e2e_specs[@]}"}
    fi
  fi
  echo "phase e2e $(( $(date +%s) - t0 ))s"
fi
if (( want_slow )); then
  uv run pytest -q -m slow
  # The scanner differential and generator tests at 3000 examples a layout (200 in the default run).
  GEMMY_SCAN_EXAMPLES=3000 uv run pytest -q tests/scan/test_scan_differential.py tests/scan/test_scan_strategies.py
fi
