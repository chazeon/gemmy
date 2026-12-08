#!/usr/bin/env bash
# Build the vendored gzindex (seekable gzip: zlib's zran method, as WebAssembly) into web/vendor/gzindex/.
# Usage: scripts/build_gzindex.sh
# It compiles web/native/gzindex/gzindex.c with Emscripten (emsdk at $EMSDK or ~/emsdk) against Emscripten's own zlib
# port (-sUSE_ZLIB=1), as one ES module with the wasm inside (-sSINGLE_FILE), into a staging directory beside
# web/vendor/gzindex/. It writes SOURCE there: the build command, the Git blob of the C source, the emscripten version, the
# zlib version the port reports (checked against ZLIB_PINNED, so a newer emsdk is a deliberate change here) and the
# sizes. The staging tree is validated, then swapped in; if anything fails before the swap, the existing tree is
# left as it was. The build is at -O3 and deterministic for one emsdk. Rebuild only when gzindex.c or ZLIB_PINNED changes.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ZLIB_PINNED="1.4" # madler/zlib tag v1.4, the version Emscripten's zlib port fetches (tools/ports/zlib.py)
native="$root/web/native/gzindex"
vendor="$root/web/vendor"
out="$vendor/gzindex"

if ! command -v emcc >/dev/null 2>&1; then
  source "${EMSDK:-$HOME/emsdk}/emsdk_env.sh" >/dev/null
fi

staging="$(mktemp -d "$vendor/.gzindex-staging.XXXXXX")"
trap 'rm -rf "$staging"' EXIT

exports='["_gz_zlib_version","_gz_open","_gz_close","_gz_in","_gz_out","_gz_out_len","_gz_window","_gz_point_window","_gz_point_value","_gz_plain_total","_gz_set_input","_gz_run","_gz_finish","_gz_restart","_gz_restart_run"]'
build_args=(-O3 -sUSE_ZLIB=1 -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createGzindex -sSINGLE_FILE=1
  -sALLOW_MEMORY_GROWTH=1 -sENVIRONMENT=web,worker,node -sFILESYSTEM=0 -sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString)
emcc "$native/gzindex.c" "${build_args[@]}" "-sEXPORTED_FUNCTIONS=$exports" -o "$staging/gzindex.mjs"

printf '{\n  "type": "module"\n}\n' > "$staging/package.json"

# The zlib the port linked reports its version through the module itself.
zlib_version="$(node --input-type=module -e "
import create from '$staging/gzindex.mjs';
const m = await create();
console.log(m.UTF8ToString(m._gz_zlib_version()));
")"
if [ "$zlib_version" != "$ZLIB_PINNED" ]; then
  echo "build_gzindex: the port's zlib is $zlib_version, pinned $ZLIB_PINNED; change ZLIB_PINNED on purpose" >&2
  exit 1
fi

source_blob="$(git -C "$root" hash-object "$native/gzindex.c")"
emcc_version="$(emcc --version 2>&1 | sed -n 1p)"
raw="$(wc -c < "$staging/gzindex.mjs" | tr -d ' ')"
gz="$(gzip -9c "$staging/gzindex.mjs" | wc -c | tr -d ' ')"

cat > "$staging/SOURCE" <<EOF2
source: web/native/gzindex/gzindex.c, adapted from zlib's examples/zran.c (zlib license; the notice is in the file)
source git blob: $source_blob
build: emcc gzindex.c ${build_args[*]} -sEXPORTED_FUNCTIONS=<the gz_* functions in the script> -o gzindex.mjs
emscripten: $emcc_version
zlib: $zlib_version (Emscripten's port)
gzindex.mjs: $raw bytes raw, $gz bytes gzip -9 (the wasm is embedded)
EOF2

for required in gzindex.mjs package.json SOURCE; do
  if [ ! -s "$staging/$required" ]; then
    echo "build_gzindex: staging is missing $required; $out is unchanged" >&2
    exit 1
  fi
done

backup="$(mktemp -u "$vendor/.gzindex-previous.XXXXXX")"
if [ -e "$out" ]; then mv "$out" "$backup"; fi
if ! mv "$staging" "$out"; then
  if [ -e "$backup" ]; then mv "$backup" "$out"; fi
  echo "build_gzindex: could not move the new tree into $out; the previous tree is restored" >&2
  exit 1
fi
rm -rf "$backup"

echo "build_gzindex: zlib $zlib_version -> $out ($raw bytes raw, $gz bytes gzip -9)"
