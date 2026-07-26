# AGENTS.md

Operating manual and shared working memory for agent sessions on compdict.

This file holds what an agent needs that is **not** in the user-facing docs and
**not** obvious from the code. If a human user would want the information, it
belongs in `docs/` or the README, and this file links to it. Duplicated content
drifts, and a stale operating manual is worse than none.

Target size: **~400 lines**. When it exceeds that, the reconciliation task at the
next phase boundary moves detail into `docs/` and leaves a link.

---

## 1. Orientation

compdict checks, encodes and inspects Compression Dictionary Transport (RFC
9842), including the `dcb` and `dcz` content encodings. Treat it as a reference
conformance checker. Correctness and precise citation matter more than features.
A wrong verdict is worse than a missing one.

Read these before changing code:

1. [RFC 9842](https://www.rfc-editor.org/rfc/rfc9842.txt), in full.
2. [The build plan](docs/BUILD-PLAN.md), including task ownership.
3. Frozen contracts in `packages/core/src/spec/`, `packages/core/src/types/`,
   `packages/core/src/codec/types.ts`, `packages/cli/src/transport/types.ts` and
   `packages/cli/src/commands/types.ts`.
4. [Architecture](docs/architecture.md), [decisions](docs/decisions/) and the
   generated [conformance matrix](docs/conformance-matrix.md).
5. [Fetch integration](docs/fetch-integration.md) before changing matching or
   CORS checks.

---

## 2. Ground rules

1. **RFC 9842 is the source of truth.** Where any document in this repo,
   including this one, disagrees with the RFC, the RFC wins, and you fix the
   document in the same change. Do not reason from memory about what the spec
   says. Open it.

2. **Every conformance finding cites an RFC section.** The type system enforces
   this: `ConformanceFinding` cannot be constructed without an `RfcCitation`.
   Findings that are not about the RFC, such as a timeout or a TLS failure, are
   `OperationalFinding` and never produce a `non-conformant` verdict. They
   produce `inconclusive`.

3. **The tool does not invent MUSTs, and does not charge clients' obligations to
   servers.** Most of RFC 9842's normative keywords bind the **client**, and
   compdict is the client. Before labelling a check `MUST`, check who the keyword
   binds. `definitional` covers format and syntax the RFC states without a
   keyword; `derived` covers everything else. A `derived` or `definitional` check
   may be an error only where the thing checked makes dictionary compression
   demonstrably not work.

   Section 2.2.2 dictionary matching is the worked example: it is a client-side
   algorithm run *before* the request, so a server has no obligation to repeat
   it, and probing one with a mismatched `Sec-Fetch-Dest` would fail a conformant
   server. compdict evaluates it locally instead.

4. **`@compdict/core` is a Node library.** Use the Node API freely. The one
   exception is the codecs: `node:zlib` must never be used for `dcb`/`dcz` work,
   because a verdict must not vary with the host's Brotli build. Validation in
   `validate/` stays pure and does no I/O, for testability rather than
   portability. See ADR
   [0016](docs/decisions/0016-core-is-node-only.md).

5. **Never use the native `URLPattern`.** Always the pinned
   `urlpattern-polyfill`, always via the named export, only from
   `packages/core/src/matching/url-pattern.ts`. The bare side-effect import
   `import 'urlpattern-polyfill'` defers to the host implementation when one
   exists, which is the host-dependence the pin exists to remove. Enforced by
   `scripts/check-urlpattern-import.mjs`.

6. **The licence allowlist is enforced in CI.** Every dependency, including
   transitive and development dependencies, must be allowed by
   `license-allowlist.json`. Prefer zero dependencies. See
   [CONTRIBUTING.md](CONTRIBUTING.md#licensing).

7. **The frozen contracts are frozen.** Changing one is a coordination event, not
   a refactor. Say so in the PR, check `docs/BUILD-PLAN.md` for dependent tasks,
   and note it on each. `npm run check:contracts` lists what a branch touched.
   Filling in a stub body is not a contract change. Changing its signature is.

8. **No two parallel tasks write the same file.** That constraint is what makes
   multi-agent execution work. This file is the one deliberate exception, under
   the update protocol in section 9.

9. **Verdicts must be reproducible.** Bundled wasm codecs at pinned commits, a
   pinned URLPattern polyfill, exact dependency versions (`save-exact=true`). If
   a change could make a verdict depend on the host runtime, it is wrong.

---

## 3. Writing style for the README and docs

Write plain English for a busy reader. This applies to the README, docs, package
READMEs, changelog, CLI output and, where practical, code comments.

- Do not use em dashes.
- Use short sentences and active voice.
- Remove puffery, throat-clearing and unnecessary words.
- State what the tool does before explaining why.
- Prefer a copy-pasteable command with real output to abstract prose.
- Use second person for instructions.
- Use the repository's British spelling consistently.

Leave an edited page cleaner, but do not rewrite it only for style.

---

## 4. Repository map

```
packages/core/      @compdict/core. Framing, headers, matching, codecs.
  src/spec/         RFC constants, section registry, the CHECK REGISTRY
  src/types/        Frozen type contracts
  src/headers/      Structured Fields, Use-As-Dictionary, negotiation
  src/framing/      dcb/dcz fixed headers, stream window introspection
  src/matching/     URLPattern boundary and the RFC matching algorithms
  src/codec/        Codec interfaces and wasm bindings
  src/validate/     Pure validation over captured data, no I/O
  wasm/             The four committed .wasm artifacts

packages/cli/       @compdict/cli, Node-only. Transport, commands, rendering.
  src/transport/    node:http/https/http2, protocol pinned per request
  src/request/      Realistic browser header sets
  src/commands/     validate, encode, inspect, match, serve
  src/report/       Human and JSON rendering

packages/compdict/  compdict, a re-export shim and nothing else
wasm/               Build scripts, pinned refs, C shims, artifact verifier
fixtures/           Test corpus and the URL pattern corpus
schema/             The versioned JSON report schema
scripts/            Generators and CI policy checks
docs/               Everything a human reader needs
```

Use [the build plan](docs/BUILD-PLAN.md) for task scope,
[decisions](docs/decisions/) for settled design, [CLI docs](docs/cli.md) for
flags, [core API docs](docs/api-core.md) for exports,
[troubleshooting](docs/troubleshooting.md) for symptoms, and
[`report-1.1.0.json`](schema/report-1.1.0.json) for report shape.

---

## 5. How to work

```bash
npm install            # no install scripts run anywhere; ignore-scripts=true
npm run build          # tsc project references -> packages/*/dist
npm test               # builds, then runs node:test over dist
npm run lint
npm run typecheck
npm run verify         # typecheck, lint, test, licences, urlpattern, ownership
```

`verify` omits generated-file diffs and `wasm:verify`.
`.github/workflows/ci.yml` defines CI. Add new `check:*` and `gen:*` scripts
there too.

Run one test file:

```bash
npm run build && node --test packages/core/dist/spec/constants.test.js
```

Run one test by name:

```bash
node --test --test-name-pattern="dcz window" packages/core/dist/**/*.test.js
```

Tests live beside the code and compile into `dist/`. Package `files` lists keep
them out of published tarballs.

```bash
npm run wasm:verify    # host-only, no Docker: checks the committed artifacts work
npm run wasm:build     # Docker: rebuilds from pinned upstream sources
```

Rebuild wasm only after changing `wasm/src/*.c`, `wasm/build.sh` or
`wasm/versions.json`. See [wasm/README.md](wasm/README.md).

One row per step in `.github/workflows/ci.yml`.

| CI step | Local equivalent |
| --- | --- |
| Typecheck | `npm run typecheck` |
| Lint | `npm run lint` |
| Unit tests | `npm test` |
| Verify the committed wasm artifacts | `npm run wasm:verify` |
| Licence allowlist | `npm run check:licenses` |
| URLPattern import discipline | `npm run check:urlpattern-import` |
| Check ownership | `npm run check:check-ownership` |
| Generated files are up to date | Run every `gen:*` script and `npm run fixtures:generate -- --check`, then inspect `git diff` |
| wasm rebuild reproducible (on demand) | `npm run wasm:build && git diff --exit-code packages/core/wasm` |

Generated files are committed. Regenerate them after changing their inputs.

---

## 6. Current state

Phases 0 through 3 are complete. Core implements all 45 RFC-cited checks. The
CLI implements raw HTTP/1.1 and HTTP/2 transport, live validation, encoding,
inspection, matching, reporting and the misbehaving test origin. The 17
generated fixtures agree with the validator, and every origin fault mode has an
exact end-to-end finding assertion.

The API, CLI, JSON output, troubleshooting and RFC coverage docs are complete.
All three npm packages pass isolated tarball installation and smoke tests. The
tag-gated release workflow rebuilds wasm in an isolated container, verifies the
checkout again, and publishes the checked tarballs in dependency order.

---

## 7. Gotchas

Append-only during a phase. Newest at the bottom.

- **`Object.freeze` throws on a populated `Uint8Array`**
  (`TypeError: Cannot freeze array buffer views with elements`). The magic-number
  constants were `Uint8Array`s and were therefore silently mutable. They are now
  frozen `readonly number[]`. Use `magicBytes()` to materialise them. There is a
  regression test.

- **Standalone wasm needs `_initialize()` called first.** `-sSTANDALONE_WASM`
  emits a WASI "reactor" module. If you instantiate and call `cd_malloc`
  immediately, it faults with `memory access out of bounds` from inside the
  allocator, with no hint as to why. Call `instance.exports._initialize?.()`
  first. See `wasm/verify-artifacts.mjs`.

- **The wasm modules need import stubs.** All four import
  `env.emscripten_notify_memory_growth`. `brotli-encode` additionally imports
  `wasi_snapshot_preview1.proc_exit` and `fd_write` from an abort path that is
  never reached. Instantiation fails without all of them.

- **`git ls-remote --tags --refs` reports the tag object for an annotated tag,
  not the commit.** zstd's `v1.5.7` is annotated: the tag object is `ac66b19e`,
  the commit is `f8745da6`. Pinning the tag object made `git checkout FETCH_HEAD`
  land somewhere else. Use `refs/tags/<tag>^{}`. `wasm/build.sh` asserts the
  checked-out SHA and prints this explanation on mismatch.

- **Cleartext HTTP/1.1 and h2c cannot share a port.** `allowHTTP1` only upgrades
  over TLS via ALPN; in cleartext, h2c prior knowledge starts with the connection
  preface, which is not valid HTTP/1.1. Verified. `compdict serve` therefore
  binds two cleartext ports and `runServe` returns both origins.

- **ALPN is a TLS negotiation.** For `http://` origins the transport picks the
  protocol directly: `node:http` for HTTP/1.1, `node:http2` prior knowledge for
  h2c. Only `https://` uses `ALPNProtocols`.

- **A Zstandard frame magic can be split across input chunks.** After one frame
  finishes, keep a possible one-to-three-byte prefix until the next push. Treat
  it as trailing data only when it can no longer become a frame magic.

- **URLPattern strings do not use normal URL path resolution.** Patterns such as
  `/../*` and `//evil.example/*` do not mean what equivalent URL strings mean.
  Test them through the pinned polyfill and the Chrome differential harness.

- **Generic Structured Fields Byte Sequences allow omitted base64 padding.**
  `Available-Dictionary` requires the stricter 32-byte form after parsing.
  Keeping those layers separate is necessary for RFC 9651 compatibility.

- **Node adds HTTP/1.1 headers unless told not to.** Use
  `setDefaultHeaders: false` when exact request observation matters, then supply
  framing headers explicitly.

- **An origin may decline dictionary compression.** Identity or ordinary
  compression on the positive probe is inconclusive for stream checks, not a
  server conformance failure. A dictionary that fails client-side usability
  checks must not be advertised at all.

- **Report fragment finding indices are local.** Rebase every index before
  merging duplicate checks from protocols or stages. Applying skips before that
  merge can leave check results pointing at the wrong finding.

- **The clean compression baseline is not the negative conformance probe.** The
  savings baseline omits `Available-Dictionary` and offers exactly `gzip, br,
  zstd`. `CE_ONLY_IF_OFFERED` needs a different request that still advertises
  the dictionary while omitting dcb and dcz. Otherwise a server cannot select a
  dictionary stream and the check cannot catch one that ignores
  `Accept-Encoding`.

- **Dictionary lifetime is a warning, not a CLI test gate.** A browser cannot
  select a stale or non-cacheable dictionary normally, but `validate` forces
  otherwise usable bytes through the request matrix to diagnose the server.
  Structural, matching, safety, pipeline and unsupported-type failures still
  prevent advertisement.

- **A conformance-negative exchange is never a size baseline.** A broken server
  can return dcb or dcz even when they were not offered. Keep that exchange for
  `CE_ONLY_IF_OFFERED`; use the clean ordinary-compression exchange for
  `SELF_DICTIONARY_DELTA` and savings.

- **Synthetic cross-origin coverage has no deployment weight.** The CLI always
  exercises Section 9.3.3, but reports failure as information unless the user
  supplies a cross-origin `pageUrl`. The CORS-mode probe carries that page's
  Origin, and wildcard or exact `Access-Control-Allow-Origin` passes.

- **npm 11 removes `bin` entries whose targets start with `./`.** A publish dry
  run warns that it auto-corrected the manifest, then omits the executable.
  Package `bin` targets use `dist/bin/...` without the leading dot and slash so
  `npx compdict` remains available.

- **Local npm publishing cannot produce the GitHub OIDC provenance used by
  trusted publishing.** `release:local` explicitly disables provenance and
  authenticates with the current npm login. Use the tag workflow when the
  release needs an npm provenance attestation.

---

## 8. Dead ends

Approaches already tried and rejected, with reasons. Append-only during a phase.
**Read this before trying something that seems obvious.**

- **TypeScript 7.0.2 (the native port).** It is `latest` on npm, but no released
  `typescript-eslint` accepts it: the peer range is `>=4.8.4 <6.1.0` and
  `npm install` fails with `ERESOLVE`. Pinned to **6.0.3**. Revisit when
  `typescript-eslint` ships TS 7 support.

- **Emitting only test files into `dist-test/` while sources go to `dist/`.**
  Compiles fine, then every test fails at runtime with `ERR_MODULE_NOT_FOUND`.
  `tsconfig.test.json` compiles all of `src` instead.

- **`Object.freeze` on typed-array constants.** See Gotchas. It throws.

- **Emscripten's generated JS glue (`MODULARIZE`).** A hand-written loader over
  `-sSTANDALONE_WASM --no-entry` keeps the ABI explicit and is covered directly
  by the artifact verifier. Generated glue adds host branching without helping
  this Node-only library.

- **Treating the 16 MB `dcb` window as a size limit on anything else.** It bounds
  the window only; a 17.6 MiB dictionary at lgwin 24 round-trips fine. What
  bounds dictionary reach is `BROTLI_MAX_DISTANCE`, about 64 MB. Rounding the dcz
  window *down* to a power of two is the same class of error. See
  [ADR 0011](docs/decisions/0011-window-limits-and-sizes.md).

- **Assuming the Brotli large-window decoder parameter is required for `dcb`.**
  It is not. `lgwin = 24` is 2^24 - 16 = 16,777,200 bytes, which is exactly the
  16 MB cap and also Brotli's standard maximum. Leaving large-window mode off is
  what makes an oversized window fail to decode, which is the correct conformance
  outcome. It is turned on only for a second diagnostic pass.

- **A one-shot-only codec ABI.** Holding the whole input and output in wasm linear
  memory caps resource size at the address space. The C shims expose streaming
  entry points (`cd_*_push`) so only the window and the dictionary stay resident.
  The one-shot helpers remain for small inputs and delegate to the streaming path.

- **memory64.** Considered for dictionaries above the wasm32 address space, then
  dropped: dictionaries and compressed resources are all well under 200 MB, so
  wasm32 is comfortable and memory64 would cost browser compatibility.

- **`node:zlib` for the codecs.** Settled before this repo existed. See
  [docs/decisions/0006-bundled-wasm-codecs.md](docs/decisions/0006-bundled-wasm-codecs.md).
  Do not re-open.

- **`fetch` / `undici` for transport.** Settled. See
  [docs/decisions/0007-raw-transport.md](docs/decisions/0007-raw-transport.md).
  They normalise header case and order, manage `Accept-Encoding` themselves, and
  auto-decompress, destroying the observations this tool exists to make.

- **URLPattern escapes exact IPv6 hostname components.** A relative pattern on
  `https://[::1]/` exposes a hostname component such as `[\:\:1]`, which is not
  string-equal to `URL.hostname`. Prove origin confinement by comparing with an
  exact-origin pattern compiled by the same pinned implementation.

- **Current HTTP age needs an observation clock.** `Date` cannot contribute to
  current age in a pure captured-response validator without an explicit time.
  `validateDictionaryResponse` accepts `nowMs`; without it, a response carrying
  `Date` is treated conservatively rather than falsely fresh.

- **Defaulting a malformed optional `Use-As-Dictionary` member is unsafe.**
  RFC 9651 field-specific constraint failures invalidate the whole field unless
  the field definition says otherwise. Defaults apply only to absent members.
  In particular, turning a malformed `match-dest` into an empty list broadens
  the dictionary to every destination.

- **Client caches store decoded dictionary-compressed responses.** Dictionary
  decoding happens between the network and the client cache. Only an opaque
  intermediary cache retains the `dcb` or `dcz` representation, which is the
  cache RFC 9842 Section 6.2 protects with `Vary`. Bare `no-store`, `no-cache`
  and `private` prevent such reuse, so the dictionary-specific `Vary` checks do
  not apply. Qualified `no-cache` and `private` directives do not protect the
  response body and remain subject to the checks.

- **`Vary: available-dictionary` already distinguishes dictionary contents.**
  A request carrying `Dictionary-ID` also carries the SHA-256 dictionary hash
  in `Available-Dictionary`. RFC 9842 Section 6.2 requires cacheable encoded
  responses to vary on `accept-encoding` and `available-dictionary`; adding
  `dictionary-id` does not provide a separate Compression Dictionary Transport
  cache-safety property.

- **A package version bump changes the generated fixture manifest.**
  `scripts/generate-fixtures.mjs` records the current `@compdict/core` version
  in `fixtures/manifest.json`. After changing the shared package version, run
  `npm run build` and `npm run fixtures:generate` before the release generators
  check reproducibility.

---

## 9. Update protocol for this file

This file is shared, which puts it in tension with the exclusive-file-ownership
rule in the build plan. Resolved as follows:

- **Session log** (section 10) is **append-only**. Add at the end. Appends rarely
  conflict, and when they do the resolution is trivial.
- **Gotchas** (7) and **Dead ends** (8) are **append-only during a phase**. Add at
  the end of the section. Do not reorder or rewrite existing entries.
- **Orientation, Ground rules, Writing style, Repository map, How to work,
  Current state** (1 to 6) are restructured **only by the reconciliation task at a
  phase boundary**, which also folds durable lessons out of the session log and
  prunes what has gone stale. If one of these is actively wrong and you are not
  the reconciliation task, fix the wrong sentence and note it in your session log
  entry. Do not restructure the section.

### Definition of done, for every task in the build plan

Before a task is complete, answer these in your summary:

1. Did I learn anything that belongs in **Gotchas** or **Dead ends**?
2. Did anything I changed invalidate the README, a doc page, the conformance
   matrix, or an ADR?
3. Does **Current state** still describe reality?
4. Did I append a **session log** entry?

Leaving these undone is incomplete work, not a housekeeping afterthought. The
next agent starts from this file and inherits whatever you left wrong in it.

---

## 10. Session log

Append-only, **newest at the bottom**. One short entry per session.

Detail that stays useful lives in Gotchas and Dead ends, not here. The
reconciliation task at each phase boundary folds anything durable out of this
section and prunes the rest.

### 2026-07-25, Phase 0: scaffold and contracts

Built the workspace, contracts, check registry, schemas, policy checks, CI,
documentation and committed wasm artifacts. External review corrected the dcb
and dcz window rules, matching base URL, Fetch destinations, check ownership and
the separation between client and server obligations. The durable conclusions
are in the ground rules, decisions, gotchas and dead ends above.

### 2026-07-25, Phase 1: core behaviour

Implemented memoised streaming Brotli and Zstandard bindings, framing and window
inspection, RFC 9651 Structured Fields, RFC 9842 header parsing and negotiation,
dictionary matching, selection, encoding, baseline measurements and ordered
stream validation. Added 17 deterministic fixtures and URLPattern differential
coverage.

Adversarial review found and fixed short invalid magic attribution, split
Zstandard frame magic, duplicate Link parameter handling, inaccurate fixture
decode declarations, stale generator metadata and two incorrect URLPattern
corpus assumptions. The Phase 1 mutual test checks every fixture's declared
findings and independent decode outcome. No frozen contract changed.

### 2026-07-25, Phase 2: transport, HTTP validation and CLI

Implemented raw HTTP/1.1 and HTTP/2 transport, realistic request headers, all
HTTP validation scopes, five commands, schema 1.1 reports and the local test
origin. Adversarial review corrected redirect header leakage, implicit Node
headers, cumulative deadlines, CORS evidence, unusable dictionary selection,
Sec-Fetch probing, output publication and command option scoping.

The end-to-end suite runs every test-origin fault and asserts its exact findings,
including the conformant control. The report contract changed additively to
1.1.0 for command-specific output; schema 1.0.0 remains unchanged.

### 2026-07-25, Phase 3: documentation, packaging and release

Completed the API, JSON, troubleshooting, package and RFC coverage
documentation. Added committed legal and schema assets, tarball-content policy
checks, isolated installation smoke tests and a tag-gated npm release workflow.
The Docker wasm rebuild now receives copied inputs in a temporary directory and
can return only the four expected artifacts.

Adversarial review added real runtime results for selection and build coverage,
bounded dictionary content decoding, full freshness-window handling, structural
same-origin pattern validation and post-container release verification. It also
caught IPv6 pattern normalisation and the missing observation clock for HTTP
age. The public contract changed additively for those results and freshness
inputs. No ADR was invalidated.

### 2026-07-26, external review reconciliation

Reviewed twelve reported issues against RFC 9842, RFC 9651, RFC 9111, browser
registration behaviour and direct reproductions. Kept all-or-nothing
`Use-As-Dictionary` registration, while evaluating an independently valid
`match` for diagnostics. Request self-checks now inspect completed exchanges,
qualified cache directives retain their narrower semantics, cacheable `public`
and `private` responses receive Vary checks, and missing internal outcomes stop
validation. Also corrected finding rendering and added a regression proving the
Zstandard encoder reports its emitted window.

No check ids, report schemas, codec pins or ADRs changed. `CacheDirectives`
gained the additive `public` field, and tasks 1D, 2B and 2C were reverified.

### 2026-07-26, documentation tone pass

Reviewed the user-facing documents for tone. Removed phrasing that presumed the
reader's implementation is broken, notably the README's claim that a failing run
is what a reader will usually be looking at. Many readers validate working
deployments to confirm nothing was missed. Also replaced rhetorical questions,
scare quotes and editorialising in the README, CLI reference, architecture page,
Fetch integration page and security policy with plain statements. No code, check
ids, schemas or generated files changed.

### 2026-07-26, Vary applicability correction

Narrowed the dictionary-specific `Vary` checks to responses an opaque
intermediary can reuse. Bare `no-store`, `no-cache` and `private` responses are
now not applicable because decoding clients store decoded bytes. Qualified
directives remain checked. Updated the generated conformance matrix,
troubleshooting guidance and build plan. No frozen contract, check id, schema or
ADR changed.

### 2026-07-26, hashed encode filenames

Added mutually exclusive `compdict encode --hash` and `--hash-hex` flags. They
append the dictionary SHA-256 to the complete output path as unpadded base64url
or lowercase hex. `EncodeOptions` gained the additive optional `hashSuffix`
field. Updated the README, CLI reference, package README, changelog and build
plan. No check id, report schema, codec pin or ADR changed.

### 2026-07-26, validate destination inference

Changed an omitted validate destination from the Fetch empty destination to a
request-shaped default. An explicit destination still wins. A supplied
dictionary's first recognised matching `match-dest` comes next, followed by
`script` for `.js`, `style` for `.css`, and `document` otherwise. Extension
inference uses only the URL pathname. Added regressions for query and fragment
handling, conditional link discovery, dictionary precedence and explicit
override. No frozen contract shape, check id, report schema, codec pin or ADR
changed.

### 2026-07-26, protocol finding deduplication

Labelled protocol-specific validation fragments and collapsed exact duplicate
findings during report aggregation. Human output now lists the contributing
protocols on a `tests` line. JSON uses the existing flexible
`finding.data.testCases` payload, so the report schema version and frozen
finding types did not change. Distinct observations remain separate, and merged
check finding indices point at each unique entry. Updated the README, CLI and
JSON documentation, package README, changelog and build plan. No check id,
schema, codec pin or ADR changed.

### 2026-07-26, clean savings probes and protocol fallback

Changed the CLI default from testing both transports to pinned h2 with a visible
HTTP/1.1 fallback only when h2 is unavailable. Explicit protocol pins and
`--protocol both` remain available. Savings now use the first successful
transport only and separate identity, clean `gzip, br, zstd`, dcb-only and
dcz-only requests. The clean requests omit both dictionary negotiation fields;
the negative conformance probe remains separate and retains the dictionary hash.
`ValidateOptions` gained the additive optional `protocolFallback` field.
Updated the README, CLI, JSON, architecture, package, changelog and build-plan
documentation. No check id, report schema, codec pin or ADR changed.

### 2026-07-26, savings presentation

Changed human savings output to label the identity size as `uncompressed` and
print every measurement on a separate line. dcb and dcz now show their size
reduction relative to the first ordinary-compression measurement as well as the
uncompressed size. Updated the README, CLI reference and changelog. No frozen
contract, check id, report schema, codec pin or ADR changed.

### 2026-07-26, forced testing with freshness-deficient dictionaries

Removed the duplicate CLI freshness gate after dictionary validation. A missing,
short, stale or prohibited lifetime still produces the `DICT_CACHEABLE` warning,
but an otherwise usable dictionary now proceeds through negotiation, stream and
savings tests. Structural, matching, safety, pipeline and unsupported-type
failures remain blocking. Reproduced and verified the change against the
reported roadtrip.meenan.us CSS asset. Updated CLI, architecture, coverage,
troubleshooting, package, changelog and build-plan documentation. No frozen
contract, check id, report schema, codec pin or ADR changed.

### 2026-07-26, self-dictionary baseline correction

Separated the `SELF_DICTIONARY_DELTA` size baseline from the negative
conformance probe. `CrossRequestInput` gained the additive optional
`plainCompressed` exchange, and the CLI supplies its clean `gzip, br, zstd`
response on every protocol where the self-dictionary check runs. A fallback
negative exchange that offers or returns dictionary coding now skips the size
comparison. Reproduced the original contradiction and verified its removal
against the reported roadtrip.meenan.us CSS asset. Updated core API, CLI,
changelog and build-plan documentation. No frozen contract, check id, report
schema, codec pin or ADR changed.

### 2026-07-26, cross-origin probe context severity

Changed the CLI's synthetic `SEC_FETCH_CROSS_ORIGIN` finding from warning to
information. An explicit `pageUrl` whose origin differs from the resource keeps
warning severity and supplies the probe's Origin and Referer. The probe now uses
CORS mode, so the Section 9.3.3 implementation accepts wildcard or exact
`Access-Control-Allow-Origin` and rejects missing, mismatched or duplicated
values. `CrossRequestInput` gained the additive optional
`crossOriginProbeSeverity` field. Updated CLI, core API, coverage,
troubleshooting, package, changelog and build-plan documentation. No frozen
contract, check id, report schema, codec pin or ADR changed.

### 2026-07-26, README base64url encode example

Added a concrete `compdict encode --hash` filename example and a short
JavaScript transformation from the incoming `Available-Dictionary` Structured
Fields Byte Sequence to its unpadded base64url filename suffix. Updated the
changelog. No code, frozen contract, check id, report schema, generated file,
codec pin or ADR changed.

### 2026-07-26, explicit public package manifests

Set `private: false` explicitly on `@compdict/core`, `@compdict/cli` and
`compdict`, which already carried public publish configuration. Kept the root
`compdict-monorepo` manifest private because it is only the workspace
coordinator, and documented the distinction in the release guide. No code,
frozen contract, check id, report schema, generated file, codec pin or ADR
changed.

### 2026-07-26, first-publication dry run

Tested all three package publications with npm 11. The dry run revealed that npm
removed CLI `bin` entries whose targets began with `./`, so both CLI manifests
now use `dist/bin/compdict.js`. Added creation and verification of the
`@compdict` npm scope to the one-time release setup. Updated the changelog. No
frozen contract, check id, report schema, generated file, codec pin or ADR
changed.

### 2026-07-26, guarded local publication

Added `release:local`, a guarded local alternative to the tag workflow. It
requires a clean `main` checkout, explicit version confirmation, npm
organisation access and the public registry. It mirrors release verification,
rebuilds wasm, smoke-tests the exact tarballs, publishes in dependency order and
checks registry integrity. Dry-run mode exercises publication without changing
npm. An explicit skip supports hosts without Docker while retaining committed
wasm verification. Updated the release guide and changelog. No frozen contract,
check id, report schema, generated file, codec pin or ADR changed.

### 2026-07-26, redundant Dictionary-ID Vary check

Removed `VARY_DICTIONARY_ID` and its test-origin fault mode. A request carrying
`Dictionary-ID` also carries the content hash in `Available-Dictionary`, so the
Section 6.2 cache key already distinguishes dictionary contents. The check
registry intentionally changed from 46 to 45 entries before compdict had users.
Updated the generated matrix, coverage, CLI, troubleshooting, README, changelog
and build-plan documentation. No report schema, codec pin or ADR changed.

### 2026-07-26, version 0.1.1 preparation

Bumped `@compdict/core`, `@compdict/cli` and `compdict` to 0.1.1, including
their exact internal dependency pins and workspace lockfile entries. Moved the
unreleased changes into the dated 0.1.1 changelog section and updated the README
output examples. The private workspace coordinator remains at 0.0.0. No check
id, report schema, generated file, codec pin or ADR changed.

### 2026-07-26, versioned fixture manifest

Regenerated `fixtures/manifest.json` after the 0.1.1 package bump. The generator
records the `@compdict/core` version, so release check mode correctly rejected
the stale 0.1.0 metadata even though all fixture bytes were unchanged. Replayed
the full release generator sequence and confirmed the 17-fixture corpus is
byte-identical. No check id, report schema, codec pin or ADR changed.
