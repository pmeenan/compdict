import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getMember, parseDictionary, parseItem } from './structured-fields.js';

test('parses RFC 9651 Dictionary examples with Items, Inner Lists and parameters', () => {
  const parsed = parseDictionary(
    'a=(1 2), b=3, c=4;aa=bb, d=(5 6);valid, enabled, disabled=?0',
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.deepEqual(parsed.value.entries.map(([key]) => key), [
    'a',
    'b',
    'c',
    'd',
    'enabled',
    'disabled',
  ]);
  assert.deepEqual(getMember(parsed.value, 'a'), {
    kind: 'inner-list',
    items: [
      {
        kind: 'item',
        value: { type: 'integer', value: 1 },
        parameters: { entries: [] },
      },
      {
        kind: 'item',
        value: { type: 'integer', value: 2 },
        parameters: { entries: [] },
      },
    ],
    parameters: { entries: [] },
  });
  assert.deepEqual(getMember(parsed.value, 'c'), {
    kind: 'item',
    value: { type: 'integer', value: 4 },
    parameters: { entries: [['aa', { type: 'token', value: 'bb' }]] },
  });
  assert.deepEqual(getMember(parsed.value, 'enabled'), {
    kind: 'item',
    value: { type: 'boolean', value: true },
    parameters: { entries: [] },
  });
});

test('Dictionary and Parameter duplicates resolve last-wins without changing order', () => {
  const parsed = parseDictionary('a=1;x=1, b=2, a=3;x=2;x=4');
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.deepEqual(parsed.value.entries.map(([key]) => key), ['a', 'b']);
  assert.deepEqual(getMember(parsed.value, 'a'), {
    kind: 'item',
    value: { type: 'integer', value: 3 },
    parameters: { entries: [['x', { type: 'integer', value: 4 }]] },
  });
});

test('parses every RFC 9651 bare item type', () => {
  const cases = [
    ['42', { type: 'integer', value: 42 }],
    ['-4.5', { type: 'decimal', value: -4.5 }],
    ['"hello \\\\ \\"world\\""', { type: 'string', value: 'hello \\ "world"' }],
    ['foo123/456', { type: 'token', value: 'foo123/456' }],
    [':cHJldGVuZA==:', { type: 'byte-sequence', value: new Uint8Array(Buffer.from('pretend')) }],
    ['?1', { type: 'boolean', value: true }],
    ['@1659578233', { type: 'date', value: 1659578233 }],
    ['%"This is for %c3%bcsers."', { type: 'display-string', value: 'This is for üsers.' }],
  ] as const;

  for (const [source, expected] of cases) {
    const parsed = parseItem(source);
    assert.equal(parsed.ok, true, source);
    if (parsed.ok) assert.deepEqual(parsed.value.value, expected, source);
  }
});

test('Byte Sequence parsing follows RFC 9651 recipient rules for omitted padding', () => {
  const parsed = parseItem(':YQ:');
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.deepEqual(parsed.value.value, {
      type: 'byte-sequence',
      value: new Uint8Array([0x61]),
    });
  }
});

test('unknown extension values and parameters remain parseable', () => {
  const parsed = parseDictionary(
    'known="value";future-date=@1659578233;future-display=%"h%c3%a9", future=@0',
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(getMember(parsed.value, 'future'), {
    kind: 'item',
    value: { type: 'date', value: 0 },
    parameters: { entries: [] },
  });
});

test('parse errors carry the exact offset, found input and a useful expectation', () => {
  const missingQuote = parseDictionary('match="unterminated');
  assert.equal(missingQuote.ok, false);
  if (!missingQuote.ok) {
    assert.equal(missingQuote.error.offset, 19);
    assert.equal(missingQuote.error.found, 'end of input');
    assert.match(missingQuote.error.expected, /closing double quote/);
  }

  const uppercaseKey = parseDictionary('Match="/"');
  assert.equal(uppercaseKey.ok, false);
  if (!uppercaseKey.ok) {
    assert.equal(uppercaseKey.error.offset, 0);
    assert.equal(uppercaseKey.error.found, '"M"');
    assert.match(uppercaseKey.error.expected, /lowercase/);
  }

  const invalidEscape = parseItem('"bad\\n"');
  assert.equal(invalidEscape.ok, false);
  if (!invalidEscape.ok) {
    assert.equal(invalidEscape.error.offset, 5);
    assert.equal(invalidEscape.error.found, '"n"');
    assert.match(invalidEscape.error.expected, /double quote or backslash/);
  }
});

test('rejects invalid numeric bounds, Inner List separators and Display String escapes', () => {
  for (const source of [
    '1000000000000000',
    '1000000000000.1',
    '1.2345',
    '(1\t2)',
    '%"uppercase%C3%BC"',
    '%"%ff"',
  ]) {
    const parsed = source.startsWith('(')
      ? parseDictionary(`value=${source}`)
      : parseItem(source);
    assert.equal(parsed.ok, false, source);
  }
});

test('rejects non-ASCII input before parsing', () => {
  const parsed = parseItem('"ü"');
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(parsed.error.offset, 1);
    assert.match(parsed.error.expected, /ASCII/);
  }
});
