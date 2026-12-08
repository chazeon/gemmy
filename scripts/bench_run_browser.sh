#!/usr/bin/env bash
# FRAME_COUNT CORES [REPETITIONS] [DUMP]; the default input is the generated AlOOH synthetic.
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
GEMMY_TEST_VIEWER=1 node web/build.mjs "$work/viewer"
GEMMY_VIEWER_DIR="$work/viewer" UV_NO_SYNC=1 uv run gemmy view --hosted \
  --structure stishovite=examples/stishovite/config.toml --out "$work/site" >&2
cat > "$work/types.toml" <<'TOML'
[types]
1 = "Al"
2 = "O"
3 = "H"
TOML
mkdir -p web/test-results
bundle="$(mktemp web/test-results/run-browser.XXXXXX)"
mv "$bundle" "$bundle.mjs"
trap 'rm -rf "$work"; rm -f "$bundle.mjs"' EXIT
web/node_modules/.bin/esbuild web/bench/run-browser.ts --bundle --platform=node --format=esm \
  --packages=external --log-level=warning --outfile="$bundle.mjs"
node "$bundle.mjs" "$work/site" "$dump" "$work/types.toml" "$frames" "$cores" "$repeat"
