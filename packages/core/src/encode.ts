/**
 * Producing dcb and dcz artifacts — the build-pipeline entry point.
 *
 * FROZEN CONTRACT.
 */

import type { DictionaryEncoding } from './spec/constants.js';
import type { Finding } from './types/findings.js';
import type { StreamWindowInfo } from './types/dictionary.js';
import { notImplemented } from './types/result.js';

export interface EncodeStreamOptions {
  readonly encoding: DictionaryEncoding;
  /** Raw dictionary bytes. Hashed here; callers never pass a digest. */
  readonly dictionary: Uint8Array;
  /** Compression quality. Defaults to the codec maximum. */
  readonly quality?: number;
  /** Window log override. Defaults to the largest the encoding permits. */
  readonly windowLog?: number;
  /**
   * Verify by decoding the result and comparing against the input before
   * returning. Defaults to **true**: a tool whose own output is not round-trip
   * checked has no standing to complain about anyone else's.
   */
  readonly verify?: boolean;
}

export interface EncodeStreamResult {
  /** The complete stream: fixed header followed by the compressed payload. */
  readonly stream: Uint8Array;
  readonly encoding: DictionaryEncoding;
  /** SHA-256 of the dictionary, as embedded in the header. */
  readonly dictionaryHash: Uint8Array;
  readonly windowInfo: StreamWindowInfo;
  readonly inputByteLength: number;
  readonly outputByteLength: number;
  readonly encodeMs: number;
  /** Round-trip verification result; null when `verify` was false. */
  readonly verified: boolean | null;
  readonly findings: readonly Finding[];
}

/**
 * Encode `input` against `dictionary`, emitting a complete dcb or dcz stream.
 *
 * Computes the dictionary digest, builds the fixed header (RFC 9842 Sections 4
 * and 5), compresses with the dictionary attached as a prefix, and — unless
 * disabled — decodes the result and byte-compares it against the input.
 */
export function encodeStream(
  input: Uint8Array,
  options: EncodeStreamOptions,
): Promise<EncodeStreamResult> {
  return notImplemented('encodeStream', input, options);
}

export interface BaselineOptions {
  /** Which plain encodings to measure. Defaults to `['br', 'zstd', 'gzip']`. */
  readonly encodings?: readonly string[];
  readonly quality?: number;
}

export interface BaselineMeasurement {
  readonly encoding: string;
  readonly byteLength: number;
  readonly encodeMs: number;
}

/**
 * Measure plain (dictionary-free) compressed sizes for the savings comparison.
 *
 * `br` and `zstd` are measured with the same bundled wasm codecs as everything
 * else, so the comparison is apples-to-apples rather than against whatever the
 * host runtime ships. gzip is measured with `node:zlib`, since no dictionary is
 * involved and there is nothing to keep deterministic beyond the level.
 */
export function measureBaselines(
  input: Uint8Array,
  options?: BaselineOptions,
): Promise<readonly BaselineMeasurement[]> {
  return notImplemented('measureBaselines', input, options);
}
