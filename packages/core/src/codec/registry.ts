/**
 * Codec lookup by encoding.
 *
 * FROZEN CONTRACT.
 */

import type { DictionaryEncoding } from '../spec/constants.js';
import type { CodecInfo, Decoder, Encoder } from './types.js';
import { loadBrotliDecoder, loadBrotliEncoder } from './brotli.js';
import { CODEC_BUILDS } from './versions.generated.js';
import { loadZstdDecoder, loadZstdEncoder } from './zstd.js';

/** Load the decoder for an encoding. Lazy; the wasm module is fetched on demand. */
export function loadDecoder(encoding: DictionaryEncoding): Promise<Decoder> {
  return encoding === 'dcb' ? loadBrotliDecoder() : loadZstdDecoder();
}

/** Load the encoder for an encoding. Lazy. */
export function loadEncoder(encoding: DictionaryEncoding): Promise<Encoder> {
  return encoding === 'dcb' ? loadBrotliEncoder() : loadZstdEncoder();
}

/**
 * Version information for both codecs, for the report's implementation block.
 *
 * Reads baked-in build metadata and does **not** instantiate the wasm modules or
 * touch the filesystem. A report must be able to state which codecs it would
 * have used even on a run that never decoded anything, and the CLI prints these
 * for `--version`.
 */
export function codecVersions(): readonly CodecInfo[] {
  return CODEC_BUILDS;
}
