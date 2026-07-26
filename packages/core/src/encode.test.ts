import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';

import { parseFramedHeader } from './framing/framed.js';
import { digestsEqual, sha256 } from './hash/sha256.js';
import type { DictionaryEncoding } from './spec/constants.js';
import { encodeStream, measureBaselines } from './encode.js';

const textEncoder = new TextEncoder();
const dictionary = textEncoder.encode(
  'const shared = { name: "compdict", format: "dictionary" };\n'.repeat(160),
);
const input = textEncoder.encode(
  'const shared = { name: "compdict", format: "delta" };\n'.repeat(160),
);

for (const encoding of ['dcb', 'dcz'] as const) {
  test(`encodeStream emits a verified complete ${encoding} stream`, async () => {
    const result = await encodeStream(input, {
      encoding,
      dictionary,
      quality: encoding === 'dcb' ? 4 : 3,
    });

    assert.equal(result.encoding, encoding);
    assert.equal(result.inputByteLength, input.byteLength);
    assert.equal(result.outputByteLength, result.stream.byteLength);
    assert.equal(result.verified, true);
    assert.equal(
      result.checks.find((check) => check.id === 'STREAM_ROUND_TRIP')?.status,
      'pass',
    );
    assert.deepEqual(result.checks.at(-1), {
      id: 'ENCODE_COST',
      status: 'pass',
      findings: [result.findings.length - 1],
    });
    assert.ok(result.encodeMs >= 0);
    assert.deepEqual(result.dictionaryHash, sha256(dictionary));

    const parsed = parseFramedHeader(result.stream, encoding);
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.ok(digestsEqual(parsed.value.dictionaryHash, sha256(dictionary)));
    assert.equal(parsed.value.encoding, encoding);

    const cost = result.findings.find(
      (finding) =>
        finding.kind === 'conformance' && finding.check === 'ENCODE_COST',
    );
    assert.ok(cost);
    assert.equal(cost.kind, 'conformance');
    if (cost.kind !== 'conformance') return;
    assert.equal(cost.severity, 'info');
    assert.equal(cost.rfc.section, '1');
    assert.equal(cost.data?.encoding, encoding);
  });
}

test('encodeStream can explicitly skip verification', async () => {
  const result = await encodeStream(input, {
    encoding: 'dcb',
    dictionary,
    quality: 4,
    verify: false,
  });

  assert.equal(result.verified, null);
  assert.deepEqual(
    result.findings.map((finding) => finding.code),
    ['ENCODE_COST'],
  );
  assert.deepEqual(result.checks, [
    {
      id: 'ENCODE_COST',
      status: 'pass',
      findings: [0],
    },
  ]);
});

test('encodeStream preserves an explicit conformant window', async () => {
  for (const [encoding, windowLog] of [
    ['dcb', 23],
    ['dcz', 23],
  ] as const satisfies readonly [DictionaryEncoding, number][]) {
    const result = await encodeStream(input, {
      encoding,
      dictionary,
      quality: encoding === 'dcb' ? 4 : 3,
      windowLog,
    });

    assert.equal(result.windowInfo.windowLog, windowLog);
    assert.equal(result.verified, true);
  }
});

test('encodeStream verifies diagnostic oversized-window output', async () => {
  const result = await encodeStream(input, {
    encoding: 'dcb',
    dictionary,
    quality: 4,
    windowLog: 25,
  });

  assert.equal(result.verified, true);
  assert.ok(
    result.findings.some(
      (finding) =>
        finding.kind === 'conformance' &&
        finding.check === 'STREAM_WINDOW_WITHIN_LIMIT',
    ),
  );
});

test('measureBaselines measures bundled br and zstd plus node gzip', async () => {
  const measurements = await measureBaselines(input, { quality: 4 });

  assert.deepEqual(
    measurements.map((measurement) => measurement.encoding),
    ['br', 'zstd', 'gzip'],
  );
  for (const measurement of measurements) {
    assert.ok(measurement.byteLength > 0);
    assert.ok(measurement.encodeMs >= 0);
  }
  assert.equal(
    measurements.find((measurement) => measurement.encoding === 'gzip')
      ?.byteLength,
    gzipSync(input, { level: 4 }).byteLength,
  );
});

test('measureBaselines honours selection and order', async () => {
  const measurements = await measureBaselines(input, {
    encodings: ['gzip', 'br'],
    quality: 3,
  });

  assert.deepEqual(
    measurements.map((measurement) => measurement.encoding),
    ['gzip', 'br'],
  );
});

test('measureBaselines accepts an empty comparison set', async () => {
  assert.deepEqual(
    await measureBaselines(input, { encodings: [] }),
    [],
  );
});

test('measureBaselines rejects unknown encodings', async () => {
  await assert.rejects(
    measureBaselines(input, { encodings: ['deflate'] }),
    /unsupported baseline encoding "deflate"/,
  );
});
