import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { connect } from 'node:http2';
import type { IncomingHttpHeaders, IncomingHttpStatusHeader } from 'node:http2';
import { gunzipSync } from 'node:zlib';
import { test } from 'node:test';

import {
  bytesToHex,
  parseFramedHeader,
  readBrotliWindow,
  serialiseAvailableDictionary,
  serialiseDictionaryId,
  sha256,
} from '@compdict/core';

import type {
  Misconfiguration,
  ServeOptions,
  ServeOrigins,
} from '../commands/types.js';
import { createTestOrigin } from './server.js';

interface WireResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly rawHeaders: readonly string[];
  readonly body: Uint8Array;
}

interface ProtocolClient {
  readonly name: 'http/1.1' | 'h2';
  readonly origin: string;
  request(
    path: string,
    headers?: Readonly<Record<string, string>>,
  ): Promise<WireResponse>;
}

test('none binds distinct ephemeral HTTP/1.1 and h2c origins and negotiates correctly', async () => {
  const server = await createTestOrigin(options('none'));
  try {
    assert.match(server.origins.http1, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.match(server.origins.h2c, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.notEqual(server.origins.http1, server.origins.h2c);
    assert.equal(server.origins.https, undefined);

    let firstDictionaryBody: Uint8Array | undefined;
    let firstCompressedBody: Uint8Array | undefined;
    for (const client of clients(server.origins)) {
      const dictionary = await client.request('/dictionary');
      assert.equal(dictionary.status, 200, client.name);
      assert.equal(
        dictionary.headers['use-as-dictionary'],
        'match="/resource", id="dictionary-v1"',
        client.name,
      );
      assert.equal(dictionary.headers['cache-control'], 'public, max-age=3600');
      if (client.name === 'http/1.1') {
        assert.ok(dictionary.rawHeaders.includes('Use-As-Dictionary'));
      }
      if (firstDictionaryBody === undefined) firstDictionaryBody = dictionary.body;
      else assert.deepEqual(dictionary.body, firstDictionaryBody, client.name);

      const plain = await client.request('/resource');
      assert.equal(plain.status, 200, client.name);
      assert.equal(plain.headers['content-encoding'], undefined, client.name);
      assert.equal(
        plain.headers['link'],
        '</dictionary>; rel="compression-dictionary"',
        client.name,
      );

      const requestHeaders = negotiationHeaders(dictionary.body);
      const compressed = await client.request('/resource', requestHeaders);
      assert.equal(compressed.headers['content-encoding'], 'dcb', client.name);
      assert.equal(
        compressed.headers['vary'],
        'accept-encoding, available-dictionary, dictionary-id',
        client.name,
      );
      const framed = parseFramedHeader(compressed.body, 'dcb');
      assert.equal(framed.ok, true, client.name);
      if (framed.ok) {
        assert.deepEqual(framed.value.dictionaryHash, sha256(dictionary.body));
      }
      if (firstCompressedBody === undefined) firstCompressedBody = compressed.body;
      else assert.deepEqual(compressed.body, firstCompressedBody, client.name);

      const semanticallyEquivalent = await client.request('/resource', {
        ...requestHeaders,
        'available-dictionary':
          requestHeaders['available-dictionary']!.replace(/=+:/, ':'),
        'dictionary-id': '"dictionary-v1"; test',
      });
      assert.equal(
        semanticallyEquivalent.headers['content-encoding'],
        'dcb',
        client.name,
      );

      const dcz = await client.request('/resource', {
        ...requestHeaders,
        'accept-encoding': 'gzip, dcz',
      });
      assert.equal(dcz.headers['content-encoding'], 'dcz', client.name);
      assert.equal(parseFramedHeader(dcz.body, 'dcz').ok, true, client.name);

      const negative = await client.request('/resource', {
        ...requestHeaders,
        'accept-encoding': 'gzip, br',
      });
      assert.equal(negative.headers['content-encoding'], undefined, client.name);
      assert.deepEqual(negative.body, plain.body, client.name);

      const explicitlyExcluded = await client.request('/resource', {
        ...requestHeaders,
        'accept-encoding': 'gzip, *;q=1, dcb;q=0, dcz;q=0',
      });
      assert.equal(
        explicitlyExcluded.headers['content-encoding'],
        undefined,
        client.name,
      );

      const crossOrigin = await client.request('/resource', {
        ...requestHeaders,
        'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'cors',
        origin: 'https://other.example',
      });
      assert.equal(crossOrigin.headers['content-encoding'], undefined, client.name);
    }
  } finally {
    await server.close();
    await server.close();
  }
});

test('each response misconfiguration emits its named wire fault over both protocols', async () => {
  const baselineServer = await createTestOrigin(options('none'));
  const baselines = new Map<string, WireResponse>();
  try {
    for (const client of clients(baselineServer.origins)) {
      const dictionary = await client.request('/dictionary');
      baselines.set(
        client.name,
        await client.request('/resource', negotiationHeaders(dictionary.body)),
      );
    }

    const faults: readonly Misconfiguration[] = [
      'missing-vary',
      'missing-vary-available-dictionary',
      'missing-vary-dictionary-id',
      'stacked-content-encoding',
      'wrong-content-encoding',
      'hash-mismatch',
      'truncated-stream',
      'trailing-garbage',
      'oversized-window',
      'ignores-accept-encoding',
      'trusts-dictionary-id',
      'hex-available-dictionary',
      'gzipped-dictionary-hashed-encoded',
    ];

    for (const fault of faults) {
      const server = await createTestOrigin(options(fault));
      try {
        for (const client of clients(server.origins)) {
          const dictionaryResponse = await client.request('/dictionary');
          const dictionary =
            fault === 'gzipped-dictionary-hashed-encoded'
              ? new Uint8Array(gunzipSync(dictionaryResponse.body))
              : dictionaryResponse.body;
          let headers = negotiationHeaders(dictionary);
          if (fault === 'ignores-accept-encoding') {
            headers = { ...headers, 'accept-encoding': 'gzip, br' };
          } else if (fault === 'trusts-dictionary-id') {
            headers = {
              ...headers,
              'available-dictionary': serialiseAvailableDictionary(new Uint8Array(32)),
            };
          } else if (fault === 'hex-available-dictionary') {
            const canonicalResponse = await client.request('/resource', headers);
            assert.equal(
              canonicalResponse.headers['content-encoding'],
              undefined,
              client.name,
            );
            headers = {
              ...headers,
              'available-dictionary': bytesToHex(sha256(dictionary)),
            };
          }

          const response = await client.request('/resource', headers);
          const baseline = baselines.get(client.name)!;
          assertResourceFault(
            fault,
            response,
            baseline,
            dictionaryResponse.body,
            dictionary,
            client.name,
          );
        }
      } finally {
        await server.close();
      }
    }
  } finally {
    await baselineServer.close();
  }
});

test('dictionary-response misconfigurations emit their named headers and bytes', async () => {
  const faults = [
    'unparseable-use-as-dictionary',
    'cross-origin-match',
    'no-store-dictionary',
    'gzipped-dictionary-hashed-encoded',
  ] as const;

  for (const fault of faults) {
    const server = await createTestOrigin(options(fault));
    try {
      for (const client of clients(server.origins)) {
        const response = await client.request('/dictionary');
        if (fault === 'unparseable-use-as-dictionary') {
          assert.equal(
            response.headers['use-as-dictionary'],
            'match=/resource, id="dictionary-v1"',
            client.name,
          );
        } else if (fault === 'cross-origin-match') {
          assert.equal(
            response.headers['use-as-dictionary'],
            'match="https://evil.example/*", id="dictionary-v1"',
            client.name,
          );
        } else if (fault === 'no-store-dictionary') {
          assert.equal(response.headers['cache-control'], 'no-store', client.name);
        } else {
          assert.equal(response.headers['content-encoding'], 'gzip', client.name);
          assert.ok(gunzipSync(response.body).byteLength > response.body.byteLength);
        }
      }
    } finally {
      await server.close();
    }
  }
});

test('rolling-dictionary alternates dictionary and compressed-response digests', async () => {
  const server = await createTestOrigin(options('rolling-dictionary'));
  try {
    for (const client of clients(server.origins)) {
      const firstDictionary = await client.request('/dictionary');
      const secondDictionary = await client.request('/dictionary');
      assert.notDeepEqual(firstDictionary.body, secondDictionary.body, client.name);

      const headers = negotiationHeaders(firstDictionary.body);
      const firstResponse = await client.request('/resource', headers);
      const secondResponse = await client.request('/resource', headers);
      const firstHeader = parseFramedHeader(firstResponse.body, 'dcb');
      const secondHeader = parseFramedHeader(secondResponse.body, 'dcb');
      assert.equal(firstHeader.ok, true, client.name);
      assert.equal(secondHeader.ok, true, client.name);
      if (firstHeader.ok && secondHeader.ok) {
        assert.notDeepEqual(
          firstHeader.value.dictionaryHash,
          secondHeader.value.dictionaryHash,
          client.name,
        );
      }
    }
  } finally {
    await server.close();
  }
});

test('port and TLS options fail before binding when invalid', async () => {
  await assert.rejects(
    createTestOrigin({ ...options('none'), port: 65_535 }),
    /h2cPort must be an integer/,
  );
  await assert.rejects(
    createTestOrigin({ ...options('none'), port: -1 }),
    /port must be an integer/,
  );
  await assert.rejects(
    createTestOrigin({ ...options('none'), tls: true }),
    /requires both certPath and keyPath/,
  );
  await assert.rejects(
    createTestOrigin({
      ...options('none'),
      misconfigure: ['hash-mismatch', 'truncated-stream'],
    }),
    /at most one non-none misconfiguration/,
  );
});

function assertResourceFault(
  fault: Misconfiguration,
  response: WireResponse,
  baseline: WireResponse,
  dictionaryWireBytes: Uint8Array,
  dictionary: Uint8Array,
  protocol: string,
): void {
  switch (fault) {
    case 'missing-vary':
      assert.equal(response.headers['vary'], undefined, protocol);
      assert.deepEqual(response.body, baseline.body, protocol);
      return;
    case 'missing-vary-available-dictionary':
      assert.equal(
        response.headers['vary'],
        'accept-encoding, dictionary-id',
        protocol,
      );
      assert.deepEqual(response.body, baseline.body, protocol);
      return;
    case 'missing-vary-dictionary-id':
      assert.equal(
        response.headers['vary'],
        'accept-encoding, available-dictionary',
        protocol,
      );
      assert.deepEqual(response.body, baseline.body, protocol);
      return;
    case 'stacked-content-encoding': {
      assert.equal(response.headers['content-encoding'], 'dcb, gzip', protocol);
      const inner = new Uint8Array(gunzipSync(response.body));
      assert.equal(parseFramedHeader(inner, 'dcb').ok, true, protocol);
      return;
    }
    case 'wrong-content-encoding':
      assert.equal(response.headers['content-encoding'], 'dcb', protocol);
      assert.equal(parseFramedHeader(response.body, 'dcb').ok, false, protocol);
      assert.equal(parseFramedHeader(response.body, 'dcz').ok, true, protocol);
      return;
    case 'hash-mismatch': {
      const framed = parseFramedHeader(response.body, 'dcb');
      assert.equal(framed.ok, true, protocol);
      if (framed.ok) {
        assert.notDeepEqual(framed.value.dictionaryHash, sha256(dictionary), protocol);
      }
      return;
    }
    case 'truncated-stream':
      assert.equal(response.body.byteLength, baseline.body.byteLength - 1, protocol);
      assert.deepEqual(response.body, baseline.body.slice(0, -1), protocol);
      return;
    case 'trailing-garbage':
      assert.deepEqual(response.body.slice(0, -4), baseline.body, protocol);
      assert.deepEqual(response.body.slice(-4), Uint8Array.of(0xde, 0xad, 0xbe, 0xef));
      return;
    case 'oversized-window': {
      const framed = parseFramedHeader(response.body, 'dcb');
      assert.equal(framed.ok, true, protocol);
      if (framed.ok) {
        assert.equal(
          readBrotliWindow(response.body.subarray(framed.value.payloadOffset))
            ?.windowLog,
          25,
          protocol,
        );
      }
      return;
    }
    case 'ignores-accept-encoding':
    case 'trusts-dictionary-id':
    case 'hex-available-dictionary':
      assert.equal(response.headers['content-encoding'], 'dcb', protocol);
      assert.equal(parseFramedHeader(response.body, 'dcb').ok, true, protocol);
      return;
    case 'gzipped-dictionary-hashed-encoded': {
      const framed = parseFramedHeader(response.body, 'dcb');
      assert.equal(framed.ok, true, protocol);
      if (framed.ok) {
        assert.deepEqual(
          framed.value.dictionaryHash,
          sha256(dictionaryWireBytes),
          protocol,
        );
        assert.notDeepEqual(framed.value.dictionaryHash, sha256(dictionary), protocol);
      }
      return;
    }
    case 'none':
    case 'unparseable-use-as-dictionary':
    case 'cross-origin-match':
    case 'no-store-dictionary':
    case 'rolling-dictionary':
      throw new Error(`unexpected resource-fault assertion for ${fault}`);
  }
}

function negotiationHeaders(dictionary: Uint8Array): Readonly<Record<string, string>> {
  return {
    'accept-encoding': 'gzip, deflate, br, zstd, dcb, dcz',
    'available-dictionary': serialiseAvailableDictionary(sha256(dictionary)),
    'dictionary-id': serialiseDictionaryId('dictionary-v1'),
  };
}

function options(misconfiguration: Misconfiguration): ServeOptions {
  return {
    json: false,
    allowWarnings: false,
    quiet: false,
    color: 'never',
    verbose: false,
    port: 0,
    misconfigure: [misconfiguration],
    tls: false,
  };
}

function clients(origins: ServeOrigins): readonly ProtocolClient[] {
  return [
    {
      name: 'http/1.1',
      origin: origins.http1,
      request(path, headers) {
        return requestHttp1(origins.http1, path, headers);
      },
    },
    {
      name: 'h2',
      origin: origins.h2c,
      request(path, headers) {
        return requestH2(origins.h2c, path, headers);
      },
    },
  ];
}

function requestHttp1(
  origin: string,
  path: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<WireResponse> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(`${origin}${path}`, { headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.once('end', () => {
        resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          rawHeaders: response.rawHeaders,
          body: new Uint8Array(Buffer.concat(chunks)),
        });
      });
    });
    request.once('error', reject);
    request.end();
  });
}

function requestH2(
  origin: string,
  path: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<WireResponse> {
  return new Promise((resolve, reject) => {
    const session = connect(origin);
    session.once('error', reject);
    const request = session.request({ ':path': path, ...headers });
    const chunks: Buffer[] = [];
    let responseHeaders: IncomingHttpHeaders & IncomingHttpStatusHeader = {};
    request.once('response', (received) => {
      responseHeaders = received;
    });
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.once('end', () => {
      session.close();
      const headersWithoutPseudo = Object.fromEntries(
        Object.entries(responseHeaders).filter(([name]) => !name.startsWith(':')),
      );
      resolve({
        status: responseHeaders[':status'] ?? 0,
        headers: headersWithoutPseudo,
        rawHeaders: [],
        body: new Uint8Array(Buffer.concat(chunks)),
      });
    });
    request.once('error', (error) => {
      session.destroy();
      reject(error);
    });
    request.end();
  });
}
