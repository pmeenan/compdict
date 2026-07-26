# WebAssembly codec build

The Brotli and Zstandard codecs compdict uses are compiled here from pinned
upstream sources and **committed** to `packages/core/wasm/`. `npm install`
therefore needs no compiler, no emscripten, and no network beyond npm itself.

You only need anything in this directory if you are changing `wasm/src/*.c`,
`build.sh`, or a pin in [`versions.json`](versions.json).

## Verifying the committed artifacts

No Docker required:

```bash
npm run wasm:verify
```

This instantiates each `.wasm`, checks its exports and reported upstream version,
and does a real dictionary round-trip through both codecs. It is independent of
`@compdict/core`, which is what makes it useful: it tells you whether a failure is
in the codec build or in the TypeScript on top of it.

## Rebuilding

```bash
npm run wasm:build
```

Requires Docker and nothing else. It builds the image in
[`Dockerfile`](Dockerfile) (pinned emsdk) and runs [`build.sh`](build.sh) inside
it, which fetches the pinned upstream commits and compiles four artifacts.

If you get `permission denied while trying to connect to the docker API`, your
user is not in the `docker` group. Add it and start a new login session, or:

```bash
COMPDICT_DOCKER="sudo docker" npm run wasm:build
```

**Do not run `build.sh` against a local emscripten.** The toolchain version is
pinned precisely so the output is reproducible; a host emscripten will silently
produce different bytes.

## What is built

| Artifact | Contents | Size |
| --- | --- | --- |
| `brotli-decode.wasm` | Brotli decoder + raw dictionary attach | 171 kB |
| `brotli-encode.wasm` | Brotli encoder + prepared dictionaries | 712 kB |
| `zstd-decode.wasm` | Zstandard decoder + `refPrefix` | 67 kB |
| `zstd-encode.wasm` | Zstandard encoder + `refPrefix` | 391 kB |

Four modules, not one, because the Brotli encoder carries Brotli's static
dictionary and is by far the largest, and validating a stream someone else
produced, which is the common case, never needs it. The 712 kB versus 171 kB
difference is what makes the lazy loading in `codec/types.ts` worth having.

## Reproducibility

The build is intended to be byte-reproducible: the same pins plus the same
toolchain image should produce the same artifacts. To check:

```bash
npm run wasm:build
git diff --exit-code packages/core/wasm
```

Clean exit means the rebuild matched. CI runs this as the `wasm-reproducible`
job, on demand or on any PR labelled `wasm`. It is too slow for every push.

`SOURCE_DATE_EPOCH=1` is set in both the image and the run so that anything
embedding a timestamp produces stable bytes.

> **Not yet independently confirmed.** The artifacts currently committed were
> built once, on one machine. Reproducibility across different hosts has not been
> demonstrated. If you rebuild and get a diff, that is worth investigating and
> reporting rather than assuming your environment is at fault.

## Changing a pin

1. Edit [`versions.json`](versions.json). **Use the peeled commit**, see the trap
   below.
2. `npm run wasm:build`
3. `npm run wasm:verify`
4. `npm run gen:third-party` and commit the result.
5. Note it in `CHANGELOG.md`. Changing a codec can move verdicts.

### The annotated-tag trap

`git ls-remote --tags --refs <repo>` reports the **tag object** SHA for an
annotated tag, not the commit it points at. zstd's `v1.5.7` is annotated: the tag
object is `ac66b19e…`, the commit is `f8745da6…`. Pinning the former makes
`git checkout FETCH_HEAD` land somewhere else entirely.

Get the peeled value:

```bash
git ls-remote --tags https://github.com/facebook/zstd | grep 'v1.5.7^{}'
```

`build.sh` asserts that the checked-out SHA matches the pin and prints this
explanation on mismatch, which is how the current pin got fixed.

## The C ABI

[`src/brotli_shim.c`](src/brotli_shim.c) and [`src/zstd_shim.c`](src/zstd_shim.c)
expose a flat C ABI over linear memory. **The exported names and signatures are a
frozen contract**; `packages/core/src/codec/` binds to them directly.

Built with `-sSTANDALONE_WASM --no-entry`, producing bare `.wasm` with no
emscripten JS glue. The glue branches on the host environment and reaches for
Node APIs. The glue is avoided anyway: a hand-written loader over a flat ABI is
smaller, and it keeps the wasm boundary explicit.

Two things bite immediately when loading these:

**`_initialize()` must be called first.** These are WASI "reactor" modules;
`_initialize` sets up the heap and runs static constructors. Skip it and the first
`cd_malloc` faults with `memory access out of bounds` from inside the allocator,
with no hint as to the cause.

**Imports must be stubbed.** All four import
`env.emscripten_notify_memory_growth`. `brotli-encode` additionally imports
`wasi_snapshot_preview1.proc_exit` and `fd_write` from an abort path that is
never reached in practice. Instantiation fails without all of them.

`verify-artifacts.mjs` is the reference for doing both correctly.

## Two things the shims get right that are easy to get wrong

**Brotli's "raw" is not RFC 9842's "raw".** RFC 9842 §4 says the dcb dictionary is
a *prefix* dictionary. At the libbrotli API that is
`BROTLI_SHARED_DICTIONARY_RAW`, where "raw" means "a plain byte blob" as opposed
to `SERIALIZED` (a structured container). It has nothing to do with the
`type=raw` of RFC 9842 §2.1.4. Both names are correct in their own layer.

**zstd's `refPrefix` is per-frame, and the default window is too small.**
`ZSTD_DCtx_refPrefix` applies to the *next frame only* and must be re-applied -
setting it once per context is a bug that only appears on multi-frame input.
Separately, the default `ZSTD_d_windowLogMax` (27 in most builds) rejects streams
RFC 9842 §5 explicitly permits, so it is raised by the caller. Use `refPrefix`,
never `ZSTD_DCtx_loadDictionary`, which expects a trained dictionary with its own
magic.

## Licensing

Brotli is MIT. Zstandard is dual-licensed BSD-3-Clause **or** GPL-2.0, and this
project **elects BSD-3-Clause**; no GPL-licensed code is distributed. The election
is recorded in [`NOTICE`](../NOTICE),
[`THIRD-PARTY-LICENSES.md`](../THIRD-PARTY-LICENSES.md) and
[`license-allowlist.json`](../license-allowlist.json).

Emscripten is build tooling only (MIT/NCSA) and none of it ships.
