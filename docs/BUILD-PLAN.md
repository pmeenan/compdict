# Build plan

The plan the implementation team executes. Phased, with a hard gate: **contracts
are frozen before any parallel work begins.** Phase 0 is complete, so that gate
has passed.

Tasks are sized at roughly one agent session. Every task card states its goal, the
files it **exclusively owns**, its dependencies, acceptance criteria, and required
tests.

## The rule that makes this work

**No two tasks running in parallel may write the same file.** If two tasks need
the same file, either serialise them or split the file. Every card lists what it
owns; if you need to change a file another running task owns, stop and coordinate
rather than editing it.

[`AGENTS.md`](../AGENTS.md) is the one deliberate exception, governed by the
append-only protocol in its section 8.

Every task ends with the **definition-of-done checklist** in AGENTS.md section 8.
Answer all four points in your summary. It is not optional and it is not
housekeeping.

---

## Phase 0: Scaffold and contracts · COMPLETE

Done by the bootstrap session, working alone. Nothing here is open.

Delivered: workspaces, TypeScript project references, lint, CI; every frozen
contract compiling with `notImplemented` stubs; the 46-check registry and the
generated conformance matrix; licence allowlist, checker and generated
`THIRD-PARTY-LICENSES.md`; README, 15 ADRs, `AGENTS.md`; fixture and report
schemas; the URL pattern corpus.

**Pulled forward from Phase 1:** the wasm build. Docker became available during
the session, so the codecs were built, committed and verified rather than
deferred. `npm run wasm:verify` exercises both codecs end to end. Task 1A is
correspondingly smaller than originally scoped.

---

## Phase 1: Core behaviour · COMPLETE

Not fully parallel. Three start immediately; three have real dependencies.

```
   1A codecs ────┬──────────────────────► 1E fixtures
                 │
   1C framing ───┼──────────────────────► 1F validate
                 │                            ▲
   1B headers ───┴──► 1D matching             │
        └───────────────────────────────────-─┘
        (1F needs sha256 from 1B)
```

| Task | Depends on | Can start |
| --- | --- | --- |
| 1A codecs | nothing | immediately |
| 1B headers | nothing | immediately |
| 1C framing | nothing | immediately |
| 1D matching | 1B | when 1B lands |
| 1E fixtures | 1A | when 1A lands |
| 1F stream validation | 1A, 1C, **1B** | 1B supplies `sha256`, which the digest check needs |

**Start 1A, 1B and 1C together.** 1B is the critical path: it gates 1D, and 1D
gates most of Phase 2.

**Cross-task tests belong to 1R.** 1E and 1F verify each other, since every
fixture's declared outcome must match what `validateStream` produces. Neither can
own that test, so it lives in the reconciliation task.

### Task 1A: Codec bindings

**Goal.** Bind `@compdict/core`'s codec interfaces to the committed wasm
artifacts.

Most of the risk is already gone: the artifacts exist, the C ABI is fixed, and
`wasm/verify-artifacts.mjs` is a working reference implementation of loading and
calling them. This task ports that into typed, memoised loaders.

**Owns**
```
packages/core/src/codec/brotli.ts
packages/core/src/codec/zstd.ts
packages/core/src/codec/registry.ts
packages/core/src/codec/loader.ts          (new, wasm instantiation helper)
packages/core/src/codec/*.test.ts
```

**Depends on** nothing.

**Acceptance criteria**
- `loadBrotliDecoder`, `loadBrotliEncoder`, `loadZstdDecoder`, `loadZstdEncoder`
  return working codecs and are memoised. Instantiating a module twice per
  process is pure waste.
- Encoder and decoder load **independently**: importing
  `@compdict/core/codec/brotli` and calling only `loadBrotliDecoder` must not
  fetch `brotli-encode.wasm`. It is 712 kB against the decoder's 171 kB, which is
  why the interface is shaped this way.
- `_initialize()` is called on instantiation and the three import stubs are
  provided. See AGENTS.md Gotchas; both bite immediately if missed.
- `maxOutputBytes` is enforced as a denial-of-service guard for network input.
  It is **not** a size limit: RFC 9842 bounds neither dictionary nor resource
  size, so the default must be well clear of anything legitimate.
- `createDecodeStream` and `createEncodeStream` are implemented, not just the
  one-shot helpers. They are what keeps resource size unbounded; see ADR
  [0015](decisions/0015-streaming-codec-abi.md). Exercise the
  `NEEDS_MORE_OUTPUT` branch with a deliberately small output buffer, as
  `wasm/verify-artifacts.mjs` does.
- `allowOversizedWindow: false` (the default) causes `lgwin > 24` dcb streams to
  fail; `true` decodes them for diagnostics.
- `bytesConsumed` is accurate, so `STREAM_NO_TRAILING_GARBAGE` can work.
- zstd: `refPrefix` re-applied per frame; `ZSTD_d_windowLogMax` raised to 27.
- The loader may read the `.wasm` from disk directly; core is a Node library.
- `codecVersions()` reports versions **without** instantiating the modules.

**Tests.** Round-trip both codecs against a dictionary; decode without a
dictionary fails; oversized-window behaviour in both modes; output cap enforced;
memoisation returns the identical instance; reported versions match
`wasm/versions.json`.

---

### Task 1B: Structured Fields and header parsing

**Goal.** Implement the Structured Fields subset and every RFC 9842 header on top
of it.

**Owns**
```
packages/core/src/headers/structured-fields.ts
packages/core/src/headers/field-list.ts
packages/core/src/headers/use-as-dictionary.ts
packages/core/src/headers/available-dictionary.ts
packages/core/src/headers/negotiation.ts
packages/core/src/headers/*.test.ts
packages/core/src/util/base64.ts
packages/core/src/hash/sha256.ts
```

**Depends on** nothing. **Blocks** 1D and most of Phase 2.

**Phase 3 contract note.** `CacheDirectives` gained `mustRevalidate` and
`public`, and the header API gained `responseFreshnessIssue` with an explicit
observation-time option. These additions support current freshness and
any-cache storage analysis. Tasks 1D, 2B and 2C were reverified against them.

**Acceptance criteria**
- Structured Fields parsing per RFC 9651 for Dictionary, Item, Inner List,
  String, Token, Byte Sequence. `SfParseError` carries a real offset and a
  useful `expected`. See ADR [0013](decisions/0013-own-structured-fields-parser.md);
  vague parse errors defeat the purpose of writing this ourselves.
- `parseUseAsDictionary` is all-or-nothing (RFC 9842 §2.1): no partial value on
  failure. Defaults applied on success: `match-dest` → `[]`, `id` → `''`,
  `type` → `'raw'`.
- `parseAvailableDictionary` accepts only a Byte Sequence and distinguishes
  hex-encoded input with its own error kind, the most common server-side
  misreading of §2.2.
- `analyseContentEncoding` reports stacked and duplicated codings separately.
- `analyseVary` follows values across repeated field lines.
- `getOne` returns undefined for a duplicated field rather than merging.
- `sha256` is synchronous, on `node:crypto`. `base64ToBytes` validates strictly
  before decoding: `Buffer.from(s, 'base64')` silently ignores invalid characters
  and missing padding, which is exactly what this check exists to catch.
- `BareItemValue` covers **every** RFC 9651 bare item, Date and Display String
  included, even though RFC 9842 uses neither. Unknown members must be ignored,
  and parsing is all-or-nothing, so a type the parser cannot represent turns a
  conformant header into a malformed one. Test unknown members, unknown
  parameters, and values split across repeated field lines.

**Tests.** RFC 9651 examples; every example header in RFC 9842 §2.1.5, §2.2, §2.3;
the malformed-header cases from the fixture corpus; `Available-Dictionary` given
hex, unpadded base64, wrong length, and duplicated; `Vary` split across lines.

---

### Task 1C: Framing and stream introspection

**Goal.** Parse and build dcb/dcz fixed headers; read the compression window out
of a stream without decoding it.

**Owns**
```
packages/core/src/framing/framed.ts
packages/core/src/framing/brotli-stream.ts   (new)
packages/core/src/framing/zstd-stream.ts     (new)
packages/core/src/framing/*.test.ts
```

**Depends on** nothing. Needs no codec: that is the point.

**Acceptance criteria**
- `parseFramedHeader` discriminates dcb from dcz by magic, validates lengths, and
  returns a typed `FramingError` for each failure mode.
- A dcz body served as `Content-Encoding: dcb` is `unknown-magic`, never silently
  accommodated.
- `readBrotliWindow` decodes the window bit field per RFC 7932 §9.1.
- `readZstdWindows` returns `{ frames: [], max: null, incomplete: true }` when
  there are too few bytes to read even the first frame header. It never returns
  null; `readBrotliWindow` still returns `StreamWindowInfo | null`.
- `readZstdWindows` returns **every frame's** window, not just the first.
  Zstandard permits concatenated frames (RFC 8878 §3.1) and each carries its own,
  so reading only the first lets an oversized later frame walk past the
  pre-decode check. Handle the Frame_Header_Descriptor and Window_Descriptor per
  RFC 8878 §3.1.1, **including Single_Segment_Mode**, where there is no
  Window_Descriptor and the window comes from Frame_Content_Size. Set
  `incomplete` when the stream ends mid-header; a partial scan is not proof that
  every frame is within the limit.
- Neither throws on short input. `readBrotliWindow` returns null;
  `readZstdWindows` returns an empty result with `incomplete: true`.

**Tests.** Every framing fixture; window extraction cross-checked against streams
encoded at known `lgwin`/`windowLog` values; single-segment zstd frames; a
one-byte input to each function; and **a valid first frame followed by an
oversized second frame**, which must be caught.

---

### Task 1D: URLPattern matching and selection

**Goal.** Implement the matching and selection algorithms of RFC 9842 §2.1.1,
§2.2.2 and §2.2.3.

**Owns**
```
packages/core/src/matching/url-pattern.ts
packages/core/src/matching/match.ts
packages/core/src/matching/*.test.ts
docs/urlpattern-divergences.md
```

**Depends on** 1B (for `parseUseAsDictionary` in the tests).

**Phase 3 contract note.** `SelectionResult` gained check results, and the
matching API gained structural origin confinement and build-coverage results.
This is additive. Task 2C and the Phase 3 API documentation were updated.

**Acceptance criteria**
- The polyfill is imported by name, only in `url-pattern.ts`.
  `npm run check:urlpattern-import` passes.
- Each algorithm implemented **step for step**, with the RFC step numbers in
  comments. Divergence from the printed algorithm is a bug even when the result
  agrees.
- **Both** algorithms compile the pattern against the **dictionary** URL, per ADR
  [0012](decisions/0012-match-base-url-asymmetry.md). §2.2.2 step 6 as printed
  says `baseURL=URL`, meaning the request URL; that is an editorial slip,
  confirmed by an author of RFC 9842. Do not follow the printed text.
- [docs/fetch-integration.md](fetch-integration.md) records the browser-side
  model, including that the pattern is created once at storage time against the
  dictionary URL. Treat it as settled; build against it.
- Every case in `fixtures/patterns/corpus.json` passes.
- `selectDictionary` applies §2.2.3 precedence in order and reports why each
  loser lost.
- Run the differential harness against Chrome and record any divergences in
  `docs/urlpattern-divergences.md`. This now measures polyfill-versus-Chrome
  behaviour; it is no longer needed to settle the base-URL question.

**Tests.** The whole pattern corpus; named groups with and without a custom
regexp (the boundary implementations get wrong); each selection tie-break in
isolation; cross-origin escape probes.

**Note.** The differential harness needs a browser and cannot gate normal CI.
Build it as an opt-in script. Any divergence you find is an upstream bug report,
not something to work around silently.

---

### Task 1E: Fixture corpus and its generator

**Goal.** Produce the valid and deliberately-malformed corpus, and the generator
that makes it reproducible.

**Owns**
```
fixtures/manifest.json
fixtures/dictionaries/**
fixtures/originals/**
fixtures/streams/**
scripts/generate-fixtures.mjs
```

**Depends on** 1A (needs working codecs to produce valid streams).

**Acceptance criteria**
- At least one valid fixture per encoding that round-trips exactly.
- Malformed fixtures covering every category in `fixtures/README.md`: truncated
  header, truncated payload, wrong magic, cross-encoding magic, hash mismatch,
  oversized window, trailing garbage.
- Every entry validates against `fixtures/manifest.schema.json`.
- `expect.valid` and `expect.decodes` are set independently: an oversized window
  and trailing garbage both decode fine while being non-conformant.
- The generator records the codec commits it used in the manifest's `generator`
  block.
- Regenerating produces byte-identical output.
- Usable by other implementations without reading compdict's source. That is a
  stated goal of the corpus, not a nice-to-have.

**Tests.** The manifest validates against its schema; every fixture's declared
outcome matches what `validateStream` produces (this test is what keeps 1E and 1F
honest about each other).

---

### Task 1F: Stream validation and encoding

**Goal.** Implement `validateStream` and `encodeStream`.

**Owns**
```
packages/core/src/validate/stream.ts
packages/core/src/validate/*.test.ts
packages/core/src/encode.ts
packages/core/src/encode.test.ts
```

**Depends on** 1A, 1C and **1B**. 1B owns `hash/sha256.ts`, which
`STREAM_HASH_MATCHES_DICTIONARY` needs. Uses 1E's fixtures once they exist, but
can start against its own inline vectors.

**Owns checks:** `STREAM_HASH_MATCHES_DICTIONARY`, `STREAM_WINDOW_WITHIN_LIMIT`,
`STREAM_DECODES`, `STREAM_NO_TRAILING_GARBAGE`, `STREAM_ROUND_TRIP`,
`SAVINGS_VS_BASELINE`, `ENCODE_COST`.

**Acceptance criteria**
- Checks run in the documented order and continue past failures wherever
  continuing is still meaningful. One error must not mask the rest.
- The window check runs **before** the decode and reads the window from the
  header, so an over-large window reports its actual size rather than surfacing
  as an opaque decoder error.
- Round-trip comparison when `original` is supplied.
- Every finding carries an `RfcCitation` and the `CheckId` that produced it.
- Skipped checks report a reason. A run without a dictionary must not claim
  `STREAM_HASH_MATCHES_DICTIONARY` passed.
- `encodeStream` verifies by default (`verify: true`): a tool whose own output is
  not round-trip checked has no standing to complain about anyone else's.
- `measureBaselines` uses the bundled codecs for `br`/`zstd` and
  `node:zlib` for gzip.
- `FETCH_REQUEST_DESTINATIONS` is now transcribed from Chromium and verified. Do
  not "correct" the empty-string entry to `'empty'`: they are different
  vocabularies, and `UAD_MATCH_DEST_EMPTY_STRING` exists to catch servers that
  confuse them.

**Tests.** Every fixture produces its declared verdict; each error path
individually; a valid stream with one byte appended trips
`STREAM_NO_TRAILING_GARBAGE` and nothing else.

---

### Task 1R: Phase 1 reconciliation

**Goal.** Integrate, and leave the repo correct for Phase 2.

**Owns** `AGENTS.md` (structural sections), `docs/architecture.md`,
`docs/conformance-matrix.md` (regenerate), `CHANGELOG.md`.

**Depends on** 1A–1F all merged. **Runs alone**: no other task may be in flight.

**Acceptance criteria**
- Rewrite AGENTS.md sections 1–5; fold durable lessons out of the session log;
  prune stale entries. Keep it under ~400 lines.
- Regenerate the conformance matrix; confirm every implemented check has a test.
- Confirm README examples still match actual behaviour.
- `npm run verify` and `npm run wasm:verify` pass from a clean clone.
- Record any contract change made during Phase 1 and notify dependent Phase 2
  tasks.
- **Owns the 1E/1F mutual test**: every fixture's declared outcome in
  `manifest.json` matches what `validateStream` produces. Neither task can own
  it, since each is the other's oracle.

---

## Phase 2: Transport, CLI, reporting · COMPLETE

All depend on Phase 1 being merged.

```
   2D serve ──────► 2A transport ──┐
                                   ├──► 2C cli
   2B http validation ─────────────┘
```

| Task | Depends on | Notes |
| --- | --- | --- |
| 2D serve | Phase 1 | Start first. Everything else tests against it. |
| 2B http validation | Phase 1 | Pure and table-driven. Fully parallel with 2D. |
| 2A transport | 2D | Its tests need an origin to talk to. |
| 2C cli | 2A, 2B | Wires them together. |

**Beware the circular acceptance criteria.** 2A's tests need `serve`, and 2D's
headline test, that compdict reports `CONFORMANT` against `--misconfigure=none`,
needs `runValidate` from 2C. Break the loop by splitting 2D's tests:

- 2D owns **protocol-level** tests. For each misconfiguration, assert the raw
  bytes and headers the origin emits, driven with `node:http` directly. No
  compdict transport and no `runValidate`.
- The **end-to-end** assertion, that each misconfiguration produces exactly the
  expected check failure and no others, belongs to **2R**. It is the strongest
  evidence the tool works and it cannot be owned by any single task.

### Task 2A: Transport

**Owns**
```
packages/cli/src/transport/index.ts
packages/cli/src/transport/http1.ts        (new)
packages/cli/src/transport/http2.ts        (new)
packages/cli/src/transport/h3-curl.ts      (new)
packages/cli/src/transport/*.test.ts
packages/cli/src/request/headers.ts
packages/cli/src/request/*.test.ts
```

**Acceptance criteria**
- `node:http`, `node:https` and `node:http2`. ALPN-pinned for `https:`, direct
  selection for `http:` with h2c by prior knowledge, since ALPN is TLS-only (ADR
  [0007](decisions/0007-raw-transport.md)). A server that will not negotiate the
  requested protocol errors. The transport never falls back internally.
- No header is added, reordered or rewritten beyond what the protocol requires.
  No `Accept-Encoding` of the transport's own.
- Bodies returned with content coding intact.
- Redirects off by default: following one changes the URL that `match` is
  evaluated against.
- Timeouts and body caps enforced.
- `buildRequestHeaders` emits a realistic Chrome header set with settable
  `Sec-Fetch-*`, and preserves order.
- `openTransport('h3', …)` throws with a message pointing at the ADR.

**Tests.** Against `compdict serve` from 2D: no network. Header order survives
HTTP/1.1; both protocols return identical bytes for the same resource; timeout and
cap behaviour.

---

### Task 2B: HTTP validation

**Owns**
```
packages/core/src/validate/http.ts
packages/core/src/validate/http.test.ts
packages/core/src/validate/cors.ts         (new)
```

**Note.** This is in `core` and must stay **pure**: it takes captured exchanges
and does no I/O. That is what lets every check be driven from a table of synthetic
exchanges with no server.

**Phase 3 contract note.** `DictionaryResponseInput` gained optional `nowMs`.
Callers supply it when `Date` must contribute to current age. Without it the
validator remains pure and reports Date-based freshness conservatively. Task 2C
supplies the observation time.

**Post-Phase 3 API note.** `CrossRequestInput` gained optional
`plainCompressed`. `SELF_DICTIONARY_DELTA` uses this clean ordinary-compression
exchange instead of the negative conformance probe. The negative probe remains
dedicated to `CE_ONLY_IF_OFFERED`. It also gained optional
`crossOriginProbeSeverity`, which defaults to warning and lets the CLI mark an
invented cross-origin context as informational.

**Acceptance criteria**
- Every check in the `dictionary-response`, `compressed-response` and
  `cross-request` scopes of the conformance matrix.
- `passesCrossOriginCheck` implements the six steps of §9.3.3 exactly.
- The CLI's cross-origin probe uses CORS mode and an Origin. Wildcard or exact
  `Access-Control-Allow-Origin` passes the relevant step. A synthetic context is
  informational; an explicit cross-origin `--page-url` makes it a warning.
- `VARY_AVAILABLE_DICTIONARY` applies only when an opaque intermediary can
  reuse the dictionary-compressed response. Bare `no-store`, `no-cache` and
  `private` make it not applicable.
- `VARY_DICTIONARY_ID` is a **warning**: the RFC names only `accept-encoding`
  and `available-dictionary`. Do not promote it to an error.
- `SELF_DICTIONARY_DELTA` compares against a clean response that neither offers
  nor returns dcb or dcz. A dictionary-coded negative probe is not a size
  baseline.
- Missing inputs produce `skip` with a reason, never a silent pass.

**Tests.** Table-driven over synthetic exchanges; every §9.3.3 branch; the
negative Accept-Encoding case; forged Dictionary-ID; fleet inconsistency;
protocol-parity mismatch.

---

### Task 2C: CLI and reporting

**Post-Phase 3 contract note.** `EncodeOptions` gained the optional
`hashSuffix` field. The `--hash` and `--hash-hex` flags append the dictionary
SHA-256 to the complete output path as unpadded base64url or lowercase hex.
This is an additive programmatic API change.

An omitted validate destination is inferred without changing the
`ValidateOptions` shape. An explicit destination wins. Otherwise, a supplied
dictionary's first recognised matching `match-dest` wins, followed by `.js`,
`.css`, and the `document` fallback. Extension inference uses only the URL
pathname.

**Owns**
```
packages/cli/src/cli.ts
packages/cli/src/bin/compdict.ts
packages/cli/src/commands/index.ts
packages/cli/src/commands/validate.ts, encode.ts, inspect.ts, match.ts  (new)
packages/cli/src/report/render.ts
packages/cli/src/report/*.test.ts
packages/compdict/src/**
docs/cli.md
```

**Acceptance criteria**
- `node:util` `parseArgs`; no argument-parsing dependency.
- The bare `compdict validate <url>` form resolves a dictionary in the documented
  order: the resource itself, then `Link: rel="compression-dictionary"`, then
  give up and say so. Only those two RFC mechanisms; no guessing.
- An omitted fetch destination follows the documented `match-dest`, pathname,
  and `document` inference order. Query parameters do not affect extensions.
- The default protocol mode tries pinned h2 first and visibly falls back to
  pinned HTTP/1.1 on failure. Explicit single-protocol modes remain pinned, and
  `both` remains available for parity testing.
- Savings use one successful protocol and separate clean identity,
  `gzip, br, zstd`, dcb-only and dcz-only requests. Clean baselines carry no
  dictionary negotiation fields.
- Dictionary freshness and cacheability problems remain warnings and do not
  stop the diagnostic request matrix. Structural, matching, security, pipeline
  and unsupported-type failures still prevent advertisement.
- A dictionary reached through the link is validated like any other before use,
  and `LINK_DICTIONARY_COVERS_RESOURCE` reports whether its `match` covers the
  resource that linked to it.
- When no dictionary can be resolved, dependent checks are **skipped with a
  reason**, and the verdict is `inconclusive`, not `non-conformant`. compdict
  found nothing wrong; it found nothing to test.
- Human output matches the README examples: they are the contract, and a reader
  who copies a command should see what the README showed them.
- Exact duplicate findings across protocol test matrices are reported once and
  annotated with every contributing test case. Distinct observations remain
  separate.
- Every error and warning line carries its RFC section, the observed value, and a
  remediation.
- `--json` validates against `schema/report-1.1.0.json`.
- Exit codes per ADR [0010](decisions/0010-verdicts-and-exit-codes.md);
  `--allow-warnings` maps 1 → 0 and affects nothing else.
- Every report prints both codec versions and the polyfill version.
- `main()` returns a code; it does not call `process.exit` (buffered stdout gets
  truncated, and it makes the CLI untestable in-process).
- Colour respects `NO_COLOR` and TTY detection.

**Tests.** In-process `main()` with argv arrays; `--json` output schema-validated;
one golden human-output test per verdict; exit-code mapping.

---

### Task 2D: Misbehaving test origin

**Owns**
```
packages/cli/src/commands/serve.ts         (new)
packages/cli/src/serve/**                  (new)
packages/cli/src/serve/*.test.ts
```

**Acceptance criteria**
- Every `Misconfiguration` value in `commands/types.ts` is implemented and
  produces the fault it names.
- Plain HTTP on localhost by default, and no certificate anywhere. `http://localhost`
  is already a secure context, so this exercises the real path for every check
  including the secure-context ones. Node cannot sign a certificate without a
  dependency, so this also avoids committing a private key. `--tls` with
  `--cert`/`--key` exists for TLS-specific testing only.
- Binds two cleartext ports, HTTP/1.1 and h2c, because they cannot share one.
  `port: 0` binds ephemeral ports and `h2cPort` defaults to 0 too rather than to
  `port + 1`, which would ask for privileged port 1.
- `runServe` resolves **once all listeners are bound**, returning `ServeOrigins`
  and `close()`.
- `--misconfigure=none` serves a fully conformant exchange.

**Tests, protocol level only.** For each misconfiguration, assert the raw bytes
and headers the origin emits, driven with `node:http` and `node:http2` directly.
**Do not use compdict's transport or `runValidate`.** 2A depends on 2D, so
reaching back to 2A or 2C would close a cycle.

The end-to-end assertion, that each misconfiguration produces exactly the
expected check failure and no others, belongs to **2R**. It is the strongest
evidence the tool works and no single task can own it.

---

### Task 2R: Phase 2 reconciliation

Same shape as 1R. Owns AGENTS.md structural sections, `docs/architecture.md`,
`docs/cli.md` consistency, `CHANGELOG.md`. Runs alone.

**Also owns the end-to-end suite**, which no Phase 2 task can own without a
cycle: for every `Misconfiguration`, `runValidate` against `compdict serve`
produces exactly the expected check failure and no others, and
`--misconfigure=none` returns `CONFORMANT`. That last one is the check that
compdict is not simply reporting failures indiscriminately, and it is the
strongest evidence the tool works.

---

## Phase 3: Documentation, polish, release · COMPLETE

### Task 3A: API and troubleshooting documentation

**Owns** `docs/api-core.md`, `docs/troubleshooting.md`, `docs/json-output.md`,
`packages/*/README.md`.

Troubleshooting is organised **by symptom**, not by check id: people arrive with
"my dictionary is never used", not with a check name. Each entry names the likely
causes, the compdict command that confirms it, and the fix.

### Task 3B: Conformance matrix completion and coverage audit

**Owns** `docs/conformance-matrix.md` (regenerate),
`packages/core/src/spec/checks.ts`, `docs/coverage.md` (new).

Walk RFC 9842 section by section and confirm every testable requirement has a
check or an explicit entry in "Deliberately not checked". Adding checks means
editing the registry, which is why this task owns it exclusively, nothing else
may be in flight against it.

### Task 3C: Release preparation

**Owns** `CHANGELOG.md`, `.github/workflows/release.yml`, `docs/releasing.md`
(new).

See the release checklist below.

---

## Check ownership

Every check id in the registry is implemented by exactly one task.
`npm run check:check-ownership` parses this table and fails if any check is
unclaimed, claimed twice, or does not exist. Adding a check to the registry
without an owner therefore fails CI, which is what stops checks from being
published with nothing behind them.

Owning a check means producing its `CheckResult`, its findings, and its tests.

| Task | Owns checks |
| --- | --- |
| 1C | `STREAM_MAGIC_VALID`, `STREAM_HEADER_COMPLETE`, `STREAM_PAYLOAD_PRESENT` |
| 1D | `UAD_MATCH_SAME_ORIGIN`, `SELECTION_PRECEDENCE`, `PIPELINE_MATCH_COVERS_BUILD` |
| 1B | `UAD_PARSES`, `UAD_MATCH_REQUIRED`, `UAD_MATCH_IS_STRING`, `UAD_MATCH_NO_REGEXP`, `UAD_MATCH_DEST_VALID`, `UAD_MATCH_DEST_ALL_UNRECOGNISED`, `UAD_MATCH_DEST_EMPTY_STRING`, `UAD_ID_LENGTH`, `UAD_TYPE_KNOWN` |
| 1F | `STREAM_HASH_MATCHES_DICTIONARY`, `STREAM_WINDOW_WITHIN_LIMIT`, `STREAM_DECODES`, `STREAM_NO_TRAILING_GARBAGE`, `STREAM_ROUND_TRIP`, `SAVINGS_VS_BASELINE`, `ENCODE_COST` |
| 2A | `AD_BYTE_SEQUENCE`, `AD_SINGLE_HEADER`, `DID_ECHOED` |
| 2B | `UAD_PRESENT`, `DICT_SECURE_CONTEXT`, `DICT_CACHEABLE`, `DICT_HASH_OVER_DECODED_BYTES`, `DICT_WITHIN_BROTLI_REACH`, `LINK_REL_DICTIONARY`, `LINK_DICTIONARY_COVERS_RESOURCE`, `CE_IS_DICTIONARY_ENCODING`, `CE_NOT_STACKED`, `VARY_ACCEPT_ENCODING`, `VARY_AVAILABLE_DICTIONARY`, `VARY_DICTIONARY_ID`, `RESPONSE_SECURE_CONTEXT`, `CORS_READABLE`, `CE_ONLY_IF_OFFERED`, `ID_TRUST_REQUIRES_HASH`, `SELF_DICTIONARY_DELTA`, `SEC_FETCH_CROSS_ORIGIN`, `PROTOCOL_PARITY`, `FLEET_CONSISTENCY` |
| 2C | `PIPELINE_DICTIONARY_UNMUTATED` |

Notes on the less obvious assignments:

- The **request `self` checks go to 2A**, not 2B, because they verify the request
  compdict builds, and `buildRequestHeaders` is 2A's file.
- **`DICT_HASH_OVER_DECODED_BYTES` goes to 2B.** It verifies the decoded
  representation boundary used by HTTP dictionary validation, even though its
  finding scope is `self`.
- **`SELECTION_PRECEDENCE` goes to 1D.** It is a `self` check but it is pure
  matching logic, and `selectDictionary` is 1D's.
- **`PIPELINE_MATCH_COVERS_BUILD` goes to 1D**, for the same reason: it is
  pattern evaluation over a set of build outputs, with no I/O.
- **`PIPELINE_DICTIONARY_UNMUTATED` goes to 2C**, because it needs a local file
  and an origin fetch in the same run.

## Release checklist

**Version policy.** All three packages share one version, bumped together. Semver
applies to the CLI surface, the `@compdict/core` API, **and** the exit codes.
Adding a check that produces a new error is a **minor** bump, not patch: it can
turn a passing build red. Removing or renaming a check id is **major**.

The report schema versions independently, see
`packages/core/src/types/report.ts`.

Before tagging:

- [ ] `npm run verify` passes from a clean clone.
- [ ] `npm run wasm:verify` passes.
- [ ] `npm run wasm:build` reproduces the committed artifacts byte for byte.
- [ ] `npm run check:licenses` passes; `THIRD-PARTY-LICENSES.md` regenerated.
- [ ] `docs/conformance-matrix.md` regenerated and committed.
- [ ] README examples match actual output.
- [ ] `CHANGELOG.md` updated. New checks and any changed verdict behaviour are
      called out explicitly. A user's build going red must be explainable from
      the changelog alone.
- [ ] `AGENTS.md` Current state reflects reality.
- [ ] Codec pins and the polyfill pin are recorded in the changelog if changed.

Then:

- [ ] Bump all three package versions.
- [ ] Tag `vX.Y.Z`; push the tag. The release workflow publishes with
      `--provenance` in dependency order: core, cli, compdict.
- [ ] Verify all three appear on npm with provenance attached.
- [ ] Smoke-test `npx compdict@X.Y.Z --version` from a clean environment.

---

## Open questions

No implementation blockers remain.

One editorial point is worth raising upstream when convenient: the `match-dest`
steps in [whatwg/fetch#1854](https://github.com/whatwg/fetch/pull/1854) do not
distinguish a list that was empty as written, which is a wildcard, from one that
became empty after unsupported destinations were filtered out, which must match
nothing. Read literally, `match-dest=()` would not be stored. The intent is clear
and compdict implements the intent; only the wording needs a guard on "non-empty
before filtering". See [docs/fetch-integration.md](fetch-integration.md).

## Resolved

Recorded so nobody re-opens them.

- **The `match` base URL** is the dictionary URL, in both algorithms. §2.2.2
  step 6 as printed is an editorial slip and an erratum candidate. ADR 0012.
- **The dcz window rounds UP and the comparison is inclusive.** The limit is the
  next power of two at or above `max(8 MiB, 1.25 x dictionary)`, capped at
  128 MiB, and a window exactly equal to it is conformant. Rounding down would
  give a window smaller than the dictionary for anything above 8 MiB. §5's "MUST
  be lower than this limit" is an editorial slip; "MUST NOT exceed" is the
  intent. ADR 0011, with guard tests on both the rounding and the boundary.
- **The Brotli pin** is v1.2.0, which fixes critical issues present in v1.1.0.
- **Resource and dictionary size.** The 16 MB `dcb` window bounds the window
  only. The codec ABI is streaming so resource size is unbounded, and
  `DCB_MAX_REACHABLE_DICTIONARY_BYTES` records what actually bounds a dictionary.
- **Fetch destinations** are transcribed from Chromium's `request_destination.cc`,
  including the empty-string versus `"empty"` split.
- **Test origin TLS** is not needed. `http://localhost` is a secure context, so
  `compdict serve` runs plain HTTP and no certificate is committed anywhere.
- **Dictionary discovery** is limited to the RFC's two mechanisms: the target
  resource can declare itself with `Use-As-Dictionary`, or name a dictionary
  through `Link: rel=compression-dictionary`. The explicit CLI options remain
  available for build artifacts and controlled tests.
- **Client and browser conformance** is out of scope. The web platform tests
  cover it. compdict tests servers and build artifacts.
- **`@compdict/core` is Node-only.** The browser-safety constraint had no
  consumer and was removed. ADR 0016.
- **The Fetch integration has been read and reconciled**, and is settled in
  substance: it was written by an author of RFC 9842 who also wrote the Chromium
  implementation. It confirms the `match` base URL is the dictionary URL. Its
  client-side model is distilled in
  [docs/fetch-integration.md](fetch-integration.md).
- **Copyright, repo and npm scope**: Patrick Meenan, `github.com/pmeenan/compdict`,
  npm scope owned by `pmeenan`.
