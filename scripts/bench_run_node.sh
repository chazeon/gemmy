#!/usr/bin/env bash
# FRAME_COUNT CORES [REPETITIONS] [DUMP]; installs through PageRun.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
frames="${1:-4001}"
cores="${2:-28}"
repeat="${3:-3}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
dump="${4:-$work/al-ooh.dump}"
if [[ $# -lt 4 ]]; then
  UV_NO_SYNC=1 uv run python scripts/gen_bench_dump.py "$dump" --frames "$frames"
fi
cat > "$work/types.toml" <<'TOML'
[types]
1 = "Al"
2 = "O"
3 = "H"
TOML
constants="$(UV_NO_SYNC=1 uv run python -c 'import json; from gemmy.view import render_constants; print(json.dumps(render_constants()))')"
fonts="$(UV_NO_SYNC=1 uv run python -c 'import json; from gemmy.view import _axis_fonts; print(json.dumps(_axis_fonts()))')"
for entry in bench/pooled-run-bench bench/run-node-worker; do
  web/node_modules/.bin/esbuild "web/$entry.ts" --bundle --platform=browser --format=esm \
    '--external:node:*' --define:__CONSTANTS_JSON__="$constants" --define:__AXIS_FONTS_JSON__="$fonts" \
    --log-level=warning --outfile="$work/${entry##*/}.mjs"
done
for ((run=1; run<=repeat; run++)); do
  BENCH_CORES="$cores" BENCH_INSTALL=1 node "$work/pooled-run-bench.mjs" "$work/run-node-worker.mjs" "$dump" "$work/types.toml" "$frames"
done
