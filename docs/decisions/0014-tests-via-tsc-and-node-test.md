# 0014: `tsc` plus `node:test`, no test framework

**Status:** Accepted, revised by [0016](0016-core-is-node-only.md) · 2026-07-25

> The separate test project and `dist-test/` are gone. Tests now compile with
> everything else and are excluded from the published `files`. `tsc` plus
> `node:test` and no framework is unchanged.

## Decision

Tests are TypeScript, compiled by `tsc` into `dist-test/`, and run with Node's
built-in `node:test` runner. No Vitest, Jest or other framework. No experimental
type-stripping flags.

Each package has a second TypeScript project, `tsconfig.test.json`, which
compiles **all** of `src`. Tests included. Into `dist-test/`.

## Rationale

**No framework** keeps the dev-dependency surface small, which the licence policy
(ADR [0009](0009-licence-policy.md)) applies to as strictly as to runtime
dependencies. `node:test` covers what this project needs: a test runner, an
assertion library, and filtering by name.

**Compile rather than strip types.** Node's type stripping would avoid the build
step but requires either a flag or a version floor above the one ADR
[0002](0002-node-typescript-workspaces.md) settled on. Compiling is boring and
works identically on 22 and 24.

**A separate test project** because `@compdict/core` builds with `types: []` so
that a `node:` import fails to typecheck (ADR
[0004](0004-core-is-browser-safe.md)). Tests need `node:test`. Keeping them in a
second project preserves the compile-time guard on production sources while
letting tests use Node freely, and `dist-test/` is never published.

**That project compiles all of `src`, not just the test files.** Emitting only
tests into `dist-test/` was tried first and fails at runtime: the emitted tests
import `./constants.js` relative to themselves, the sources are in `dist/` one
directory over, and every test dies with `ERR_MODULE_NOT_FOUND`. The duplicate
compile is cheap and the alternative is a path-rewriting step nobody should have
to debug.

## Consequences

- `npm test` builds first. `npm run test:unit` skips the build when the output is
  already current.
- Running one file means naming the compiled path:
  `node --test packages/core/dist-test/spec/constants.test.js`.
- `@typescript-eslint/no-floating-promises` is disabled for `**/*.test.ts`; the
  runner owns the promises `test()` returns.
- If a browser-run test suite is ever needed for `@compdict/core`, it will need a
  third project. Not required in v1.
