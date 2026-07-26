# @compdict/core

RFC 9842 Compression Dictionary Transport primitives: `dcb`/`dcz` framing,
`Use-As-Dictionary` parsing, URL pattern matching, bundled Brotli and Zstandard
codecs, and stream validation.

Node-only, and one runtime dependency (`urlpattern-polyfill`, MIT). The Brotli
and Zstandard codecs are bundled WebAssembly at pinned upstream commits, so a
verdict does not depend on what your Node happens to ship.

```bash
npm install @compdict/core
```

```ts
import { validateStream } from '@compdict/core';

const result = await validateStream({ stream, dictionary, original });
for (const f of result.findings) {
  console.log(f.severity, f.message);       // every conformance finding cites an RFC section
}
```

Codecs live behind subpath exports (`@compdict/core/codec/brotli`,
`@compdict/core/codec/zstd`) so importing this module never pulls a wasm binary
into your bundle.

If you want a command-line tool rather than a library, use
[`compdict`](https://www.npmjs.com/package/compdict).

- [API reference](https://github.com/pmeenan/compdict/blob/main/docs/api-core.md)
- [Conformance matrix](https://github.com/pmeenan/compdict/blob/main/docs/conformance-matrix.md)
- [RFC 9842](https://www.rfc-editor.org/rfc/rfc9842.html)

Apache-2.0. Requires Node.js 22+.
