#!/usr/bin/env bash
# DUMP TYPES_TOML [FRAME]; build the pinned bake without touching the reference worktree.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
mkdir -p web/test-results
work="$(mktemp -d web/test-results/content.XXXXXX)"
trap 'rm -rf "$work"' EXIT
git archive 1e6c6f70 web/src web/vendor web/tsconfig.json src/gemmy | tar -x -C "$work"
ln -s "$PWD/web/node_modules" "$work/web/node_modules"
cp web/bench/release-one-content.ts "$work/web/content.ts"
web/node_modules/.bin/esbuild "$work/web/content.ts" --tsconfig="$work/web/tsconfig.json" \
  --bundle --platform=browser --format=esm '--external:node:*' --log-level=warning --outfile="$work/release-one.mjs"
constants="$(UV_NO_SYNC=1 uv run python -c 'import json; from gemmy.view import render_constants; print(json.dumps(render_constants()))')"
fonts="$(UV_NO_SYNC=1 uv run python -c 'import json; from gemmy.view import _axis_fonts; print(json.dumps(_axis_fonts()))')"
web/node_modules/.bin/esbuild web/bench/run-content.ts --bundle --platform=browser --format=esm \
  '--external:node:*' --define:__CONSTANTS_JSON__="$constants" --define:__AXIS_FONTS_JSON__="$fonts" \
  --log-level=warning --outfile="$work/current.mjs"
node "$work/release-one.mjs" "$1" "$2" "${3:-3986}"
BENCH_HIDE_HULLS=1 node "$work/release-one.mjs" "$1" "$2" "${3:-3986}"
node "$work/current.mjs" "$1" "$2" "${3:-3986}"
