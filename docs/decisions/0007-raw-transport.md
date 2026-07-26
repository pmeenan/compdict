# 0007: `node:https` and `node:http2`, not `fetch`

**Status:** Accepted · 2026-07-25

## Decision

HTTP/1.1 uses `node:https`; HTTP/2 uses `node:http2`. The protocol is **forced**
per request: via `ALPNProtocols` for `https:`, and by direct client selection for
`http:`, where ALPN does not exist and h2c uses prior knowledge. `fetch`, `undici` and any other
high-level client are not used.

## Rationale

compdict needs byte-exact control of the request and the raw response. High-level
clients take all of that away, and each thing they take away disables a specific
check:

| What they do | What it costs |
| --- | --- |
| Normalise header case and order | Header ordering is observable over HTTP/1.1 and middleboxes behave differently because of it. Reproducing a browser means reproducing its ordering. |
| Manage `Accept-Encoding` themselves | The negative test (RFC 9842 §6.1) *is* controlling `Accept-Encoding` exactly. |
| Auto-decompress the body | The encoded bytes are the subject under test. Decompressing them destroys the evidence. |
| Deduplicate or merge repeated fields | `AD_SINGLE_HEADER` exists to detect exactly that. |

**Pinning the protocol** rather than letting the connection negotiate means a run
labelled `http/1.1` really did happen over HTTP/1.1. A server that will not
negotiate the requested protocol produces a connection error, which is the honest
outcome. Silently falling back would mean reporting HTTP/2 results from an
HTTP/1.1 connection, and CDN edges genuinely do negotiate encodings differently
per stack.

## Consequences

- More code than a `fetch` call, including redirect handling (off by default: a
  redirect changes the URL that `match` is evaluated against) and body size caps.
- Response bodies are `Uint8Array` with content coding intact, always.
- The transport interface is small and abstract enough that HTTP/3 can be added
  as another implementation without touching callers. See ADR
  [0008](0008-http3-out-of-scope.md).
