#!/usr/bin/env bash
#
# Host-side wrapper: build the wasm artifacts inside the pinned container.
#
#   npm run wasm:build
#
# Requires Docker and nothing else. If this fails with "permission denied while
# trying to connect to the docker API", your user is not in the `docker` group;
# add it and start a new login session, or set COMPDICT_DOCKER="sudo docker".

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOCKER="${COMPDICT_DOCKER:-docker}"
IMAGE="compdict-wasm-builder"

echo "==> building the builder image"
${DOCKER} build -t "${IMAGE}" "${ROOT}/wasm"

echo "==> running the codec build"
# EM_CACHE points inside the container: emcc needs a writable cache, and the
# default location is not writable when the container runs as the host user.
${DOCKER} run --rm \
  -v "${ROOT}:/work" \
  -e EM_CACHE=/tmp/em-cache \
  -e SOURCE_DATE_EPOCH=1 \
  --user "$(id -u):$(id -g)" \
  "${IMAGE}" \
  bash /work/wasm/build.sh
