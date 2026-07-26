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

### Fixed

- Qualified `no-cache` and `private` response directives no longer receive the
  response-wide semantics of their unqualified forms.
- Request self-checks now inspect the headers on completed negotiation
  exchanges. They are skipped when no negotiation request completes.
- Dictionary match safety diagnostics still run when another known
  `Use-As-Dictionary` member makes the field unusable.
- Missing internal HTTP validator outcomes now stop validation instead of
  defaulting to a passing check.
- Compressed responses made cacheable by `Cache-Control: public` or `private`
  are now checked for the RFC 9842 `Vary` fields.
- Human output no longer repeats a finding's message as its observed detail when
  the finding has no separate detail.

### Clarified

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

[Unreleased]: https://github.com/pmeenan/compdict/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/pmeenan/compdict/releases/tag/v0.1.0
