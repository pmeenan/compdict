# 0002: Node + TypeScript, npm workspaces only

**Status:** Accepted · 2026-07-25

## Decision

Node.js and TypeScript, distributed on npm. The monorepo uses **npm workspaces
and nothing else**. No pnpm, Turbo, Nx or Lerna. The engines floor is
`node >= 22`.

## Rationale

**Node and npm** because half the audience: application developers
delta-compressing bundles. Already live there. `npx` covers CI usage and
`import` covers build-pipeline usage without a second distribution channel.

**npm workspaces only** to keep the contributor barrier low. This is a reference
tool for a standard; a CDN engineer should be able to clone it, run
`npm install && npm test`, and read the source without first learning a build
system. TypeScript project references handle the build ordering, which is the
only thing a task runner would have bought us.

**`node >= 22`** because Node 20 reached end of life in April 2026 and 22 is the
oldest line still in maintenance. Nothing in the design pushes higher:

- `node:http2` is ancient.
- The codecs are bundled wasm (ADR [0006](0006-bundled-wasm-codecs.md)), so
  `node:zlib`'s Zstandard support is not a constraint.
- URLPattern comes from a pinned polyfill (ADR
  [0003](0003-pinned-urlpattern-polyfill.md)), which removes the only thing that
  would have forced Node 24.
- `crypto.subtle`, `atob`/`btoa` and `CompressionStream` are all globals in 22.

## Consequences

- CI tests on 22 and 24. A verdict that differs between them is a bug by
  definition.
- No incremental-build cache beyond `tsc --build`. The tree is small; this has
  not been a problem.
- TypeScript is pinned to 6.0.3, not the current 7.x: see the Dead ends section
  of [AGENTS.md](../../AGENTS.md).
