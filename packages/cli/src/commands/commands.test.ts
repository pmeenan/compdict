import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  brotliCompressSync,
  deflateSync,
  gzipSync,
} from 'node:zlib';
import { runServe } from './serve.js';
import { runEncode } from './encode.js';
import { runInspect } from './inspect.js';
import { runMatch } from './match.js';
import {
  crossOriginProbeContext,
  decodeContentCoding,
  destinationFromPathname,
  runValidate,
} from './validate.js';

const GLOBAL = {
  json: false,
  allowWarnings: false,
  quiet: false,
  color: 'never' as const,
  verbose: false,
};

test('destination pathname inference ignores query parameters and fragments', () => {
  assert.equal(
    destinationFromPathname('https://example.test/assets/app.JS?v=42#ignored.css'),
    'script',
  );
  assert.equal(
    destinationFromPathname('https://example.test/assets/site.CSS?file=app.js'),
    'style',
  );
  assert.equal(
    destinationFromPathname('https://example.test/page?file=app.js#site.css'),
    'document',
  );
});

test('cross-origin probe policy warns only for an explicit cross-origin page', () => {
  const resourceUrl = 'https://resource.example/app.css';
  for (const [pageUrl, severity, origin] of [
    [undefined, 'info', 'https://cross-origin.invalid'],
    ['https://resource.example/page', 'info', 'https://cross-origin.invalid'],
    ['https://page.example/site', 'warning', 'https://page.example'],
  ] as const) {
    const context = crossOriginProbeContext(pageUrl, resourceUrl);
    assert.equal(context.severity, severity);
    assert.equal(context.origin, origin);
    assert.equal(context.secFetchMode, 'cors');
  }
});

test('dictionary content decoders enforce the decoded byte limit', async () => {
  const source = Buffer.from('decoded dictionary content');
  for (const [coding, compressed] of [
    ['gzip', gzipSync(source)],
    ['deflate', deflateSync(source)],
    ['br', brotliCompressSync(source)],
  ] as const) {
    await assert.rejects(
      decodeContentCoding(compressed, coding, source.byteLength - 1),
    );
    assert.deepEqual(
      Buffer.from(
        await decodeContentCoding(compressed, coding, source.byteLength),
      ),
      source,
    );
  }
});

test('encode and inspect round-trip through files and typed command reports', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'compdict-commands-'));
  t.after(async () => {
    await rm(directory, { recursive: true });
  });
  const inputPath = join(directory, 'input.txt');
  const dictionaryPath = join(directory, 'dictionary.txt');
  const streamPath = join(directory, 'output.dcb');
  const decodedPath = join(directory, 'decoded.txt');
  const dictionary = Buffer.from('shared prefix and repeated application data\n'.repeat(64));
  const input = Buffer.from('shared prefix and repeated application data\n'.repeat(63) + 'new\n');
  await Promise.all([
    writeFile(inputPath, input),
    writeFile(dictionaryPath, dictionary),
  ]);

  const encoded = await runEncode({
    ...GLOBAL,
    inputPath,
    dictionaryPath,
    outputPath: streamPath,
    encoding: 'dcb',
    quality: 5,
    verify: true,
    compare: false,
  });
  assert.equal(encoded.report.verdict, 'conformant');
  assert.equal(encoded.report.command?.kind, 'encode');
  if (encoded.report.command?.kind === 'encode') {
    assert.equal(encoded.report.command.inputByteLength, input.byteLength);
    assert.equal(encoded.report.command.dictionaryByteLength, dictionary.byteLength);
    assert.ok(encoded.report.command.outputByteLength > 36);
    assert.equal(encoded.report.command.verified, true);
  }

  const inspected = await runInspect({
    ...GLOBAL,
    streamPath,
    dictionaryPath,
    expectPath: inputPath,
    outputPath: decodedPath,
  });
  assert.equal(inspected.report.verdict, 'conformant');
  assert.equal(inspected.report.command?.kind, 'inspect');
  assert.deepEqual(await readFile(decodedPath), input);
});

test('match accepts a bare pattern and rejects malformed full field syntax', async () => {
  const bare = await runMatch({
    ...GLOBAL,
    pattern: '/assets/*',
    dictionaryUrl: 'https://example.test/assets/v1.js',
    urls: [
      'https://example.test/assets/v2.js',
      'https://other.test/assets/v2.js',
    ],
  });
  assert.equal(bare.report.verdict, 'conformant');
  assert.equal(bare.report.command?.kind, 'match');
  if (bare.report.command?.kind === 'match') {
    assert.deepEqual(
      bare.report.command.candidates.map(({ matches, sameOrigin }) => ({
        matches,
        sameOrigin,
      })),
      [
        { matches: true, sameOrigin: true },
        { matches: false, sameOrigin: false },
      ],
    );
  }

  const malformed = await runMatch({
    ...GLOBAL,
    pattern: 'match=/assets/*',
    dictionaryUrl: 'https://example.test/assets/v1.js',
    urls: ['https://example.test/assets/v2.js'],
  });
  assert.equal(malformed.report.verdict, 'non-conformant');
  assert.equal(
    malformed.report.command?.kind === 'match'
      ? malformed.report.command.valid
      : true,
    false,
  );
  assert.ok(malformed.report.findings.some(({ code }) => code === 'UAD_PARSES'));

  const escaping = await runMatch({
    ...GLOBAL,
    pattern: 'https://other.test/assets/*',
    dictionaryUrl: 'https://example.test/assets/v1.js',
    urls: ['https://other.test/assets/v2.js'],
  });
  assert.equal(escaping.report.verdict, 'non-conformant');
  assert.ok(
    escaping.report.findings.some(
      ({ code }) => code === 'UAD_MATCH_SAME_ORIGIN',
    ),
  );

  const wildcardPort = await runMatch({
    ...GLOBAL,
    pattern: 'https://example.test:*/assets/*',
    dictionaryUrl: 'https://example.test/assets/v1.js',
    urls: ['https://example.test/assets/v2.js'],
  });
  assert.equal(wildcardPort.report.verdict, 'non-conformant');
  assert.ok(
    wildcardPort.report.findings.some(
      ({ code }) => code === 'UAD_MATCH_SAME_ORIGIN',
    ),
  );
});

test('validate discovers the first compression-dictionary link and runs the matrix', async (t) => {
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: [],
    tls: false,
  });
  t.after(async () => {
    await serve.close();
  });

  const result = await runValidate({
    ...GLOBAL,
    verbose: true,
    url: `${serve.origins.http1}/resource`,
    encodings: ['dcb', 'dcz'],
    protocols: ['http/1.1'],
    repeat: 2,
  });

  assert.equal(result.report.verdict, 'conformant');
  assert.equal(result.report.target.kind, 'http');
  if (result.report.target.kind === 'http') {
    assert.equal(
      result.report.target.dictionaryUrl,
      `${serve.origins.http1}/dictionary`,
    );
  }
  assert.equal(
    result.report.checks.find(({ id }) => id === 'FLEET_CONSISTENCY')?.status,
    'pass',
  );
  assert.equal(
    result.report.checks.find(
      ({ id }) => id === 'LINK_DICTIONARY_COVERS_RESOURCE',
    )?.status,
    'pass',
  );
  for (const id of [
    'AD_BYTE_SEQUENCE',
    'AD_SINGLE_HEADER',
    'DID_ECHOED',
  ] as const) {
    assert.equal(
      result.report.checks.find((check) => check.id === id)?.status,
      'pass',
    );
  }
  assert.ok(result.report.savings?.identityByteLength !== null);
  assert.deepEqual(
    result.report.savings?.measurements.map(({ encoding }) => encoding),
    ['identity', 'dcb', 'dcz'],
  );
  const measurementRequests = new Map(
    result.report.exchanges?.flatMap((candidate) => {
      const exchange = candidate as {
        readonly request?: {
          readonly headers?: readonly {
            readonly name?: unknown;
            readonly value?: unknown;
          }[];
        };
      };
      const headers = exchange.request?.headers ?? [];
      const acceptEncoding = headers.find(
        ({ name }) => String(name).toLowerCase() === 'accept-encoding',
      )?.value;
      return typeof acceptEncoding === 'string'
        ? [[acceptEncoding, headers] as const]
        : [];
    }) ?? [],
  );
  for (const encoding of ['gzip, br, zstd', 'identity'] as const) {
    assert.ok(measurementRequests.has(encoding));
    assert.equal(
      measurementRequests.get(encoding)?.some(
        ({ name }) => String(name).toLowerCase() === 'available-dictionary',
      ),
      false,
    );
  }
  for (const encoding of ['dcb', 'dcz'] as const) {
    assert.ok(
      measurementRequests.get(encoding)?.some(
        ({ name }) => String(name).toLowerCase() === 'available-dictionary',
      ),
      encoding,
    );
  }
});

test('validate protocol fallback tries h2 before HTTP/1.1', async (t) => {
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: [],
    tls: false,
  });
  t.after(async () => {
    await serve.close();
  });

  const result = await runValidate({
    ...GLOBAL,
    url: `${serve.origins.http1}/resource`,
    encodings: ['dcb', 'dcz'],
    protocols: ['h2', 'http/1.1'],
    protocolFallback: true,
    repeat: 1,
  });

  assert.equal(result.report.target.kind, 'http');
  if (result.report.target.kind === 'http') {
    assert.deepEqual(result.report.target.protocols, ['http/1.1']);
  }
  assert.equal(
    result.report.findings.some(({ code }) => code === 'REQUEST_FAILED'),
    false,
  );
});

test('validate infers document and prefers a supplied dictionary match-dest', async (t) => {
  const server = createServer((request, response) => {
    const destination = request.headers['sec-fetch-dest'];
    const pathname = new URL(request.url!, 'http://localhost').pathname;
    if (pathname === '/page-dictionary') {
      response.writeHead(200, {
        'Cache-Control': 'public, max-age=3600',
        'Content-Type': 'application/octet-stream',
        'Use-As-Dictionary': 'match="/page", match-dest=("document")',
      });
      response.end('page dictionary bytes');
      return;
    }
    if (pathname === '/choice-dictionary') {
      response.writeHead(200, {
        'Cache-Control': 'public, max-age=3600',
        'Content-Type': 'application/octet-stream',
        'Use-As-Dictionary':
          'match="/asset.js", match-dest=("style" "script")',
      });
      response.end('choice dictionary bytes');
      return;
    }
    const headers: Record<string, string> = {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/plain',
    };
    if (pathname === '/page' && destination === 'document') {
      headers.Link =
        '</page-dictionary>; rel="compression-dictionary"';
    }
    response.writeHead(200, headers);
    response.end('resource bytes');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await once(server, 'close');
  });
  const address = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${String(address.port)}`;

  const discovered = await runValidate({
    ...GLOBAL,
    url: `${origin}/page`,
    encodings: ['dcb'],
    protocols: ['http/1.1'],
    repeat: 1,
  });
  assert.equal(
    discovered.report.target.kind === 'http'
      ? discovered.report.target.dictionaryUrl
      : null,
    `${origin}/page-dictionary`,
  );

  for (const [dest, expected] of [
    [undefined, 'style'],
    ['script', 'script'],
  ] as const) {
    const result = await runValidate({
      ...GLOBAL,
      verbose: true,
      url: `${origin}/asset.js?v=42`,
      dictionaryUrl: `${origin}/choice-dictionary`,
      encodings: ['dcb'],
      protocols: ['http/1.1'],
      repeat: 1,
      ...(dest === undefined ? {} : { dest }),
    });
    const negotiation = result.report.exchanges?.find((candidate) => {
      const exchange = candidate as {
        readonly request?: {
          readonly url?: unknown;
          readonly headers?: readonly {
            readonly name?: unknown;
            readonly value?: unknown;
          }[];
        };
      };
      return exchange.request?.url === `${origin}/asset.js?v=42` &&
        exchange.request.headers?.some(
          ({ name }) => String(name).toLowerCase() === 'available-dictionary',
        );
    }) as {
      readonly request?: {
        readonly headers?: readonly {
          readonly name?: unknown;
          readonly value?: unknown;
        }[];
      };
    } | undefined;
    const destination = negotiation?.request?.headers?.find(
      ({ name }) => String(name).toLowerCase() === 'sec-fetch-dest',
    )?.value;
    assert.equal(destination, expected);
  }
});

test('validate reports no discovery as inconclusive with reasoned skips', async (t) => {
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: [],
    tls: false,
  });
  t.after(async () => {
    await serve.close();
  });

  const result = await runValidate({
    ...GLOBAL,
    url: `${serve.origins.http1}/health`,
    encodings: ['dcb', 'dcz'],
    protocols: ['http/1.1'],
    repeat: 1,
  });

  assert.equal(result.report.verdict, 'inconclusive');
  assert.ok(result.report.findings.some(({ code }) => code === 'NO_DICTIONARY'));
  assert.ok(
    result.report.checks
      .filter(({ status }) => status === 'skip')
      .every(({ skipReason }) => typeof skipReason === 'string'),
  );
  assert.equal(
    result.report.checks.find(
      ({ id }) => id === 'AD_BYTE_SEQUENCE',
    )?.status,
    'skip',
  );
  assert.equal(
    result.report.checks.find(
      ({ id }) => id === 'AD_SINGLE_HEADER',
    )?.status,
    'skip',
  );
  const noDiscoveryId = result.report.checks.find(
    ({ id }) => id === 'DID_ECHOED',
  );
  assert.equal(noDiscoveryId?.status, 'not-applicable');
  assert.match(noDiscoveryId?.skipReason ?? '', /no valid non-empty stored id/u);
});

test('--skip-check removes its findings and safely restores the verdict', async (t) => {
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: ['missing-vary-available-dictionary'],
    tls: false,
  });
  t.after(async () => {
    await serve.close();
  });

  const result = await runValidate({
    ...GLOBAL,
    url: `${serve.origins.http1}/resource`,
    encodings: ['dcb'],
    protocols: ['http/1.1'],
    repeat: 1,
    skipChecks: ['VARY_AVAILABLE_DICTIONARY'],
  });

  assert.equal(result.report.verdict, 'conformant');
  assert.equal(
    result.report.checks.find(
      ({ id }) => id === 'VARY_AVAILABLE_DICTIONARY',
    )?.status,
    'skip',
  );
  assert.equal(
    result.report.findings.some(
      ({ kind, code }) =>
        kind === 'conformance' && code === 'VARY_AVAILABLE_DICTIONARY',
    ),
    false,
  );
});

test('validate does not advertise an unusable discovered dictionary', async (t) => {
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: ['unparseable-use-as-dictionary'],
    tls: false,
  });
  t.after(async () => {
    await serve.close();
  });

  const result = await runValidate({
    ...GLOBAL,
    verbose: true,
    url: `${serve.origins.http1}/resource`,
    dictionaryUrl: `${serve.origins.http1}/dictionary`,
    encodings: ['dcb'],
    protocols: ['http/1.1'],
    repeat: 1,
  });

  assert.equal(result.report.verdict, 'non-conformant');
  assert.equal(result.report.exchanges?.length, 1);
  assert.equal(
    (
      result.report.exchanges?.[0]?.request as
        | { readonly url?: unknown }
        | undefined
    )?.url,
    `${serve.origins.http1}/dictionary`,
  );
  assert.equal(
    result.report.checks.find(
      ({ id }) => id === 'CE_IS_DICTIONARY_ENCODING',
    )?.status,
    'skip',
  );
  assert.equal(
    result.report.checks.find(
      ({ id }) => id === 'AD_BYTE_SEQUENCE',
    )?.status,
    'skip',
  );
  assert.equal(
    result.report.checks.find(
      ({ id }) => id === 'AD_SINGLE_HEADER',
    )?.status,
    'skip',
  );
  const unusableId = result.report.checks.find(
    ({ id }) => id === 'DID_ECHOED',
  );
  assert.equal(unusableId?.status, 'not-applicable');
  assert.match(unusableId?.skipReason ?? '', /no valid non-empty stored id/u);
});

test('validate still exercises a non-cacheable dictionary', async (t) => {
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: ['no-store-dictionary'],
    tls: false,
  });
  t.after(async () => {
    await serve.close();
  });

  const result = await runValidate({
    ...GLOBAL,
    verbose: true,
    url: `${serve.origins.http1}/resource`,
    dictionaryUrl: `${serve.origins.http1}/dictionary`,
    encodings: ['dcb', 'dcz'],
    protocols: ['http/1.1'],
    repeat: 1,
  });

  assert.equal(result.report.verdict, 'conformant-with-warnings');
  assert.equal(
    result.report.checks.find(({ id }) => id === 'DICT_CACHEABLE')?.status,
    'warn',
  );
  assert.equal(
    result.report.checks.find(({ id }) => id === 'AD_BYTE_SEQUENCE')?.status,
    'pass',
  );
  assert.equal(
    result.report.checks.find(({ id }) => id === 'STREAM_DECODES')?.status,
    'pass',
  );
  assert.ok(result.report.savings);
  assert.ok(
    result.report.exchanges?.some((candidate) => {
      const exchange = candidate as {
        readonly request?: {
          readonly headers?: readonly {
            readonly name?: unknown;
          }[];
        };
      };
      return exchange.request?.headers?.some(
        ({ name }) => String(name).toLowerCase() === 'available-dictionary',
      );
    }),
  );
});

test('dictionary fetch metadata is relative to its own target origin', async (t) => {
  const [resourceServe, dictionaryServe] = await Promise.all([
    runServe({
      ...GLOBAL,
      port: 0,
      misconfigure: [],
      tls: false,
    }),
    runServe({
      ...GLOBAL,
      port: 0,
      misconfigure: [],
      tls: false,
    }),
  ]);
  t.after(async () => {
    await Promise.all([resourceServe.close(), dictionaryServe.close()]);
  });

  const result = await runValidate({
    ...GLOBAL,
    verbose: true,
    url: `${resourceServe.origins.http1}/resource`,
    dictionaryUrl: `${dictionaryServe.origins.http1}/dictionary`,
    pageUrl: `${resourceServe.origins.http1}/page`,
    encodings: ['dcb'],
    protocols: ['http/1.1'],
    repeat: 1,
  });

  assert.equal(result.report.verdict, 'inconclusive');
  const request = result.report.exchanges?.[0]?.request as
    | { readonly headers?: unknown }
    | undefined;
  const headers = request?.headers as
    | readonly { readonly name?: unknown; readonly value?: unknown }[]
    | undefined;
  assert.ok(
    headers?.some(
      ({ name, value }) =>
        String(name).toLowerCase() === 'sec-fetch-site' &&
        value === 'cross-site',
    ),
  );
  assert.ok(
    result.report.findings.some(
      ({ code }) => code === 'DICTIONARY_NOT_USABLE',
    ),
  );
});

test('pipeline mismatch is reported before advertising local bytes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'compdict-pipeline-'));
  const dictionaryPath = join(directory, 'dictionary.txt');
  await writeFile(dictionaryPath, 'different local dictionary');
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: [],
    tls: false,
  });
  t.after(async () => {
    await Promise.all([
      rm(directory, { recursive: true }),
      serve.close(),
    ]);
  });

  const result = await runValidate({
    ...GLOBAL,
    verbose: true,
    url: `${serve.origins.http1}/resource`,
    dictionaryUrl: `${serve.origins.http1}/dictionary`,
    dictionaryFile: dictionaryPath,
    encodings: ['dcb'],
    protocols: ['http/1.1'],
    repeat: 1,
  });

  assert.equal(result.report.verdict, 'non-conformant');
  assert.equal(result.report.exchanges?.length, 1);
  assert.ok(
    result.report.findings.some(
      ({ code }) => code === 'PIPELINE_DICTIONARY_UNMUTATED',
    ),
  );
});

test('an unknown dictionary type is reported but never advertised', async (t) => {
  let requests = 0;
  const server = createServer((_request, response) => {
    requests += 1;
    response.writeHead(200, {
      'Cache-Control': 'public, max-age=3600',
      'Content-Type': 'application/octet-stream',
      'Use-As-Dictionary': 'match="/resource", type=extension',
    });
    response.end('dictionary bytes');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await once(server, 'close');
  });
  const address = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${String(address.port)}`;

  const result = await runValidate({
    ...GLOBAL,
    url: `${origin}/resource`,
    dictionaryUrl: `${origin}/dictionary`,
    encodings: ['dcb'],
    protocols: ['http/1.1'],
    repeat: 1,
  });

  assert.equal(requests, 1);
  assert.equal(result.report.verdict, 'conformant-with-warnings');
  assert.equal(
    result.report.checks.find(({ id }) => id === 'UAD_TYPE_KNOWN')?.status,
    'warn',
  );
  assert.equal(
    result.report.checks.find(
      ({ id }) => id === 'CE_IS_DICTIONARY_ENCODING',
    )?.status,
    'skip',
  );
});
