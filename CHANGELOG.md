# Changelog

All notable changes to compdict. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning is
[semver](https://semver.org/), applied to the CLI surface, the `@compdict/core`
API **and the exit codes**.

Two project-specific rules:

- **Adding a check that can produce an error is a minor bump, not a patch.** It
  can turn a passing build red, and a user must be able to explain that from this
  file alone.
- **Changing a codec pin or the URLPattern polyfill pin gets its own entry**, even
  when no code changed. Those pins can move verdicts.

## [Unreleased]

### Added

- Repository scaffold: npm workspaces, TypeScript project references, lint, CI.
- Frozen interface contracts for spec constants, findings, reports, dictionary
  metadata, HTTP messages, codecs, transport and the command surface. Stub
  implementations throw `not implemented`.
- Check registry with 46 conformance checks, each citing an RFC 9842 section.
  `docs/conformance-matrix.md` is generated from it.
- Bundled WebAssembly codecs: Brotli `v1.2.0` (`028fb5a2`) and Zstandard
  `v1.5.7` (`f8745da6`), built from pinned upstream commits and committed. Four
  separately loadable modules with a streaming ABI, so resource size is not
  bounded by memory. Verified end to end by `npm run wasm:verify`.
- Licence infrastructure: allowlist, tree-walking checker wired into CI,
  generated `THIRD-PARTY-LICENSES.md`, and `NOTICE` recording the Zstandard
  BSD-3-Clause election.
- A guard enforcing that `urlpattern-polyfill` is imported only by name, from one
  file, and that the native `URLPattern` is never used.
- Versioned JSON report schema (`schema/report-1.0.0.json`) and fixture manifest
  schema.
- URL pattern corpus covering content-hashed filenames, origin-escape attempts
  and the regexp-group boundary.
- 15 architecture decision records, including
  [0011](docs/decisions/0011-window-limits-and-sizes.md) on what the compression
  window limits do and do not bound, and
  [0012](docs/decisions/0012-match-base-url-asymmetry.md) on which base URL
  `match` is compiled against. Both record wording in RFC 9842 that reads
  differently from its intent, confirmed with an author, and both are erratum
  candidates: §5's "MUST be lower than this limit" should be "MUST NOT exceed",
  and §2.2.2 step 6's `baseURL=URL` should be `baseURL=BASEURL`.
- `AGENTS.md` operating manual and `docs/BUILD-PLAN.md`.
- Working core implementation: Structured Fields and RFC 9842 header parsing,
  dictionary matching, framed stream inspection, bundled codec bindings,
  stream validation, encoding, and baseline measurements.
- A deterministic corpus of 17 `dcb` and `dcz` fixtures, with a mutual test that
  checks every declared validation and decode outcome.
- URLPattern corpus and an opt-in Chrome differential test.
- Raw HTTP/1.1 and HTTP/2 transport with protocol pinning, preserved header
  order, redirect controls, cumulative deadlines and response body caps.
- Live HTTP validation for dictionary responses, negotiation, CORS, Fetch
  Metadata, cross-request behaviour, stream framing and decoded output.
- Working `validate`, `encode`, `inspect`, `match` and `serve` commands with
  human and JSON reports, documented exit codes and atomic output writes.
- A deliberately misbehaving local origin with 18 modes. An end-to-end suite
  maps every mode to its intended finding and confirms the conformant control.
- JSON report schema 1.1.0 with typed command-specific results.

### Notes

The core library and CLI are functional. Documentation and release preparation
remain before `0.1.0`.
