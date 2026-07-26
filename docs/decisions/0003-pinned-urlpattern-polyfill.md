# 0003: Always the pinned `urlpattern-polyfill`, never native

**Status:** Accepted · 2026-07-25

## Decision

`match` patterns are always evaluated with `urlpattern-polyfill`, pinned to an
exact version, imported **by name**:

```js
import { URLPattern } from 'urlpattern-polyfill';   // deterministic: use this
import 'urlpattern-polyfill';                       // host-dependent: never
```

The import is confined to `packages/core/src/matching/url-pattern.ts`. The native
`URLPattern` global is never used.

## Rationale

The `match` member of `Use-As-Dictionary` is a URL Pattern (RFC 9842 §2.1.1), so
pattern semantics decide whether a dictionary is used at all.

Native `URLPattern` is not a fixed target. It arrived as a Node global in 24.0.0
and via `node:url` in 23.8.0, a long-EOL Current line; it was never backported to
22. Node's implementation is Ada's, Chrome's is liburlpattern, and Node's WPT
baseline plus spec-alignment fixes have kept moving *within* the 24.x line.

A conformance verdict that changes with the host's Node patch release is not a
conformance verdict. Same argument as the codecs (ADR
[0006](0006-bundled-wasm-codecs.md)).

Pinning the polyfill also removes the only thing that would have forced a Node 24
floor, which is what lets ADR [0002](0002-node-typescript-workspaces.md) sit at
22.

### Why the named import specifically

`urlpattern-polyfill`'s documented side-effect import form deliberately defers to
`globalThis.URLPattern` when the host already provides one. Using it would
reintroduce exactly the host-dependence this decision exists to remove, and it
would do so silently, on some machines and not others. This is the kind of thing
someone "simplifies" later in good faith, so it is enforced mechanically by
`scripts/check-urlpattern-import.mjs` and by a lint rule, not by convention.

`urlpattern-polyfill` is MIT with zero dependencies and passes the WPT suite, so
it costs nothing against the licence policy or the zero-dependency preference.

## Consequences

- One runtime dependency for `@compdict/core`.
- The polyfill is not guaranteed to agree with **Chrome** on every pattern, and
  Chrome is the implementation that decides whether a real dictionary gets used.
  That gap is real and is not closed by this decision. It is measured by the
  opt-in differential harness described in
  [docs/urlpattern-divergences.md](../urlpattern-divergences.md); divergences are
  reported upstream as bugs rather than worked around.
- Upgrading the pin is a deliberate act that may move verdicts, and belongs in
  the changelog.
