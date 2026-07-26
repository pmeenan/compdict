# Troubleshooting

Start with the symptom you observe. Each entry lists likely causes, a command
that narrows them down, and the change that usually fixes the problem.

## "My dictionary is never used"

The resource returns `br`, `gzip`, or identity instead of `dcb` or `dcz`.

```bash
compdict validate https://example.com/app.v2.js \
  --dictionary https://example.com/app.v1.js \
  --protocol http/1.1 \
  --verbose
```

Check the following stages in order.

### The dictionary response is not usable

An HTTP dictionary needs a valid `Use-As-Dictionary` field and must be fresh or
allowed to be served stale.

The most common syntax mistake is an unquoted `match`:

```http
Use-As-Dictionary: match=/app/*
```

That is a Structured Fields Token, not the String required by RFC 9842 Section
2.1.1. Quote it:

```http
Use-As-Dictionary: match="/app/*"
Cache-Control: public, max-age=31536000, immutable
```

Structured Fields parsing is all-or-nothing. One malformed member invalidates
the entire field. Defaults for optional members apply only when the member is
absent. They do not repair a present member with the wrong Structured Fields
type. An unknown `type` or an `id` longer than 1024 characters also makes the
dictionary unusable, so compdict does not advertise it.

`no-store`, unqualified `no-cache`, an already stale response, or no usable
freshness lifetime prevents a browser from reusing the dictionary normally.
compdict reports `DICT_CACHEABLE`, then deliberately advertises the dictionary
for the rest of the test matrix. This forced diagnostic path lets you inspect
server negotiation and savings without claiming that a browser would select the
dictionary. Qualified directives have narrower meanings. For example,
`no-cache="Set-Cookie"` restricts reuse of that field and is not the
response-wide `no-cache` directive. Likewise, `private="Set-Cookie"` does not
make the whole response private. RFC 9111 notes that some deployed caches use
the more conservative unqualified behaviour, but compdict reports the specified
semantics.

Private dictionary freshness and shared response cacheability are separate.
`s-maxage` can make a compressed resource cacheable in a shared cache, so that
resource needs the RFC 9842 `Vary` fields. `s-maxage` does not provide a
freshness lifetime for the browser's private dictionary cache. Give the
dictionary response `max-age` or `Expires`.

The validation report skips negotiation for malformed, mismatched, unsafe or
unsupported dictionary metadata. Freshness and cacheability warnings do not
skip it.

### The pattern does not match the resource

Test the exact URLs and destination:

```bash
compdict match "/static/app.*.js" \
  --dictionary-url https://example.com/static/app.a1b2c3d4.js \
  --url https://example.com/static/app.e5f6a7b8.js \
  --dest script
```

Common causes are:

- A build changed the filename separator or directory layout.
- `/docs` was expected to match `/docs/`.
- Path letter case differs. URL paths are case-sensitive.
- A custom regexp group was used. `/app/:version/main.js` is valid, but
  `/app/:version(\d+)/main.js` contains a regexp group and must not be used.
- The resource is on another origin. A dictionary matches only its own origin.

The pattern resolves against the dictionary URL. It does not resolve against
each candidate resource URL.

### `match-dest` excludes the request

A dictionary with `match-dest=("document")` does not match a script request.

```bash
compdict validate https://example.com/app.v2.js \
  --dictionary https://example.com/app.v1.js \
  --dest script
```

`match-dest` contains Fetch destinations, not `Sec-Fetch-Dest` wire values.
For `fetch()` and XHR, use the empty String:

```http
Use-As-Dictionary: match="/api/*", match-dest=("")
```

`match-dest=("empty")` is a common mistake. An empty Inner List,
`match-dest=()`, matches every destination.

### The request is correct but the server declines compression

In `--verbose` output, confirm that the positive request contains:

```http
Available-Dictionary: :base64-sha-256:
Accept-Encoding: gzip, deflate, br, zstd, dcb, dcz
```

`Available-Dictionary` is a colon-delimited Structured Fields Byte Sequence,
not a hex digest.

An origin is allowed to choose identity or ordinary compression. If it does,
compdict reports the response and stream checks as inconclusive rather than
claiming a conformance failure. Confirm that the selected server or CDN feature
is enabled for the resource content type, path, and request protocol.

## "The browser fails to decode a dictionary-compressed response"

Run:

```bash
compdict validate https://example.com/app.v2.js \
  --dictionary https://example.com/app.v1.js \
  --expect dist/app.v2.js
```

The likely causes are different depending on the finding.

### The embedded digest is wrong

`STREAM_HASH_MATCHES_DICTIONARY` means the fixed header names different
dictionary bytes from the bytes compdict advertised.

If the dictionary response has `Content-Encoding: gzip`, the digest is over the
decoded dictionary, not the gzip representation. compdict decodes the response
before computing `Available-Dictionary`. Make the server select and embed the
digest of those same decoded bytes.

Also check for a deploy where dictionary and resource artifacts came from
different builds.

### The stream has the wrong framing

`STREAM_MAGIC_VALID`, `STREAM_HEADER_COMPLETE`, or
`STREAM_PAYLOAD_PRESENT` identifies a fixed-header problem. Do not pass a bare
Brotli or Zstandard stream directly as `dcb` or `dcz`. Use `compdict encode` to
produce the complete representation:

```bash
compdict encode dist/app.v2.js \
  --dictionary dist/app.v1.js \
  --encoding dcb \
  --out dist/app.v2.js.dcb
```

`dcb` has a 36-byte header. `dcz` has a 40-byte Zstandard skippable-frame
header. Both carry the 32-byte SHA-256 dictionary digest before the compressed
payload.

### The stream decodes to the wrong resource

`STREAM_ROUND_TRIP` requires `--expect`. It catches a valid stream that decodes
successfully but contains the wrong build output. Publish the stream produced
for the expected resource and prevent deploy stages from mixing releases.

### A cache served a delta for another dictionary

A dictionary-compressed response that an opaque intermediary cache can reuse
must vary on both negotiation fields:

```http
Vary: accept-encoding, available-dictionary
```

Missing `available-dictionary` can serve one client's delta to another client
holding different bytes. Look for `VARY_AVAILABLE_DICTIONARY`.

You do not need to add `dictionary-id` to `Vary`. Every request carrying a
dictionary id also carries `Available-Dictionary`, whose SHA-256 value
distinguishes the dictionary contents. If your application gives
`Dictionary-ID` separate response-selection semantics unrelated to compression,
apply the ordinary HTTP `Vary` rules for that application behaviour.

The check does not apply to responses carrying bare `no-store`, `no-cache` or
`private` directives. A decoding client stores the decoded response, so its
cache has no dependency on the dictionary. Qualified directives such as
`private="Set-Cookie"` do not prevent an intermediary from storing the response
body, so they do not suppress the check.

## "The response decodes locally but compdict rejects its window"

Look for `STREAM_WINDOW_WITHIN_LIMIT`.

Some general-purpose decoders accept windows larger than RFC 9842 requires
clients to support. A successful decode with such a decoder does not make the
representation conformant.

- `dcb` uses a Brotli window no larger than 16 MiB.
- `dcz` uses the next power of two at or above
  `max(8 MiB, 1.25 × dictionary size)`, capped at 128 MiB.

For example, a 16 MiB Zstandard dictionary needs a 32 MiB window because the
calculated requirement exceeds 16 MiB and the stream can encode powers of two.
Remove a manual `--window-log` override or choose a value within the reported
limit.

compdict reads the window before decoding, which is why it can report the
actual size instead of a generic corrupt-input error.

## "It works over HTTP/1.1 but not HTTP/2"

Run both protocol stacks independently:

```bash
compdict validate https://example.com/app.v2.js \
  --dictionary https://example.com/app.v1.js \
  --protocol both
```

Look for `PROTOCOL_PARITY`, then compare the exchanges with `--verbose`.
CDNs can use different cache keys, compression features, or origin routes per
protocol.

For HTTPS, compdict pins ALPN to the requested protocol. For cleartext, it
chooses HTTP/1.1 or h2c directly. If the h2c service is on another port, as it is
with `compdict serve`, validate each origin separately:

```bash
compdict validate http://127.0.0.1:8080/resource \
  --dictionary http://127.0.0.1:8080/dictionary \
  --protocol http/1.1

compdict validate http://127.0.0.1:8081/resource \
  --dictionary http://127.0.0.1:8081/dictionary \
  --protocol h2
```

Cleartext HTTP/1.1 and h2c cannot share a listener.

## "It changes between requests or locations"

Repeat the resource request:

```bash
compdict validate https://example.com/app.v2.js \
  --dictionary https://example.com/app.v1.js \
  --repeat 10
```

`FLEET_CONSISTENCY` warns when repeated responses embed different dictionary
digests. Typical causes are:

- a rolling deploy with old and new artifacts active at the same time
- stale CDN locations
- dictionary and resource invalidations that were not coordinated
- selection that depends on unstated request data

Wait for an intentional deployment to finish, or pin the request to a location
with `--connect-to <host:port>`. If one location stays wrong, purge it or repair
its artifact set. Do not assume a changing result will resolve without checking
the deployment state.

## "The dictionary-compressed file is barely smaller than plain compression"

Measure local baselines:

```bash
compdict encode dist/app.v2.js \
  --dictionary dist/app.v1.js \
  --encoding dcz \
  --out /tmp/app.v2.js.dcz \
  --compare
```

Likely causes:

- The dictionary and input share little content.
- The wrong release pair was selected.
- A Zstandard window override makes early dictionary bytes unavailable later in
  the input.
- The origin added another content coding to an already dictionary-compressed
  representation. Look for `CE_NOT_STACKED`.

Compare adjacent versions first. Remove `--window-log` and let compdict choose
the RFC limit. If plain compression remains close, inspect how much stable
content the two artifacts actually share.

## "The dictionary on the origin differs from my build artifact"

Supply both the origin URL and local file:

```bash
compdict validate https://example.com/app.v2.js \
  --dictionary https://example.com/app.v1.js \
  --dictionary-file dist/app.v1.js
```

`PIPELINE_DICTIONARY_UNMUTATED` compares the local bytes with the decoded bytes
served by the dictionary URL.

If only `--dictionary-file` is supplied, compdict uses those bytes directly and
does not fetch an origin dictionary. The comparison check is then skipped.

Differences usually come from minification, banner insertion, line-ending
conversion, or a publish step that runs after the digest was calculated. Make
the bytes used by the encoder the exact bytes published as the dictionary.

## "Encoding is too slow for the build"

Every encode report includes `encodeMs`.

```bash
compdict encode dist/app.v2.js \
  --dictionary dist/app.v1.js \
  --encoding dcb \
  --quality 9 \
  --out /tmp/app.v2.js.dcb \
  --compare
```

Brotli quality 11 can take seconds for a large bundle. Compare quality 9 before
accepting that cost. Zstandard is usually faster to encode at comparable
settings, so measure `dcz` as well. Encode once per release artifact, not once
per server request or deployment location.

Do not disable round-trip verification to save build time unless another stage
performs the same byte comparison. `--no-verify` removes evidence that the
artifact decodes to the intended input.

## "`inspect` shows a digest but does not decode"

Framing inspection needs only the stream:

```bash
compdict inspect dist/app.v2.js.dcb
```

Decoding needs the matching dictionary:

```bash
compdict inspect dist/app.v2.js.dcb \
  --dictionary dist/app.v1.js \
  --expect dist/app.v2.js \
  --out /tmp/decoded-app.js
```

If `--out` is requested without a usable dictionary and successful decode,
compdict reports `DECODED_OUTPUT_UNAVAILABLE` and does not publish a partial
file. Check the embedded digest against the supplied dictionary first.

## "`match` says a pattern is invalid"

Run the smallest case:

```bash
compdict match "/app/:version/main.js" \
  --dictionary-url https://example.com/dictionaries/app.js \
  --url https://example.com/app/v2/main.js
```

RFC 9842 permits URL Patterns but forbids regexp groups. Replace custom regexp
constraints with normal URLPattern segments or wildcards. Also quote the pattern
when passing shell metacharacters so the shell does not expand it.

If you pass a complete `Use-As-Dictionary` value, keep its Structured Fields
syntax:

```bash
compdict match 'match="/app/*", match-dest=("script")' \
  --dictionary-url https://example.com/dictionaries/app.js \
  --url https://example.com/app/v2.js \
  --dest script
```

## "`validate` reports `inconclusive`"

Exit code `3` means compdict could not complete the test. It does not mean the
server is non-conformant.

Inspect operational findings:

```bash
compdict validate https://example.com/app.v2.js --json \
  | jq '.findings[] | select(.kind == "operational")'
```

Common causes and fixes:

| Symptom in the finding | Confirmation | Fix |
| --- | --- | --- |
| TLS verification failed | Retry once with `--insecure`. The report records the insecure run. | Install the correct certificate chain. Do not keep `--insecure` in CI. |
| Request timed out | Increase `--timeout` for one diagnostic run. | Repair the slow route or choose a timeout suitable for the artifact size. |
| No dictionary was discovered | Pass `--dictionary` explicitly. | Add a usable `Use-As-Dictionary` response or a `compression-dictionary` Link. |
| Positive response used no dictionary coding | Inspect the positive request with `--verbose`. | Enable `dcb` or `dcz` for that path and request shape if compression was expected. |
| Redirect was not followed | Request the final URL directly. | Test the URL whose origin and path the dictionary pattern actually matches. |
| Response exceeded the body limit | Confirm the representation size independently. | Test a bounded artifact or use the core streaming codec API for large local data. |

Operational errors can coexist with conformance findings. The overall verdict
remains inconclusive because the complete request matrix was not observed.

## "CORS checks fail only in the browser request shape"

Supply the page context that initiates the request:

```bash
compdict validate https://cdn.example/app.js \
  --dictionary https://cdn.example/app.dict \
  --page-url https://www.example/ \
  --credentials include
```

RFC 9842 Section 9.3.2 requires both the dictionary and compressed response to
be readable. For a credentialed cross-origin request, return the page's explicit
origin and allow credentials on both responses:

```http
Access-Control-Allow-Origin: https://www.example
Access-Control-Allow-Credentials: true
```

`Access-Control-Allow-Origin: *` does not make a credentialed response readable.
The Section 9.3.3 server precaution also uses `Sec-Fetch-Site`,
`Sec-Fetch-Mode`, `Origin`, and the response's allow-origin field. Compare the
unsafe-context exchange in `--verbose` output before changing the normal
response. For that precaution, one `Access-Control-Allow-Origin` value of `*` or
an exact match for the request's `Origin` passes the allow-origin step. Missing,
mismatched or duplicated values do not.

Without `--page-url`, or with a same-origin page URL,
`SEC_FETCH_CROSS_ORIGIN` is informational because compdict invented the
cross-origin context. Supplying a page URL whose origin differs from the
resource makes it a warning and uses that page's origin in the probe.

## "A skipped check made the run pass"

`--skip-check` removes that check's conformance findings and records it with
`status: "skip"` and a reason.

```bash
compdict validate https://example.com/app.v2.js \
  --skip-check SELF_DICTIONARY_DELTA \
  --json | jq '.checks[] | select(.status == "skip")'
```

Use skips only for a named, reviewed deviation. Store the JSON report so a
future reviewer can see what was not tested. An unknown check id is a usage
error rather than a silent skip.

## Confirm that compdict detects a known fault

Start the local test origin:

```bash
compdict serve --port 8080 --misconfigure=none
```

In another terminal, test the HTTP/1.1 listener:

```bash
compdict validate http://127.0.0.1:8080/resource \
  --dictionary http://127.0.0.1:8080/dictionary \
  --protocol http/1.1
```

The conformant control must report `CONFORMANT`. Restart the origin with one
fault and run the same command:

```bash
compdict serve --port 8080 --misconfigure=hash-mismatch
```

The report should contain `STREAM_HASH_MATCHES_DICTIONARY`. The complete list
of fault names is in the [CLI reference](cli.md#misconfigurations).

If compdict behaves correctly against the local origin but reports an unexpected
result for yours, compare `--verbose --json` reports. If the result still
appears wrong, [open an issue](https://github.com/pmeenan/compdict/issues) and
attach the JSON report after removing sensitive data. Every conformance finding
contains the RFC section needed to evaluate the disagreement.
