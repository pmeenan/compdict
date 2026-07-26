# 0004: `@compdict/core` has no Node-only dependencies

**Status:** SUPERSEDED by [0016](0016-core-is-node-only.md) · 2026-07-25

> The hosted tester does not consume this package in a browser, so the
> constraint had no consumer and was removed the same day it was written.
> Kept for the record and because the purity of `validate/` survived it.

## Decision

`@compdict/core` imports no `node:` module and uses no Node global (`Buffer`,
`process`, `__dirname`). Everything requiring I/O, fetching, file access,
argument parsing, terminal rendering. Lives in `@compdict/cli`.

Validation functions in core are **pure**: they take already-captured HTTP
exchanges and return findings.

## Rationale

The hosted tester at use-as-dictionary.com runs this logic in a browser. If the
browser build and the CLI build ran different code, they could disagree about a
verdict, and then neither would be trustworthy.

Making validation pure over captured exchanges is what makes that possible. The
browser captures exchanges its own way; the CLI captures them with raw sockets
(ADR [0007](0007-raw-transport.md)); both hand the same structures to the same
functions.

## Enforcement

Three layers, because this is easy to break by accident and expensive to
discover late:

1. `packages/core/tsconfig.json` builds with `types: []`, so `import 'node:crypto'`
   fails to typecheck.
2. A lint rule (`no-restricted-imports`, `no-restricted-globals`) gives the fast
   in-editor signal.
3. `scripts/check-browser-safe.mjs` scans **emitted** JavaScript in CI. This
   catches what the other two cannot: a Node global that typechecks because
   `@types/node` leaked in transitively.

## Consequences

- Hashing is async, because WebCrypto is (ADR
  [0005](0005-webcrypto-for-hashing.md)).
- Baseline gzip measurement uses `CompressionStream`, not `node:zlib`.
- Tests need `node:test`, so they compile as a separate TypeScript project into
  `dist-test/`. See ADR [0014](0014-tests-via-tsc-and-node-test.md).
- `check-browser-safe` requires a build first; a stale `dist/` is its most common
  false result.
