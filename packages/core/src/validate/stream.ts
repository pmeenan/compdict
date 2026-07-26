/**
 * Stream-level validation — the checks in `CheckScope: 'stream'`.
 *
 * FROZEN CONTRACT.
 */

import type { DictionaryEncoding } from '../spec/constants.js';
import type { CheckResult, Finding } from '../types/findings.js';
import type { FramedStreamHeader, StreamWindowInfo } from '../types/dictionary.js';
import { notImplemented } from '../types/result.js';

export interface StreamValidationInput {
  /** The complete dcb or dcz stream, header included. */
  readonly stream: Uint8Array;
  /** Raw dictionary bytes. Omit to run only the checks that need no dictionary. */
  readonly dictionary?: Uint8Array;
  /**
   * The original uncompressed asset. When supplied, the round-trip check runs
   * and compares decoded output byte for byte — the only check that catches an
   * encoder emitting a valid stream of the wrong content.
   */
  readonly original?: Uint8Array;
  /** Expected encoding, when the caller knows it from `Content-Encoding`. */
  readonly expectedEncoding?: DictionaryEncoding;
  /** Cap on decoded size. Defaults to 512 MiB. */
  readonly maxOutputBytes?: number;
}

export interface StreamValidationResult {
  readonly encoding: DictionaryEncoding | null;
  readonly header: FramedStreamHeader | null;
  /** The effective window: the largest across all frames for dcz, the single window for dcb. */
  readonly windowInfo: StreamWindowInfo | null;
  /** Per-frame windows for dcz. A single entry for dcb. */
  readonly frameWindows: readonly StreamWindowInfo[];
  /** Decoded bytes, when the stream decoded and the caller asked to keep them. */
  readonly decoded: Uint8Array | null;
  readonly decodedByteLength: number | null;
  readonly findings: readonly Finding[];
  readonly checks: readonly CheckResult[];
}

/**
 * Validate a dcb or dcz stream.
 *
 * Runs, in order, and continues after failures wherever continuing is still
 * meaningful: magic, header completeness, digest match against the supplied
 * dictionary, window limit, decode, trailing-byte check, and round-trip.
 *
 * The window check runs *before* the decode and reads the window from the stream
 * header, so an over-large window is reported as "32 MB window exceeds the 16 MB
 * limit" rather than surfacing as an opaque decoder error.
 */
export function validateStream(
  input: StreamValidationInput,
): Promise<StreamValidationResult> {
  return notImplemented('validateStream', input);
}
