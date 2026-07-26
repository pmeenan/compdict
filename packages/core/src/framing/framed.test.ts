import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  DCB_HEADER_LENGTH,
  DCB_MAGIC,
  DCZ_HEADER_LENGTH,
  DCZ_MAGIC,
} from '../spec/constants.js';
import {
  buildFramedHeader,
  parseFramedHeader,
  readBrotliWindow,
  readZstdWindows,
  sniffEncoding,
} from './framed.js';

const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd] as const;

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((length, part) => length + part.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function bytes(...values: readonly number[]): Uint8Array {
  return Uint8Array.from(values);
}

function hashBytes(): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, index) => index);
}

function emptyZstdFrame(windowLog: number, mantissa = 0): Uint8Array {
  const descriptor = ((windowLog - 10) << 3) | mantissa;
  // Descriptor 0: no FCS, not single segment, no checksum, no dictionary ID.
  // The last three bytes are a final, empty Raw_Block.
  return bytes(...ZSTD_MAGIC, 0, descriptor, 1, 0, 0);
}

function singleSegmentFrame(
  frameContentSize: number,
  dictionaryId?: number,
): Uint8Array {
  if (frameContentSize > 255) {
    throw new RangeError('test helper only encodes a one-byte FCS');
  }
  const hasDictionaryId = dictionaryId !== undefined;
  const descriptor = 0x20 | (hasDictionaryId ? 0x01 : 0);
  return bytes(
    ...ZSTD_MAGIC,
    descriptor,
    ...(hasDictionaryId ? [dictionaryId] : []),
    frameContentSize,
    1,
    0,
    0,
  );
}

test('sniffEncoding identifies the encoding without validating the dcz size', () => {
  assert.equal(sniffEncoding(bytes(...DCB_MAGIC)), 'dcb');
  assert.equal(sniffEncoding(bytes(...DCZ_MAGIC)), 'dcz');
  assert.equal(
    sniffEncoding(bytes(...DCZ_MAGIC.slice(0, 4), 0xff, 0xff, 0xff, 0xff)),
    'dcz',
  );
  assert.equal(sniffEncoding(bytes(0xff, 0x44, 0x43)), null);
  assert.equal(sniffEncoding(bytes(0, 1, 2, 3)), null);
});

for (const encoding of ['dcb', 'dcz'] as const) {
  test(`buildFramedHeader and parseFramedHeader round-trip ${encoding}`, () => {
    const hash = hashBytes();
    const header = buildFramedHeader(encoding, hash);
    const stream = concat(header, bytes(0xaa));
    const result = parseFramedHeader(stream);

    assert.equal(result.ok, true);
    if (!result.ok) return;

    const expectedLength =
      encoding === 'dcb' ? DCB_HEADER_LENGTH : DCZ_HEADER_LENGTH;
    assert.equal(result.value.encoding, encoding);
    assert.equal(result.value.headerLength, expectedLength);
    assert.equal(result.value.payloadOffset, expectedLength);
    assert.deepEqual(result.value.dictionaryHash, hash);
    assert.equal(
      result.value.dictionaryHashBase64,
      Buffer.from(hash).toString('base64'),
    );

    hash.fill(0xff);
    assert.equal(result.value.dictionaryHash[0], 0);
  });
}

test('buildFramedHeader rejects a digest that is not 32 bytes', () => {
  assert.throws(
    () => buildFramedHeader('dcb', new Uint8Array(31)),
    /dictionary hash must be 32 bytes, got 31/,
  );
});

test('parseFramedHeader reports a short unidentified prefix', () => {
  const result = parseFramedHeader(bytes(0xff));
  assert.deepEqual(result, {
    ok: false,
    error: { kind: 'truncated-header', available: 1, required: 4 },
  });

  const invalid = parseFramedHeader(bytes(0x00));
  assert.deepEqual(invalid, {
    ok: false,
    error: { kind: 'unknown-magic', leadingBytes: bytes(0x00) },
  });
});

test('parseFramedHeader reports encoding-specific truncated headers', () => {
  const dcb = parseFramedHeader(bytes(...DCB_MAGIC, 1, 2, 3));
  assert.deepEqual(dcb, {
    ok: false,
    error: {
      kind: 'truncated-header',
      available: 7,
      required: DCB_HEADER_LENGTH,
    },
  });

  const dcz = parseFramedHeader(bytes(...DCZ_MAGIC, 1, 2, 3));
  assert.deepEqual(dcz, {
    ok: false,
    error: {
      kind: 'truncated-header',
      available: 11,
      required: DCZ_HEADER_LENGTH,
    },
  });
});

test('parseFramedHeader reports unknown magic and copies the leading bytes', () => {
  const input = bytes(0, 1, 2, 3, 4, 5, 6, 7, 8);
  const result = parseFramedHeader(input);
  assert.equal(result.ok, false);
  if (result.ok || result.error.kind !== 'unknown-magic') return;

  assert.deepEqual(result.error.leadingBytes, bytes(0, 1, 2, 3, 4, 5, 6, 7));
  input[0] = 0xff;
  assert.equal(result.error.leadingBytes[0], 0);
});

test('parseFramedHeader reports a malformed dcz size field', () => {
  const malformed = concat(
    bytes(...DCZ_MAGIC.slice(0, 4), 31, 0, 0, 0),
    hashBytes(),
    bytes(1),
  );
  const result = parseFramedHeader(malformed);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.kind, 'malformed-header');
});

test('parseFramedHeader rejects an intact header with no payload', () => {
  for (const encoding of ['dcb', 'dcz'] as const) {
    assert.deepEqual(
      parseFramedHeader(buildFramedHeader(encoding, hashBytes())),
      { ok: false, error: { kind: 'empty-payload' } },
    );
  }
});

test('parseFramedHeader does not accommodate the wrong expected encoding', () => {
  const dcz = concat(buildFramedHeader('dcz', hashBytes()), bytes(1));
  const result = parseFramedHeader(dcz, 'dcb');
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.kind, 'unknown-magic');
});

test('readBrotliWindow decodes every RFC 7932 Section 9.1 WBITS code', () => {
  const codes = [
    [10, 0x21],
    [11, 0x31],
    [12, 0x41],
    [13, 0x51],
    [14, 0x61],
    [15, 0x71],
    [16, 0x00],
    [17, 0x01],
    [18, 0x03],
    [19, 0x05],
    [20, 0x07],
    [21, 0x09],
    [22, 0x0b],
    [23, 0x0d],
    [24, 0x0f],
  ] as const;

  for (const [windowLog, encoded] of codes) {
    assert.deepEqual(
      readBrotliWindow(bytes(encoded)),
      { windowLog, windowBytes: 2 ** windowLog - 16 },
      `WBITS ${String(windowLog)}`,
    );
  }
});

test('readBrotliWindow recognises the large-window marker for diagnostics', () => {
  assert.deepEqual(
    readBrotliWindow(bytes(0x11, 25)),
    { windowLog: 25, windowBytes: 2 ** 25 - 16 },
  );
  assert.deepEqual(
    readBrotliWindow(bytes(0x11, 30)),
    { windowLog: 30, windowBytes: 2 ** 30 - 16 },
  );
  assert.equal(readBrotliWindow(bytes(0x11)), null);
  assert.equal(readBrotliWindow(bytes(0x91, 25)), null);
});

test('readBrotliWindow matches prefixes emitted at known lgwin values', () => {
  // Produced by the pinned Brotli encoder at quality 5. Bits after WBITS share
  // the byte with the first meta-block header, so these exercise real prefixes
  // rather than zero-padded copies of the RFC table.
  for (const [windowLog, prefix] of [
    [10, [0xa1, 0x7a]],
    [16, [0xea, 0x79]],
    [17, [0x81, 0x7a]],
    [18, [0x53, 0xcf]],
    [23, [0x5d, 0xcf]],
    [24, [0x5f, 0xcf]],
    [25, [0x11, 0x59]],
  ] as const) {
    assert.deepEqual(readBrotliWindow(bytes(...prefix)), {
      windowLog,
      windowBytes: 2 ** windowLog - 16,
    });
  }
});

test('readBrotliWindow returns null for short and invalid input', () => {
  assert.equal(readBrotliWindow(new Uint8Array()), null);
  assert.equal(readBrotliWindow(bytes(0x11, 9)), null);
  assert.equal(readBrotliWindow(bytes(0x11, 31)), null);
});

test('readZstdWindows reads frames produced at known windowLog values', () => {
  // Generated with zstd 1.5.5:
  //   printf 'hello known window\n' | zstd --long=N --no-check -q -c
  // Keeping the actual encoder output here cross-checks the frame traversal as
  // well as the Window_Descriptor calculation.
  const payload = bytes(
    0x99, 0x00, 0x00,
    0x68, 0x65, 0x6c, 0x6c, 0x6f, 0x20, 0x6b, 0x6e, 0x6f, 0x77,
    0x6e, 0x20, 0x77, 0x69, 0x6e, 0x64, 0x6f, 0x77, 0x0a,
  );

  for (const [windowLog, descriptor] of [
    [23, 0x68],
    [24, 0x70],
    [27, 0x88],
  ] as const) {
    const result = readZstdWindows(
      concat(bytes(...ZSTD_MAGIC, 0, descriptor), payload),
    );
    assert.deepEqual(result, {
      frames: [{ windowLog, windowBytes: 2 ** windowLog }],
      max: { windowLog, windowBytes: 2 ** windowLog },
      incomplete: false,
    });
  }
});

test('readZstdWindows preserves a non-power-of-two descriptor window', () => {
  const result = readZstdWindows(emptyZstdFrame(20, 5));
  assert.deepEqual(result, {
    frames: [{ windowLog: 20, windowBytes: 1_703_936 }],
    max: { windowLog: 20, windowBytes: 1_703_936 },
    incomplete: false,
  });
});

test('readZstdWindows takes a single-segment window from Frame_Content_Size', () => {
  const result = readZstdWindows(singleSegmentFrame(123, 7));
  assert.deepEqual(result, {
    frames: [{ windowLog: 7, windowBytes: 123 }],
    max: { windowLog: 7, windowBytes: 123 },
    incomplete: false,
  });
});

test('readZstdWindows handles every single-segment Frame_Content_Size width', () => {
  const cases = [
    {
      descriptor: 0x20,
      encoded: [0],
      windowBytes: 0,
      windowLog: 0,
    },
    {
      descriptor: 0x60,
      encoded: [0, 0],
      windowBytes: 256,
      windowLog: 8,
    },
    {
      descriptor: 0xa0,
      encoded: [0, 0, 0, 1],
      windowBytes: 2 ** 24,
      windowLog: 24,
    },
    {
      descriptor: 0xe0,
      encoded: [0, 0, 0, 0, 1, 0, 0, 0],
      windowBytes: 2 ** 32,
      windowLog: 32,
    },
  ] as const;

  for (const { descriptor, encoded, windowBytes, windowLog } of cases) {
    const frame = bytes(
      ...ZSTD_MAGIC,
      descriptor,
      ...encoded,
      1,
      0,
      0,
    );
    assert.deepEqual(readZstdWindows(frame), {
      frames: [{ windowLog, windowBytes }],
      max: { windowLog, windowBytes },
      incomplete: false,
    });
  }
});

test('readZstdWindows skips skippable frames', () => {
  const skippable = bytes(
    0x53, 0x2a, 0x4d, 0x18,
    3, 0, 0, 0,
    9, 8, 7,
  );
  const result = readZstdWindows(
    concat(skippable, emptyZstdFrame(23), skippable, emptyZstdFrame(24)),
  );
  assert.deepEqual(result, {
    frames: [
      { windowLog: 23, windowBytes: 2 ** 23 },
      { windowLog: 24, windowBytes: 2 ** 24 },
    ],
    max: { windowLog: 24, windowBytes: 2 ** 24 },
    incomplete: false,
  });
});

test('readZstdWindows catches an oversized second frame', () => {
  const result = readZstdWindows(
    concat(emptyZstdFrame(23), emptyZstdFrame(28)),
  );
  assert.deepEqual(result, {
    frames: [
      { windowLog: 23, windowBytes: 2 ** 23 },
      { windowLog: 28, windowBytes: 2 ** 28 },
    ],
    max: { windowLog: 28, windowBytes: 2 ** 28 },
    incomplete: false,
  });
});

test('readZstdWindows marks short input and a partial later header incomplete', () => {
  assert.deepEqual(readZstdWindows(bytes(0x28)), {
    frames: [],
    max: null,
    incomplete: true,
  });

  const result = readZstdWindows(
    concat(emptyZstdFrame(23), bytes(0x28, 0xb5)),
  );
  assert.deepEqual(result, {
    frames: [{ windowLog: 23, windowBytes: 2 ** 23 }],
    max: { windowLog: 23, windowBytes: 2 ** 23 },
    incomplete: true,
  });
});

test('readZstdWindows marks truncation after a complete frame header incomplete', () => {
  const truncatedBlock = bytes(...ZSTD_MAGIC, 0, 0x68, 0x11, 0, 0, 0xaa);
  const result = readZstdWindows(truncatedBlock);
  assert.deepEqual(result, {
    frames: [{ windowLog: 23, windowBytes: 2 ** 23 }],
    max: { windowLog: 23, windowBytes: 2 ** 23 },
    incomplete: true,
  });
});

test('every generated framing fixture is rejected by fixed-header parsing', () => {
  interface FixtureManifest {
    readonly fixtures: readonly {
      readonly encoding: 'dcb' | 'dcz';
      readonly category?: string;
      readonly files: { readonly stream: string };
      readonly expect: { readonly valid: boolean };
    }[];
  }

  const fixturesUrl = new URL('../../../../fixtures/', import.meta.url);
  const manifest = JSON.parse(
    readFileSync(new URL('manifest.json', fixturesUrl), 'utf8'),
  ) as FixtureManifest;

  const framingFixtures = manifest.fixtures.filter(
    ({ category }) => category === 'framing',
  );
  assert.ok(framingFixtures.length > 0, 'fixture manifest contains no framing cases');

  for (const fixture of framingFixtures) {
    assert.equal(fixture.expect.valid, false);
    const stream = readFileSync(new URL(fixture.files.stream, fixturesUrl));
    const result = parseFramedHeader(stream, fixture.encoding);
    assert.equal(
      result.ok,
      false,
      `${fixture.files.stream} unexpectedly has a valid fixed header`,
    );
  }
});
