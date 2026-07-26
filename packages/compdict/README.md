# compdict

Check, encode, and inspect
[RFC 9842 Compression Dictionary Transport](https://www.rfc-editor.org/rfc/rfc9842.html),
including the `dcb` and `dcz` content encodings.

Requires Node.js 22 or later.

```bash
npx compdict validate https://example.com/static/app.v2.js
```

Use compdict to:

- test an origin or CDN's dictionary negotiation and response framing
- create verified `dcb` and `dcz` files in a build
- inspect and decode an existing dictionary-compressed stream
- test `Use-As-Dictionary` URL patterns

Every conformance finding cites its RFC 9842 section. Network and input failures
produce an inconclusive result instead of a false non-conformance verdict.

This package contains no implementation logic. It re-exports
[`@compdict/cli`](https://www.npmjs.com/package/@compdict/cli) so
`npx compdict` works. The same programmatic exports are available from either
package.

- [Full documentation](https://github.com/pmeenan/compdict#readme)
- [CLI reference](https://github.com/pmeenan/compdict/blob/main/docs/cli.md)
- [JSON report format](https://github.com/pmeenan/compdict/blob/main/docs/json-output.md)
- [Troubleshooting](https://github.com/pmeenan/compdict/blob/main/docs/troubleshooting.md)

Apache-2.0.
