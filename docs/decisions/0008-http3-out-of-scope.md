# 0008: HTTP/3 out of scope for v1

**Status:** Accepted · 2026-07-25

## Decision

v1 does not implement HTTP/3. The `Transport` interface declares `h3` as a
protocol value, and `openTransport('h3', …)` throws.

Optionally, compdict may shell out to a `curl` with HTTP/3 support when one is
present, documented as best-effort and never the default.

## Rationale

Dictionary negotiation is not transport-specific: it happens in
`Accept-Encoding`, `Available-Dictionary` and `Content-Encoding`, which are the
same over every HTTP version. The reason to test more than one protocol at all is
that CDN *edges* differ in how they implement encoding negotiation per stack -
and HTTP/1.1 versus HTTP/2 is where that difference actually shows up today.

Node has no built-in HTTP/3 client. Adding one would mean a QUIC dependency,
which is a large licence and supply-chain surface (ADR
[0009](0009-licence-policy.md)) for a check that is unlikely to find anything the
h2 run does not.

## Consequences

- `HttpProtocol` includes `'h3'` from day one, so adding it later changes no
  signature. `TransportCapabilities` lets callers discover what a transport can
  actually do.
- A `curl`-based h3 path cannot report the same detail as the native transports
  and must be labelled as such in reports.
- If real-world h3-specific negotiation bugs turn up, this gets revisited on
  evidence.
