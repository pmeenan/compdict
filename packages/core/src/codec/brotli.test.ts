import assert from 'node:assert/strict';
import { test } from 'node:test';

import { loadBrotliDecoder, loadBrotliEncoder } from './brotli.js';

const textEncoder = new TextEncoder();
const dictionary = textEncoder.encode(
  'export function greet(name){return `hello ${name}`}\n'.repeat(200) +
    'export const VERSION="1.0.0";\n',
);
const original = textEncoder.encode(
  'export function greet(name){return `hello ${name}`}\n'.repeat(200) +
    'export const VERSION="1.0.1";\n',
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
  let state = 0x1234_5678;
  for (let index = 0; index < length; index += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    bytes[index] = state >>> 24;
  }
  return bytes;
}

test('Brotli loaders are memoised independently', async () => {
  const decoderPromise = loadBrotliDecoder();
  assert.strictEqual(loadBrotliDecoder(), decoderPromise);
  const decoder = await decoderPromise;
  assert.strictEqual(await loadBrotliDecoder(), decoder);

  const encoderPromise = loadBrotliEncoder();
  assert.strictEqual(loadBrotliEncoder(), encoderPromise);
  const encoder = await encoderPromise;
  assert.strictEqual(await loadBrotliEncoder(), encoder);
  assert.notStrictEqual(decoder, encoder);
});

test('Brotli round-trips with a prefix dictionary and reports consumption', async () => {
  const encoder = await loadBrotliEncoder();
  const decoder = await loadBrotliDecoder();
  const encoded = await encoder.encode(original, { dictionary });
  const trailing = join([encoded.output, Uint8Array.of(0xaa)]);
  const decoded = await decoder.decode(trailing, { dictionary });

  assert.deepEqual(decoded.output, original);
  assert.equal(decoded.bytesConsumed, encoded.output.byteLength);
  assert.equal(encoded.windowInfo.windowLog, 24);
  assert.ok(encoded.output.byteLength < original.byteLength / 10);
});

test('Brotli decode fails without the dictionary used to encode', async () => {
  const encoder = await loadBrotliEncoder();
  const decoder = await loadBrotliDecoder();
  const encoded = await encoder.encode(original, { dictionary });

  await assert.rejects(
    decoder.decode(encoded.output, { dictionary: new Uint8Array() }),
    /Brotli decode failed/,
  );
});

test('Brotli oversized-window decode is diagnostic-only', async () => {
  const encoder = await loadBrotliEncoder();
  const decoder = await loadBrotliDecoder();
  const encoded = await encoder.encode(original, {
    dictionary,
    windowLog: 25,
  });

  await assert.rejects(
    decoder.decode(encoded.output, { dictionary }),
    /Brotli decode failed/,
  );
  const diagnostic = await decoder.decode(encoded.output, {
    dictionary,
    allowOversizedWindow: true,
  });
  assert.deepEqual(diagnostic.output, original);
});

test('Brotli enforces the one-shot output cap', async () => {
  const encoder = await loadBrotliEncoder();
  const decoder = await loadBrotliDecoder();
  const encoded = await encoder.encode(original, { dictionary });

  await assert.rejects(
    decoder.decode(encoded.output, {
      dictionary,
      maxOutputBytes: original.byteLength - 1,
    }),
    /exceeds maxOutputBytes/,
  );
});

test('Brotli streaming drains small wasm output buffers', async () => {
  const encoder = await loadBrotliEncoder();
  const decoder = await loadBrotliDecoder();
  const input = pseudoRandomBytes(192 * 1024);
  const emptyDictionary = new Uint8Array();
  const encodeStream = encoder.createEncodeStream({
    dictionary: emptyDictionary,
    quality: 4,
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
