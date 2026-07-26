# @compdict/cli

The compdict command-line tool and its programmatic API, a conformance checker,
encoder and inspector for RFC 9842 Compression Dictionary Transport (`dcb` and
`dcz`).

Most people want the unscoped package, which is a re-export of this one and gives
you `npx compdict`:

```bash
npx compdict validate https://example.com/static/app.v2.js
```

Install this package directly if you want to drive the commands from code:

```ts
import { runValidate, renderJson } from '@compdict/cli';

const { report, exitCode } = await runValidate({
  url: 'https://example.com/app.v2.js',
  encodings: ['dcb', 'dcz'],
  protocols: ['http/1.1', 'h2'],
  repeat: 1,
  json: true, allowWarnings: false, quiet: false, color: 'never', verbose: false,
});
```

Uses `node:http`, `node:https` and `node:http2` directly rather than `fetch`,
because the tool needs byte-exact request control and raw, undecompressed
response bodies. The protocol is pinned per request: ALPN for `https:`, direct
selection for `http:`, with h2c by prior knowledge.

- [CLI reference](https://github.com/pmeenan/compdict/blob/main/docs/cli.md)
- [Full README](https://github.com/pmeenan/compdict#readme)

Apache-2.0. Requires Node.js 22+.
