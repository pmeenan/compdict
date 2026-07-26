# `@compdict/core` API

`@compdict/core` provides the RFC 9842 logic used by the CLI: header parsing,
dictionary matching and selection, framing, encoding, and validation.

It supports Node.js 22 and later. Its only runtime dependency is the pinned
`urlpattern-polyfill`.

```bash
npm install @compdict/core
```

## Entry points

| Import | Contents |
| --- | --- |
| `@compdict/core` | Types, constants, parsers, matching, framing, validation, and high-level encoding. |
| `@compdict/core/codec/brotli` | `loadBrotliDecoder()` and `loadBrotliEncoder()`. |
| `@compdict/core/codec/zstd` | `loadZstdDecoder()` and `loadZstdEncoder()`. |

The codec implementations use bundled WebAssembly built from pinned Brotli and
Zstandard commits. Importing the main entry point does not load a wasm binary.
The high-level functions load the required codec on first use and reuse it for
the life of the process.

## Validate a stream

Use `validateStream()` when you have a complete `dcb` or `dcz` representation.
The fixed RFC 9842 header must be included.

```ts
import { validateStream } from '@compdict/core';
import { readFile } from 'node:fs/promises';

const [stream, dictionary, original] = await Promise.all([
  readFile('dist/app.v2.js.dcb'),
  readFile('dist/app.v1.js'),
  readFile('dist/app.v2.js'),
]);

const result = await validateStream({
  stream,
  dictionary,
  original,
  expectedEncoding: 'dcb',
});

for (const finding of result.findings) {
  if (finding.kind === 'conformance') {
    console.log(
      `${finding.severity} ${finding.code} ` +
      `(RFC 9842 §${finding.rfc.section}): ${finding.message}`,
    );
  }
}

if (result.decoded !== null) {
  console.log(`decoded ${result.decodedByteLength} bytes`);
}
```

The checks run in dependency order. A failed check skips only the checks that
cannot produce a reliable answer afterwards. Supply:

- `dictionary` to compare the embedded SHA-256 digest and decode the payload.
- `original` to compare the decoded bytes with the expected resource.
- `expectedEncoding` when a `Content-Encoding` field identifies the stream.
- `maxOutputBytes` to replace the default 512 MiB decoded-output safety limit.

The result includes the detected encoding, parsed fixed header, effective
window, per-frame windows, decoded bytes when available, findings, and check
results. `CheckResult.findings` contains indices into the result's `findings`
array.

## Encode an artifact

`encodeStream()` creates the fixed header, compresses with the dictionary as a
prefix, and verifies its output by default.

```ts
import { encodeStream } from '@compdict/core';
import { readFile, writeFile } from 'node:fs/promises';

const [input, dictionary] = await Promise.all([
  readFile('dist/app.v2.js'),
  readFile('dist/app.v1.js'),
]);

const encoded = await encodeStream(input, {
  encoding: 'dcz',
  dictionary,
  quality: 19,
});

if (encoded.verified !== true) {
  throw new Error('round-trip verification failed');
}

await writeFile('dist/app.v2.js.dcz', encoded.stream);
console.log(encoded.outputByteLength, encoded.encodeMs, encoded.windowInfo);
```

`quality` defaults to 11 for Brotli and 22 for Zstandard. `windowLog` defaults
to the largest permitted value for the encoding and dictionary. Set
`verify: false` only if another stage performs an equivalent byte comparison.
In that case `verified` is `null`.

`measureBaselines()` measures plain `br`, `zstd`, and `gzip` sizes:

```ts
import { measureBaselines } from '@compdict/core';

const measurements = await measureBaselines(input);
// [{ encoding: 'br', byteLength, encodeMs }, ...]
```

You can restrict the list with `encodings`. Only `br`, `zstd`, and `gzip` are
accepted. Brotli and Zstandard use the bundled codecs. gzip uses `node:zlib`
because no dictionary is involved.

## Parse and serialise negotiation fields

### `Use-As-Dictionary`

```ts
import {
  parseUseAsDictionary,
  serialiseUseAsDictionary,
  validateUseAsDictionary,
} from '@compdict/core';

const parsed = parseUseAsDictionary(
  'match="/app/*/main.js", match-dest=("script"), id="dict-123"',
);

const findings = validateUseAsDictionary(parsed, {
  dictionaryUrl: 'https://example.com/dictionaries/app.v1.js',
});

if (parsed.ok) {
  console.log(parsed.value);
  // {
  //   match: '/app/*/main.js',
  //   matchDest: ['script'],
  //   id: 'dict-123',
  //   type: 'raw',
  //   unknownMembers: []
  // }
  console.log(serialiseUseAsDictionary(parsed.value));
}
```

Structured Fields parsing is all-or-nothing. `ok: false` has findings but no
partial value, so a caller cannot accidentally use part of a malformed field.
On success, absent members receive their RFC defaults:

- `match-dest` becomes `[]`, which matches every destination.
- `id` becomes `''`.
- `type` becomes `'raw'`.

Parsing checks the field shape and member types. Pattern compilation and origin
matching need URLs and are handled by the matching functions or
`validateDictionaryResponse()`.

### `Available-Dictionary` and `Dictionary-ID`

```ts
import {
  parseAvailableDictionary,
  parseDictionaryId,
  serialiseAvailableDictionary,
  sha256,
} from '@compdict/core';

const fieldValue = serialiseAvailableDictionary(sha256(dictionary));
const digest = parseAvailableDictionary(fieldValue);
const id = parseDictionaryId('"dict-123"');

if (!digest.ok) console.error(digest.error.kind);
if (!id.ok) console.error(id.error.kind);
```

These functions return `Result<T, E>` rather than throwing for malformed input.
`Available-Dictionary` is a Structured Fields Byte Sequence containing a
32-byte digest. Its wire form is colon-delimited base64. A 64-character hex
value returns the specific `hex-encoded` error.

Serialisers throw when the caller supplies a digest of the wrong length, an id
longer than 1024 characters, or a value that cannot be represented by the
required Structured Fields type.

`parseCacheControl()` returns the freshness and stale directives used for
dictionary matching. `responseFreshnessIssue()` evaluates their current
usability. Pass `nowMs` when apparent age from `Date` matters, and set
`allowStaleIfError` only while handling an eligible request failure.
`stale-while-revalidate` is limited to its stated interval.

The parser distinguishes qualified and unqualified response directives.
`no-cache="Set-Cookie"` restricts reuse of the named field. It is not the
response-wide `no-cache` directive. Likewise, `private="Set-Cookie"` restricts
shared storage of that field rather than the whole response. See RFC 9111
Sections 5.2.2.4 and 5.2.2.7. `CacheDirectives.public` reports an unqualified
`public` directive. `CacheDirectives.private` reports an unqualified `private`
directive.

### Generic Structured Fields

`parseDictionary()` and `parseItem()` implement the RFC 9651 shapes needed by
RFC 9842. `getMember()` retrieves a member from a parsed dictionary. Use the
RFC-specific functions above when parsing RFC 9842 fields because they also
apply defaults and return actionable findings.

## Match and select dictionaries

```ts
import {
  isValidMatchPattern,
  matchPatternCoversOnlyDictionaryOrigin,
  requestMatchesDictionary,
  selectDictionary,
  validatePipelineMatchCoverage,
} from '@compdict/core';

const dictionary = {
  match: '/app/*/main.js',
  matchDest: ['script'],
  id: 'dict-123',
  type: 'raw',
  unknownMembers: [],
};

const matches = requestMatchesDictionary({
  dictionary,
  dictionaryUrl: 'https://example.com/app/v1/main.js',
  requestUrl: 'https://example.com/app/v2/main.js',
  requestDestination: 'script',
});

console.log(
  isValidMatchPattern(dictionary.match, 'https://example.com/app/v1/main.js'),
  matchPatternCoversOnlyDictionaryOrigin(
    dictionary.match,
    'https://example.com/app/v1/main.js',
  ),
  matches,
);
```

Pass `requestDestination: null` for a client that does not support Fetch
destinations. RFC 9842 then requires matching all destinations. Otherwise, an
empty `matchDest` matches all destinations and a non-empty list must contain the
request destination.

Both matching functions use the dictionary URL as the pattern base. RFC 9842
Section 2.2.2 step 6 names the request URL, but that is an editorial slip. See
[ADR 0012](decisions/0012-match-base-url-asymmetry.md).

`selectDictionary()` applies RFC 9842 Section 2.2.3 in order:

1. A dictionary whose `match-dest` specifically matches wins.
2. The longer `match` string wins.
3. The more recently fetched dictionary wins.

It returns the selected candidate, rejected matching candidates with the rule
that decided each result, findings for invalid candidates, and a
`SELECTION_PRECEDENCE` check result.

`validatePipelineMatchCoverage()` returns a
`PIPELINE_MATCH_COVERS_BUILD` result and lists build outputs that the dictionary
would not cover.

`matchPatternCoversOnlyDictionaryOrigin()` proves origin confinement from the
normalised protocol, hostname and port components.
`findCrossOriginEscape()` finds diagnostic witnesses in a supplied candidate
corpus, but is not a proof. `compilePattern()` exposes the pinned URLPattern
boundary when you need lower-level pattern results. Do not use the host's native
`URLPattern`; its behaviour would make results depend on the Node version.

## Inspect framing without loading a codec

```ts
import {
  parseFramedHeader,
  readBrotliWindow,
  readZstdWindows,
  sniffEncoding,
} from '@compdict/core';

const encoding = sniffEncoding(stream);
const header = parseFramedHeader(stream, encoding ?? undefined);

if (header.ok) {
  const payload = stream.subarray(header.value.payloadOffset);
  const windows =
    header.value.encoding === 'dcb'
      ? [readBrotliWindow(payload)]
      : readZstdWindows(payload).frames;

  console.log(header.value.dictionaryHashBase64, windows);
} else {
  console.error(header.error.kind);
}
```

`parseFramedHeader()` distinguishes `truncated-header`, `unknown-magic`,
`malformed-header`, and `empty-payload`. `buildFramedHeader()` performs the
inverse operation for a 32-byte digest.

`readZstdWindows()` reads every frame, not only the first. Its result reports the
largest window and whether the scan ended in an incomplete frame header.

## Validate captured HTTP exchanges

The HTTP validators are pure functions over captured messages. They perform no
network I/O and do not decompress HTTP content codings for you.

```ts
import {
  validateCompressedResponse,
  validateCrossRequest,
  validateDictionaryResponse,
} from '@compdict/core';

const dictionaryResult = await validateDictionaryResponse({
  exchange: dictionaryExchange,
  decodedBytes: decodedDictionary,
  linkedFromUrl: 'https://example.com/app.v2.js',
  nowMs: Date.now(),
});

const responseResult = await validateCompressedResponse({
  exchange: compressedExchange,
  dictionary: dictionaryResult.metadata,
  context: {
    pageUrl: 'https://example.com/',
    credentialsMode: 'same-origin',
    dictionaryExchange,
  },
});

const matrixResult = await validateCrossRequest({
  positive: compressedExchange,
  negative: responseWithoutDictionaryCodings,
  plainCompressed: cleanOrdinaryCompressionResponse,
  crossOriginProbeSeverity: 'warning',
  forgedHash: responseForUnrecognisedDigest,
  repeats,
  protocolRuns,
  dictionary: dictionaryResult.metadata,
});
```

- `validateDictionaryResponse()` checks the dictionary response and computes
  metadata from the decoded dictionary bytes. When checking a linked
  dictionary, pass the response observation time as `nowMs` so `Date` can
  contribute to its current age.
- `validateCompressedResponse()` checks one dictionary-compressed response.
  Pair it with `validateStream()` for its body.
- `validateCrossRequest()` checks properties that need related requests,
  including an unoffered coding, hash-versus-id trust, repeated responses, and
  protocol parity. `plainCompressed` supplies the clean ordinary-compression
  baseline for `SELF_DICTIONARY_DELTA`; it is separate from the negative
  conformance probe. `crossOriginProbeSeverity` can make a synthetic
  `SEC_FETCH_CROSS_ORIGIN` observation informational; it defaults to `warning`.
  Missing optional exchanges produce explicit skipped checks.

When checking cross-origin readability, include `dictionaryExchange` if the
dictionary came from HTTP and was cross-origin to the page. Omitting the
evidence cannot produce a pass.

`passesCrossOriginCheck()` implements the RFC 9842 Section 9.3.3 server
algorithm for one exchange. `isPotentiallyTrustworthy()` recognises HTTPS and
loopback development origins.

## Use the codecs directly

The codec subpaths accept and return bare Brotli or Zstandard streams. They do
not add or remove the RFC 9842 fixed header.

```ts
import { loadBrotliDecoder } from '@compdict/core/codec/brotli';

const decoder = await loadBrotliDecoder();
try {
  const decoded = await decoder.decode(bareBrotliPayload, {
    dictionary,
    maxOutputBytes: 64 * 1024 * 1024,
  });
  console.log(decoded.output, decoded.bytesConsumed, decoded.windowInfo);
} finally {
  decoder.dispose();
}
```

For large or unknown inputs, use `createDecodeStream()` or
`createEncodeStream()`. Feed chunks with `push()`, call `finish()` once, and
call `dispose()` in a `finally` block. The streaming interfaces keep codec
memory bounded by the dictionary and compression window.

`allowOversizedWindow` exists for a second diagnostic decode. Leave it false
for normal validation.

## Findings, checks, and reports

| Type | Meaning |
| --- | --- |
| `ConformanceFinding` | Carries a check id and mandatory RFC 9842 citation. |
| `OperationalFinding` | Describes a network, TLS, input, codec, or internal problem. It makes a run inconclusive rather than non-conformant. |
| `CheckResult` | Records `pass`, `fail`, `warn`, `skip`, or `not-applicable`, with indices into the containing findings array. |
| `Verdict` | `conformant`, `conformant-with-warnings`, `non-conformant`, or `inconclusive`. |
| `Report` | The versioned command report used by JSON output. |
| `HeaderField[]` | An ordered, case-preserved list. Do not convert captured headers to a map if duplicate fields matter. |
| `Result<T, E>` | A non-throwing parse result with `ok: true` or `ok: false`. |

`CHECKS`, `CHECK_IDS`, and `getCheck()` expose the check registry. The generated
[conformance matrix](conformance-matrix.md) lists each check and its RFC
citation. The report format is documented in
[JSON output](json-output.md).

## Constants and utilities

The main entry point exports the RFC magic numbers, header lengths, digest
offsets, window limits, field names, known dictionary types, Fetch
destinations, and RFC citations.

Use:

- `magicBytes()` to materialise a magic number as a `Uint8Array`.
- `dczRequiredWindowBytes()`, `dczMaxWindowLog()`, and
  `dczMaxWindowBytes()` to calculate the Zstandard limit for a dictionary.
- `sha256()` and `digestsEqual()` for dictionary digests.
- `bytesToBase64()`, `base64ToBytes()`, and `bytesToHex()` for representation
  conversion.
- `codecVersions()` and `urlPatternImplementationVersion()` to record the
  implementations that can affect a result.

Magic constants are frozen `readonly number[]`, not typed arrays. Use
`magicBytes(DCB_MAGIC)` or `magicBytes(DCZ_MAGIC)` when an API needs mutable
binary storage.
