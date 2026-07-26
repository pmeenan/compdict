# 0015 - Streaming codec ABI

**Status:** Accepted, 2026-07-25

## Decision

The wasm C shims expose streaming entry points as the primary interface:

```
cd_<codec>_<encoder|decoder>_create(...)
cd_<codec>_<encoder|decoder>_attach_dictionary(...)   /* or set_dictionary */
cd_<codec>_<encoder|decoder>_push(...)
cd_<codec>_<encoder|decoder>_destroy(...)
```

`push` takes a chunk of input and a bounded output buffer, and returns
`NEEDS_MORE_INPUT`, `NEEDS_MORE_OUTPUT`, `DONE`, or a negative error. The one-shot
`cd_brotli_decode` and friends remain as convenience wrappers and delegate to the
streaming path.

The TypeScript `Decoder` and `Encoder` interfaces mirror this: a one-shot
`decode`/`encode` for inputs that fit comfortably in memory, and a
`createDecodeStream`/`createEncodeStream` that holds only the window and the
dictionary.

## Rationale

The original shims were one-shot only: the whole input and the whole output had to
be resident in wasm linear memory at once. That put a ceiling on resource size at
the wasm32 address space, roughly 4 GiB, and in practice much lower once you
account for input plus output plus the window plus the dictionary.

Nothing in RFC 9842 bounds resource size. Section 4 explicitly contemplates
"delta-compression of resources larger than the compression window". A conformance
tool that falls over on a large resource is reporting on its own limits rather
than on the subject.

The streaming interface removes that ceiling: only the window and the dictionary
stay resident, both of which are bounded by the format.

The dictionary itself must be fully resident, because libbrotli requires the
prefix dictionary in memory and zstd's `refPrefix` does not copy. That is fine:
dictionaries in practice are well under 200 MB, and Brotli cannot usefully
reference beyond about 64 MB anyway (see
[0011](0011-window-limits-and-sizes.md)).

## Alternatives considered

**memory64.** Node and current emscripten both support it, and it would lift the
wasm32 address-space ceiling entirely. Rejected: browser support is uneven, and
`@compdict/core` has to run in a browser (ADR
[0004](0004-core-is-browser-safe.md)). With dictionaries and compressed resources
all well under 200 MB, wasm32 has ample headroom and memory64 buys nothing but
compatibility risk.

**Leaving the ABI one-shot and capping input size.** This makes the tool's limit a
visible error rather than a crash, but it is still the tool's limit rather than
the format's, and the fix costs about a hundred lines of C.

## Consequences

- More C surface, and `push` loops in the TypeScript bindings that have to handle
  the `NEEDS_MORE_OUTPUT` branch. `wasm/verify-artifacts.mjs` exercises that
  branch deliberately with a small output buffer, because a loop that is only ever
  tested with a large-enough buffer is a loop that has not been tested.
- `refPrefix` must be re-applied at every zstd frame boundary. The decoder wrapper
  tracks that; setting it once per context is a bug that only appears on
  multi-frame input.
- `maxOutputBytes` in `DecodeOptions` stays, but as a denial-of-service guard for
  network input rather than as a size limit. It must not be set to a value that
  makes legitimate large resources fail.
