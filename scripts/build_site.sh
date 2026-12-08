#!/usr/bin/env bash
# Build a hosted site of the committed examples for GitHub Pages or any static host. No Blender. Writes $OUT (default
# site/): index.html, the one page: the viewer, whose start screen lists the examples and opens one when chosen (or any
# scene by address or file); viewer.<hash>.js, style.<hash>.css, compile.<hash>.js and motion.<hash>.js (the shared
# viewer, stylesheet, structure compiler and motion worker, named by the hash of their content); examples.json (the gallery, in order, with the titles from each
# example's gallery.json); and per example <example>/: its structure file and config.toml with the files the config names
# (labels, displacements), copied as they are so the page compiles them in the browser, and thumbnail.png. No scene file.
# The examples and their order are scripts/examples.txt. SITE_URL is
# the site's absolute address (default https://chazeon.github.io/gemmy/): the front page's canonical address and social
# tags use it. See gemmy.site.write_hosted_site.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
out="${OUT:-$root/site}"
site_url="${SITE_URL:-https://chazeon.github.io/gemmy/}"  # the absolute address of the site (canonical and og:url)
gemmy="${GEMMY:-uv run --project $root gemmy}"
# The viewer is not committed; the site is made from the built files. GEMMY_VIEWER_BUILT=1 skips the build: a caller that
# has built it already (the browser tests, which run in parallel and read it while this would rewrite it) says so.
if [[ -z "${GEMMY_VIEWER_BUILT:-}" ]]; then npm --prefix "$root/web" run build --silent; fi
# No config is compiled here: each example's config is checked by tests/cli/test_examples.py, and the page compiles its structure.
structures=()
for example in $(<"$root/scripts/examples.txt"); do  # the committed examples in gallery order, never examples/private/
  structures+=("$example=$root/examples/$example/config.toml")
done
$gemmy view --hosted --structure "${structures[@]}" --gallery "$root/examples" --thumbnails "$root/docs/images/gallery" --out "$out" --site-url "$site_url"  # examples.json from each gallery.json
