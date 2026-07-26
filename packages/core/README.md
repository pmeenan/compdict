# `@compdict/core`

Node.js primitives for RFC 9842 Compression Dictionary Transport:

- `Use-As-Dictionary`, `Available-Dictionary`, and `Dictionary-ID`
- URL pattern matching and dictionary selection
- `dcb` and `dcz` framing and window inspection
- bundled Brotli and Zstandard codecs
- stream and captured-HTTP validation
- build-time encoding and baseline measurement

Requires Node.js 22 or later.

```bash
npm install @compdict/core
```

## Validate a stream

```ts
import { validateStream } from '@compdict/core';
import { readFile } from 'node:fs/promises';

const [stream, dictionary, original] = await Promise.all([
  readFile('app.v2.js.dcb'),
  readFile('app.v1.js'),
  readFile('app.v2.js'),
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
      `${finding.code} RFC 9842 §${finding.rfc.section}: ${finding.message}`,
    );
  }
}
```

A conformance finding always carries an RFC 9842 citation. Network, input, and
codec failures are separate operational findings, so an incomplete test is not
reported as a server violation.

## Encode an artifact

```ts
import { encodeStream } from '@compdict/core';
import { readFile, writeFile } from 'node:fs/promises';

const input = await readFile('app.v2.js');
const dictionary = await readFile('app.v1.js');
const encoded = await encodeStream(input, {
  encoding: 'dcz',
  dictionary,
});

if (encoded.verified !== true) throw new Error('round-trip failed');
await writeFile('app.v2.js.dcz', encoded.stream);
```

Round-trip verification is on by default.

The main entry point does not load a wasm binary until an operation needs one.
Direct codec access is available through:

- `@compdict/core/codec/brotli`
- `@compdict/core/codec/zstd`

The WebAssembly artifacts are built from pinned upstream commits. Codec choice
and URLPattern behaviour therefore do not depend on the host's Node build.
`urlpattern-polyfill` is the package's only runtime dependency.

For the command-line tool, install
[`compdict`](https://www.npmjs.com/package/compdict).

- [API reference](https://github.com/pmeenan/compdict/blob/main/docs/api-core.md)
- [Conformance matrix](https://github.com/pmeenan/compdict/blob/main/docs/conformance-matrix.md)
- [JSON report format](https://github.com/pmeenan/compdict/blob/main/docs/json-output.md)
- [RFC 9842](https://www.rfc-editor.org/rfc/rfc9842.html)

Apache-2.0.
