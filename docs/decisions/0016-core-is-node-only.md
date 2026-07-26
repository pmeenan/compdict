# 0016 - `@compdict/core` is Node-only

**Status:** Accepted, 2026-07-25
**Supersedes:** [0004](0004-core-is-browser-safe.md)
**Revises:** [0005](0005-webcrypto-for-hashing.md), [0014](0014-tests-via-tsc-and-node-test.md)

## Decision

`@compdict/core` may use the full Node API surface, and should prefer it. There is
no browser-safety constraint.

## Rationale

ADR 0004 required core to run unmodified in a browser, because the hosted tester
at use-as-dictionary.com was expected to consume the package directly. That is not
the plan. compdict tests **server** conformance, and the checks that matter depend
on byte-exact request control and raw, undecompressed response bodies, none of
which a browser can provide.

Keeping the constraint would have cost real complexity for no consumer.

## What this changed

- **Hashing is synchronous.** `sha256()` is `node:crypto`, not WebCrypto, and no
  longer returns a promise. Hashing sits on the critical path of nearly every
  operation, so this removes async plumbing from a lot of call sites.
- **`Buffer` for base64 and hex.** Note that `Buffer.from(s, 'base64')` silently
  ignores invalid characters and missing padding, which is the wrong behaviour
  for `Available-Dictionary`. `base64ToBytes` still validates strictly before
  decoding.
- **gzip baselines use `node:zlib`.** No dictionary is involved, so there is
  nothing to keep deterministic beyond the level.
- **The codec loader can read `.wasm` from disk** rather than having bytes handed
  to it by the CLI.
- **One TypeScript project per package.** The separate `tsconfig.test.json` and
  `dist-test/` existed only because production sources built with `types: []` and
  tests needed `node:test`. Tests now compile alongside everything else and are
  excluded from the published `files`.
- **`scripts/check-browser-safe.mjs` is deleted**, along with its CI job and the
  matching lint rules.

## What did not change

**Validation in core stays pure.** `validate/http.ts` still takes already-captured
exchanges and does no I/O. That was justified partly by portability, but the
better reason survives: every check can be driven from a table of synthetic
exchanges with no server and no network, which is what makes the cross-request
checks tractable to test at all.

**The codecs stay bundled wasm.** ADR [0006](0006-bundled-wasm-codecs.md) is about
determinism, not portability. `node:zlib` is now importable but must still not be
used for `dcb`/`dcz` work: a conformance verdict must not vary with the host's
Brotli build. This is the one place the Node API surface is deliberately declined
for a job it could do.

**The URLPattern polyfill stays pinned.** ADR
[0003](0003-pinned-urlpattern-polyfill.md) is the same determinism argument. Node
now has a native `URLPattern`, which makes the rule easier to break by accident,
not less necessary. `scripts/check-urlpattern-import.mjs` still enforces it.

## Consequences

- Anything wanting this logic in a browser needs a port or a build step. That is
  a cost accepted deliberately.
- Fewer moving parts: one tsconfig per package, one fewer CI job, one fewer
  script, and no async hashing.
