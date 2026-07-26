# 0005: WebCrypto for SHA-256, so hashing is async

**Status:** SUPERSEDED by [0016](0016-core-is-node-only.md) · 2026-07-25

> Hashing is now synchronous, on `node:crypto`. This record stands as the
> reasoning that applied while core had to be browser-safe.

## Decision

SHA-256 uses `crypto.subtle.digest('SHA-256', …)`. Every signature that produces
a digest is therefore `async`, and that asynchrony propagates through
`validateStream`, `validateDictionaryResponse` and `encodeStream`.

## Rationale

RFC 9842 identifies dictionaries by the SHA-256 of their contents (§2.2, §4, §5),
so hashing is on the critical path of nearly every operation.

Three options were considered:

| Option | Verdict |
| --- | --- |
| `node:crypto` | Rejected. Breaks ADR [0004](0004-core-is-browser-safe.md). |
| Bundle a JS SHA-256 | Rejected. A dependency, or ~150 lines of hand-written crypto to maintain, to avoid an `async` keyword. |
| WebCrypto | **Chosen.** A global in Node 22+ and every browser, zero dependencies, and an implementation nobody has to review. |

The cost is that hashing is asynchronous even where it is logically a pure
function of some bytes. That is a real ergonomic cost and it was accepted
deliberately: it buys the browser-safety property, which is load-bearing, at the
price of an `await`.

This is written down because it looks like an oversight from the inside. It is
not. Do not "fix" it by importing `node:crypto`.

## Consequences

- `sha256()` returns `Promise<Uint8Array>`.
- The `@typescript-eslint/require-await` rule is off while the contract stubs are
  unimplemented. Several are `async` with no `await` yet.
- Adding a synchronous hashing path later would mean two implementations that
  could disagree. Do not.
