# Security policy

## Reporting a vulnerability

Report privately through
[GitHub Security Advisories](https://github.com/pmeenan/compdict/security/advisories/new).
Please do not open a public issue for a security problem.

Expect an acknowledgement within a few working days. This is a small
volunteer-maintained project; there is no formal SLA, but security reports are
prioritised over everything else.

## Scope

compdict is a testing tool. It has no server component intended for production
and stores no user data. The things worth reporting:

**Denial of service through decompression.** A dictionary-compressed stream can
expand enormously. `DecodeOptions.maxOutputBytes` and the transport's
`maxBodyBytes` exist to bound this. A crafted input that bypasses either cap, or
that causes unbounded memory growth or a hang in the wasm codecs, is in scope.

**Memory safety in the wasm boundary.** The codecs are C compiled to WebAssembly
with a flat ABI over linear memory. Wasm is sandboxed, so the blast radius is
bounded. But an out-of-bounds access, a length-confusion bug in the ABI layer,
or a way to make the module read memory it should not are all in scope.

**Supply chain.** Anything about the pinned dependencies, the committed `.wasm`
artifacts not matching their declared sources, or the release pipeline's
provenance.

**SSRF-adjacent behaviour.** `compdict validate` fetches URLs it is given, which
is its purpose. In scope: fetching something it was *not* asked to, following a
redirect when redirects are disabled, or a `compression-dictionary` link relation
causing an unexpected request without it being visible in the report.

**Misreporting a verdict.** A crafted response that makes compdict report
`CONFORMANT` for something non-conformant is a security issue in a conformance
tool, even though it corrupts no memory. People make deployment decisions on
these verdicts.

## Not in scope

- **`compdict serve`.** It is a deliberately misbehaving test origin. Every
  "vulnerability" in it is a feature; the misconfigurations it can exhibit are
  the point. Do not run it on a public network.
- **`--insecure`.** Skipping TLS verification is what the flag does. It emits a
  warning in every report where it was used.
- Vulnerabilities in Deno or Bun. They are not supported targets.
- Findings that require an attacker to already control the machine running
  compdict.

## Upstream codec vulnerabilities

The bundled Brotli and Zstandard are compiled from pinned upstream commits
recorded in [`wasm/versions.json`](wasm/versions.json) and
[`THIRD-PARTY-LICENSES.md`](THIRD-PARTY-LICENSES.md). Report vulnerabilities in
those codecs to their upstream projects; tell us as well so the pins get moved,
and we will ship a release with updated artifacts.

## Supported versions

The latest released minor version. This project is pre-1.0; there are no
long-term support branches yet.
