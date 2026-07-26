# 0006: Bundled wasm Brotli and Zstandard, not `node:zlib`

**Status:** Accepted · 2026-07-25

## Decision

compdict bundles WebAssembly builds of `google/brotli` and `facebook/zstd`,
compiled from pinned upstream commits and **committed to the repository**.
`node:zlib` is not used for `dcb`/`dcz` work.

Currently pinned: brotli `v1.1.0` (`ed738e84…`), zstd `v1.5.7` (`f8745da6…`).

Four separately loadable modules, not one:

| Artifact | Size |
| --- | --- |
| `brotli-decode.wasm` | 171 kB |
| `brotli-encode.wasm` | 712 kB |
| `zstd-decode.wasm` | 67 kB |
| `zstd-encode.wasm` | 391 kB |

## Rationale

**Availability.** Brotli custom-dictionary support only landed in `node:zlib` in
Node 25.7.0, which excludes the 22 and 24 LTS lines where most of the audience
lives.

**Determinism.** More fundamentally, a conformance tool's verdict must not vary
with whichever codec build the host Node happens to bundle. Two engineers running
the same command against the same server must get the same answer. Both codec
versions are printed in every report so a verdict is attributable.

**Splitting encode from decode** because the Brotli encoder carries Brotli's
static dictionary and is by far the largest artifact, and the overwhelmingly
common operation, validating a stream someone else produced, never needs it. The
measured 712 kB versus 171 kB is what makes the lazy-loading in
`codec/types.ts` worth the complexity.

**Committing the artifacts** so that `npm install` requires no build toolchain.
compdict must install in locked-down CI images, air-gapped environments and
containers with no compiler. This also rules out native addons, `postinstall`
scripts and downloaded binaries.

## Implementation notes

The build runs in Docker (`wasm/Dockerfile`, pinned emsdk) so contributors need no
local emscripten. `-sSTANDALONE_WASM --no-entry` produces bare `.wasm` with no JS
glue. Emscripten's generated glue branches on the host environment and reaches
for Node APIs, which would break ADR [0004](0004-core-is-browser-safe.md).

The dictionary is attached as a Brotli **prefix** dictionary
(`BROTLI_SHARED_DICTIONARY_RAW`) per RFC 9842 §4, and as a Zstandard **raw
prefix** (`ZSTD_DCtx_refPrefix`) per §5, never zstd's trained-dictionary loading
path.

Verified working end to end by `npm run wasm:verify`, which is a required CI
check.

## Consequences

- ~1.3 MB of committed binary. Acceptable: it is the price of an installable,
  reproducible tool.
- Changing a pin means rebuilding, re-verifying, and a changelog entry -
  verdicts can move.
- The `wasm-reproducible` CI job rebuilds and diffs, but only on demand or on PRs
  labelled `wasm`; it is too slow for every push.

## Explicitly out of scope

A native `node:zlib` fast path for large-bundle encoding. Possible later
optimisation; not in v1.

## Follow-up

brotli `v1.2.0` (`028fb5a2…`) is released. The pin stays at `v1.1.0` for now
because it is the widely-deployed build and the shared-dictionary APIs are stable
there. Evaluating the upgrade is tracked in
[docs/BUILD-PLAN.md](../BUILD-PLAN.md).
