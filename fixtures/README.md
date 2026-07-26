# Fixture corpus

Test vectors for RFC 9842 Compression Dictionary Transport: valid `dcb`/`dcz`
streams and deliberately malformed ones.

**These are meant to be useful outside compdict.** If you are implementing
dictionary compression in a server, a CDN or a client, you can consume
[`manifest.json`](manifest.json) directly and use it to test your own rejection
paths. Every entry declares its expected outcome without referring to compdict's
internals, and the manifest format is described by
[`manifest.schema.json`](manifest.schema.json).

Most conformance corpora only cover the happy path. The rejection cases are the
ones that matter: an implementation that accepts a hash mismatch will decompress
garbage in production and nothing else will tell you.

## Layout

```
fixtures/
  manifest.json          the index, start here
  manifest.schema.json   its schema (frozen contract)
  dictionaries/          dictionary blobs
  originals/             uncompressed assets, for round-trip comparison
  streams/               the dcb/dcz fixtures themselves
  patterns/corpus.json   URL Pattern cases for `match` (see below)
```

## Categories

| Category | What it covers |
| --- | --- |
| `valid` | Well-formed streams that must decode and round-trip exactly. |
| `framing` | Wrong magic, `dcb` framing on a `dcz` payload, malformed headers. |
| `hash` | Embedded digest not matching the dictionary. |
| `window` | Compression window above what RFC 9842 requires clients to support. |
| `truncation` | Truncated header, truncated payload. |
| `trailing` | Bytes after the end of the compressed stream. |
| `http` | Header-level cases: stacked `Content-Encoding`, missing `Vary`, hex `Available-Dictionary`. |

A fixture can be non-conformant and still decode, an oversized window and
trailing garbage both do. `expect.decodes` and `expect.valid` are separate fields
for exactly that reason.

## Pattern corpus

[`patterns/corpus.json`](patterns/corpus.json) is separate from the stream
fixtures. It covers the shapes `match` takes in practice, content-hashed
filenames, path prefixes, versioned directories. Plus the boundary cases that
implementations get wrong: named groups with and without a custom regexp,
trailing-slash sensitivity, and patterns that attempt to escape the dictionary's
origin.

It also feeds the opt-in URLPattern differential harness, which diffs the pinned
`urlpattern-polyfill` against Chrome's implementation. See
[docs/urlpattern-divergences.md](../docs/urlpattern-divergences.md).

One case, `relative-pattern-no-leading-slash`, is marked `unresolved`: RFC 9842
builds the pattern with the dictionary URL as base in Section 2.1.1 and with the
request URL as base in Section 2.2.2, which give different answers for a pattern
without a leading slash. See
[docs/decisions/0012-match-base-url-asymmetry.md](../docs/decisions/0012-match-base-url-asymmetry.md).

## Regenerating

```bash
npm run fixtures:generate
```

Fixtures are generated rather than committed by hand so that the bytes are
reproducible from the pinned codecs, and are then committed so that tests need no
build step. The generator records the codec commits it used in
`manifest.json`'s `generator` block. A fixture is only meaningful alongside the
implementation that produced it.

Owned by Task 1E in [docs/BUILD-PLAN.md](../docs/BUILD-PLAN.md).
