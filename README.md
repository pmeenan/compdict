# compdict

Conformance checker, encoder and inspector for **Compression Dictionary
Transport** ([RFC 9842](https://www.rfc-editor.org/rfc/rfc9842.html)): the
`dcb` and `dcz` content encodings.

For **server and CDN engineers**: verify that an origin negotiates, selects and
emits dictionary-compressed responses correctly.
For **application developers**: produce valid `dcb`/`dcz` artifacts in a build
pipeline and confirm your CDN actually serves them.

```bash
npx compdict validate https://example.com/static/app.v1.js
```

Every conformance finding cites the RFC section it comes from, so you can check
the tool's reasoning rather than take its word.

---

## Why this exists

Dictionary compression fails quietly. A missing `Vary: available-dictionary`
poisons a cache in a way no single request reveals. A build step that minifies
after the dictionary was hashed breaks every delta while each individual response
still looks fine. A CDN edge that negotiates differently over HTTP/1.1 than
HTTP/2 fails for a fraction of users. In all three cases the resource still
loads. It is just never smaller.

compdict tests the properties you cannot see one response at a time.

## Install

```bash
npm install --save-dev compdict
```

Or run it without installing: `npx compdict --help`.

**Requires Node.js 22 or newer.** Node 20 reached end of life in April 2026; 22 is
the oldest line still in maintenance. Nothing here needs a newer runtime: the
Brotli and Zstandard codecs are bundled WebAssembly and the URL pattern matcher is
a pinned polyfill, so the tool's verdict does not depend on what your Node happens
to ship.

There are no native addons, no `postinstall` scripts and no downloaded binaries.
It installs in a locked-down CI image or an air-gapped container with no build
toolchain.

## Command line

Run it with `npx`, no install needed.

### Validate a live server

Point it at any resource and compdict works out which dictionary applies:

```bash
npx compdict validate https://example.com/static/app.v1.js
npx compdict validate https://example.com/index.html
```

With no `--dictionary` it resolves one from the resource itself, using only the
two mechanisms RFC 9842 defines:

1. **The resource is its own dictionary**, because it carries
   `Use-As-Dictionary` and its `match` pattern covers its own URL. Usual for
   versioned bundles: `match="/app*.js"` on `/app.v1.js` matches `/app.v1.js`.
   Re-requesting it against itself is the smallest delta that can exist, so a
   response near full size proves the dictionary was not applied.
2. **The resource links to one**, via
   `Link: rel="compression-dictionary"` (§3). Usual for HTML documents, which are
   not dictionaries themselves but point at a shared one. compdict fetches the
   target, checks it is a usable dictionary, and reports whether its `match`
   actually covers the page that linked to it. A pattern that does not is the
   common way to pay for a dictionary download and never use it.

If neither applies, compdict says so and asks for `--dictionary`. It does not
guess.

When you omit `--dest`, compdict uses the first recognised matching destination
declared by a supplied dictionary. Without one, `.js` pathnames use `script`,
`.css` pathnames use `style`, and other pathnames use `document`. Query
parameters and fragments do not affect the extension check.

By default, validation tries h2 and falls back to HTTP/1.1 only when h2 is not
available. Use `--protocol both` when you specifically want a parity test.

To test a specific pairing, name the dictionary:

```bash
npx compdict validate https://example.com/static/app.v2.js \
  --dictionary https://example.com/static/app.v1.js
```

A passing run:

```
compdict 0.1.1   RFC 9842 conformance

  target      https://example.com/static/app.v2.js
  dictionary  https://example.com/static/app.v1.js
  protocols   h2

savings  uncompressed 142.8 kB
         zstd 31.4 kB, 78.0% smaller
         dcb 3.1 kB, 97.8% smaller, 90.1% smaller than zstd
         dcz 3.0 kB, 97.9% smaller, 90.4% smaller than zstd

CONFORMANT: 35 checks passed, 0 errors, 0 warnings, 6 checks skipped

  brotli 1.2.0 (028fb5a2)   zstd 1.5.7 (f8745da6)   urlpattern-polyfill 10.1.0
```

The same run against an origin that does not vary on `available-dictionary`:

```
compdict 0.1.1   RFC 9842 conformance

  target      https://example.com/static/app.v2.js
  dictionary  https://example.com/static/app.v1.js
  protocols   h2

ERROR  VARY_AVAILABLE_DICTIONARY                        RFC 9842 §6.2
  Vary does not include available-dictionary
    tests  h2
    observed  Observed vary: accept-encoding
    fix  Add available-dictionary to Vary

savings  uncompressed 142.8 kB
         zstd 31.4 kB, 78.0% smaller
         dcb 3.1 kB, 97.8% smaller, 90.1% smaller than zstd
         dcz 3.0 kB, 97.9% smaller, 90.4% smaller than zstd

NON-CONFORMANT: 34 checks passed, 1 error, 0 warnings, 6 checks skipped

  brotli 1.2.0 (028fb5a2)   zstd 1.5.7 (f8745da6)   urlpattern-polyfill 10.1.0
```

Exit codes are meaningful, so this drops into CI directly:

| Code | Meaning |
| --- | --- |
| `0` | Conformant |
| `1` | Conformant with warnings (`--allow-warnings` makes this `0`) |
| `2` | Non-conformant |
| `3` | Could not test: network failure, TLS error, no dictionary found |
| `64` | Usage error |

`3` is deliberately distinct from `2`: "your server is wrong" and "I could not
reach your server" must not be the same signal.

### Encode and verify in a build pipeline

Produce a delta-compressed artifact against the previous release:

```bash
npx compdict encode dist/app.v2.js \
  --dictionary dist/app.v1.js \
  --encoding dcb \
  --out dist/app.v2.js.dcb \
  --compare
```

`--hash` appends the dictionary SHA-256 as unpadded URL-safe base64 to the
output filename. Use `--hash-hex` for lowercase hexadecimal instead. This makes
an on-disk artifact directly addressable from the `Available-Dictionary` value.

```bash
npx compdict encode dist/app.v2.js \
  --dictionary dist/app.v1.js \
  --encoding dcb \
  --out dist/app.v2.js.dcb \
  --hash

# Writes:
# dist/app.v2.js.dcb.pZGm1Av0IEBKARczz7exkNYsZb8LzaMrV7J32a2fFG4
```

An incoming `Available-Dictionary` is a Structured Fields Byte Sequence. Strip
its surrounding colons, substitute the URL-safe alphabet, and remove base64
padding to get the suffix used by `--hash`:

```js
const availableDictionary =
  ':pZGm1Av0IEBKARczz7exkNYsZb8LzaMrV7J32a2fFG4=:';

const base64url = availableDictionary
  .slice(1, -1)
  .replace(/\+/g, '-')
  .replace(/\//g, '_')
  .replace(/=+$/, '');

console.log(base64url);
// pZGm1Av0IEBKARczz7exkNYsZb8LzaMrV7J32a2fFG4
```

```
encoded  dist/app.v2.js.dcb

  input       dist/app.v2.js          142.8 kB
  dictionary  dist/app.v1.js          138.2 kB  sha256 pZGm1Av0…2a2fFG4=
  output      dcb (quality 11, lgwin 24)  3.1 kB  encoded in 4.2 s
  round-trip  verified: decoded output matches the input

INFO  ENCODE_COST                                       RFC 9842 §1
  dcb encode completed in 4200.00 ms
    Encoded 142800 input bytes

savings  uncompressed 142.8 kB
         dcb 3.1 kB, 97.8% smaller, 91.9% smaller than br
         br 38.2 kB, 73.2% smaller
         zstd 39.5 kB, 72.3% smaller
         gzip 44.1 kB, 69.1% smaller

CONFORMANT: 10 checks passed, 0 errors, 0 warnings, 0 checks skipped

  brotli 1.2.0 (028fb5a2)   zstd 1.5.7 (f8745da6)   urlpattern-polyfill 10.1.0
```

Encode time is reported because it matters: quality 11 against a large dictionary
on a multi-megabyte bundle is slow enough that you want to know before wiring it
into every build.

Then confirm the CDN serves what you built:

```bash
npx compdict validate https://cdn.example.com/app.v2.js \
  --dictionary https://cdn.example.com/app.v1.js \
  --dictionary-file dist/app.v1.js \
  --expect dist/app.v2.js
```

`--dictionary-file` supplies the local bytes to advertise. Combined with
`--dictionary`, as above, compdict also fetches that URL and compares its decoded
bytes against the local file. That catches a pipeline mutating the dictionary
after its hash was taken. Without `--dictionary`, no origin dictionary is
fetched. `--expect` decodes the response and byte-compares it against the asset
you built.

### Other commands

```bash
compdict inspect app.v2.js.dcb --dictionary app.v1.js   # decode and explain a local stream
compdict match "/app/*/main.js" \
  --dictionary-url https://example.com/app/v1/main.js \
  --url https://example.com/app/v2/main.js              # test a match pattern
compdict serve --misconfigure=missing-vary              # a deliberately broken test origin
```

`compdict serve` exists so you can confirm the tool detects a fault you
introduced on purpose before trusting it on one you did not.

Full reference: [docs/cli.md](docs/cli.md).

### Machine-readable output

`--json` emits a versioned, stable schema
([`schema/report-1.1.0.json`](schema/report-1.1.0.json)):

```bash
npx compdict validate https://example.com/app.js \
  --dictionary https://example.com/app.v1.js --json > report.json
```

```bash
# List only the errors.
npx compdict validate https://example.com/app.js \
  --dictionary https://example.com/app.v1.js --json \
  | jq -r '.findings[] | select(.severity=="error") | "\(.code) RFC §\(.rfc.section) \(.message)"'
```

Every report records the exact Brotli commit, Zstandard commit and
`urlpattern-polyfill` version used. A conformance verdict that cannot be
attributed to specific implementations is not reproducible.

## API

The same checks the CLI runs are available as an API, so you can wire them into a
build script instead of shelling out. `@compdict/core` has one runtime
dependency, `urlpattern-polyfill`.

```bash
npm install @compdict/core
```

### Validate a dcb or dcz stream

```js
import { validateStream } from '@compdict/core';

const result = await validateStream({
  stream,      // Uint8Array: the dcb or dcz bytes, header included
  dictionary,  // Uint8Array: the raw dictionary
  original,    // Uint8Array, optional: enables the round-trip check
});

console.log(result.encoding);          // 'dcb'
console.log(result.windowInfo);        // { windowLog: 24, windowBytes: 16777200 }

for (const f of result.findings) {
  if (f.kind === 'conformance') {
    console.log(`${f.severity} ${f.code} (RFC 9842 §${f.rfc.section}) ${f.message}`);
  }
}
```

### Encode an artifact in a build script

```js
import { encodeStream } from '@compdict/core';
import { readFile, writeFile } from 'node:fs/promises';

const dictionary = await readFile('dist/app.v1.js');
const asset = await readFile('dist/app.v2.js');

const result = await encodeStream(asset, {
  encoding: 'dcb',
  dictionary,
  verify: true,   // decode the result and compare. On by default.
});

await writeFile('dist/app.v2.js.dcb', result.stream);
console.log(`${result.outputByteLength} bytes in ${result.encodeMs} ms`);
```

For a resource of unknown or large size, use the streaming interface instead. It
holds only the compression window and the dictionary, so resource size is not
bounded by memory.

```js
import { loadBrotliEncoder } from '@compdict/core/codec/brotli';

const encoder = await loadBrotliEncoder();
const stream = encoder.createEncodeStream({ dictionary });

for await (const chunk of source) out.write(stream.push(chunk));
out.write(stream.finish());
stream.dispose();
```

### Parse a Use-As-Dictionary header

```js
import { parseUseAsDictionary } from '@compdict/core';

const parsed = parseUseAsDictionary('match="/app/*/main.js", id="dict-12345"');

if (parsed.ok) {
  parsed.value.match;      // '/app/*/main.js'
  parsed.value.matchDest;  // [], an empty list matches all destinations
  parsed.value.type;       // 'raw'
} else {
  // A Structured Fields parse failure means the whole header is ignored,
  // so there is no partial value to use. The findings say why.
  for (const f of parsed.findings) console.log(f.message);
}
```

### Check whether a request matches a dictionary

```js
import { requestMatchesDictionary } from '@compdict/core';

requestMatchesDictionary({
  dictionary: parsed.value,
  dictionaryUrl: 'https://example.com/app/v1/main.js',
  requestUrl: 'https://example.com/app/v2/main.js',
  requestDestination: 'script',   // null matches all destinations
});
// true
```

API reference: [docs/api-core.md](docs/api-core.md).

## What compdict does not do

Out of scope, stated plainly:

- **HTTP/3.** Not implemented in v1. Dictionary negotiation is not
  transport-specific, and HTTP/1.1 and HTTP/2 are where CDN edges actually
  differ. An explicit best-effort curl path may be added later.
- **Dictionary training or generation.** compdict will not pick a good dictionary
  for you, or tell you which resources to pair.
- **Serving dictionaries in production.** `compdict serve` is a test origin. Do
  not put it on the internet.
- **Testing browsers or other clients.** compdict tests servers and build
  artifacts. Client-side conformance is covered by the web platform tests.
- **A browser extension.**
- **A general compression benchmark suite.** The savings comparison exists to
  answer "was the dictionary actually used", not to rank compressors.
- **Deno and Bun as supported targets.** They will probably work. That is not a
  commitment, and bug reports against them are best-effort.

## Documentation

- [Conformance matrix](docs/conformance-matrix.md): every check, mapped to its RFC section
- [RFC coverage audit](docs/coverage.md): section-by-section coverage and deliberate exclusions
- [CLI reference](docs/cli.md)
- [`@compdict/core` API](docs/api-core.md)
- [JSON output](docs/json-output.md)
- [Troubleshooting](docs/troubleshooting.md): organised by failure mode
- [Architecture](docs/architecture.md)
- [Design decisions](docs/decisions/): why the codecs are bundled, why not `fetch`, and so on
- [Release process](docs/releasing.md)
- [Contributing](CONTRIBUTING.md): including the dependency licence policy
- [Security policy](SECURITY.md)

## Packages

| Package | Purpose |
| --- | --- |
| [`compdict`](packages/compdict) | The CLI, unscoped, so `npx compdict` works |
| [`@compdict/cli`](packages/cli) | The CLI, and its programmatic API |
| [`@compdict/core`](packages/core) | Framing, headers, matching, codecs |

## Licence

Apache-2.0. See [LICENSE](LICENSE), [NOTICE](NOTICE) and
[THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md).

The bundled Zstandard is used under the **BSD-3-Clause** option of its dual
licence; no GPL-licensed code is distributed. Every dependency, runtime and
development, is held to an [explicit allowlist](license-allowlist.json) enforced
in CI.

## See also

- [RFC 9842](https://www.rfc-editor.org/rfc/rfc9842.html): the specification
- [use-as-dictionary.com](https://use-as-dictionary.com): hosted tester
