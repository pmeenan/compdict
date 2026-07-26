import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { parseUseAsDictionary } from '../headers/use-as-dictionary.js';
import type { DictionaryMetadata, UseAsDictionary } from '../types/dictionary.js';
import {
  findCrossOriginEscape,
  isValidMatchPattern,
  matchPatternCoversOnlyDictionaryOrigin,
  requestMatchesDictionary,
  selectDictionary,
  validatePipelineMatchCoverage,
} from './match.js';

interface PatternCorpus {
  readonly cases: readonly PatternCase[];
}

interface PatternCase {
  readonly id: string;
  readonly pattern: string;
  readonly dictionaryUrl: string;
  readonly expectValid?: boolean;
  readonly candidates: readonly {
    readonly url: string;
    readonly expected: boolean;
  }[];
}

const corpus = JSON.parse(
  readFileSync(new URL('../../../../fixtures/patterns/corpus.json', import.meta.url), 'utf8'),
) as PatternCorpus;

test('implements RFC 9842 Sections 2.1.1 and 2.2.2 for the whole pattern corpus', () => {
  for (const patternCase of corpus.cases) {
    const expectedValid = patternCase.expectValid ?? true;
    assert.equal(
      isValidMatchPattern(patternCase.pattern, patternCase.dictionaryUrl),
      expectedValid,
      `${patternCase.id}: validity`,
    );

    const dictionary = parseDictionary(patternCase.pattern);
    for (const candidate of patternCase.candidates) {
      assert.equal(
        requestMatchesDictionary({
          dictionary,
          dictionaryUrl: patternCase.dictionaryUrl,
          requestUrl: candidate.url,
          requestDestination: 'document',
        }),
        candidate.expected,
        `${patternCase.id}: ${candidate.url}`,
      );
    }
  }
});

test('applies match-dest only when the client supports request destinations', () => {
  const dictionary = parseDictionary('/app/*', ['script']);
  const base = {
    dictionary,
    dictionaryUrl: 'https://example.com/dictionary',
    requestUrl: 'https://example.com/app/main.js',
  } as const;

  assert.equal(requestMatchesDictionary({ ...base, requestDestination: 'script' }), true);
  assert.equal(requestMatchesDictionary({ ...base, requestDestination: 'document' }), false);
  assert.equal(requestMatchesDictionary({ ...base, requestDestination: null }), true);
  assert.equal(
    requestMatchesDictionary({
      ...base,
      dictionary: parseDictionary('/app/*', []),
      requestDestination: 'document',
    }),
    true,
  );
});

test('compares normalised HTTP origins before consulting the pattern', () => {
  const dictionary = parseDictionary('/*');
  const base = {
    dictionary,
    dictionaryUrl: 'https://EXAMPLE.com:443/dictionary',
    requestDestination: 'document',
  } as const;

  assert.equal(
    requestMatchesDictionary({ ...base, requestUrl: 'https://example.com/asset.js' }),
    true,
  );
  assert.equal(
    requestMatchesDictionary({ ...base, requestUrl: 'https://example.com:8443/asset.js' }),
    false,
  );
  assert.equal(
    requestMatchesDictionary({ ...base, requestUrl: 'http://example.com/asset.js' }),
    false,
  );
  assert.equal(
    requestMatchesDictionary({ ...base, requestUrl: 'not a URL' }),
    false,
  );
  assert.equal(
    requestMatchesDictionary({
      ...base,
      dictionaryUrl: 'data:text/plain,dictionary',
      requestUrl: 'data:text/plain,asset',
    }),
    false,
  );
});

test('probes every corpus cross-origin escape shape against the compiled pattern', () => {
  const probes = [
    {
      match: '/../*',
      dictionaryUrl: 'https://example.com/app/dictionary',
      candidateUrls: ['https://example.com/x', 'https://other.example/x'],
      expected: [],
    },
    {
      match: 'https://evil.example/*',
      dictionaryUrl: 'https://example.com/dictionary',
      candidateUrls: ['https://example.com/x', 'https://evil.example/x'],
      expected: ['https://evil.example/x'],
    },
    {
      match: '//evil.example/*',
      dictionaryUrl: 'https://example.com/dictionary',
      candidateUrls: ['https://example.com/x', 'https://evil.example/x'],
      expected: [],
    },
    {
      match: 'https://*.example.com/*',
      dictionaryUrl: 'https://www.example.com/dictionary',
      candidateUrls: ['https://www.example.com/x', 'https://cdn.example.com/x'],
      expected: ['https://cdn.example.com/x'],
    },
  ] as const;

  for (const probe of probes) {
    assert.deepEqual(findCrossOriginEscape(probe), probe.expected, probe.match);
  }

  assert.deepEqual(
    findCrossOriginEscape({
      match: '/*',
      dictionaryUrl: 'https://example.com/dictionary',
      candidateUrls: ['https://example.com/x', 'https://evil.example/x'],
    }),
    [],
  );
  assert.deepEqual(
    findCrossOriginEscape({
      match: '/app/(\\d+)',
      dictionaryUrl: 'https://example.com/dictionary',
      candidateUrls: ['https://example.com/x', 'https://evil.example/x'],
    }),
    [],
  );
});

test('proves origin confinement from the normalised pattern components', () => {
  assert.equal(
    matchPatternCoversOnlyDictionaryOrigin(
      '/assets/*',
      'https://example.com/dictionary',
    ),
    true,
  );
  assert.equal(
    matchPatternCoversOnlyDictionaryOrigin(
      '/*',
      'https://[::1]/dictionary',
    ),
    true,
  );
  assert.equal(
    matchPatternCoversOnlyDictionaryOrigin(
      'https://example.com:*/foo',
      'https://example.com/dictionary',
    ),
    false,
  );
  assert.equal(
    matchPatternCoversOnlyDictionaryOrigin(
      'https://*.example.com/*',
      'https://www.example.com/dictionary',
    ),
    false,
  );
});

test('selection gives a matching destination first and reports the loser rule', () => {
  const general = candidate('general', '/*', [], 20);
  const destination = candidate('destination', '/asset.js', ['script'], 10);
  const result = selectDictionary({
    candidates: [general, destination],
    requestUrl: 'https://example.com/asset.js',
    requestDestination: 'script',
  });

  assert.equal(result.selected, destination);
  assert.deepEqual(result.rejected, [
    { candidate: general, reason: 'match-dest-precedence' },
  ]);
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.checks, [{
    id: 'SELECTION_PRECEDENCE',
    status: 'pass',
    findings: [],
  }]);
});

test('selection uses longest match when destination precedence is equivalent', () => {
  const recentShort = candidate('short', '/*', [], 20);
  const oldLong = candidate('long', '/asset.js', [], 10);
  const result = selectDictionary({
    candidates: [recentShort, oldLong],
    requestUrl: 'https://example.com/asset.js',
    requestDestination: 'script',
  });

  assert.equal(result.selected, oldLong);
  assert.deepEqual(result.rejected, [
    { candidate: recentShort, reason: 'shorter-match' },
  ]);
});

test('selection uses fetch recency last', () => {
  const old = candidate('old', '/asset.js', [], 10);
  const recent = candidate('recent', '/asset.js', [], 20);
  const result = selectDictionary({
    candidates: [old, recent],
    requestUrl: 'https://example.com/asset.js',
    requestDestination: 'script',
  });

  assert.equal(result.selected, recent);
  assert.deepEqual(result.rejected, [{ candidate: old, reason: 'less-recent' }]);
});

test('selection rejects losers best first and excludes dictionaries that do not match', () => {
  const destinationWinner = candidate('winner', '/asset.js', ['script'], 30);
  const destinationOlder = candidate('destination-older', '/asset.js', ['script'], 20);
  const longNoDestination = candidate('long-no-dest', '/asset.js', [], 40);
  const shortNoDestination = candidate('short-no-dest', '/*', [], 50);
  const noMatch = candidate('no-match', '/other/*', ['script'], 60);
  const result = selectDictionary({
    candidates: [
      shortNoDestination,
      noMatch,
      longNoDestination,
      destinationOlder,
      destinationWinner,
    ],
    requestUrl: 'https://example.com/asset.js',
    requestDestination: 'script',
  });

  assert.equal(result.selected, destinationWinner);
  assert.deepEqual(
    result.rejected.map(({ candidate: rejected, reason }) => [
      rejected.metadata.hashBase64,
      reason,
    ]),
    [
      ['destination-older', 'less-recent'],
      ['long-no-dest', 'match-dest-precedence'],
      ['short-no-dest', 'match-dest-precedence'],
    ],
  );
});

test('a client without destinations does not give match-dest precedence', () => {
  const destination = candidate('destination', '/*', ['script'], 10);
  const recent = candidate('recent', '/*', [], 20);
  const result = selectDictionary({
    candidates: [destination, recent],
    requestUrl: 'https://example.com/asset.js',
    requestDestination: null,
  });

  assert.equal(result.selected, recent);
  assert.deepEqual(result.rejected, [
    { candidate: destination, reason: 'less-recent' },
  ]);
});

test('selection excludes unusable regexp patterns and produces UAD_MATCH_NO_REGEXP', () => {
  const invalid = candidate('invalid', '/asset/:id(\\d+)', [], 20);
  const valid = candidate('valid', '/asset/*', [], 10);
  const result = selectDictionary({
    candidates: [invalid, valid],
    requestUrl: 'https://example.com/asset/123',
    requestDestination: 'script',
  });

  assert.equal(result.selected, valid);
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0]?.code, 'UAD_MATCH_NO_REGEXP');
  assert.equal(result.findings[0]?.subject?.url, 'https://example.com/invalid');
  const finding = result.findings[0];
  assert.equal(finding?.kind, 'conformance');
  if (finding?.kind === 'conformance') assert.equal(finding.rfc.section, '2.1.1');
});

test('PIPELINE_MATCH_COVERS_BUILD evaluates every intended build output', () => {
  const dictionary = parseDictionary('/static/app.*.js');
  const buildOutputs = [
    'https://example.com/static/app.a1b2c3d4.js',
    'https://example.com/static/app.e5f6a7b8.js',
    'https://example.com/static/app.01234567.js',
  ];

  const passing = validatePipelineMatchCoverage({
    dictionary,
    dictionaryUrl: 'https://example.com/static/dictionary',
    outputUrls: buildOutputs,
    requestDestination: 'script',
  });
  assert.deepEqual(passing.unmatchedUrls, []);
  assert.deepEqual(passing.checks, [{
    id: 'PIPELINE_MATCH_COVERS_BUILD',
    status: 'pass',
    findings: [],
  }]);

  const failing = validatePipelineMatchCoverage({
    dictionary,
    dictionaryUrl: 'https://example.com/static/dictionary',
    outputUrls: [
      ...buildOutputs,
      'https://example.com/static/app-a1b2c3d4.js',
    ],
    requestDestination: 'script',
  });
  assert.deepEqual(failing.unmatchedUrls, [
    'https://example.com/static/app-a1b2c3d4.js',
  ]);
  assert.equal(failing.findings[0]?.code, 'PIPELINE_MATCH_COVERS_BUILD');
  assert.deepEqual(failing.checks, [{
    id: 'PIPELINE_MATCH_COVERS_BUILD',
    status: 'fail',
    findings: [0],
  }]);
});

function parseDictionary(match: string, matchDest: readonly string[] = []): UseAsDictionary {
  const serialisedMatch = match.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
  const destinationMember =
    matchDest.length === 0
      ? ''
      : `, match-dest=(${matchDest.map((value) => `"${value}"`).join(' ')})`;
  const parsed = parseUseAsDictionary(`match="${serialisedMatch}"${destinationMember}`);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) throw new Error(`test dictionary did not parse: ${match}`);
  return parsed.value;
}

function candidate(
  name: string,
  match: string,
  matchDest: readonly string[],
  fetchedAtOrdinal: number,
) {
  const metadata: DictionaryMetadata = {
    source: { kind: 'memory' },
    hash: new Uint8Array(32),
    hashBase64: name,
    byteLength: 0,
    removedContentEncoding: null,
    useAsDictionary: parseDictionary(match, matchDest),
    url: `https://example.com/${name}`,
  };
  return { metadata, fetchedAtOrdinal };
}
