import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getAll } from './field-list.js';
import {
  parseUseAsDictionary,
  serialiseUseAsDictionary,
  validateUseAsDictionary,
} from './use-as-dictionary.js';

test('parses every RFC 9842 Section 2.1.5 example and applies defaults', () => {
  const examples = [
    ['match="/product/*", match-dest=("document")', '/product/*', ['document']],
    ['match="/app/*/main.js"', '/app/*/main.js', []],
  ] as const;

  for (const [source, match, matchDest] of examples) {
    const parsed = parseUseAsDictionary(source);
    assert.equal(parsed.ok, true, source);
    if (!parsed.ok) continue;
    assert.equal(parsed.value.match, match);
    assert.deepEqual(parsed.value.matchDest, matchDest);
    assert.equal(parsed.value.id, '');
    assert.equal(parsed.value.type, 'raw');
    assert.deepEqual(parsed.findings, []);
  }
});

test('parses values combined across repeated field lines', () => {
  const fields = [
    { name: 'Use-As-Dictionary', value: 'match="/app/*"' },
    { name: 'use-as-dictionary', value: 'id="dictionary-12345"' },
  ];
  const parsed = parseUseAsDictionary(getAll(fields, 'use-as-dictionary').join(','));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.match, '/app/*');
    assert.equal(parsed.value.id, 'dictionary-12345');
  }
});

test('ignores unknown members and parameters of every RFC 9651 type', () => {
  const parsed = parseUseAsDictionary(
    'match="/app/*";future-date=@1659578233;future-display=%"h%c3%a9", extension=@0',
  );
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.value.unknownMembers, ['extension']);
    assert.equal(parsed.value.match, '/app/*');
  }
});

test('field syntax failures are all-or-nothing and cite the parse check', () => {
  const parsed = parseUseAsDictionary('match="unterminated, id="partial"');
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal('value' in parsed, false);
    assert.equal(parsed.findings.length, 1);
    assert.equal(parsed.findings[0]!.code, 'UAD_PARSES');
    assert.match(parsed.findings[0]!.detail ?? '', /Offset \d+/);
  }
});

test('known-member constraint failures are all-or-nothing with specific checks', () => {
  const cases = [
    ['', 'UAD_MATCH_REQUIRED'],
    ['match=/app/*', 'UAD_MATCH_IS_STRING'],
    ['match="/", match-dest="document"', 'UAD_MATCH_DEST_VALID'],
    ['match="/", match-dest=(document)', 'UAD_MATCH_DEST_VALID'],
    ['match="/", id=identifier', 'UAD_ID_LENGTH'],
    ['match="/", type="raw"', 'UAD_TYPE_KNOWN'],
    [`match="/", id="${'x'.repeat(1025)}"`, 'UAD_ID_LENGTH'],
  ] as const;

  for (const [source, code] of cases) {
    const parsed = parseUseAsDictionary(source);
    assert.equal(parsed.ok, false, source);
    if (!parsed.ok) {
      assert.equal('value' in parsed, false, source);
      assert.ok(parsed.findings.some((finding) => finding.code === code), source);
    }
  }
});

test('empty match-dest is a wildcard and produces no warning', () => {
  const parsed = parseUseAsDictionary('match="/", match-dest=()');
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.value.matchDest, []);
    assert.deepEqual(parsed.findings, []);
  }
});

test('unrecognised and confused destinations produce targeted warnings', () => {
  const allUnknown = parseUseAsDictionary('match="/", match-dest=("docment")');
  assert.equal(allUnknown.ok, true);
  if (allUnknown.ok) {
    assert.deepEqual(
      allUnknown.findings.map((finding) => finding.code),
      ['UAD_MATCH_DEST_VALID', 'UAD_MATCH_DEST_ALL_UNRECOGNISED'],
    );
  }

  const mixed = parseUseAsDictionary('match="/", match-dest=("document" "future-dest")');
  assert.equal(mixed.ok, true);
  if (mixed.ok) {
    assert.deepEqual(mixed.findings.map((finding) => finding.code), [
      'UAD_MATCH_DEST_VALID',
    ]);
  }

  const emptyWord = parseUseAsDictionary('match="/", match-dest=("empty")');
  assert.equal(emptyWord.ok, true);
  if (emptyWord.ok) {
    assert.ok(
      emptyWord.findings.some((finding) => finding.code === 'UAD_MATCH_DEST_EMPTY_STRING'),
    );
  }
});

test('unknown dictionary types remain parsed but warn', () => {
  const parsed = parseUseAsDictionary('match="/", type=application/example');
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.type, 'application/example');
    assert.equal(parsed.findings.at(-1)?.code, 'UAD_TYPE_KNOWN');
    assert.equal(parsed.findings.at(-1)?.severity, 'warning');
  }
});

test('validation adds the dictionary URL and field subject to parse findings', () => {
  const parsed = parseUseAsDictionary('match=/app/*');
  const findings = validateUseAsDictionary(parsed, {
    dictionaryUrl: 'https://example.com/dictionary',
  });
  assert.equal(findings[0]?.subject?.url, 'https://example.com/dictionary');
  assert.equal(findings[0]?.subject?.header, 'use-as-dictionary');
  const matchFinding = findings.find((finding) => finding.code === 'UAD_MATCH_IS_STRING');
  assert.equal(matchFinding?.kind, 'conformance');
  if (matchFinding?.kind === 'conformance') {
    assert.equal(matchFinding.rfc.section, '2.1.1');
  }
});

test('serialises and round-trips defaults, destinations and escaped strings', () => {
  const source = {
    match: '/app/"quoted"/*',
    matchDest: ['document', ''],
    id: 'dictionary\\id',
    type: 'raw',
    unknownMembers: [],
  } as const;
  const serialised = serialiseUseAsDictionary(source);
  assert.equal(
    serialised,
    'match="/app/\\"quoted\\"/*", match-dest=("document" ""), id="dictionary\\\\id"',
  );
  const reparsed = parseUseAsDictionary(serialised);
  assert.equal(reparsed.ok, true);
  if (reparsed.ok) assert.deepEqual(reparsed.value, source);
  assert.throws(
    () =>
      serialiseUseAsDictionary({
        ...source,
        id: 'x'.repeat(1025),
      }),
    RangeError,
  );
});
