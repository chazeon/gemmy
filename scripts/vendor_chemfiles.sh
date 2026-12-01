#!/usr/bin/env bash
# Vendors chemfiles.js's builds into web/vendor/chemfiles/: dist/chemfiles.mjs (the browser module, the wasm embedded),
# its typings dist/chemfiles.d.mts, LICENSE, and the node build for the node tests (node/: chemfiles.node.mjs and the
# chemfiles.js it imports). The node build stays out of the viewer, the wheel and the site.
# Usage: scripts/vendor_chemfiles.sh <checkout> <commit-sha>
# The checkout is read only: its dist/ is copied, never built or changed. dist/ is gitignored in chemfiles.js, so a commit
# does not carry the built files; the script therefore requires the checkout to be at <commit-sha> with no uncommitted
# change to its tracked files, and says so in SOURCE. Rebuilding dist/ is the fork's own job (its npm run build).
# SOURCE names the repo, branch and commit, as web/vendor/fastatoms/SOURCE does. The staging tree is validated before it
# replaces web/vendor/chemfiles/; if anything fails first, the existing tree is left as it was.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
checkout="${1:?usage: scripts/vendor_chemfiles.sh <checkout> <commit-sha>}"
sha="${2:?usage: scripts/vendor_chemfiles.sh <checkout> <commit-sha>}"
vendor="$root/web/vendor"
out="$vendor/chemfiles"

commit="$(git -C "$checkout" rev-parse --verify "$sha^{commit}")"
head="$(git -C "$checkout" rev-parse HEAD)"
if [ "$head" != "$commit" ]; then
  echo "vendor_chemfiles: $checkout is at $head, not $commit; check it out first" >&2
  exit 1
fi
if [ -n "$(git -C "$checkout" status --porcelain --untracked-files=no)" ]; then
  echo "vendor_chemfiles: $checkout has uncommitted changes; its dist/ may not match $commit" >&2
  exit 1
fi
for built in dist/chemfiles.mjs dist/chemfiles.d.mts dist/chemfiles.node.mjs dist/chemfiles.js chemfiles/LICENSE; do
  if [ ! -s "$checkout/$built" ]; then
    echo "vendor_chemfiles: $checkout/$built is missing; build the fork first (npm run build)" >&2
    exit 1
  fi
done

repo="$(git -C "$checkout" remote get-url origin 2>/dev/null || echo "$checkout")"
branch="$(git -C "$checkout" rev-parse --abbrev-ref HEAD)"

staging="$(mktemp -d "$vendor/.chemfiles-staging.XXXXXX")"
chmod 755 "$staging"
trap 'rm -rf "$staging"' EXIT
mkdir "$staging/node"
cp "$checkout/dist/chemfiles.mjs" "$checkout/dist/chemfiles.d.mts" "$checkout/chemfiles/LICENSE" "$staging/"
cp "$checkout/dist/chemfiles.node.mjs" "$checkout/dist/chemfiles.js" "$staging/node/"
licence="chemfiles/LICENSE copied ($(grep -o '"license": *"[^"]*"' "$checkout/package.json" | sed 's/.*: *//') in package.json)"

raw="$(wc -c < "$staging/chemfiles.mjs" | tr -d ' ')"
gz="$(gzip -9c "$staging/chemfiles.mjs" | wc -c | tr -d ' ')"
cat > "$staging/SOURCE" <<EOF
repo: $repo
branch: $branch
commit: $commit
build: the fork's dist/ (npm run build), copied by scripts/vendor_chemfiles.sh
licence: $licence
chemfiles.mjs: $raw bytes raw, $gz bytes gzip -9 (the wasm is embedded; the viewer's copy)
node/: the node build for node tests only (not shipped)
EOF

for required in chemfiles.mjs chemfiles.d.mts LICENSE node/chemfiles.node.mjs node/chemfiles.js SOURCE; do
  if [ ! -s "$staging/$required" ]; then
    echo "vendor_chemfiles: staging is missing $required; $out is unchanged" >&2
    exit 1
  fi
done

# Swap: move the old tree aside, move the staging tree in, and restore the old one if the second move fails.
backup="$(mktemp -u "$vendor/.chemfiles-previous.XXXXXX")"
if [ -e "$out" ]; then mv "$out" "$backup"; fi
if ! mv "$staging" "$out"; then
  if [ -e "$backup" ]; then mv "$backup" "$out"; fi
  echo "vendor_chemfiles: could not move the new tree into $out; the previous tree is restored" >&2
  exit 1
fi
rm -rf "$backup"
echo "vendor_chemfiles: $commit -> $out ($raw bytes raw, $gz bytes gzip -9)"
