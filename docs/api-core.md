# `@compdict/core` API

RFC 9842 primitives: framing, header parsing, URL matching, codecs and
validation.

Node-only. One runtime dependency, `urlpattern-polyfill`.

```bash
npm install @compdict/core
```

> Signatures on this page are frozen contracts and are accurate. Bodies are
> implemented across Phases 1 and 2; anything not yet implemented throws
> `not implemented: <name>`. Task 3A expands this page with worked examples.

## Entry points

| Import | Contents |
| --- | --- |
| `@compdict/core` | Everything except codec implementations. |
| `@compdict/core/codec/brotli` | `loadBrotliDecoder`, `loadBrotliEncoder`. |
| `@compdict/core/codec/zstd` | `loadZstdDecoder`, `loadZstdEncoder`. |

Codecs are behind subpath exports so that importing the main module never pulls a
wasm binary into your bundle. `brotli-encode.wasm` alone is 712 kB, and the
common case of validating a stream never needs it.

## Validating a stream

```ts
import { validateStream } from '@compdict/core';

const result = await validateStream({
  stream,                 // Uint8Array: the dcb or dcz bytes, header included
  dictionary,             // Uint8Array: raw dictionary bytes
  original,               // Uint8Array (optional): enables the round-trip check
  expectedEncoding: 'dcb' // optional, when you know it from Content-Encoding
});

for (const f of result.findings) {
  if (f.kind === 'conformance') {
    console.log(`${f.severity} ${f.code} (RFC 9842 §${f.rfc.section}): ${f.message}`);
  }
}
```

Checks run in order and continue past failures wherever continuing is still
meaningful, so one error does not mask the rest. Pass `original` whenever you
have it: round-tripping is the only thing that catches an encoder emitting a
valid stream of the wrong content.

## Parsing headers

```ts
import { parseUseAsDictionary, parseAvailableDictionary } from '@compdict/core';

const parsed = parseUseAsDictionary('match="/app/*/main.js", id="dict-12345"');
if (parsed.ok) {
  parsed.value.match;      // '/app/*/main.js'
  parsed.value.matchDest;  // [] : empty list matches all destinations
  parsed.value.id;         // 'dict-12345'
  parsed.value.type;       // 'raw'
}
```

`parseUseAsDictionary` is **all-or-nothing**. RFC 9842 §2.1 makes a Structured
Fields parse failure total. The entire header is ignored, not partially honoured,
so `ok: false` carries findings but no value. You cannot accidentally use half a
header.

Defaults are applied on success, so callers never have to remember which member
defaults to what.

```ts
const hash = parseAvailableDictionary(':pZGm1Av0IEBKARczz7exkNYsZb8LzaMrV7J32a2fFG4=:');
// Result<Uint8Array, AvailableDictionaryError>
```

The value is a Byte Sequence. Colon-delimited base64. Hex input gets its own
error kind, because accepting hex is the most common server-side misreading of
§2.2 and is worth naming explicitly.

## Matching

```ts
import { isValidMatchPattern, requestMatchesDictionary } from '@compdict/core';

isValidMatchPattern('/app/*/main.js', 'https://example.com/app/v1/main.js');

requestMatchesDictionary({
  dictionary,                                        // UseAsDictionary
  dictionaryUrl: 'https://example.com/app/v1/main.js',
  requestUrl: 'https://example.com/app/v2/main.js',
  requestDestination: 'script',                      // null = match all
});
```

These implement RFC 9842 §2.1.1 and §2.2.2 step for step. Note that the two
algorithms compile the pattern against **different base URLs**. That is in the
RFC, not a bug here, and it shows up for patterns without a leading slash.
See ADR [0012](decisions/0012-match-base-url-asymmetry.md).

Never construct a `URLPattern` yourself. Use `compilePattern`, which is the only
place the pinned polyfill is imported; the native global is host-dependent and
banned (ADR [0003](decisions/0003-pinned-urlpattern-polyfill.md)).

## Framing without a codec

```ts
import { parseFramedHeader, readBrotliWindow, sniffEncoding } from '@compdict/core';

const header = parseFramedHeader(bytes);
if (header.ok) {
  header.value.encoding;              // 'dcb' | 'dcz'
  header.value.dictionaryHashBase64;
  header.value.payloadOffset;         // 36 for dcb, 40 for dcz
}
```

None of this instantiates wasm. That is deliberate: it makes `inspect` on a
truncated file cheap, and it lets the window check run *before* decoding, so an
over-large window is reported as its actual size rather than as "corrupt input".

## Encoding

```ts
import { encodeStream } from '@compdict/core';

const result = await encodeStream(assetBytes, {
  encoding: 'dcb',
  dictionary: dictionaryBytes,
  quality: 11,
  verify: true,   // default
});

result.stream;          // complete stream: fixed header + payload
result.encodeMs;
result.verified;        // true when the round-trip check passed
```

`verify` defaults to **true**. A tool whose own output is not round-trip checked
has no standing to complain about anyone else's.

## Types worth knowing

| Type | Why it matters |
| --- | --- |
| `Finding` | `ConformanceFinding \| OperationalFinding`. The former **cannot exist without an RFC citation**, which the type system enforces. |
| `Verdict` | `inconclusive` is distinct from `non-conformant`. "Could not test" is not "failed". |
| `HeaderField[]` | Ordered, case preserved. Never a map: duplicate-field detection is itself a conformance check. |
| `Result<T, E>` | Parsing does not throw. Malformed input is the normal case for a conformance checker, and throwing loses the findings collected so far. |
| `CHECKS` | The check registry. The [conformance matrix](conformance-matrix.md) is generated from it. |

## Constants

`DCB_MAGIC`, `DCZ_MAGIC`, `DCB_HEADER_LENGTH`, `DCZ_HEADER_LENGTH`,
`DCB_MAX_WINDOW_LOG`, `dczMaxWindowBytes()` and the rest are exported and are
transcribed directly from the RFC, each with the section it came from. Magic
numbers are frozen `readonly number[]`; use `magicBytes()` to materialise them
(`Object.freeze` throws on a populated typed array, which is why they are not
`Uint8Array`s).
