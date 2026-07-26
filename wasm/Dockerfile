# Reproducible build environment for the bundled wasm codecs.
#
# Contributors need Docker and nothing else — no local emscripten, no toolchain.
# The image tag is pinned; see wasm/versions.json. Emscripten is build tooling
# only and is not distributed with the package.
#
#   npm run wasm:build
#
# See wasm/README.md for the rebuild and byte-reproducibility procedure.

FROM emscripten/emsdk:4.0.7@sha256:8acec700a48dbff5250afc1e3ee545b7c002b689043ee82c277de6481a237fd7

# git is used to fetch the pinned upstream sources at exact commits.
RUN apt-get update \
  && apt-get install -y --no-install-recommends git cmake \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /work

# SOURCE_DATE_EPOCH is fixed so that anything embedding a timestamp produces the
# same bytes on every rebuild. Without it the artifacts differ run to run and
# "verify your rebuild matches" becomes impossible to satisfy.
ENV SOURCE_DATE_EPOCH=1
