/**
 * Brotli stream-header introspection.
 *
 * RFC 7932 Section 9.1 defines the standard 1-to-7-bit WBITS code. The
 * reference Brotli implementation also uses the otherwise-invalid 0x11 code as
 * a marker for its large-window extension, followed by a 6-bit WBITS value.
 * Reading that extension is useful here even though it is not valid dcb: it
 * lets validation report the actual oversized window before decoding.
 */

import type { StreamWindowInfo } from '../types/dictionary.js';

function windowInfo(windowLog: number): StreamWindowInfo {
  return {
    windowLog,
    windowBytes: 2 ** windowLog - 16,
  };
}

/**
 * Read WBITS from the beginning of a bare Brotli stream.
 *
 * Brotli bit fields are packed least-significant bit first. All standard WBITS
 * codes fit in the first byte. A large-window marker needs another six bits.
 */
export function inspectBrotliWindow(
  bareStream: Uint8Array,
): StreamWindowInfo | null {
  const first = bareStream[0];
  if (first === undefined) return null;

  if ((first & 0x01) === 0) return windowInfo(16);

  const fourBitCode = first & 0x0f;
  if (fourBitCode >= 0x03) {
    return windowInfo(17 + (fourBitCode >> 1));
  }

  const sevenBitCode = first & 0x7f;
  if (sevenBitCode === 0x01) return windowInfo(17);

  if (sevenBitCode === 0x11) {
    // The marker is eight bits long. Bit 7 must be zero.
    if ((first & 0x80) !== 0) return null;
    const second = bareStream[1];
    if (second === undefined) return null;

    const windowLog = second & 0x3f;
    return windowLog >= 10 && windowLog <= 30
      ? windowInfo(windowLog)
      : null;
  }

  const highBits = sevenBitCode >> 4;
  return highBits >= 2 && highBits <= 7
    ? windowInfo(8 + highBits)
    : null;
}
