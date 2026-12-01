#!/usr/bin/env bash
# Times motion playback's per-frame costs (docs/plans/motion.md §5.4) on three synthetic trajectories: about 200 atoms
# x 500 frames, 5000 x 200 and 50000 x 20. The trajectories go to a temporary directory that is removed on exit; the
# benchmark (web/bench/motion-bench.ts) is bundled with esbuild from web/node_modules and run under node. The bundle is
# the browser build of each package (as tests/ts_bundle.py bundles it: debug's node build needs tty). Prints one
# markdown table. Needs the .venv (uv sync) and web/node_modules (npm ci --prefix web).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

files=()
# trajectory ATOMS FRAMES: writes one trajectory into the temporary directory and adds it to files.
trajectory() {
  local atoms="$1" frames="$2"
  local file="$work/traj-${atoms}x${frames}.xyz"
  uv run python scripts/make_trajectory.py "$file" --atoms "$atoms" --frames "$frames" >&2
  files+=("$file")
}

trajectory 200 500
trajectory 5000 200
trajectory 50000 20

bundle="$work/motion-bench.mjs"
web/node_modules/.bin/esbuild web/bench/motion-bench.ts --bundle --platform=browser --format=esm \
  '--external:node:*' --log-level=warning --outfile="$bundle"
node "$bundle" "${files[@]}"
