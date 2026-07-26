# Changelog

All notable changes to compdict. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning is
[SemVer](https://semver.org/), applied to the CLI surface, the `@compdict/core`
API and the exit codes.

Two project-specific rules:

- Adding a check that can produce an error is a minor bump, not a patch. It can
  turn a passing build red, and a user must be able to explain that from this
  file alone.
- Changing a codec pin or the URLPattern polyfill pin gets its own entry, even
  when no code changed. Those pins can move verdicts.

## [Unreleased]

## [0.1.1] - 2026-07-26

### Added

- `npm run release:local -- --confirm X.Y.Z` verifies, packs, smoke-tests and
  publishes all three packages locally in dependency order. `--dry-run` checks
  the same path without changing the npm registry. An explicit
  `--skip-wasm-rebuild` supports machines without Docker while still verifying
  the committed artifacts.
- `compdict encode --hash` appends the dictionary SHA-256 as unpadded base64url
  to the output path. `--hash-hex` appends lowercase hexadecimal instead.
- `compdict validate` now infers an omitted fetch destination. A supplied
  dictionary's first recognised matching `match-dest` takes precedence, then
  `.js` uses `script`, `.css` uses `style`, and other pathnames use `document`.
  URL query parameters and fragments do not affect extension inference.
- `compdict validate` defaults to h2 and falls back to HTTP/1.1 when h2 cannot
  complete. Explicit single-protocol and `both` modes remain available.

### Fixed

- Removed the redundant `VARY_DICTIONARY_ID` warning and its test-origin fault
  mode. `Vary: available-dictionary` already keys the cache on the dictionary
  hash, and RFC 9842 Section 6.2 requires no separate `dictionary-id` member.
- Qualified `no-cache` and `private` response directives no longer receive the
  response-wide semantics of their unqualified forms.
- Request self-checks now inspect the headers on completed negotiation
  exchanges. They are skipped when no negotiation request completes.
- Dictionary match safety diagnostics still run when another known
  `Use-As-Dictionary` member makes the field unusable.
- Missing internal HTTP validator outcomes now stop validation instead of
  defaulting to a passing check.
- Compressed responses made cacheable for an intermediary by
  `Cache-Control: public` are checked for the RFC 9842 `Vary` fields. Bare
  `no-cache` and `private` responses are not.
- Human output no longer repeats a finding's message as its observed detail when
  the finding has no separate detail.
- Identical findings from multiple protocol test matrices are reported once.
  Human output lists the contributing protocols under `tests`, and JSON reports
  carry them in `finding.data.testCases`.
- Validation savings now use one successful protocol and distinct requests for
  identity, clean `gzip, br, zstd`, dcb and dcz. The clean baselines omit
  `Available-Dictionary` and `Dictionary-ID`.
- Human savings output labels the identity size as `uncompressed`, prints one
  size per line, and compares dcb and dcz with both the uncompressed size and
  the selected ordinary compression.
- Dictionary freshness and cacheability warnings no longer stop the validation
  matrix. The CLI can force otherwise usable bytes as a dictionary to test
  negotiation, stream handling and savings.
- `SELF_DICTIONARY_DELTA` now compares with the clean ordinary-compression
  response. A server returning dcb or dcz to the negative conformance probe no
  longer creates a contradictory no-savings warning.
- A synthetic `SEC_FETCH_CROSS_ORIGIN` finding is now informational. It remains
  a warning when `--page-url` explicitly names a cross-origin page. The probe
  uses CORS mode and checks wildcard or exact `Access-Control-Allow-Origin`
  against its `Origin`.

### Clarified

- All three publishable package manifests now explicitly set `private: false`.
  The private root manifest remains the non-publishable workspace coordinator.
- The CLI package manifests now use npm-compatible executable paths, preserving
  the `compdict` command when npm publishes either CLI package.
- The README encode example now shows a base64url-hashed output filename and
  the direct JavaScript transformation from an incoming
  `Available-Dictionary` Byte Sequence to that filename suffix.
- Defaults for optional `Use-As-Dictionary` members apply when a member is
  absent. They do not turn an invalid present member into an omission.
- `DID_ECHOED` remains not applicable when the dictionary has no valid stored
  identifier, and now reports that reason in verbose human output.
- `s-maxage` can make a compressed response cacheable in a shared cache, which
  requires the RFC 9842 `Vary` fields. It does not establish freshness for the
  browser's private dictionary cache.

## [0.1.0] - 2026-07-25

### Added

- All 46 RFC-cited conformance checks, covering dictionary responses,
  negotiation, CORS, Fetch Metadata, cross-request behaviour, stream framing,
  decoded output, matching, selection and build pipelines.
- Working `validate`, `encode`, `inspect`, `match` and `serve` commands with
  documented exit codes, human output and JSON report schema 1.1.0.
- Raw HTTP/1.1 and HTTP/2 transport with protocol pinning, preserved header
  order, redirect controls, cumulative deadlines and response body caps.
- Bundled WebAssembly codecs: Brotli `v1.2.0` (`028fb5a2`) and Zstandard
  `v1.5.7` (`f8745da6`). Four separately loadable modules expose a streaming ABI
  and are verified by `npm run wasm:verify`.
- RFC 9651 Structured Fields parsing and RFC 9842 parsing for
  `Use-As-Dictionary`, `Available-Dictionary`, `Dictionary-ID`,
  `Content-Encoding` and `Vary`.
- URLPattern matching through `urlpattern-polyfill` 10.1.0, selection
  precedence, a pattern corpus and an opt-in Chrome differential test.
- A deterministic corpus of 17 `dcb` and `dcz` fixtures. Tests compare each
  declared finding and independent decode result with the validator.
- A local test origin with 18 fault modes. The end-to-end suite maps every mode
  to its intended findings and confirms the conformant control.
- Versioned JSON report schemas 1.0.0 and 1.1.0, API documentation,
  troubleshooting guidance, a section-by-section RFC coverage audit and release
  instructions.
- Licence allowlist enforcement, generated third-party notices, pinned
  dependency versions and reproducible wasm builds.
- A tag-gated npm release workflow. It checks the shared package version,
  generated files and package contents, then publishes checked tarballs with
  provenance in dependency order.

### Notes

- `@compdict/core`, `@compdict/cli` and `compdict` always share one package
  version. The report schema versions independently.
- `dcb` uses a maximum 16 MB compression window. This is not a dictionary or
  resource size limit. See
  [ADR 0011](docs/decisions/0011-window-limits-and-sizes.md).
- Both matching algorithms compile `match` against the dictionary URL. RFC 9842
  §2.2.2 step 6 uses different wording, recorded in
  [ADR 0012](docs/decisions/0012-match-base-url-asymmetry.md).

[Unreleased]: https://github.com/pmeenan/compdict/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/pmeenan/compdict/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/pmeenan/compdict/releases/tag/v0.1.0
