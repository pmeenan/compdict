import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sha256 } from '../hash/sha256.js';
import { base64ToBytes, bytesToBase64, bytesToHex } from '../util/base64.js';
import {
  parseAvailableDictionary,
  parseDictionaryId,
  serialiseAvailableDictionary,
  serialiseDictionaryId,
} from './available-dictionary.js';
import { getOne } from './field-list.js';

const RFC_DIGEST_BASE64 = 'pZGm1Av0IEBKARczz7exkNYsZb8LzaMrV7J32a2fFG4=';

test('parses and serialises the RFC 9842 Sections 2.2 and 2.3 examples', () => {
  const available = parseAvailableDictionary(`:${RFC_DIGEST_BASE64}:`);
  assert.equal(available.ok, true);
  if (available.ok) {
    assert.equal(available.value.length, 32);
    assert.equal(serialiseAvailableDictionary(available.value), `:${RFC_DIGEST_BASE64}:`);
  }

  const id = parseDictionaryId('"dictionary-12345"');
  assert.deepEqual(id, { ok: true, value: 'dictionary-12345' });
  assert.equal(serialiseDictionaryId('dictionary-12345'), '"dictionary-12345"');
});

test('Available-Dictionary names the common hex misencoding separately', () => {
  const hex = '00'.repeat(32);
  for (const source of [hex, `:${hex}:`]) {
    const parsed = parseAvailableDictionary(source);
    assert.equal(parsed.ok, false);
    if (!parsed.ok) {
      assert.equal(parsed.error.kind, 'hex-encoded');
      if (parsed.error.kind === 'hex-encoded') {
        assert.equal(bytesToHex(parsed.error.decoded), hex);
      }
    }
  }
});

test('Available-Dictionary rejects unpadded base64, wrong lengths and non-items', () => {
  const unpadded = parseAvailableDictionary(`:${RFC_DIGEST_BASE64.slice(0, -1)}:`);
  assert.equal(unpadded.ok, false);
  if (!unpadded.ok) assert.equal(unpadded.error.kind, 'invalid-base64');

  const wrongLength = parseAvailableDictionary(':YQ==:');
  assert.deepEqual(wrongLength, { ok: false, error: { kind: 'wrong-length', actual: 1 } });

  const token = parseAvailableDictionary(RFC_DIGEST_BASE64);
  assert.equal(token.ok, false);
  if (!token.ok) assert.equal(token.error.kind, 'not-byte-sequence');
});

test('a duplicated Available-Dictionary field remains observable', () => {
  const fields = [
    { name: 'Available-Dictionary', value: `:${RFC_DIGEST_BASE64}:` },
    { name: 'available-dictionary', value: `:${RFC_DIGEST_BASE64}:` },
  ];
  assert.equal(getOne(fields, 'available-dictionary'), undefined);
});

test('Dictionary-ID requires a String of at most 1024 decoded characters', () => {
  const bare = parseDictionaryId('dictionary-12345');
  assert.equal(bare.ok, false);
  if (!bare.ok) assert.equal(bare.error.kind, 'not-a-string');

  const tooLong = parseDictionaryId(`"${'x'.repeat(1025)}"`);
  assert.deepEqual(tooLong, { ok: false, error: { kind: 'too-long', length: 1025 } });

  const escaped = parseDictionaryId('"dictionary-\\"quoted\\""');
  assert.deepEqual(escaped, { ok: true, value: 'dictionary-"quoted"' });
});

test('base64 decoding is canonical and strict before Buffer decoding', () => {
  assert.deepEqual(base64ToBytes('YQ=='), { ok: true, value: new Uint8Array([0x61]) });
  assert.deepEqual(base64ToBytes('YQ'), { ok: false, error: { kind: 'invalid-length' } });
  assert.deepEqual(base64ToBytes('YQ==='), {
    ok: false,
    error: { kind: 'invalid-length' },
  });
  assert.deepEqual(base64ToBytes('YQ$='), {
    ok: false,
    error: { kind: 'invalid-character', index: 2 },
  });
  assert.deepEqual(base64ToBytes('YR=='), {
    ok: false,
    error: { kind: 'invalid-padding' },
  });
  assert.equal(bytesToBase64(new Uint8Array([0x61])), 'YQ==');
});

test('SHA-256 is synchronous and matches a known vector', () => {
  const digest = sha256(new TextEncoder().encode('abc'));
  assert.ok(digest instanceof Uint8Array);
  assert.equal(
    bytesToHex(digest),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('serialisers reject values outside their frozen contracts', () => {
  assert.throws(() => serialiseAvailableDictionary(new Uint8Array(31)), RangeError);
  assert.throws(() => serialiseDictionaryId('x'.repeat(1025)), RangeError);
  assert.throws(() => serialiseDictionaryId('ü'), TypeError);
});
