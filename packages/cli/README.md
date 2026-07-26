# `@compdict/cli`

The compdict command-line tool and programmatic API. It checks live RFC 9842
origins, creates `dcb` and `dcz` artifacts, inspects streams, evaluates match
patterns, and runs a local test origin.

Requires Node.js 22 or later.

Most command-line users should install the unscoped `compdict` package:

```bash
npx compdict validate https://example.com/static/app.v2.js
```

Install `@compdict/cli` directly when you want to call commands from Node.js:

```bash
npm install @compdict/cli
```

```ts
import { renderJson, runValidate } from '@compdict/cli';

const { report, exitCode } = await runValidate({
  url: 'https://example.com/app.v2.js',
  dictionaryUrl: 'https://example.com/app.v1.js',
  encodings: ['dcb', 'dcz'],
  protocols: ['http/1.1', 'h2'],
  repeat: 1,
  json: true,
  allowWarnings: false,
  quiet: false,
  color: 'never',
  verbose: false,
});

process.stdout.write(renderJson(report));
process.exitCode = exitCode;
```

Programmatic commands return `{ report, exitCode }`; they do not write the
report to standard output. The exported command functions are:

- `runValidate(options)`
- `runEncode(options)`
- `runInspect(options)`
- `runMatch(options)`
- `runServe(options)`

`runServe()` resolves after its listeners bind and returns their origins plus a
`close()` method:

```ts
import { runServe } from '@compdict/cli';

const server = await runServe({
  port: 0,
  misconfigure: ['none'],
  tls: false,
  json: false,
  allowWarnings: false,
  quiet: false,
  color: 'never',
  verbose: false,
});

try {
  console.log(server.origins.http1, server.origins.h2c);
} finally {
  await server.close();
}
```

The package also exports raw transports, browser-like request header builders,
human and JSON renderers, verdict helpers, and all command option types.
The report schemas are exported as
`@compdict/cli/schema/report-1.0.0.json` and
`@compdict/cli/schema/report-1.1.0.json`.

The transport uses `node:http`, `node:https`, and `node:http2` rather than
`fetch`. It preserves raw, content-coded response bodies and gives the caller
exact control over negotiation fields. HTTPS requests pin ALPN to the selected
protocol. Cleartext requests select HTTP/1.1 or h2c directly.

- [CLI reference](https://github.com/pmeenan/compdict/blob/main/docs/cli.md)
- [JSON report format](https://github.com/pmeenan/compdict/blob/main/docs/json-output.md)
- [Troubleshooting](https://github.com/pmeenan/compdict/blob/main/docs/troubleshooting.md)
- [Full project README](https://github.com/pmeenan/compdict#readme)

Apache-2.0.
