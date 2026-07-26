import assert from 'node:assert/strict';
import test from 'node:test';
import {
  parseAvailableDictionary,
  parseDictionaryId,
} from '@compdict/core';
import { buildRequestHeaders, defaultBrowserHeaders } from './headers.js';

const URL = 'https://example.test:8443/resource?version=1';

test('defaultBrowserHeaders emits a stable Chrome-like ordered profile', () => {
  const headers = defaultBrowserHeaders(URL);

  assert.deepEqual(
    headers.map(({ name }) => name),
    [
      'Host',
      'Connection',
      'Sec-CH-UA-Platform',
      'User-Agent',
      'Sec-CH-UA',
      'Sec-CH-UA-Mobile',
      'Accept',
      'Sec-Fetch-Site',
      'Sec-Fetch-Mode',
      'Sec-Fetch-Dest',
      'Accept-Language',
    ],
  );
  assert.equal(headers[0]?.value, 'example.test:8443');
  assert.match(
    headers.find(({ name }) => name === 'User-Agent')?.value ?? '',
    /Chrome\/136\.0\.0\.0/,
  );
  assert.match(value(headers, 'Sec-CH-UA'), /"Google Chrome";v="136"/);
  assert.equal(
    headers.some(({ name }) => name.toLowerCase() === 'accept-encoding'),
    false,
  );
});

test('buildRequestHeaders serialises dictionary negotiation and custom Fetch metadata', () => {
  const dictionaryHash = Uint8Array.from({ length: 32 }, (_, index) => index);
  const headers = buildRequestHeaders(URL, {
    offerEncodings: ['dcb', 'dcz'],
    dictionaryHash,
    dictionaryId: 'dictionary-v1',
    secFetchDest: 'script',
    secFetchMode: 'same-origin',
    secFetchSite: 'cross-site',
    origin: 'https://caller.test',
    referer: 'https://caller.test/page',
  });

  assert.deepEqual(
    headers.map(({ name }) => name),
    [
      'Host',
      'Connection',
      'Sec-CH-UA-Platform',
      'User-Agent',
      'Sec-CH-UA',
      'Sec-CH-UA-Mobile',
      'Accept',
      'Origin',
      'Sec-Fetch-Site',
      'Sec-Fetch-Mode',
      'Sec-Fetch-Dest',
      'Referer',
      'Available-Dictionary',
      'Dictionary-ID',
      'Accept-Encoding',
      'Accept-Language',
    ],
  );
  assert.equal(value(headers, 'Sec-Fetch-Dest'), 'script');
  assert.equal(value(headers, 'Sec-Fetch-Mode'), 'same-origin');
  assert.equal(value(headers, 'Sec-Fetch-Site'), 'cross-site');
  assert.equal(
    value(headers, 'Accept-Encoding'),
    'gzip, deflate, br, zstd, dcb, dcz',
  );

  const available = parseAvailableDictionary(value(headers, 'Available-Dictionary'));
  assert.equal(available.ok, true);
  if (available.ok) assert.deepEqual(available.value, dictionaryHash);
  const id = parseDictionaryId(value(headers, 'Dictionary-ID'));
  assert.deepEqual(id, { ok: true, value: 'dictionary-v1' });
});

test('an empty dictionary encoding offer produces the negative request', () => {
  const headers = buildRequestHeaders(URL, {
    offerEncodings: [],
    baselineEncodings: ['gzip', 'br'],
  });

  assert.equal(value(headers, 'Accept-Encoding'), 'gzip, br');
  assert.equal(has(headers, 'Available-Dictionary'), false);
  assert.equal(has(headers, 'Dictionary-ID'), false);
});

test('extra headers override case-insensitively at the end and omissions win', () => {
  const headers = buildRequestHeaders(URL, {
    offerEncodings: ['dcb'],
    dictionaryHash: new Uint8Array(32),
    extraHeaders: [
      { name: 'accept', value: 'application/json' },
      { name: 'X-Probe', value: 'one' },
      { name: 'x-probe', value: 'two' },
      { name: 'Sec-Fetch-Dest', value: 'image' },
    ],
    omitHeaders: ['connection', 'x-probe'],
  });

  assert.equal(value(headers, 'accept'), 'application/json');
  assert.equal(value(headers, 'Sec-Fetch-Dest'), 'image');
  assert.equal(has(headers, 'Connection'), false);
  assert.equal(has(headers, 'X-Probe'), false);
  assert.deepEqual(headers.slice(-2), [
    { name: 'accept', value: 'application/json' },
    { name: 'Sec-Fetch-Dest', value: 'image' },
  ]);
});

test('request profile rejects malformed URLs, digests, and injected fields', () => {
  assert.throws(() => defaultBrowserHeaders('ftp://example.test/file'), /Unsupported/);
  assert.throws(
    () =>
      buildRequestHeaders(URL, {
        offerEncodings: ['dcb'],
      }),
    /requires a dictionaryHash/,
  );
  assert.throws(
    () =>
      buildRequestHeaders(URL, {
        offerEncodings: [],
        dictionaryId: 'orphan-id',
      }),
    /requires a dictionaryHash/,
  );
  assert.throws(
    () =>
      buildRequestHeaders(URL, {
        offerEncodings: ['dcb'],
        dictionaryHash: new Uint8Array(31),
      }),
    /32-byte/,
  );
  assert.throws(
    () =>
      buildRequestHeaders(URL, {
        offerEncodings: ['dcb'],
        dictionaryHash: new Uint8Array(32),
        extraHeaders: [{ name: 'X-Test', value: 'safe\r\nInjected: yes' }],
      }),
    /Invalid value/,
  );
});

test('destination-specific profiles use Chrome-like Accept values', () => {
  const document = buildRequestHeaders(URL, {
    offerEncodings: [],
    secFetchDest: 'document',
  });
  const image = buildRequestHeaders(URL, {
    offerEncodings: [],
    secFetchDest: 'image',
  });
  const style = buildRequestHeaders(URL, {
    offerEncodings: [],
    secFetchDest: 'style',
  });

  assert.match(value(document, 'Accept'), /^text\/html,/);
  assert.match(value(image, 'Accept'), /^image\/avif,/);
  assert.equal(value(style, 'Accept'), 'text/css,*/*;q=0.1');
});

function value(
  headers: readonly { readonly name: string; readonly value: string }[],
  name: string,
): string {
  const field = headers.find((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
  assert.ok(field, `missing ${name}`);
  return field.value;
}

function has(
  headers: readonly { readonly name: string; readonly value: string }[],
  name: string,
): boolean {
  return headers.some((candidate) => candidate.name.toLowerCase() === name.toLowerCase());
}
