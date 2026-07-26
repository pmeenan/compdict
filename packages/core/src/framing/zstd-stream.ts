/**
 * Zstandard frame traversal and window introspection.
 *
 * This parser only reads enough structure to find frame boundaries and recover
 * window sizes. It does not interpret compressed block contents and does not
 * instantiate a codec.
 */

import type { StreamWindowInfo } from '../types/dictionary.js';

const ZSTD_MAGIC = 0xfd2f_b528;
const SKIPPABLE_MAGIC_MASK = 0xffff_fff0;
const SKIPPABLE_MAGIC_BASE = 0x184d_2a50;

const DICTIONARY_ID_FIELD_SIZES = [0, 1, 2, 4] as const;
const FRAME_CONTENT_SIZE_FIELD_SIZES = [0, 2, 4, 8] as const;

export interface ZstdWindowScan {
  readonly frames: readonly StreamWindowInfo[];
  readonly max: StreamWindowInfo | null;
  readonly incomplete: boolean;
}

function uint32le(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16) |
    ((bytes[offset + 3] ?? 0) << 24)
  ) >>> 0;
}

function uintLe(bytes: Uint8Array, offset: number, size: number): number {
  let value = 0n;
  for (let index = 0; index < size; index += 1) {
    value |= BigInt(bytes[offset + index] ?? 0) << BigInt(index * 8);
  }
  return Number(value);
}

function ceilLog2(value: number): number {
  if (value <= 1) return 0;
  return Math.ceil(Math.log2(value));
}

function finish(
  frames: readonly StreamWindowInfo[],
  incomplete: boolean,
): ZstdWindowScan {
  let max: StreamWindowInfo | null = null;
  for (const frame of frames) {
    if (max === null || frame.windowBytes > max.windowBytes) max = frame;
  }
  return { frames, max, incomplete };
}

/**
 * Scan every complete Zstandard frame in a bare stream.
 *
 * A short frame, skippable frame, block header, block body, or checksum stops
 * the traversal and marks the result incomplete. Windows from complete headers
 * before that point remain available for diagnostics.
 */
export function inspectZstdWindows(bareStream: Uint8Array): ZstdWindowScan {
  const frames: StreamWindowInfo[] = [];
  let offset = 0;

  if (bareStream.length === 0) return finish(frames, true);

  while (offset < bareStream.length) {
    if (bareStream.length - offset < 4) return finish(frames, true);

    const magic = uint32le(bareStream, offset);

    if ((magic & SKIPPABLE_MAGIC_MASK) === SKIPPABLE_MAGIC_BASE) {
      if (bareStream.length - offset < 8) return finish(frames, true);

      const frameSize = uint32le(bareStream, offset + 4);
      const nextOffset = offset + 8 + frameSize;
      if (nextOffset > bareStream.length) return finish(frames, true);

      offset = nextOffset;
      continue;
    }

    if (magic !== ZSTD_MAGIC) {
      // The bytes are not the start of another frame. Decoding reports the
      // malformed or trailing data; the windows of all preceding frames are
      // nevertheless complete.
      return finish(frames, false);
    }

    if (bareStream.length - offset < 5) return finish(frames, true);

    const descriptor = bareStream[offset + 4] as number;
    const frameContentSizeFlag = descriptor >> 6;
    const singleSegment = (descriptor & 0x20) !== 0;
    const hasChecksum = (descriptor & 0x04) !== 0;
    const dictionaryIdSize =
      DICTIONARY_ID_FIELD_SIZES[descriptor & 0x03] as number;
    const frameContentSizeSize = singleSegment && frameContentSizeFlag === 0
      ? 1
      : (FRAME_CONTENT_SIZE_FIELD_SIZES[frameContentSizeFlag] as number);
    const windowDescriptorSize = singleSegment ? 0 : 1;
    const frameHeaderEnd =
      offset +
      5 +
      windowDescriptorSize +
      dictionaryIdSize +
      frameContentSizeSize;

    if (frameHeaderEnd > bareStream.length) return finish(frames, true);

    let window: StreamWindowInfo;
    if (singleSegment) {
      const frameContentSizeOffset =
        offset + 5 + dictionaryIdSize;
      let windowBytes = uintLe(
        bareStream,
        frameContentSizeOffset,
        frameContentSizeSize,
      );
      if (frameContentSizeSize === 2) windowBytes += 256;
      window = {
        windowLog: ceilLog2(windowBytes),
        windowBytes,
      };
    } else {
      const windowDescriptor = bareStream[offset + 5] as number;
      const windowLog = 10 + (windowDescriptor >> 3);
      const windowBase = 2 ** windowLog;
      const windowBytes =
        windowBase + (windowBase / 8) * (windowDescriptor & 0x07);
      window = { windowLog, windowBytes };
    }
    frames.push(window);

    let cursor = frameHeaderEnd;
    let lastBlock = false;
    while (!lastBlock) {
      if (bareStream.length - cursor < 3) return finish(frames, true);

      const blockHeader =
        (bareStream[cursor] as number) |
        ((bareStream[cursor + 1] as number) << 8) |
        ((bareStream[cursor + 2] as number) << 16);
      lastBlock = (blockHeader & 0x01) !== 0;
      const blockType = (blockHeader >> 1) & 0x03;
      const blockSize = blockHeader >>> 3;

      // RFC 8878 Section 3.1.1.2.2 gives an RLE block one stored byte,
      // irrespective of its regenerated size. Other non-reserved block types
      // store Block_Size bytes.
      if (blockType === 3) return finish(frames, false);
      const storedSize = blockType === 1 ? 1 : blockSize;
      cursor += 3;
      if (bareStream.length - cursor < storedSize) return finish(frames, true);
      cursor += storedSize;
    }

    if (hasChecksum) {
      if (bareStream.length - cursor < 4) return finish(frames, true);
      cursor += 4;
    }

    offset = cursor;
  }

  return finish(frames, false);
}
