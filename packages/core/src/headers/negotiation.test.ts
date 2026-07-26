import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  analyseContentEncoding,
  analyseVary,
  buildAcceptEncoding,
  parseCacheControl,
  parseLink,
  responseFreshnessIssue,
} from './negotiation.js';

test('Content-Encoding reports valid, stacked and duplicated codings separately', () => {
  assert.deepEqual(
    analyseContentEncoding([{ name: 'Content-Encoding', value: 'DCB' }]),
    {
      codings: ['dcb'],
      dictionaryEncoding: 'dcb',
      stacked: false,
      duplicated: false,
    },
  );
  assert.deepEqual(
    analyseContentEncoding([{ name: 'Content-Encoding', value: 'dcb, gzip' }]),
    {
      codings: ['dcb', 'gzip'],
      dictionaryEncoding: null,
      stacked: true,
      duplicated: false,
    },
  );
  assert.deepEqual(
    analyseContentEncoding([
      { name: 'Content-Encoding', value: 'dcz' },
      { name: 'content-encoding', value: 'gzip' },
    ]),
    {
      codings: ['dcz', 'gzip'],
      dictionaryEncoding: null,
      stacked: true,
      duplicated: true,
    },
  );
});

test('Vary follows names across repeated field lines', () => {
  assert.deepEqual(
    analyseVary([
      { name: 'Vary', value: 'Accept-Encoding' },
      { name: 'vary', value: 'Available-Dictionary, Dictionary-ID' },
    ]),
    {
      names: ['accept-encoding', 'available-dictionary', 'dictionary-id'],
      wildcard: false,
      hasAcceptEncoding: true,
      hasAvailableDictionary: true,
      hasDictionaryId: true,
    },
  );
  assert.equal(analyseVary([{ name: 'Vary', value: '*' }]).wildcard, true);
});

test('Cache-Control parses freshness and stale allowances across field lines', () => {
  assert.deepEqual(
    parseCacheControl([
      { name: 'Cache-Control', value: 'public, max-age="3600", immutable' },
      {
        name: 'cache-control',
        value: 'stale-while-revalidate=60, stale-if-error=86400',
      },
    ]),
    {
      noStore: false,
      noCache: false,
      mustRevalidate: false,
      public: true,
      private: false,
      immutable: true,
      maxAge: 3600,
      sMaxAge: null,
      staleWhileRevalidate: 60,
      staleIfError: 86400,
    },
  );

  const invalidDuplicate = parseCacheControl([
    { name: 'Cache-Control', value: 'no-store, private, max-age=1, max-age=2' },
  ]);
  assert.equal(invalidDuplicate.noStore, true);
  assert.equal(invalidDuplicate.private, true);
  assert.equal(invalidDuplicate.maxAge, null);
});

test('Cache-Control keeps qualified field-name directives distinct from bare directives', () => {
  const qualified = parseCacheControl([
    {
      name: 'Cache-Control',
      value:
        'no-cache="set-cookie", private="authorization", no-store=x, public=x, immutable=x',
    },
  ]);
  assert.equal(qualified.noCache, false);
  assert.equal(qualified.private, false);
  assert.equal(qualified.noStore, false);
  assert.equal(qualified.public, false);
  assert.equal(qualified.immutable, false);

  assert.equal(
    responseFreshnessIssue([
      {
        name: 'Cache-Control',
        value: 'max-age=3600, no-cache="set-cookie"',
      },
    ]),
    null,
  );
});

test('freshness applies bounded stale allowances in their request context', () => {
  const date = Date.parse('2026-07-25T12:00:00Z');
  const headers = (age: number, directive: string) => [
    { name: 'Date', value: new Date(date).toUTCString() },
    { name: 'Age', value: String(age) },
    {
      name: 'Cache-Control',
      value: `max-age=60, ${directive}`,
    },
  ];

  assert.equal(
    responseFreshnessIssue(
      headers(80, 'stale-while-revalidate=30'),
      { nowMs: date },
    ),
    null,
  );
  assert.match(
    responseFreshnessIssue(
      headers(91, 'stale-while-revalidate=30'),
      { nowMs: date },
    ) ?? '',
    /stale by 31/,
  );
  assert.match(
    responseFreshnessIssue(
      headers(61, 'stale-if-error=30'),
      { nowMs: date },
    ) ?? '',
    /stale by 1/,
  );
  assert.equal(
    responseFreshnessIssue(
      headers(61, 'stale-if-error=30'),
      { nowMs: date, allowStaleIfError: true },
    ),
    null,
  );
  assert.match(
    responseFreshnessIssue([
      { name: 'Cache-Control', value: 'no-cache, max-age=3600' },
    ]) ?? '',
    /requires validation/,
  );
  assert.match(
    responseFreshnessIssue(
      headers(
        61,
        'stale-while-revalidate=30, must-revalidate',
      ),
      { nowMs: date },
    ) ?? '',
    /must-revalidate/,
  );
  assert.match(
    responseFreshnessIssue([
      { name: 'Date', value: new Date(date).toUTCString() },
      { name: 'Cache-Control', value: 'max-age=60' },
    ]) ?? '',
    /observation time/,
  );
});

test('Link parses repeated lines, quoted commas and compression-dictionary relations', () => {
  const parsed = parseLink([
    {
      name: 'Link',
      value:
        '<https://example.org/dict.dat>; rel="compression-dictionary"; title="a, b"',
    },
    {
      name: 'link',
      value: '</next>; rel="next alternate"; hreflang=en',
    },
  ]);
  assert.deepEqual(parsed, [
    {
      target: 'https://example.org/dict.dat',
      rels: ['compression-dictionary'],
      parameters: [
        ['rel', 'compression-dictionary'],
        ['title', 'a, b'],
      ],
    },
    {
      target: '/next',
      rels: ['next', 'alternate'],
      parameters: [
        ['rel', 'next alternate'],
        ['hreflang', 'en'],
      ],
    },
  ]);
});

test('Link ignores repeated parameters after the first occurrence', () => {
  assert.deepEqual(
    parseLink([
      {
        name: 'Link',
        value: '</dictionary>; rel=alternate; rel=compression-dictionary',
      },
    ]),
    [
      {
        target: '/dictionary',
        rels: ['alternate'],
        parameters: [['rel', 'alternate']],
      },
    ],
  );
});

test('Accept-Encoding includes defaults and omits dictionary codings for the baseline run', () => {
  assert.equal(
    buildAcceptEncoding(['dcb', 'dcz']),
    'gzip, deflate, br, zstd, dcb, dcz',
  );
  assert.equal(buildAcceptEncoding([]), 'gzip, deflate, br, zstd');
  assert.equal(
    buildAcceptEncoding(['dcz'], { baseline: ['gzip', 'br'] }),
    'gzip, br, dcz',
  );
});
