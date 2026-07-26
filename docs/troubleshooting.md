# Troubleshooting

Organised by **symptom**, because that is what you arrive with. Nobody starts
from a check id.

Each entry: what you observe, the usual causes in the order they are usually
true, how to confirm, and the fix.

---

## "My dictionary is never used"

The response comes back `br` or `gzip`, never `dcb`/`dcz`. By far the most
common report, and it has many causes.

```bash
compdict validate https://example.com/app.v2.js --verbose
```

Work down the chain. Each step has to succeed before the next matters.

### 1. The dictionary is not being stored

The dictionary response must carry a parseable `Use-As-Dictionary` **and** be
cacheable (RFC 9842 §2.1, §2.2.1).

`Use-As-Dictionary` is a Structured Field, and parsing is all-or-nothing: one bad
character and the **entire header is ignored**, silently. The single most common
mistake is an unquoted `match`:

```
Use-As-Dictionary: match=/app/*         ✗ a bare token, header discarded
Use-As-Dictionary: match="/app/*"       ✓ a String, as §2.1.1 requires
```

Also check `Cache-Control`. `no-store` makes the dictionary unusable, and a
`max-age` shorter than the gap to the next request means it is gone before it
could help.

### 2. The pattern does not match what you think

```bash
compdict match "/static/app.*.js" \
  --dictionary-url https://example.com/static/app.a1b2c3d4.js \
  --url https://example.com/static/app.e5f6a7b8.js
```

The usual culprits:

- **Content-hashed filenames.** The pattern was written for last build's naming
  scheme. A separator change from `app.HASH.js` to `app-HASH.js` disables every
  delta and nothing reports an error.
- **Trailing slashes.** `/docs` does not match `/docs/`.
- **Case.** Paths are case-sensitive even though hostnames are not.
- **Regexp groups.** `/app/(\d+)/main.js` is invalid under §2.1.1 and makes the
  whole dictionary unusable. `/app/:version/main.js` is fine; `/app/:version(\d+)/main.js`
  is not. The custom regexp is what makes it a regexp group.

### 3. `match-dest` excludes the request

If `match-dest=("document")` and the request is a script, it does not match
(§2.2.2 step 1). Check what destination the browser actually sends:

```bash
compdict validate https://example.com/app.v2.js --dest script
```

### 4. The client never offers the encoding

`dcb`/`dcz` are only offered when the client holds a matching dictionary. If steps
1–3 fail, `Accept-Encoding` never contains them and the server is behaving
correctly by not returning one.

### 5. The server ignores `Available-Dictionary`

If everything above is right and the header is being sent, the server is not
acting on it. Check that it parses the field as a **Byte Sequence**, which is
colon-delimited base64, not hex.

---

## "The response is dictionary-compressed but the browser shows corrupt content"

Almost always a `Vary` problem, and almost always intermittent, which is what
makes it hard to see.

```bash
compdict validate https://example.com/app.v2.js --dictionary https://example.com/app.v1.js
```

Look for `VARY_AVAILABLE_DICTIONARY`. A cacheable dictionary-compressed response
**must** vary on `available-dictionary` (§6.2). Without it a shared cache stores
one delta and serves it to clients holding a different dictionary. Those clients
decode against the wrong dictionary and get garbage.

```
Vary: accept-encoding, available-dictionary
```

Add `dictionary-id` too if your server keys selection off the id.

This is invisible to a single-request test: the response you get is correct. Only
the *next* client's response is wrong.

---

## "It works on HTTP/1.1 but not HTTP/2" (or vice versa)

CDN edges genuinely negotiate encodings differently per stack.

```bash
compdict validate https://example.com/app.v2.js --protocol both
```

compdict pins the protocol rather than negotiating it, using ALPN over TLS and
direct selection over cleartext, so a run labelled `http/1.1` really was
HTTP/1.1. Look for `PROTOCOL_PARITY` in the report.

---

## "It works from my machine but not in production"

Usually the fleet, not the config.

```bash
compdict validate https://example.com/app.v2.js --repeat 10
```

`FLEET_CONSISTENCY` fails when the embedded dictionary digest varies between
requests, which means either a rolling deploy is in progress or some PoPs are
serving a stale dictionary. Both resolve on their own; both look like a
configuration bug while they are happening.

---

## "The delta is barely smaller than plain brotli"

The dictionary was almost certainly not applied.

```bash
compdict encode dist/app.v2.js --dictionary dist/app.v1.js --encoding dcb --out /tmp/out.dcb --compare
```

If `dcb` lands within a few percent of `br`, the compressor had no useful
dictionary content. Causes:

- **The dictionary and the asset have little in common.** Check you paired the
  right versions. Pairing v1 with v3 after skipping a release gives much worse
  results than people expect.
- **The window is too small for dcz.** With Zstandard the dictionary becomes
  unavailable once the input exceeds the compression window (§5). That is exactly
  why the limit scales with dictionary size: the next power of two at or above
  `max(8 MiB, 1.25 × dictionary)`. A hand-set `--window-log` that is too small
  silently drops the dictionary partway through. Note that this figure rounds
  **up**: a 16 MiB dictionary needs a 32 MiB window, not 16 MiB.
- **The server re-compressed it.** Look for `CE_NOT_STACKED`.

---

## "The hash never matches"

`STREAM_HASH_MATCHES_DICTIONARY` fails, or the server never recognises the
`Available-Dictionary` value.

### The dictionary is hashed before it is decompressed

The digest is over the **decoded** bytes. A dictionary served with
`Content-Encoding: gzip` must be decompressed before hashing. Hashing the
transfer-encoded bytes yields a digest no client will ever send. Check
`DICT_HASH_OVER_DECODED_BYTES`.

### The pipeline mutates the dictionary after hashing it

A build hashes the dictionary, then a later minify, banner or license-header step
changes the bytes. Everything downstream is consistent with a file that no longer
exists.

```bash
compdict validate https://example.com/app.v2.js --dictionary-file dist/app.v1.js
```

`PIPELINE_DICTIONARY_UNMUTATED` compares your local artifact against what the
origin serves, decoded. If they differ, something ran after the hash was taken.

---

## "compdict says the stream is corrupt but it decodes fine for me"

Check whether the finding is actually `STREAM_WINDOW_WITHIN_LIMIT`.

An oversized compression window produces a stream that decodes perfectly in a
decoder configured to allow it, and fails in a conformant one. RFC 9842 caps the
window at 16 MB for `dcb`, and for `dcz` at the next power of two at or above
`max(8 MiB, 1.25 × dictionary)` up to 128 MiB, because that is all clients are
required to support.

compdict reads the window from the stream header *before* decoding, so it can
name the actual size instead of reporting "corrupt input". Your local decoder is
probably more permissive than the RFC requires clients to be.

---

## "Encoding is too slow to put in our build"

Expected at the top quality settings, and the reason compdict always reports
encode time.

- Brotli quality 11 with a large dictionary on a multi-megabyte bundle takes
  seconds. Try `--quality 9` and compare. The size difference is often small.
- `dcz` is dramatically faster to encode than `dcb` at comparable ratios. If
  build time matters more than the last few percent, offer both and let clients
  choose.
- Encode once at release time, not per-deploy.

---

## "`compdict` reports `inconclusive`"

Exit code 3. The run could not be completed, which is **not** the same as your
server being wrong. That distinction is deliberate.

Common causes: TLS verification failure (`--insecure` will confirm it, and taints
the report), no dictionary discoverable (pass `--dictionary` explicitly), a
timeout (`--timeout`), or a redirect (off by default, because following one
changes the URL that `match` is evaluated against).

Run with `--verbose` to see the exchanges.

---

## Confirming compdict itself is right

If you think a finding is wrong, reproduce it against the local test origin:

```bash
compdict serve --port 8080 --misconfigure=none &
compdict validate http://localhost:8080/app.v2.js \
  --dictionary http://localhost:8080/app.v1.js
```

`--misconfigure=none` is fully conformant and must report `CONFORMANT`. Then
introduce the fault you are seeing and confirm compdict flags it. If it behaves
correctly there but not against your origin, the difference is in the origin, and
that comparison is usually the fastest way to find it.

If you believe compdict is genuinely wrong, please
[open an issue](https://github.com/pmeenan/compdict/issues) with the `--json`
output. Every finding cites its RFC section, so the disagreement can be settled
against the text rather than argued.
