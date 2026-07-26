# Architecture

## Overview

compdict does three things: encode, decode or inspect, and validate over HTTP.
The two packages split conformance logic from command and transport orchestration.

```
                    ┌─────────────────────────────────────────┐
                    │  @compdict/cli        (Node only)       │
   compdict ───────▶│                                         │
   (re-export)      │  argv → commands → transport → render   │
                    └───────────────────┬─────────────────────┘
                                        │ captured exchanges,
                                        │ bytes, options
                                        ▼
                    ┌─────────────────────────────────────────┐
   build        ───▶│  @compdict/core         (Node library)  │
   scripts          │                                         │
                    │  spec ─ headers ─ framing ─ matching     │
                    │       ─ codecs (wasm) ─ validate         │
                    └─────────────────────────────────────────┘
```

Everything that speaks HTTP or drives a terminal is in the CLI. Everything that
decides whether something conforms is in core, and validation there is **pure**:
it takes already-captured HTTP exchanges and returns findings.

That purity is a testability decision. Every check can be driven from a table of
synthetic exchanges with no server and no network, which is what makes the
cross-request checks tractable to test at all. Core is otherwise an ordinary Node
library and uses the Node API freely; see ADR
[0016](decisions/0016-core-is-node-only.md).

## Data flow of a `validate` run

```
  1  select transport          default h2, then h1 on failure
                               each attempt remains pinned       (cli/transport)
  2  resolve dictionary        --dictionary/--dictionary-file, or
                               the resource itself, or whatever
                               Link: rel=compression-dictionary
                               points at. RFC mechanisms only    (cli/commands)
  3  fetch + validate          remove Content-Encoding, hash decoded
                               bytes, and reject unusable metadata
  4  build request headers     realistic browser set, exact
                               order, Available-Dictionary      (cli/request)
  5  issue the request matrix  positive · negative · forged hash ·
                               unsafe Fetch context · repeats
  6  validate exchanges        pure, no I/O                     (core/validate)
  7  validate the stream       framing → window → decode →
                               trailing → round-trip            (core/validate)
  8  measure sizes             identity · plain · dcb · dcz    (cli/commands)
  9  derive verdict + render   human or JSON                    (cli/report)
```

Malformed, mismatched, unsafe or unsupported dictionary metadata stops at step
3. A freshness or cacheability problem remains a warning, but does not stop the
matrix. `validate` deliberately forces those bytes as a dictionary so it can
test server behaviour without simulating a browser cache lifetime. If the
positive probe returns no dictionary encoding, RFC 9842 permits that choice.
The compressed-response and stream checks are then inconclusive, not server
failures.

Step 5 is the part a hand-rolled `curl` test cannot do. Several checks,
`CE_ONLY_IF_OFFERED`, `ID_TRUST_REQUIRES_HASH`, `FLEET_CONSISTENCY`,
and `PROTOCOL_PARITY`, exist only in the relationships between those requests.

## Layers in `@compdict/core`

| Layer | Responsibility | Needs wasm? |
| --- | --- | --- |
| `spec/` | RFC constants, section registry, the check registry | no |
| `types/` | Frozen contracts | no |
| `headers/` | Structured Fields, `Use-As-Dictionary`, negotiation, caching | no |
| `framing/` | dcb/dcz fixed headers, window introspection | **no** |
| `matching/` | URLPattern boundary, RFC matching algorithms | no |
| `codec/` | Brotli and Zstandard bindings | yes, lazily |
| `validate/` | Orchestration; produces findings | only to decode |
| `encode.ts` | Artifact production, baselines | yes |

**`framing/` deliberately needs no codec.** Parsing a fixed header and reading a
compression window are bit manipulation, so `compdict inspect` on a truncated
40-byte file never instantiates wasm, and every framing error is diagnosable
without one. It also means the window check can run *before* the decode, which
is what turns "corrupt input" into "this stream uses a 32 MB window, which
exceeds the 16 MB limit".

## Three ideas that shape everything else

### 1. The check registry is the single source of truth

`packages/core/src/spec/checks.ts` defines every check once, and three things are
derived from it: the `CheckId` union used throughout the codebase, the generated
[conformance matrix](conformance-matrix.md), and the implementation checklist.

Maintaining those separately guarantees they drift. Generating them means a check
with no test is *visible* in the matrix rather than quietly absent.

### 2. Findings are two shapes, not one

```ts
type Finding = ConformanceFinding | OperationalFinding
```

A `ConformanceFinding` **cannot be constructed without an `RfcCitation`**, the
type system enforces it. An `OperationalFinding` (timeout, TLS failure, bad
input) can never produce a `non-conformant` verdict; it produces `inconclusive`.

"Your server is wrong" and "I could not reach your server" are different claims.
Conflating them makes every verdict the tool reports less trustworthy. See ADR
[0010](decisions/0010-verdicts-and-exit-codes.md).

### 3. Determinism is a design constraint, not a nice-to-have

A verdict must not change because of what the host runtime happens to ship. So:

- codecs are bundled wasm at pinned commits, never `node:zlib`
  (ADR [0006](decisions/0006-bundled-wasm-codecs.md));
- URL patterns use a pinned polyfill, never the native `URLPattern`
  (ADR [0003](decisions/0003-pinned-urlpattern-polyfill.md));
- dependencies are exact versions (`save-exact=true`);
- every report prints the Brotli commit, the Zstandard commit and the polyfill
  version.

CI runs on Node 22 and 24. A verdict that differs between them is a bug by
definition.

## Headers are a list, not a map

```ts
readonly headers: readonly HeaderField[]   // ordered, case preserved
```

compdict exists partly to catch servers that mis-handle field casing, send
`Available-Dictionary` twice, or split `Vary` across several lines. A
`Record<string, string>` destroys exactly the evidence needed to see those. The
helpers in `headers/field-list.ts` exist so nothing collapses it by accident.
`getOne` returns `undefined` for a duplicated field rather than merging.

## The wasm boundary

Four separately loadable modules with a flat C ABI over linear memory
(`wasm/src/*.c`), built standalone with no emscripten JS glue. A hand-written
loader over a flat ABI is smaller than the generated glue and keeps the wasm
boundary explicit.

Encoder and decoder are split because `brotli-encode.wasm` is 712 kB against the
decoder's 171 kB, and validating a stream someone else produced, which is the
common case, never needs the encoder.

`wasm/verify-artifacts.mjs` exercises the ABI end to end independently of any
TypeScript, which is what tells you whether a failure is in the codec build or in
the code on top of it.

## Where to add things

| Adding | Goes in | Also update |
| --- | --- | --- |
| A new conformance check | `spec/checks.ts` first | regenerate the matrix; add the finding site; add a fixture |
| A new header to parse | `headers/` | `spec/checks.ts` if it is checked |
| A CLI flag | `commands/types.ts`, then `cli.ts` | `docs/cli.md` |
| A new output field | `types/report.ts` | Add a versioned schema; bump its minor version |
| A misconfiguration to simulate | `commands/types.ts`, then `serve/` | a test asserting compdict catches it |
