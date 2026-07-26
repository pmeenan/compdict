#!/usr/bin/env bash
#
# Build the bundled wasm codecs from pinned upstream sources.
#
# Runs *inside* the container defined by wasm/Dockerfile. Do not run it on a
# host directly: the whole point is that the toolchain version is pinned, and a
# local emscripten will silently produce different bytes.
#
#   npm run wasm:build          # builds via Docker
#   npm run wasm:verify         # rebuilds and diffs against the committed files
#
# Four separate modules are produced rather than one. The Brotli encoder carries
# Brotli's static dictionary and is by far the largest artifact, and a
# validation-only run — the overwhelmingly common case — must never load it.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WASM_DIR="${ROOT}/wasm"
BUILD_DIR="${WASM_DIR}/build"
UPSTREAM_DIR="${WASM_DIR}/upstream"
OUT_DIR="${ROOT}/packages/core/wasm"

BROTLI_COMMIT="$(node -p "require('${WASM_DIR}/versions.json').sources.brotli.commit")"
ZSTD_COMMIT="$(node -p "require('${WASM_DIR}/versions.json').sources.zstd.commit")"

mkdir -p "${BUILD_DIR}" "${UPSTREAM_DIR}" "${OUT_DIR}"

fetch() {
  local name="$1" repo="$2" commit="$3" dir="${UPSTREAM_DIR}/$1"
  if [ -d "${dir}/.git" ]; then
    if [ "$(git -C "${dir}" rev-parse HEAD)" = "${commit}" ]; then
      echo "==> ${name}: already at ${commit}"
      return
    fi
  fi
  echo "==> ${name}: fetching ${commit}"
  rm -rf "${dir}"
  mkdir -p "${dir}"
  git -C "${dir}" init -q
  git -C "${dir}" remote add origin "${repo}"
  git -C "${dir}" fetch -q --depth 1 origin "${commit}"
  git -C "${dir}" checkout -q FETCH_HEAD

  # Fail loudly if the checkout is not exactly what was pinned.
  #
  # The usual cause is a commit taken from `git ls-remote --tags --refs`, which
  # reports the *tag object* for an annotated tag rather than the commit it
  # points at. Take the peeled value from `refs/tags/<tag>^{}` instead.
  local actual
  actual="$(git -C "${dir}" rev-parse HEAD)"
  if [ "${actual}" != "${commit}" ]; then
    echo "ERROR: ${name} checked out ${actual}, expected ${commit}" >&2
    echo "       If ${commit} is an annotated tag object, wasm/versions.json needs" >&2
    echo "       the peeled commit: git ls-remote --tags <repo> | grep '\\^{}'" >&2
    exit 1
  fi
}

fetch brotli https://github.com/google/brotli "${BROTLI_COMMIT}"
fetch zstd https://github.com/facebook/zstd "${ZSTD_COMMIT}"

# Flags shared by every artifact.
#
# -sSTANDALONE_WASM with --no-entry emits a bare .wasm with no JS glue. The glue
# emscripten would otherwise generate branches on the host environment and
# reaches for Node APIs, which would break @compdict/core's browser-safety rule.
# The module is instantiated directly with WebAssembly.instantiate.
COMMON_FLAGS=(
  -O3
  -flto
  -sSTANDALONE_WASM=1
  --no-entry
  -sALLOW_MEMORY_GROWTH=1
  -sMALLOC=emmalloc
  -sFILESYSTEM=0
  -sASSERTIONS=0
  -sEXPORTED_FUNCTIONS=_cd_malloc,_cd_free
  -sERROR_ON_UNDEFINED_SYMBOLS=1
  -DNDEBUG
)

BROTLI_SRC="${UPSTREAM_DIR}/brotli"
ZSTD_SRC="${UPSTREAM_DIR}/zstd"

brotli_common_sources() {
  echo "${BROTLI_SRC}"/c/common/*.c
}

echo "==> building brotli-decode.wasm"
emcc "${COMMON_FLAGS[@]}" \
  -DCD_BUILD_DECODER \
  -I"${BROTLI_SRC}/c/include" \
  "${WASM_DIR}/src/brotli_shim.c" \
  $(brotli_common_sources) \
  "${BROTLI_SRC}"/c/dec/*.c \
  -o "${OUT_DIR}/brotli-decode.wasm"

echo "==> building brotli-encode.wasm"
emcc "${COMMON_FLAGS[@]}" \
  -DCD_BUILD_ENCODER \
  -I"${BROTLI_SRC}/c/include" \
  "${WASM_DIR}/src/brotli_shim.c" \
  $(brotli_common_sources) \
  "${BROTLI_SRC}"/c/enc/*.c \
  -o "${OUT_DIR}/brotli-encode.wasm"

# zstd's single-file amalgamations keep the command line short and the build
# insensitive to upstream directory reshuffles.
ZSTD_SOURCES=(
  "${ZSTD_SRC}"/lib/common/*.c
  "${ZSTD_SRC}"/lib/decompress/*.c
)
ZSTD_ENC_SOURCES=(
  "${ZSTD_SRC}"/lib/common/*.c
  "${ZSTD_SRC}"/lib/compress/*.c
)

echo "==> building zstd-decode.wasm"
emcc "${COMMON_FLAGS[@]}" \
  -DCD_BUILD_DECODER \
  -DZSTD_MULTITHREAD=0 \
  -DZSTD_DISABLE_ASM=1 \
  -I"${ZSTD_SRC}/lib" -I"${ZSTD_SRC}/lib/common" \
  "${WASM_DIR}/src/zstd_shim.c" \
  "${ZSTD_SOURCES[@]}" \
  -o "${OUT_DIR}/zstd-decode.wasm"

echo "==> building zstd-encode.wasm"
emcc "${COMMON_FLAGS[@]}" \
  -DCD_BUILD_ENCODER \
  -DZSTD_MULTITHREAD=0 \
  -DZSTD_DISABLE_ASM=1 \
  -I"${ZSTD_SRC}/lib" -I"${ZSTD_SRC}/lib/common" \
  "${WASM_DIR}/src/zstd_shim.c" \
  "${ZSTD_ENC_SOURCES[@]}" \
  -o "${OUT_DIR}/zstd-encode.wasm"

echo
echo "==> artifacts"
( cd "${OUT_DIR}" && sha256sum ./*.wasm && ls -l ./*.wasm )
