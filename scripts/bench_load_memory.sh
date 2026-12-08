#!/usr/bin/env bash
# Load and memory benchmark of the viewer on a large LAMMPS dump (web/bench/load-memory.ts): the time of each load stage from
# the drop, Chrome's RSS peak and settled, the JS heap and ArrayBuffer backing of each page and worker, and the longest
# main-thread stall, in headless Chrome. One markdown table, the median of --repeat runs. The dump is read where it is (a
# private file is never copied); it takes the config this tool writes: types 1 Al, 2 O, 3 H, an O-H bond rule and an Al-O
# polyhedron rule. Run it alone: one Chrome, nothing heavy beside it.
#   scripts/bench_load_memory.sh DUMP [--repeat N] [--settle SECONDS] [--timeout SECONDS]
# Needs the .venv (uv sync) and web/node_modules (scripts/worktree-setup.sh). Builds the viewer when it is missing.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [[ $# -lt 1 ]]; then
  echo "usage: $0 DUMP [--repeat N] [--settle SECONDS] [--timeout SECONDS]" >&2
  exit 2
fi
if [[ ! -f src/gemmy/viewer/viewer.js ]]; then npm --prefix web run build --silent; fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# The hosted site of one committed example: its page is the viewer with the drop target, and the example is never opened.
UV_NO_SYNC=1 uv run gemmy view --hosted --structure stishovite=examples/stishovite/config.toml --out "$work/site" >&2

# The bundle goes beside web/node_modules so that playwright resolves; web/test-results/ is not committed.
mkdir -p web/test-results
bundle="web/test-results/load-memory.mjs"
web/node_modules/.bin/esbuild web/bench/load-memory.ts --bundle --platform=node --format=esm \
  --packages=external --log-level=warning --outfile="$bundle"
node "$bundle" "$1" --site "$work/site" "${@:2}"
