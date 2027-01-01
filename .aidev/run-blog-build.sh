#!/usr/bin/env bash
# A production build of the blog (`pnpm build`), run by .aidev/run-fixture-e2e.sh.
# The same standalone build is what .aidev/test-stack.compose.yml's blog-live
# serves to live_e2e, which runs after fixture_e2e — AIDEV starts the stack
# right before the first `stack: true` suite — so no image is ever built for it.
#
#   .aidev/run-blog-build.sh            # always builds
#   .aidev/run-blog-build.sh --reuse    # keeps the build there is when it was made
#                                       # from this tree and environment
#
# The marker written last, apps/blog/.next/aidev-build-complete, is what the
# stack's blog services wait for. It is removed before a build starts, so a failed
# or interrupted build leaves none behind and the suites after it report the
# missing build instead of testing a stale one. Its one line is
#
#   <date> build=<next's BUILD_ID> tree=<sha256> env=<sha256>
#
# the last two from .aidev/build-key.mjs, and left out when the tree changed during
# the build. Any other `next build` in the directory (Lighthouse's, under /blog)
# removes the marker, and the BUILD_ID would not match it.
#
# A kept build is as `next build` left it only because nothing serves it in place:
# run-fixture-e2e.sh and the stack's services serve copies.
set -euo pipefail

cd "$(dirname "$0")/.."

# shellcheck source=pnpm-deps.sh
source .aidev/pnpm-deps.sh

next_dir=apps/blog/.next
marker="$next_dir/aidev-build-complete"

build_key() {
    node .aidev/build-key.mjs < /dev/null || true
}

# Prints why the build there is cannot stand for one made now; nothing when it can.
#
#   reuse_refusal KEY
reuse_refusal() {
    local tree env made_build made_tree made_env
    read -r tree env <<< "$1"
    [ -n "$env" ] || { echo "the tree could not be read"; return; }
    [ -f "$marker" ] || { echo "there is no complete root build"; return; }
    read -r _ made_build made_tree made_env < "$marker" || true
    if [ "$made_build" != "build=$(cat "$next_dir/BUILD_ID" 2> /dev/null)" ] \
        || [ ! -f "$next_dir/standalone/apps/blog/server.js" ] || [ ! -d "$next_dir/static" ]; then
        echo "the build is not the one its marker names"
    elif [ -z "$made_tree" ]; then
        echo "the tree changed while the last build was made"
    elif [ "$made_tree" != "$tree" ]; then
        echo "the tree has changed since the last build"
    elif [ "$made_env" != "$env" ]; then
        echo "the environment differs from the last build's"
    fi
}

key="$(build_key)"
if [ "${1:-}" = --reuse ]; then
    refusal="$(reuse_refusal "$key")"
    if [ -z "$refusal" ]; then
        echo "blog build: reusing the build of $(cat "$marker")" >&2
        # The copies in public/ that `pnpm build` would have made again.
        (cd apps/blog && pnpm run prebuild < /dev/null)
        exit 0
    fi
    echo "blog build: building, $refusal" >&2
fi

rm -f "$marker"
(cd apps/blog && pnpm build < /dev/null)
if [ "$(build_key)" != "$key" ]; then
    echo "blog build: the tree changed during the build, which will not be reused" >&2
    key=
fi
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) build=$(cat "$next_dir/BUILD_ID") $key" > "$marker.tmp"
mv -f "$marker.tmp" "$marker"
