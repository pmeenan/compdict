import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadEncoder } from '../codec/registry.js';
import { buildFramedHeader } from '../framing/framed.js';
import { sha256 } from '../hash/sha256.js';
import {
  DCZ_HEADER_LENGTH,
  type DictionaryEncoding,
} from '../spec/constants.js';
import type { CheckId } from '../spec/checks.js';
import { validateStream } from './stream.js';

const textEncoder = new TextEncoder();
const dictionary = textEncoder.encode(
  'export function render(value) { return `<p>${value}</p>`; }\n'.repeat(120),
);
const original = textEncoder.encode(
  'export function render(value) { return `<h1>${value}</h1>`; }\n'.repeat(120),
);

async function makeStream(
  encoding: DictionaryEncoding,
  windowLog?: number,
): Promise<Uint8Array> {
  const encoder = await loadEncoder(encoding);
  const payload = await encoder.encode(original, {
    dictionary,
    quality: encoding === 'dcb' ? 4 : 3,
    ...(windowLog === undefined ? {} : { windowLog }),
  });
  return concat(
    buildFramedHeader(encoding, sha256(dictionary)),
    payload.output,
  );
}

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const length = parts.reduce((total, part) => total + part.byteLength, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

function failedChecks(
  result: Awaited<ReturnType<typeof validateStream>>,
): readonly CheckId[] {
  return result.checks
    .filter((check) => check.status === 'fail' || check.status === 'warn')
    .map((check) => check.id);
}

function check(
  result: Awaited<ReturnType<typeof validateStream>>,
  id: CheckId,
) {
  const value = result.checks.find((candidate) => candidate.id === id);
  assert.ok(value, `missing check ${id}`);
  return value;
}

for (const encoding of ['dcb', 'dcz'] as const) {
  test(`validateStream accepts and round-trips a valid ${encoding} stream`, async () => {
    const stream = await makeStream(encoding);
    const result = await validateStream({
      stream,
      dictionary,
      original,
      expectedEncoding: encoding,
    });

    assert.equal(result.encoding, encoding);
    assert.equal(result.header?.encoding, encoding);
    assert.ok(result.windowInfo);
    assert.equal(result.frameWindows.length, 1);
    assert.deepEqual(result.decoded, original);
    assert.equal(result.decodedByteLength, original.byteLength);
    assert.deepEqual(result.findings, []);
    assert.deepEqual(
      result.checks.map((item) => [item.id, item.status]),
      [
        ['STREAM_MAGIC_VALID', 'pass'],
        ['STREAM_HEADER_COMPLETE', 'pass'],
        ['STREAM_HASH_MATCHES_DICTIONARY', 'pass'],
        ['STREAM_PAYLOAD_PRESENT', 'pass'],
        ['STREAM_WINDOW_WITHIN_LIMIT', 'pass'],
        ['STREAM_DECODES', 'pass'],
        ['STREAM_NO_TRAILING_GARBAGE', 'pass'],
        ['STREAM_ROUND_TRIP', 'pass'],
      ],
    );
  });
}

test('validateStream reports invalid magic and skips dependent checks', async () => {
  const stream = (await makeStream('dcb')).slice();
  stream[0] = 0;
  const result = await validateStream({
    stream,
    dictionary,
    original,
    expectedEncoding: 'dcb',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_MAGIC_VALID']);
  assert.equal(result.encoding, null);
  assert.equal(result.header, null);
  assert.equal(check(result, 'STREAM_HEADER_COMPLETE').status, 'skip');
  assert.match(
    check(result, 'STREAM_HEADER_COMPLETE').skipReason ?? '',
    /magic/,
  );
});

test('validateStream attributes a short invalid prefix to magic', async () => {
  const result = await validateStream({
    stream: Uint8Array.of(0),
    expectedEncoding: 'dcb',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_MAGIC_VALID']);
  assert.equal(check(result, 'STREAM_HEADER_COMPLETE').status, 'skip');
});

test('validateStream attributes a valid partial prefix to header completeness', async () => {
  const result = await validateStream({
    stream: Uint8Array.of(0xff),
    expectedEncoding: 'dcb',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_HEADER_COMPLETE']);
  assert.equal(result.encoding, 'dcb');
  assert.equal(check(result, 'STREAM_MAGIC_VALID').status, 'pass');
});

test('validateStream treats an empty stream as an incomplete unidentified header', async () => {
  const result = await validateStream({ stream: new Uint8Array() });

  assert.deepEqual(failedChecks(result), ['STREAM_HEADER_COMPLETE']);
  assert.equal(result.encoding, null);
  assert.equal(check(result, 'STREAM_MAGIC_VALID').status, 'pass');
});

test('validateStream reports an incomplete fixed header without decoding', async () => {
  const stream = await makeStream('dcb');
  const result = await validateStream({
    stream: stream.subarray(0, 35),
    dictionary,
    expectedEncoding: 'dcb',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_HEADER_COMPLETE']);
  assert.equal(result.encoding, 'dcb');
  assert.equal(check(result, 'STREAM_HASH_MATCHES_DICTIONARY').status, 'skip');
  assert.equal(check(result, 'STREAM_DECODES').status, 'skip');
});

test('validateStream checks the digest in a complete header with no payload', async () => {
  const stream = await makeStream('dcb');
  const result = await validateStream({
    stream: stream.subarray(0, 36),
    dictionary,
    expectedEncoding: 'dcb',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_PAYLOAD_PRESENT']);
  assert.equal(check(result, 'STREAM_HASH_MATCHES_DICTIONARY').status, 'pass');
  assert.equal(check(result, 'STREAM_WINDOW_WITHIN_LIMIT').status, 'skip');
  assert.equal(check(result, 'STREAM_DECODES').status, 'skip');
});

test('validateStream continues through a dictionary hash mismatch', async () => {
  const stream = (await makeStream('dcb')).slice();
  stream[4] = stream[4]! ^ 0xff;
  const result = await validateStream({
    stream,
    dictionary,
    original,
    expectedEncoding: 'dcb',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_HASH_MATCHES_DICTIONARY']);
  assert.equal(check(result, 'STREAM_DECODES').status, 'pass');
  assert.equal(check(result, 'STREAM_ROUND_TRIP').status, 'pass');
});

test('validateStream diagnoses an oversized dcb window before decoding it', async () => {
  const result = await validateStream({
    stream: await makeStream('dcb', 25),
    dictionary,
    original,
    expectedEncoding: 'dcb',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_WINDOW_WITHIN_LIMIT']);
  assert.equal(result.windowInfo?.windowLog, 25);
  assert.equal(check(result, 'STREAM_DECODES').status, 'pass');
  assert.equal(check(result, 'STREAM_ROUND_TRIP').status, 'pass');
});

test('validateStream diagnoses an oversized dcz window before decoding it', async () => {
  const result = await validateStream({
    stream: await makeStream('dcz', 28),
    dictionary,
    original,
    expectedEncoding: 'dcz',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_WINDOW_WITHIN_LIMIT']);
  assert.equal(result.windowInfo?.windowLog, 28);
  assert.equal(check(result, 'STREAM_DECODES').status, 'pass');
  assert.equal(check(result, 'STREAM_ROUND_TRIP').status, 'pass');
});

test('validateStream reports a truncated payload as a decode failure', async () => {
  const stream = await makeStream('dcb');
  const result = await validateStream({
    stream: stream.subarray(0, stream.byteLength - 2),
    dictionary,
    original,
    expectedEncoding: 'dcb',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_DECODES']);
  assert.equal(check(result, 'STREAM_WINDOW_WITHIN_LIMIT').status, 'pass');
  assert.equal(check(result, 'STREAM_NO_TRAILING_GARBAGE').status, 'skip');
  assert.equal(check(result, 'STREAM_ROUND_TRIP').status, 'skip');
});

for (const encoding of ['dcb', 'dcz'] as const) {
  test(`one trailing byte trips only STREAM_NO_TRAILING_GARBAGE for ${encoding}`, async () => {
    const trailingByte = encoding === 'dcz' ? 0x28 : 0xaa;
    const stream = concat(
      await makeStream(encoding),
      Uint8Array.of(trailingByte),
    );
    const result = await validateStream({
      stream,
      dictionary,
      original,
      expectedEncoding: encoding,
    });

    assert.deepEqual(failedChecks(result), ['STREAM_NO_TRAILING_GARBAGE']);
    assert.equal(check(result, 'STREAM_NO_TRAILING_GARBAGE').status, 'warn');
    assert.equal(check(result, 'STREAM_ROUND_TRIP').status, 'pass');
    assert.deepEqual(result.decoded, original);
  });
}

test('validateStream checks every dcz frame and diagnoses an oversized later frame', async () => {
  const first = await makeStream('dcz', 23);
  const second = await makeStream('dcz', 28);
  const stream = concat(
    first.subarray(0, DCZ_HEADER_LENGTH),
    first.subarray(DCZ_HEADER_LENGTH),
    second.subarray(DCZ_HEADER_LENGTH),
  );
  const result = await validateStream({
    stream,
    dictionary,
    original: concat(original, original),
    expectedEncoding: 'dcz',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_WINDOW_WITHIN_LIMIT']);
  assert.equal(result.frameWindows.length, 2);
  assert.equal(result.windowInfo?.windowLog, 28);
  assert.equal(check(result, 'STREAM_DECODES').status, 'pass');
  assert.equal(check(result, 'STREAM_NO_TRAILING_GARBAGE').status, 'pass');
  assert.equal(check(result, 'STREAM_ROUND_TRIP').status, 'pass');
});

test('validateStream reports wrong decoded content only at round-trip', async () => {
  const wrongOriginal = original.slice();
  wrongOriginal[0] = wrongOriginal[0]! ^ 0xff;
  const result = await validateStream({
    stream: await makeStream('dcb'),
    dictionary,
    original: wrongOriginal,
    expectedEncoding: 'dcb',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_ROUND_TRIP']);
  assert.match(result.findings[0]?.detail ?? '', /byte 0/);
});

test('validateStream skips dictionary-dependent checks with reasons', async () => {
  const result = await validateStream({
    stream: await makeStream('dcb'),
    original,
    expectedEncoding: 'dcb',
  });

  for (const id of [
    'STREAM_HASH_MATCHES_DICTIONARY',
    'STREAM_DECODES',
    'STREAM_NO_TRAILING_GARBAGE',
    'STREAM_ROUND_TRIP',
  ] as const) {
    const item = check(result, id);
    assert.equal(item.status, 'skip');
    assert.ok(item.skipReason);
  }
  assert.equal(check(result, 'STREAM_WINDOW_WITHIN_LIMIT').status, 'pass');
});

test('validateStream rejects a dcz window above the absolute ceiling without a dictionary', async () => {
  const result = await validateStream({
    stream: await makeStream('dcz', 28),
    expectedEncoding: 'dcz',
  });

  assert.deepEqual(failedChecks(result), ['STREAM_WINDOW_WITHIN_LIMIT']);
  assert.equal(check(result, 'STREAM_DECODES').status, 'skip');
});

test('validateStream turns the decoded output cap into a decode finding', async () => {
  const result = await validateStream({
    stream: await makeStream('dcb'),
    dictionary,
    original,
    expectedEncoding: 'dcb',
    maxOutputBytes: original.byteLength - 1,
  });

  assert.deepEqual(failedChecks(result), ['STREAM_DECODES']);
  assert.match(result.findings[0]?.detail ?? '', /maxOutputBytes/);
});

test('validateStream rejects an invalid caller-supplied output cap', async () => {
  await assert.rejects(
    validateStream({
      stream: await makeStream('dcb'),
      dictionary,
      maxOutputBytes: -1,
    }),
    /maxOutputBytes must be a non-negative safe integer/,
  );
});

test('every stream finding carries its check id and an RFC citation', async () => {
  const stream = (await makeStream('dcb')).slice();
  stream[4] = stream[4]! ^ 0xff;
  const result = await validateStream({
    stream: concat(stream, Uint8Array.of(0xaa)),
    dictionary,
    original,
    expectedEncoding: 'dcb',
  });

  for (const finding of result.findings) {
    assert.equal(finding.kind, 'conformance');
    if (finding.kind !== 'conformance') continue;
    assert.equal(finding.code, finding.check);
    assert.equal(finding.rfc.rfc, 'RFC 9842');
    assert.match(finding.rfc.url, /rfc9842/);
  }
});
