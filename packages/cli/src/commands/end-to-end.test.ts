import assert from 'node:assert/strict';
import test from 'node:test';
import type { Verdict } from '@compdict/core';
import { runServe } from './serve.js';
import { runValidate } from './validate.js';
import type { Misconfiguration } from './types.js';

const GLOBAL = {
  json: false,
  allowWarnings: false,
  quiet: false,
  color: 'never' as const,
  verbose: false,
};

const CASES = [
  ['none', 'conformant', []],
  [
    'missing-vary',
    'non-conformant',
    [
      'error:VARY_ACCEPT_ENCODING',
      'error:VARY_AVAILABLE_DICTIONARY',
      'warning:VARY_DICTIONARY_ID',
    ],
  ],
  [
    'missing-vary-available-dictionary',
    'non-conformant',
    ['error:VARY_AVAILABLE_DICTIONARY'],
  ],
  [
    'missing-vary-dictionary-id',
    'conformant-with-warnings',
    ['warning:VARY_DICTIONARY_ID'],
  ],
  [
    'stacked-content-encoding',
    'non-conformant',
    [
      'error:CE_IS_DICTIONARY_ENCODING',
      'warning:CE_NOT_STACKED',
    ],
  ],
  [
    'wrong-content-encoding',
    'non-conformant',
    ['error:STREAM_MAGIC_VALID'],
  ],
  ['hash-mismatch', 'non-conformant', ['error:STREAM_HASH_MATCHES_DICTIONARY']],
  ['truncated-stream', 'non-conformant', ['error:STREAM_DECODES']],
  [
    'trailing-garbage',
    'conformant-with-warnings',
    ['warning:STREAM_NO_TRAILING_GARBAGE'],
  ],
  [
    'oversized-window',
    'non-conformant',
    ['error:STREAM_WINDOW_WITHIN_LIMIT'],
  ],
  [
    'ignores-accept-encoding',
    'non-conformant',
    ['error:CE_ONLY_IF_OFFERED'],
  ],
  [
    'trusts-dictionary-id',
    'non-conformant',
    ['error:ID_TRUST_REQUIRES_HASH'],
  ],
  [
    'hex-available-dictionary',
    'inconclusive',
    ['error:DICTIONARY_ENCODING_NOT_OBSERVED'],
  ],
  [
    'unparseable-use-as-dictionary',
    'non-conformant',
    ['error:UAD_PARSES', 'error:UAD_MATCH_IS_STRING'],
  ],
  [
    'cross-origin-match',
    'non-conformant',
    ['error:UAD_MATCH_SAME_ORIGIN'],
  ],
  [
    'no-store-dictionary',
    'conformant-with-warnings',
    ['warning:DICT_CACHEABLE'],
  ],
  [
    'gzipped-dictionary-hashed-encoded',
    'non-conformant',
    ['error:STREAM_HASH_MATCHES_DICTIONARY'],
  ],
  [
    'rolling-dictionary',
    'conformant-with-warnings',
    ['warning:FLEET_CONSISTENCY'],
  ],
] as const satisfies readonly [
  Misconfiguration,
  Verdict,
  readonly string[],
][];

test('serve fault modes map to their intended end-to-end findings', async (t) => {
  for (const [misconfiguration, verdict, expectedFindings] of CASES) {
    await t.test(misconfiguration, async (subtest) => {
      const serve = await runServe({
        ...GLOBAL,
        port: 0,
        misconfigure: [misconfiguration],
        tls: false,
      });
      subtest.after(async () => {
        await serve.close();
      });

      const result = await runValidate({
        ...GLOBAL,
        url: `${serve.origins.http1}/resource`,
        dictionaryUrl: `${serve.origins.http1}/dictionary`,
        encodings: ['dcb', 'dcz'],
        protocols: ['http/1.1'],
        repeat: 2,
        pageUrl: `${serve.origins.http1}/page`,
      });

      assert.equal(result.report.verdict, verdict);
      assert.deepEqual(
        result.report.findings.map(
          (finding) => `${finding.severity}:${finding.code}`,
        ),
        expectedFindings,
      );
    });
  }
});
