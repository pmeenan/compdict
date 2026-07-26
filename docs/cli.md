# CLI reference

```
compdict <command> [options]

  validate <url>     test a live origin for RFC 9842 conformance
  encode <file>      produce a dcb or dcz artifact
  inspect <file>     decode and explain a local dcb/dcz stream
  match <pattern>    evaluate a Use-As-Dictionary match pattern
  serve              run a deliberately misbehaving test origin
```

## Global options

| Flag | Default | Meaning |
| --- | --- | --- |
| `--json` | off | Emit the versioned JSON report instead of human output. |
| `--allow-warnings` | off | Map exit code 1 to 0. Affects nothing else. |
| `--quiet` | off | Errors only. |
| `--verbose` | off | Print every request and response. |
| `--color <auto\|always\|never>` | `auto` | `auto` respects `NO_COLOR` and TTY detection. |
| `--version` | | Print versions, including both codec commits. |
| `--help` | | Per-command help. |

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Conformant |
| `1` | Conformant with warnings |
| `2` | Non-conformant |
| `3` | Could not test |
| `64` | Usage error |

`3` is deliberately distinct from `2`. A network failure is not evidence that a
server is wrong, and CI must be able to tell the difference. See ADR
[0010](decisions/0010-verdicts-and-exit-codes.md).

---

## `compdict validate <url>`

Test a live origin.

```bash
compdict validate https://example.com/static/app.v2.js \
  --dictionary https://example.com/static/app.v1.js
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--dictionary <url>` | resolved | The dictionary to advertise. With neither this nor `--dictionary-file`, compdict resolves one from the resource: itself, or whatever it links to. See below. |
| `--dictionary-file <path>` | | Use local bytes as the dictionary. Alone, no origin dictionary is fetched. Combine it with `--dictionary <url>` to compare the local bytes against the decoded bytes served by that URL. |
| `--encoding <dcb\|dcz\|both>` | `both` | Which dictionary encodings to offer in `Accept-Encoding`. |
| `--protocol <auto\|http/1.1\|h2\|both>` | `auto` | `auto` tries h2 and falls back to HTTP/1.1 only if h2 cannot complete. Select one protocol to pin it, or `both` to run the two stacks independently. |
| `--repeat <n>` | `1` | Fetch the resource `n` times for the fleet-consistency check. Below 2 the check is skipped. |
| `--dest <destination>` | inferred | Fetch destination to send. With a supplied dictionary, compdict uses its first recognised `match-dest` that matches the resource. Otherwise, a resource pathname ending in `.js` uses `script`, one ending in `.css` uses `style`, and everything else uses `document`. Extension matching is case-insensitive and ignores query parameters and fragments. Pass `''` explicitly to send `Sec-Fetch-Dest: empty`. Used to reproduce a specific request shape; §2.2.2 matching is client-side, so compdict does not expect a server to reject a mismatched destination. |
| `--page-url <url>` | | Page context, enabling the CORS and credentials checks. `SEC_FETCH_CROSS_ORIGIN` is a warning only when this URL is cross-origin to the resource. Without an explicit cross-origin page, the synthetic probe is informational. |
| `--credentials <omit\|same-origin\|include>` | `same-origin` | Credentials mode for those checks. |
| `--expect <path>` | | Byte-compare the decoded response against this file. |
| `--no-self-dictionary` | | Do not use the resource as its own dictionary. |
| `--no-follow-dictionary-link` | | Do not follow `Link: rel="compression-dictionary"`. |
| `--skip-check <ID>` | | Skip a check by id. Repeatable. Every skip is listed in the report. |
| `--timeout <ms>` | `30000` | Per-request timeout. |
| `--insecure` | off | Skip TLS verification. Emits a warning in the report. |
| `--connect-to <host:port>` | | Connect here instead of resolving the URL, for targeting a specific PoP. |

### Resolving a dictionary from the resource

With no `--dictionary` or `--dictionary-file`, compdict fetches the resource and
resolves a dictionary in this order. Both steps are mechanisms RFC 9842 defines;
there is no guessing beyond them.

**1. The resource is its own dictionary.** It carries `Use-As-Dictionary` and its
`match` pattern covers its own URL. This is a legitimate configuration:
`match="/app*.js"` served on `/app.v1.js` matches `/app.v1.js`. It is also the
smallest delta that can exist, because the dictionary already contains the whole
response, so it makes a good probe with nothing to set up. Drives
`SELF_DICTIONARY_DELTA`: a response anywhere near the clean ordinary-compression
size means the dictionary was not applied. This comparison does not use the
negative conformance probe, because a server that incorrectly returns dcb or dcz
to that probe would make two identical dictionary responses look like no
savings.

**2. The resource links to one.** It carries
`Link: rel="compression-dictionary"` (§3). This is the usual shape for HTML
documents, which are not dictionaries themselves but point at a shared one.
compdict fetches the target and checks it is actually usable: it must carry its
own valid `Use-As-Dictionary`, since §3 says the link only triggers the fetch
and promises nothing else. A missing or insufficient freshness lifetime
produces `DICT_CACHEABLE`, but does not stop the test matrix. This lets you
diagnose dictionary compression on a static asset even when a browser would not
retain it long enough to reuse.

It then checks whether the dictionary's `match` covers the resource that linked
to it (`LINK_DICTIONARY_COVERS_RESOURCE`). §3 frames the link as a hint about
*future* requests, so pointing at a dictionary meant for a different set of
resources is legitimate. It is far more often a wrong pattern, which is why this
is a warning rather than an error: the client pays to download a dictionary that
will never apply here.

**3. Neither.** The run reports that it had nothing to test with and asks for
`--dictionary`. Checks that needed a dictionary are skipped with that reason, not
failed.

### The request matrix

A `validate` run issues more than one request, because several conformance
properties exist only in the relationship between them:

| Request | Establishes |
| --- | --- |
| Positive: dictionary advertised, `dcb`/`dcz` offered | The main path works. |
| Negative: neither `dcb` nor `dcz` offered | The server does not return a dictionary encoding that was never requested (§6.1). |
| Forged hash with a valid `Dictionary-ID` | The server validates the hash rather than trusting the id (§2.1.3). A server that trusts the id will serve a corrupt delta. |
| Repeats (`--repeat`) | The fleet is consistent. A varying embedded digest means a rolling deploy or a stale PoP. |
| Self-dictionary, when applicable | The resource delta-compresses against itself, which is the smallest possible delta. |
| Cross-origin Fetch context | The server avoids dictionary compression when the RFC 9842 Section 9.3.3 precaution returns false. A synthetic context is informational. An explicit cross-origin `--page-url` makes the finding a warning. |
| Each protocol with `--protocol both` | The two stacks agree. CDN edges do differ here. |

When the same finding occurs in more than one protocol test, compdict reports it
once and lists the contributing protocols on its `tests` line. Findings with
different observed details remain separate.

Savings use only the first successful protocol. They come from four cleanly
separated request shapes:

| Measurement | Request |
| --- | --- |
| Uncompressed | `Accept-Encoding: identity`, with no dictionary headers. |
| Plain compression | `Accept-Encoding: gzip, br, zstd`, with no dictionary headers. The report uses whichever coding the server selects. |
| dcb | `Accept-Encoding: dcb`, with `Available-Dictionary` and `Dictionary-ID` when applicable. |
| dcz | `Accept-Encoding: dcz`, with the same dictionary negotiation fields. |

The dcb or dcz measurement is omitted if the server does not return that coding.
These measurement requests are separate from the negative conformance probe,
which retains `Available-Dictionary` while omitting dcb and dcz to detect a
server that ignores `Accept-Encoding`. Human output prints each size on its own
line. A dcb or dcz line includes its reduction from both the uncompressed size
and the selected ordinary compression.

An origin may choose not to compress a positive probe. That is not a conformance
failure. compdict reports the compressed-response and stream checks as
inconclusive because there was no dictionary stream to inspect.

## `compdict encode <file>`

```bash
compdict encode dist/app.v2.js \
  --dictionary dist/app.v1.js --encoding dcb --out dist/app.v2.js.dcb --compare
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--dictionary <path>` | required | Raw dictionary bytes. |
| `--encoding <dcb\|dcz>` | required | |
| `--out <path>` | required | |
| `--quality <n>` | codec max | Brotli 0–11, Zstandard 1–22. |
| `--window-log <n>` | largest permitted | Range 10 to 24 for dcb and 10 to 27 for dcz. The dcz default is the next power of two at or above `max(8 MiB, 1.25 × dictionary)`, capped at 128 MiB. |
| `--hash` | off | Append `.<digest>` to the complete `--out` path. The digest is the dictionary SHA-256 encoded as unpadded URL-safe base64. |
| `--hash-hex` | off | Append `.<digest>` to the complete `--out` path. The digest is the dictionary SHA-256 encoded as lowercase hexadecimal. |
| `--no-verify` | | Skip round-trip verification. The report then carries no evidence that the artifact decodes back to the input. Use it only where another stage makes the same byte comparison. |
| `--compare` | off | Also measure `br`, `zstd` and `gzip` for the savings report. |

The two hash flags are mutually exclusive. With
`--out dist/app.v2.js.dcb --hash`, the output is
`dist/app.v2.js.dcb.<base64url-sha256>`. The base64url value is the direct
filename-safe transform of the padded base64 inside `Available-Dictionary`:
replace `+` with `-`, replace `/` with `_`, and remove trailing `=` padding.

Encode time is always reported. Quality 11 with a large dictionary on a
multi-megabyte bundle is slow enough that you want to know before wiring it into
every build.

## `compdict inspect <file>`

```bash
compdict inspect app.v2.js.dcb --dictionary app.v1.js
```

| Flag | Meaning |
| --- | --- |
| `--dictionary <path>` | Verify the embedded digest and decode. |
| `--expect <path>` | Byte-compare the decoded output against the original asset. |
| `--out <path>` | Write the decoded output here. |

Without `--dictionary`, `inspect` reports framing, the embedded digest and the
compression window. Everything readable without decoding. That path never loads
a codec at all.

## `compdict match <pattern>`

```bash
compdict match "/app/*/main.js" \
  --dictionary-url https://example.com/app/v1/main.js \
  --url https://example.com/app/v2/main.js \
  --url https://example.com/app/v2/vendor.js
```

| Flag | Meaning |
| --- | --- |
| `--dictionary-url <url>` | Required. The base the pattern resolves against, and the origin it is confined to. |
| `--url <url>` | A candidate to test. Repeatable. |
| `--urls-from <path>` | Read candidates from a file, one per line. |
| `--dest <destination>` | Fetch destination for the candidates. |

Accepts a bare pattern or a full `Use-As-Dictionary` field value. Reports whether
the pattern is valid at all (§2.1.1 rejects regexp groups), which candidates
match, and whether any candidate escapes the dictionary's origin.

## `compdict serve`

A deliberately misbehaving test origin, so integration tests need no network and
implementers can confirm compdict detects a fault they introduced on purpose
before trusting it on one they did not.

```bash
compdict serve --port 8080 --misconfigure=missing-vary
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--port <n>` | `8080` | Cleartext HTTP/1.1. `0` binds an ephemeral port. |
| `--h2c-port <n>` | `port + 1` | Cleartext h2c. See the port rules below. |
| `--misconfigure <name>` | `none` | Repeatable. |
| `--tls` | off | Also listen over TLS, serving both protocols via ALPN. Rarely needed: `http://localhost` is already a secure context, so cleartext exercises the real path for every check including the secure-context ones. |
| `--tls-port <n>` | `port + 2` | Only with `--tls`. |
| `--cert <path>` | | PEM certificate. Required with `--tls`. |
| `--key <path>` | | PEM private key. Required with `--tls`. |

### Why three ports

Cleartext HTTP/1.1 and cleartext h2c **cannot share a port**. h2c with prior
knowledge opens with the connection preface, which is not valid HTTP/1.1, and
`allowHTTP1` only upgrades over TLS via ALPN. So `serve` binds one listener per
cleartext protocol, and a third for TLS when asked.

Port rules:

- `--port 0` binds an ephemeral port, and `--h2c-port` and `--tls-port` then
  default to `0` as well rather than to `port + 1` and `port + 2`. Deriving them
  arithmetically from an ephemeral port would ask for ports 1 and 2, which are
  privileged and are not the intent of `--port 0`.
- If a derived port would exceed 65535, that is a **usage error** (exit 64), not
  a silent fallback. Pass the ports explicitly.
- The actual origins are printed on startup, and `runServe` returns them, which
  is what tests bind port 0 for.

No certificate ships with compdict. Node can generate keypairs and parse X.509
but cannot sign a certificate, so `--tls` needs material you supply. It is rarely
needed.

### Misconfigurations

| Name | Fault exhibited |
| --- | --- |
| `none` | Fully conformant. compdict must report `CONFORMANT`. |
| `missing-vary` | No `Vary` at all. |
| `missing-vary-available-dictionary` | `Vary: accept-encoding` only. |
| `missing-vary-dictionary-id` | Omits `dictionary-id` despite keying on it. |
| `stacked-content-encoding` | `Content-Encoding: dcb, gzip`. |
| `wrong-content-encoding` | Labels a dcz body as `dcb`. |
| `hash-mismatch` | Embedded digest is not the dictionary's. |
| `truncated-stream` | Cuts the response short. |
| `trailing-garbage` | Appends bytes after the stream. |
| `oversized-window` | Window above the encoding's limit. |
| `ignores-accept-encoding` | Returns `dcb` even when it was not offered. |
| `trusts-dictionary-id` | Serves a delta keyed on the id without checking the hash. |
| `hex-available-dictionary` | Accepts a hex digest no browser would send. |
| `unparseable-use-as-dictionary` | Malformed Structured Field. |
| `cross-origin-match` | A `match` pattern naming another origin. |
| `no-store-dictionary` | Serves the dictionary `no-store`. |
| `gzipped-dictionary-hashed-encoded` | Hashes the gzipped bytes instead of the decoded ones. |
| `rolling-dictionary` | Varies the dictionary between requests, as a rolling deploy does. |

**Do not run this on a public network.** Every fault is intentional.

## JSON output

`--json` emits [`schema/report-1.1.0.json`](../schema/report-1.1.0.json).

```bash
compdict validate https://example.com/app.js --json | jq '.findings[] | select(.severity=="error")'
```

Every report includes an `implementations` block with the Brotli commit, the
Zstandard commit and the `urlpattern-polyfill` version. A verdict that cannot be
attributed to specific implementations is not reproducible.

Consumers must ignore unknown fields. New optional fields and new check ids are
minor schema bumps; removals and renames are major.
