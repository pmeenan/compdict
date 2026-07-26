import assert from 'node:assert/strict';
import { test } from 'node:test';

import { inspectZstdWindows } from '../framing/zstd-stream.js';
import { loadZstdDecoder, loadZstdEncoder } from './zstd.js';

const textEncoder = new TextEncoder();
const dictionary = textEncoder.encode(
  'function render(item) { return `<li>${item.name}</li>`; }\n'.repeat(200),
);
const original = textEncoder.encode(
  'function render(item) { return `<li>${item.title}</li>`; }\n'.repeat(200),
);

function join(chunks: readonly Uint8Array[]): Uint8Array {
  const length = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function pseudoRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let state = 0x8765_4321;
  for (let index = 0; index < length; index += 1) {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    bytes[index] = state >>> 24;
  }
  return bytes;
}

test('Zstandard loaders are memoised independently', async () => {
  const decoderPromise = loadZstdDecoder();
  assert.strictEqual(loadZstdDecoder(), decoderPromise);
  const decoder = await decoderPromise;
  assert.strictEqual(await loadZstdDecoder(), decoder);

  const encoderPromise = loadZstdEncoder();
  assert.strictEqual(loadZstdEncoder(), encoderPromise);
  const encoder = await encoderPromise;
  assert.strictEqual(await loadZstdEncoder(), encoder);
  assert.notStrictEqual(decoder, encoder);
});

test('Zstandard round-trips with a raw prefix and leaves trailing bytes unconsumed', async () => {
  const encoder = await loadZstdEncoder();
  const decoder = await loadZstdDecoder();
  const encoded = await encoder.encode(original, { dictionary });
  const trailing = join([encoded.output, Uint8Array.of(0xaa)]);
  const decoded = await decoder.decode(trailing, { dictionary });

  assert.deepEqual(decoded.output, original);
  assert.equal(decoded.bytesConsumed, encoded.output.byteLength);
  assert.equal(encoded.windowInfo.windowLog, 23);
  assert.ok(encoded.output.byteLength < original.byteLength / 10);
});

test('Zstandard decode fails without the dictionary used to encode', async () => {
  const encoder = await loadZstdEncoder();
  const decoder = await loadZstdDecoder();
  const encoded = await encoder.encode(original, { dictionary });

  await assert.rejects(
    decoder.decode(encoded.output, { dictionary: new Uint8Array() }),
    /Zstandard decode failed/,
  );
});

test('Zstandard enforces the one-shot output cap', async () => {
  const encoder = await loadZstdEncoder();
  const decoder = await loadZstdDecoder();
  const encoded = await encoder.encode(original, { dictionary });

  await assert.rejects(
    decoder.decode(encoded.output, {
      dictionary,
      maxOutputBytes: original.byteLength - 1,
    }),
    /exceeds maxOutputBytes/,
  );
});

test('Zstandard oversized-window decode is diagnostic-only', async () => {
  const encoder = await loadZstdEncoder();
  const decoder = await loadZstdDecoder();
  const encoded = await encoder.encode(original, {
    dictionary,
    quality: 1,
    windowLog: 28,
  });

  await assert.rejects(
    decoder.decode(encoded.output, { dictionary }),
    /Zstandard decode failed/,
  );
  const diagnostic = await decoder.decode(encoded.output, {
    dictionary,
    allowOversizedWindow: true,
  });
  assert.deepEqual(diagnostic.output, original);
});

test('Zstandard reports the window emitted for a tiny input', async () => {
  const encoder = await loadZstdEncoder();
  const encoded = await encoder.encode(Uint8Array.of(1, 2, 3), {
    dictionary: new Uint8Array(),
    quality: 1,
    windowLog: 28,
  });
  const emitted = inspectZstdWindows(encoded.output);

  assert.equal(emitted.incomplete, false);
  assert.deepEqual(encoded.windowInfo, emitted.max);
  assert.equal(encoded.windowInfo.windowLog, 28);
});

test('Zstandard re-applies the raw prefix for every concatenated frame', async () => {
  const encoder = await loadZstdEncoder();
  const decoder = await loadZstdDecoder();
  const encoded = await encoder.encode(original, { dictionary });
  const concatenated = join([encoded.output, encoded.output]);
  const decoded = await decoder.decode(concatenated, { dictionary });

  assert.deepEqual(decoded.output, join([original, original]));
  assert.equal(decoded.bytesConsumed, concatenated.byteLength);
});

test('Zstandard streaming distinguishes a later frame from later trailing data', async () => {
  const encoder = await loadZstdEncoder();
  const decoder = await loadZstdDecoder();
  const encoded = await encoder.encode(original, { dictionary });
  const stream = decoder.createDecodeStream({ dictionary });

  try {
    const first = stream.push(encoded.output);
    assert.equal(stream.finished, true);
    const trailing = stream.push(Uint8Array.of(0xaa));
    assert.equal(trailing.byteLength, 0);
    assert.equal(stream.bytesConsumed, encoded.output.byteLength);

    const second = stream.push(encoded.output);
    assert.equal(stream.finished, true);
    assert.equal(stream.bytesConsumed, encoded.output.byteLength * 2);
    assert.deepEqual(join([first, second]), join([original, original]));
  } finally {
    stream.dispose();
  }
});

test('Zstandard streaming accepts a following frame whose magic is split across pushes', async () => {
  const encoder = await loadZstdEncoder();
  const decoder = await loadZstdDecoder();
  const encoded = await encoder.encode(original, { dictionary });

  for (const split of [1, 2, 3]) {
    const stream = decoder.createDecodeStream({ dictionary });
    try {
      const chunks = [
        stream.push(join([encoded.output, encoded.output.subarray(0, split)])),
        stream.push(encoded.output.subarray(split)),
        stream.finish(),
      ];
      assert.deepEqual(join(chunks), join([original, original]), `split ${split}`);
      assert.equal(stream.bytesConsumed, encoded.output.byteLength * 2, `split ${split}`);
    } finally {
      stream.dispose();
    }
  }
});

test('Zstandard streaming drains small wasm output buffers', async () => {
  const encoder = await loadZstdEncoder();
  const decoder = await loadZstdDecoder();
  const input = pseudoRandomBytes(192 * 1024);
  const emptyDictionary = new Uint8Array();
  const encodeStream = encoder.createEncodeStream({
    dictionary: emptyDictionary,
    quality: 3,
  });
  const encodedChunks: Uint8Array[] = [];
  try {
    encodedChunks.push(encodeStream.push(input.subarray(0, 70_000)));
    encodedChunks.push(encodeStream.push(input.subarray(70_000)));
    encodedChunks.push(encodeStream.finish());
    assert.equal(encodeStream.bytesConsumed, input.byteLength);
    assert.equal(encodeStream.finished, true);
  } finally {
    encodeStream.dispose();
    encodeStream.dispose();
  }

  const encoded = join(encodedChunks);
  assert.ok(encoded.byteLength > 64 * 1024);
  const decodeStream = decoder.createDecodeStream({
    dictionary: emptyDictionary,
  });
  const decodedChunks: Uint8Array[] = [];
  try {
    decodedChunks.push(decodeStream.push(encoded.subarray(0, 31_337)));
    decodedChunks.push(decodeStream.push(encoded.subarray(31_337)));
    decodedChunks.push(decodeStream.finish());
    assert.equal(decodeStream.bytesConsumed, encoded.byteLength);
    assert.equal(decodeStream.bytesProduced, input.byteLength);
    assert.equal(decodeStream.finished, true);
  } finally {
    decodeStream.dispose();
    decodeStream.dispose();
  }
  assert.deepEqual(join(decodedChunks), input);
});
