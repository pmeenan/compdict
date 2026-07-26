/**
 * dcb / dcz framing — RFC 9842 Sections 4 and 5.
 *
 * FROZEN CONTRACT.
 *
 * Framing is separate from the codecs on purpose: parsing and checking the fixed
 * header needs no wasm at all, so `compdict inspect` on a 40-byte truncated file
 * never instantiates a decoder, and every framing error is diagnosable without
 * one.
 */

import type { DictionaryEncoding } from '../spec/constants.js';
import {
  DCB_HASH_OFFSET,
  DCB_HEADER_LENGTH,
  DCB_MAGIC,
  DCZ_HASH_OFFSET,
  DCZ_HEADER_LENGTH,
  DCZ_MAGIC,
  DICTIONARY_HASH_LENGTH,
} from '../spec/constants.js';
import type { FramedStreamHeader, StreamWindowInfo } from '../types/dictionary.js';
import type { Result } from '../types/result.js';
import { err, ok } from '../types/result.js';
import { inspectBrotliWindow } from './brotli-stream.js';
import { inspectZstdWindows } from './zstd-stream.js';

export type FramingError =
  /** Fewer bytes than the fixed header needs. */
  | { readonly kind: 'truncated-header'; readonly available: number; readonly required: number }
  /** Leading bytes match neither dcb nor dcz. */
  | { readonly kind: 'unknown-magic'; readonly leadingBytes: Uint8Array }
  /** Magic identified an encoding but the bytes that follow are wrong for it. */
  | { readonly kind: 'malformed-header'; readonly detail: string }
  /** Header is intact but nothing follows it. */
  | { readonly kind: 'empty-payload' };

/**
 * Identify the encoding from the leading bytes without validating anything else.
 * Returns null when the bytes match neither magic number.
 */
export function sniffEncoding(bytes: Uint8Array): DictionaryEncoding | null {
  if (startsWith(bytes, DCB_MAGIC)) return 'dcb';

  // The first four dcz bytes identify its dedicated Zstandard skippable-frame
  // tag. The following four bytes are its size field and are validated by
  // parseFramedHeader rather than used for sniffing.
  return startsWith(bytes, DCZ_MAGIC.slice(0, 4)) ? 'dcz' : null;
}

/**
 * Parse the fixed header of a dcb or dcz stream.
 *
 * Accepts both encodings and discriminates on the magic number. When
 * `expectedEncoding` is supplied, a stream whose magic names the other encoding
 * is reported as `unknown-magic` rather than parsed — a `dcz` body served as
 * `Content-Encoding: dcb` is a real bug and must not be silently accommodated.
 */
export function parseFramedHeader(
  bytes: Uint8Array,
  expectedEncoding?: DictionaryEncoding,
): Result<FramedStreamHeader, FramingError> {
  if (bytes.length < DCB_MAGIC.length) {
    const couldBeDcb = isPrefixOf(bytes, DCB_MAGIC);
    const couldBeDcz = isPrefixOf(bytes, DCZ_MAGIC);
    if (!couldBeDcb && !couldBeDcz) {
      return err({
        kind: 'unknown-magic',
        leadingBytes: bytes.slice(),
      });
    }
    return err({
      kind: 'truncated-header',
      available: bytes.length,
      required: DCB_MAGIC.length,
    });
  }

  const encoding = sniffEncoding(bytes);
  if (encoding === null || (
    expectedEncoding !== undefined && encoding !== expectedEncoding
  )) {
    return err({
      kind: 'unknown-magic',
      leadingBytes: bytes.slice(0, DCZ_MAGIC.length),
    });
  }

  const headerLength =
    encoding === 'dcb' ? DCB_HEADER_LENGTH : DCZ_HEADER_LENGTH;
  const hashOffset = encoding === 'dcb' ? DCB_HASH_OFFSET : DCZ_HASH_OFFSET;

  if (
    encoding === 'dcz' &&
    bytes.length >= DCZ_MAGIC.length &&
    !startsWith(bytes, DCZ_MAGIC)
  ) {
    return err({
      kind: 'malformed-header',
      detail:
        'dcz skippable-frame size must be 32 bytes (20 00 00 00 little-endian)',
    });
  }

  if (bytes.length < headerLength) {
    return err({
      kind: 'truncated-header',
      available: bytes.length,
      required: headerLength,
    });
  }

  if (bytes.length === headerLength) {
    return err({ kind: 'empty-payload' });
  }

  const dictionaryHash = bytes.slice(
    hashOffset,
    hashOffset + DICTIONARY_HASH_LENGTH,
  );
  return ok({
    encoding,
    headerLength,
    dictionaryHash,
    dictionaryHashBase64: Buffer.from(dictionaryHash).toString('base64'),
    payloadOffset: headerLength,
  });
}

/**
 * Build a dcb or dcz fixed header for a dictionary digest. Used by the encoder
 * and by fixture generation.
 */
export function buildFramedHeader(
  encoding: DictionaryEncoding,
  dictionaryHash: Uint8Array,
): Uint8Array {
  if (dictionaryHash.length !== DICTIONARY_HASH_LENGTH) {
    throw new RangeError(
      `dictionary hash must be ${String(DICTIONARY_HASH_LENGTH)} bytes, got ${String(dictionaryHash.length)}`,
    );
  }

  const magic = encoding === 'dcb' ? DCB_MAGIC : DCZ_MAGIC;
  const header = new Uint8Array(magic.length + dictionaryHash.length);
  header.set(magic);
  header.set(dictionaryHash, magic.length);
  return header;
}

/**
 * Read the compression window out of a Brotli stream header without decoding.
 *
 * Brotli encodes the window as a variable-length bit field at the very start of
 * the stream; see RFC 7932 Section 9.1. Returns null when there are too few
 * bytes to determine it.
 */
export function readBrotliWindow(bareStream: Uint8Array): StreamWindowInfo | null {
  return inspectBrotliWindow(bareStream);
}

/** Windows observed across every frame in a Zstandard stream. */
export interface ZstdStreamWindows {
  /** One entry per frame, in stream order. Skippable frames are not included. */
  readonly frames: readonly StreamWindowInfo[];
  /** The largest window across all frames, or null when none could be read. */
  readonly max: StreamWindowInfo | null;
  /**
   * True when the stream ended part-way through a frame header, so later frames
   * could not be read. The conformance check must not treat a partial scan as
   * proof that every frame is within the limit.
   */
  readonly incomplete: boolean;
}

/**
 * Read the window size of **every frame** in a Zstandard stream, without
 * decoding.
 *
 * Zstandard permits concatenated frames (RFC 8878 Section 3.1) and each carries
 * its own window. Reading only the first would let an oversized later frame walk
 * straight past the pre-decode conformance check, so
 * `STREAM_WINDOW_WITHIN_LIMIT` tests `max` and reports which frame produced it.
 *
 * The Frame_Header_Descriptor and Window_Descriptor are defined in RFC 8878
 * Section 3.1.1. A frame using Single_Segment_Mode carries no Window_Descriptor
 * and takes its window from Frame_Content_Size; that case must be handled, not
 * treated as absent. Skippable frames are stepped over.
 */
export function readZstdWindows(bareStream: Uint8Array): ZstdStreamWindows {
  return inspectZstdWindows(bareStream);
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  return prefix.every((byte, index) => bytes[index] === byte);
}

function isPrefixOf(bytes: Uint8Array, complete: readonly number[]): boolean {
  return bytes.every((byte, index) => byte === complete[index]);
}
