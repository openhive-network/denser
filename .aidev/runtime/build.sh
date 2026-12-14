#!/usr/bin/env bash
# Build (and with --push, publish) the test runtime image of .aidev/runtime/Dockerfile
# and print the digest-pinned reference to put in .aidev/project.yaml's
# `environment.fallback`. See .aidev/README.md.
#
# The tag is `aidev-<hash>`, the hash of the image inputs (the Dockerfile,
# pnpm-lock.yaml, pnpm-workspace.yaml, .npmrc, and the digest the followed base
# tag names now); the registry cleanup policy keeps `aidev-*` tags. When
# <repository>:aidev-<hash> is already in the registry nothing is built: the script
# prints that image's digest.
#
#   .aidev/runtime/build.sh           # registry digest, or build locally and print the local tag
#   .aidev/runtime/build.sh --push    # registry digest, or build + push and print repo@sha256:<digest>
#   .aidev/runtime/build.sh --tag     # print the input-hash tag only
set -euo pipefail

cd "$(dirname "$0")/../.."

REPOSITORY="${AIDEV_RUNTIME_REPOSITORY:-registry.gitlab.syncad.com/hive/denser/aidev-tests}"
# The base is the Dockerfile's default.
BASE_IMAGE="$(sed -n 's/^ARG BASE_IMAGE=//p' .aidev/runtime/Dockerfile)"

# `pnpm fetch` reads only the lockfile, the workspace file and .npmrc, so
# package.json's fields (scripts, versions) don't make a new image. It also needs the
# patch files of package.json's patchedDependencies, whose hashes the lockfile carries.
input_hash() {
    local base_digest
    base_digest="$(docker buildx imagetools inspect "$BASE_IMAGE" --format '{{json .Manifest}}' \
        | grep -o '"digest": *"sha256:[0-9a-f]*"' | head -1 | grep -o 'sha256:[0-9a-f]*')"
    {
        sha256sum .aidev/runtime/Dockerfile pnpm-lock.yaml pnpm-workspace.yaml .npmrc
        echo "${base_digest:?cannot resolve $BASE_IMAGE}"
    } | sha256sum | cut -c1-16
}
TAG="aidev-$(input_hash)"

case "${1:-}" in
    --tag) echo "$TAG"; exit 0 ;;
    ""|--push) ;;
    *) echo "usage: $0 [--push|--tag]" >&2; exit 2 ;;
esac

# Digest of <repository>:<tag> in the registry, empty when the tag doesn't exist.
registry_digest() {
    docker buildx imagetools inspect "$REPOSITORY:$TAG" --format '{{json .Manifest}}' 2>/dev/null \
        | grep -o '"digest": *"sha256:[0-9a-f]*"' | head -1 | grep -o 'sha256:[0-9a-f]*' || true
}

digest="$(registry_digest)"
if [ -n "$digest" ]; then
    echo "$REPOSITORY:$TAG exists in the registry; not building" >&2
    echo "$REPOSITORY@$digest"
    exit 0
fi
echo "$REPOSITORY:$TAG is not in the registry; building it" >&2

# The region_build and region_push of `aidev project scaffold`
# (aidev's docs/operations/onboarding-an-external-project.md, "Images"), verbatim.
# Build through the region's GitLab image cache (:5001): FROM registry.gitlab.syncad.com/... stays
# canonical and BuildKit fetches its blobs from the cache. AIDEV_IMAGE_CACHE_BY_REGION
# (region=host:port,...; a region matches a label of the host's FQDN, * any other host)
# names the caches; unset, the build goes straight to the registry.
region_build() {
  local cache_map="${AIDEV_IMAGE_CACHE_BY_REGION:-}"
  local region="*" label entry cache="" builder config
  local -a entries
  if [ -z "$cache_map" ]; then
    docker build "$@"
    return
  fi
  IFS=, read -r -a entries <<<"$cache_map"
  for label in $( (hostname -f 2>/dev/null || hostname) | tr 'A-Z.' 'a-z '); do
    for entry in "${entries[@]}"; do
      if [ "${entry%%=*}" = "$label" ]; then region="$label"; fi
    done
  done
  for entry in "${entries[@]}"; do
    if [ "${entry%%=*}" = "$region" ]; then cache="${entry#*=}"; fi
  done
  if [ -z "$cache" ]; then
    echo "region_build: no image cache serves region $region; building straight from registry.gitlab.syncad.com" >&2
    docker build "$@"
    return
  fi
  builder="aidev-region-build-${cache//[.:]/-}"
  if ! docker buildx inspect "$builder" >/dev/null 2>&1; then
    config="$(mktemp)"
    printf '[registry."%s"]\n  mirrors = ["%s"]\n\n[registry."%s"]\n  http = true\n  insecure = true\n' \
      "registry.gitlab.syncad.com" "$cache" "$cache" >"$config"
    docker buildx create --name "$builder" --driver docker-container --config "$config" >/dev/null
    rm -f "$config"
  fi
  docker buildx build --builder "$builder" --load "$@"
}

# Push <image>:<tag>, print <image>@sha256:<digest>, and seed the build region's cache
# with that digest (aidev image seed-region-cache) so the region's first pull is a LAN hit.
# Push a runtime image only through this, never `docker buildx build --push` or `docker push`:
# where aidev has `image push` the push runs through aidev's registry client, which records it
# as this host's own and uploads again the new blobs a registry deletes before the manifest names
# them (GitLab's does, minutes after their upload); docker and BuildKit lose a large image's push to that.
region_push() {
  local ref="" out
  if command -v aidev >/dev/null 2>&1 && aidev image push --help >/dev/null 2>&1; then
    out="$(aidev image push "$1")" || return 1
    ref="$(printf '%s\n' "$out" | grep -o "${1%:*}@sha256:[0-9a-f]\{64\}" | tail -1 || true)"
  else
    docker push -q "$1" >/dev/null
  fi
  if [ -z "$ref" ]; then
    ref="$(docker image inspect "$1" | grep -o "\"${1%:*}@sha256:[0-9a-f]*\"" | head -1 | tr -d '"' || true)"
  fi
  if [ -z "$ref" ]; then
    echo "region_push: docker recorded no digest for $1 after the push" >&2
    return 1
  fi
  if [ -n "${AIDEV_IMAGE_CACHE_BY_REGION:-}" ] && [ -z "${AIDEV_RUNTIME_SEED_BY_CALLER:-}" ] && command -v aidev >/dev/null 2>&1; then
    aidev image seed-region-cache "$ref" >&2 || echo "region_push: could not seed the region cache with $ref; the region fetches it from the registry" >&2
  fi
  echo "$ref"
}

# region_build -t <image>:<tag> -f <Dockerfile> <context>
# region_push <image>:<tag>     # prints <image>@sha256:<digest>

# Only the files the Dockerfile copies: the repository root holds node_modules.
context="$(mktemp -d)"
trap 'rm -rf "$context"' EXIT
cp package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc "$context/"
if [ -d patches ]; then cp -r patches "$context/"; fi

# Loaded into dockerd either way, so region_push can push it from there. No
# provenance, so the pushed digest is a plain image manifest.
region_build --pull --provenance=false -f .aidev/runtime/Dockerfile -t "$REPOSITORY:$TAG" "$context" >&2
if [ "${1:-}" != "--push" ]; then
    echo "$REPOSITORY:$TAG"
    exit 0
fi

# Only through region_push: GitLab's registry deletes a new blob no
# manifest names yet minutes after its upload, and a multi-GB push loses that race.
region_push "$REPOSITORY:$TAG"
