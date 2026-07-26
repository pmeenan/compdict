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

compdict is a conformance checker, encoder and inspector for Compression
Dictionary Transport (RFC 9842), which defines the `dcb` and `dcz` content
encodings. It serves two audiences: server and CDN engineers verifying an origin,
and application developers producing delta-compressed artifacts in a build.

It will be treated as a reference conformance checker, and one of its authors
wrote the RFC. Correctness and precise citation matter more than features. A
wrong verdict is worse than a missing one.

### Read these first, in this order

| What | Where | Why |
| --- | --- | --- |
| RFC 9842 | https://www.rfc-editor.org/rfc/rfc9842.txt | The source of truth. About 880 lines. Read it in full. |
| Build plan | [docs/BUILD-PLAN.md](docs/BUILD-PLAN.md) | Your task, what it owns, what it must not touch. |
| Frozen contracts | `packages/core/src/spec/`, `packages/core/src/types/`, `packages/core/src/codec/types.ts`, `packages/cli/src/transport/types.ts`, `packages/cli/src/commands/types.ts` | The signatures everything is built against. |
| Conformance matrix | [docs/conformance-matrix.md](docs/conformance-matrix.md) | Every check and its RFC section. Generated. Edit the registry, not the file. |
| Architecture | [docs/architecture.md](docs/architecture.md) | Where things live and why the boundaries are where they are. |
| Decisions | [docs/decisions/](docs/decisions/) | Settled questions. Read before re-opening one. |
| Fetch integration | [docs/fetch-integration.md](docs/fetch-integration.md) | What the browser actually does, distilled from whatwg/fetch#1854. Unmerged but settled in substance, and matches Chromium. Read before touching `matching/` or the CORS checks. |

---

## 2. Ground rules

Non-negotiable. Stated flatly so nothing has to be inferred.

1. **RFC 9842 is the source of truth.** Where any document in this repo,
   including this one, disagrees with the RFC, the RFC wins, and you fix the
   document in the same change. Do not reason from memory about what the spec
   says. Open it.

2. **Every conformance finding cites an RFC section.** The type system enforces
   this: `ConformanceFinding` cannot be constructed without an `RfcCitation`.
   Findings that are not about the RFC, such as a timeout or a TLS failure, are
   `OperationalFinding` and never produce a `non-conformant` verdict. They
   produce `inconclusive`.

3. **The tool does not invent MUSTs.** A check marked `requirement: 'derived'` is
   not a literal normative keyword in the RFC. Derived checks may be errors only
   where the thing checked makes dictionary compression demonstrably not work,
   never on the strength of the RFC alone.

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

6. **The licence allowlist is enforced in CI.** Every dependency, runtime and
   dev, transitively, must be on the list in `license-allowlist.json`. GPL, LGPL,
   AGPL, SSPL, BUSL, non-commercial, source-available and no-licence packages are
   prohibited with no exceptions. Prefer zero dependencies. Argue for each one in
   the PR description. See [CONTRIBUTING.md](CONTRIBUTING.md#licensing).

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

**Plain, simple English. Write for a busy human reader.** The docs must read like
documentation written by a person for other people, not like marketing copy and
not like an essay.

Rules, in order of how often they get broken:

- **No em-dashes.** Use a comma, a colon, a full stop, or brackets. If a sentence
  needs an em-dash it usually wants to be two sentences.
- **No puffery.** Drop "powerful", "seamless", "simply", "just", "robust",
  "comprehensive", "elegant", "blazing". If the thing is good, show it working.
- **Cut unnecessary words.** "in order to" is "to". "is able to" is "can". "at
  this point in time" is "now". "the reason is because" is "because".
- **Short sentences, active voice.** "compdict fetches the dictionary", not "the
  dictionary is then fetched by compdict".
- **Say what it does before why it matters.** Lead with the fact, then the
  rationale if the rationale earns its place.
- **Show, do not tell.** A copy-pasteable command with real output beats a
  paragraph describing what the command would do.
- **No throat-clearing.** Delete opening lines like "It's worth noting that" or
  "As you can see". Start with the content.
- **Do not sell.** The reader is already reading. They want to know how it works
  and whether it will fail them.
- **Second person for instructions.** "Run this", not "one may run this".
- **British or American spelling, consistently.** This repo uses British
  ("licence" as a noun, "behaviour", "serialise"). Match what is already there.

This applies to the README, everything under `docs/`, package READMEs, the
changelog, and user-visible CLI output. Code comments should follow the same
spirit but may be longer where they explain a non-obvious decision.

If you are editing an existing page, leave it cleaner than you found it. Do not
rewrite a whole page for style alone unless that is your task.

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
  src/transport/    node:https and node:http2, ALPN-forced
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

### Which document answers which question

| Question | Document |
| --- | --- |
| What check covers RFC section X? | [docs/conformance-matrix.md](docs/conformance-matrix.md) (generated) |
| What am I supposed to be building? | [docs/BUILD-PLAN.md](docs/BUILD-PLAN.md) |
| Why is it built this way? | [docs/decisions/](docs/decisions/) |
| What does this CLI flag do? | [docs/cli.md](docs/cli.md) |
| What does this exported function do? | [docs/api-core.md](docs/api-core.md) |
| How do I rebuild the wasm? | [wasm/README.md](wasm/README.md) |
| A user reports symptom X | [docs/troubleshooting.md](docs/troubleshooting.md) |
| What is the JSON output shape? | [schema/report-1.0.0.json](schema/report-1.0.0.json) |

---

## 5. How to work

```bash
npm install            # no install scripts run anywhere; ignore-scripts=true
npm run build          # tsc project references -> packages/*/dist
npm test               # builds, then runs node:test over dist
npm run lint
npm run typecheck
npm run verify         # everything CI runs, except the wasm rebuild
```

Run one test file:

```bash
npm run build && node --test packages/core/dist/spec/constants.test.js
```

Run one test by name:

```bash
node --test --test-name-pattern="dcz window" packages/core/dist/**/*.test.js
```

Tests live beside the code they test and compile into `dist/` with everything
else. They are kept out of the published tarball by the `files` list in each
`package.json`, not by a separate build.

### Rebuilding the wasm artifacts

```bash
npm run wasm:verify    # host-only, no Docker: checks the committed artifacts work
npm run wasm:build     # Docker: rebuilds from pinned upstream sources
```

You need this only when changing `wasm/src/*.c`, `wasm/build.sh` or a pin in
`wasm/versions.json`. Otherwise the committed `.wasm` files are what you use, and
`npm install` needs no toolchain. Full procedure: [wasm/README.md](wasm/README.md).

### What CI enforces, and how to reproduce a failure locally

| CI job | Local equivalent |
| --- | --- |
| typecheck, lint, test | `npm run verify` |
| licence allowlist | `npm run check:licenses` |
| URLPattern discipline | `npm run check:urlpattern-import` |
| generated files current | `npm run gen:conformance-matrix && npm run gen:third-party && git diff --exit-code` |
| wasm artifacts work | `npm run wasm:verify` |
| wasm rebuild reproducible | `npm run wasm:build && git diff --exit-code packages/core/wasm` |

`check:browser-safe` scans build output, so `npm run build` must run first. Its
most common failure is a stale `dist/` from before your change.

---

## 6. Current state

**Phase 0 (scaffold and contracts) is complete.** Phase 1 has not started.

Landed:

- Repository skeleton, npm workspaces, TypeScript project references, lint, CI.
- All frozen contracts, compiling, with stub bodies that throw `notImplemented`.
- The check registry: 47 checks, each citing an RFC section.
  `docs/conformance-matrix.md` is generated from it.
- Licence infrastructure: allowlist, checker (negative-tested), generated
  `THIRD-PARTY-LICENSES.md`, `NOTICE` with the zstd BSD-3-Clause election.
- The wasm codecs are built, committed and verified working: Brotli 1.2.0 and
  Zstandard 1.5.7, four artifacts, exercised end to end by `npm run wasm:verify`
  including the streaming path. This was Phase 1 work pulled forward because
  Docker became available, so Task 1A is smaller than originally scoped.
- Guard tests for the spec constants.

Not started: every stub body, the fixture corpus, transport, CLI, test origin.

Next: **Phase 1**, which can run five tasks in parallel. See
[docs/BUILD-PLAN.md](docs/BUILD-PLAN.md).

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

- **A `$comment`-style key inside `compilerOptions` is a hard tsc error**
  (`TS5023: Unknown compiler option`). tsconfig files are JSONC. Use `//`
  comments.

- **Comment text trips the guard scripts.** Both `check-browser-safe.mjs` and
  `check-urlpattern-import.mjs` scan for banned names, and this codebase
  documents those bans at length. They run source through
  `scripts/lib/strip-comments.mjs` first. If you add a scanner, do the same.

- **`no-floating-promises` fires on every `node:test` `test()` call.** The runner
  owns those promises. Disabled for `**/*.test.ts` only.

- **A mechanical find-and-replace on prose does not work.** Removing em-dashes
  with a script produced broken sentences such as "the common case. Validating a
  stream. Never needs it." Every one had to be repaired by hand. If you are
  cleaning up wording, read the result.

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

- **Emscripten's generated JS glue (`MODULARIZE`).** Rejected without building
  it: the glue branches on the host environment and reaches for Node APIs, which
  would break the browser-safety rule. `-sSTANDALONE_WASM --no-entry` plus a
  hand-written loader gives bare `.wasm` with three import stubs and no host
  branching.

- **Treating the 16 MB `dcb` window as a size limit on anything else.** It bounds
  the window only. RFC 9842 Section 4 says the full dictionary is available
  "independent of the compression window", and Brotli addresses the attached
  dictionary at distances beyond the window. Verified: a 17.6 MiB dictionary at
  lgwin 24 with large-window mode **off** compresses a 17.6 MiB resource to 2,301
  bytes and round-trips exactly. What actually bounds dictionary reach is
  `BROTLI_MAX_DISTANCE` (`0x3FFFFFC`, about 64 MB). See
  [docs/decisions/0011-window-limits-and-sizes.md](docs/decisions/0011-window-limits-and-sizes.md).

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

Append-only. One short entry per session. Newest at the bottom.

### 2026-07-25, Phase 0: scaffold and contracts (bootstrap)

Built the repository skeleton, froze all interface contracts, and set up the
licence, lint and CI infrastructure.

Learned, and acted on:

- **The wasm build works end to end.** Docker became available mid-session, so the
  codecs were built rather than deferred to Phase 1. Brotli and zstd compile to
  four standalone modules and a real dictionary round-trip passes for both. This
  validated the codec contract, the C ABI, and the reading of RFC Sections 4 and 5
  on prefix dictionaries. **Task 1A shrank accordingly.**
- Several gotchas came out of that build alone (`_initialize`, import stubs,
  annotated tags, `Object.freeze`), all recorded in section 7.
- The 16 MB `dcb` window is exactly Brotli's standard maximum, so the large-window
  decoder parameter is **not** needed for conformance. The commissioning brief
  assumed otherwise.

Corrections made after review by an RFC author:

- **The 16 MB window does not limit dictionary or resource size.** I had written
  the constants correctly but described them in a way that invited the
  conflation. Verified the real behaviour with a 17.6 MiB dictionary, added
  `DCB_MAX_REACHABLE_DICTIONARY_BYTES` (Brotli's `BROTLI_MAX_DISTANCE`, about
  64 MB) as the constraint that actually applies, and switched the codec ABI to
  streaming so resource size is not bounded by linear memory.
- **Brotli pinned to v1.2.0**, not v1.1.0. v1.2.0 fixes critical issues present
  in v1.1.0. Rebuilt and re-verified.
- **The `match` base URL question is resolved**: the base is the dictionary URL in
  both algorithms. RFC Section 2.2.2 step 6 as printed says `baseURL=URL`, which
  is an editorial slip and an erratum candidate. ADR 0012 is closed and the
  corpus case is now fully asserted.
- Added the writing-style rules in section 3 and cleaned the em-dashes and
  puffery out of the docs.

Second round of corrections, from the same review:

- **Fetch destinations** are now transcribed from Chromium's
  `services/network/public/cpp/request_destination.cc` rather than from memory.
  My list had `'empty'` as a destination, which is wrong: the destination is the
  empty string, and `empty` is only how `Sec-Fetch-Dest` represents it on the
  wire, because a header cannot carry an empty value. Chromium implements exactly
  that split (`kEmpty` versus `kFiveCharEmptyString`). Added
  `UAD_MATCH_DEST_EMPTY_STRING` to catch servers that write
  `match-dest=("empty")` and then wonder why `fetch()` never matches.
- **`http://localhost` is a secure context**, so the test origin needs no TLS and
  no committed certificate. The secure-context checks now test for a potentially
  trustworthy origin rather than literally HTTPS. This matters because Node can
  generate keypairs and parse X.509 but cannot sign a certificate, so the
  alternatives were a committed private key or a dependency.
- **No dictionary auto-discovery.** Both the dictionary and the resource are
  always supplied explicitly. `Link: rel=compression-dictionary` is still parsed
  and reported.
- **Client conformance is out of scope**, the web platform tests cover it.
- Copyright is Patrick Meenan.

Third round, all from author review:

- **`@compdict/core` is no longer browser-safe** and should use the Node API
  freely. The constraint had no consumer: the hosted tester does not consume the
  package in a browser, and a browser cannot make the byte-exact requests the
  checks need anyway. Hashing is now synchronous on `node:crypto`, the separate
  test project and `dist-test/` are gone, and `check-browser-safe.mjs` is
  deleted. ADR 0016 supersedes 0004 and 0005. The codecs stay bundled wasm and
  the URLPattern polyfill stays pinned, because those are determinism decisions,
  not portability ones.
- **The dcz window rounds UP** to the next power of two at or above
  `max(8 MiB, 1.25 x dictionary)`. I had it rounding down, which gave a window
  *smaller than the dictionary* for anything above 8 MiB and would have silently
  dropped most of the dictionary. Two guard tests now cover the rounding and the
  "window always exceeds dictionary" property.
- **The bare `compdict validate <url>` form resolves a dictionary** using the two
  mechanisms RFC 9842 defines, and nothing else. First the resource itself, valid
  whenever its `match` covers its own URL, which is the usual shape for versioned
  bundles and gives the smallest possible delta (`SELF_DICTIONARY_DELTA`). Then
  `Link: rel="compression-dictionary"` (§3), the usual shape for HTML documents,
  which also asks whether the linked dictionary's `match` actually covers the
  page that linked to it (`LINK_DICTIONARY_COVERS_RESOURCE`, a warning because §3
  frames the link as being about future requests). Then it gives up and says so.
  Note the verdict when nothing resolves is `inconclusive`, not
  `non-conformant`: compdict found nothing wrong, it found nothing to test.

Fourth round: read whatwg/fetch#1854 in full and reconciled it. Findings are
distilled in [docs/fetch-integration.md](docs/fetch-integration.md) so nobody has
to re-read the diff. It is unmerged but settled in substance, written by an author
of RFC 9842 who also wrote the Chromium implementation, so build against it rather
than treating it as provisional.

- It **confirms** the `match` base URL is the dictionary URL. The pattern is
  created once at storage time against the dictionary's own URL and reused, so
  there is no second creation to reconcile.
- `match-dest` has **two kinds of empty, and they mean opposite things**. Empty
  as written (absent or `match-dest=()`) is a wildcard and matches all
  destinations. Empty after the client discards destinations it does not
  recognise matches **nothing**, deliberately, so that an unrecognised entry can
  never silently widen the pattern into a wildcard. I first recorded this as a
  spec conflict; it is not, it is the intended design. The useful check is
  `UAD_MATCH_DEST_ALL_UNRECOGNISED`: a single typo in the only listed destination
  disables the dictionary silently.
- Its CORS model is sharper than the RFC prose, so `CORS_READABLE` now states it
  in Fetch terms: no dictionary is stored under opaque tainting, none is used in
  `no-cors` mode, and a dictionary-encoded response with opaque tainting is a
  network error.
- A hash mismatch errors the stream on the client, which is why
  `STREAM_HASH_MATCHES_DICTIONARY` is error severity rather than a warning.

Both RFC ambiguities are now settled by an author, and both turned out to be
editorial slips rather than design intent:

- The `match` base URL is the dictionary URL (ADR 0012).
- The dcz window comparison is inclusive (ADR 0011). A window exactly equal to
  the limit is conformant. There is a guard test on the 8 MiB floor because that
  is the boundary someone will eventually "correct" to `<`.

For the next agent: the remaining open questions are at the end of
[docs/BUILD-PLAN.md](docs/BUILD-PLAN.md). Neither blocks Phase 1.
