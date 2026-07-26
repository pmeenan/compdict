# compdict

Conformance checker, encoder and inspector for **Compression Dictionary
Transport** ([RFC 9842](https://www.rfc-editor.org/rfc/rfc9842.html)): the `dcb`
and `dcz` content encodings.

```bash
npx compdict validate https://example.com/static/app.v2.js
```

For server and CDN engineers: verify that an origin negotiates, selects and emits
dictionary-compressed responses correctly. For application developers: produce
valid `dcb`/`dcz` artifacts in a build pipeline and confirm your CDN serves them.

Every failure cites the RFC section it comes from.

This package is a thin re-export of
[`@compdict/cli`](https://www.npmjs.com/package/@compdict/cli), published
unscoped so `npx compdict` works.

**[Full documentation →](https://github.com/pmeenan/compdict#readme)**

Apache-2.0. Requires Node.js 22+.
