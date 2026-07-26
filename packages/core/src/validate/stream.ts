/**
 * Stream-level validation — the checks in `CheckScope: 'stream'`.
 *
 * FROZEN CONTRACT.
 */

import type { DictionaryEncoding } from '../spec/constants.js';
import {
  DCB_HASH_OFFSET,
  DCB_HEADER_LENGTH,
  DCB_MAX_WINDOW_BYTES,
  DCZ_HASH_OFFSET,
  DCZ_HEADER_LENGTH,
  DCZ_MAGIC,
  DCZ_MAX_REQUIRED_WINDOW_BYTES,
  dczMaxWindowBytes,
} from '../spec/constants.js';
import { cite, type RfcSectionKey } from '../spec/rfc.js';
import { loadDecoder } from '../codec/registry.js';
import {
  parseFramedHeader,
  readBrotliWindow,
  readZstdWindows,
  sniffEncoding,
  type FramingError,
} from '../framing/framed.js';
import { digestsEqual, sha256 } from '../hash/sha256.js';
import type {
  CheckResult,
  ConformanceFinding,
  Finding,
  Severity,
} from '../types/findings.js';
import type { FramedStreamHeader, StreamWindowInfo } from '../types/dictionary.js';

const DEFAULT_MAX_OUTPUT_BYTES = 512 * 1024 * 1024;

type StreamCheckId =
  | 'STREAM_MAGIC_VALID'
  | 'STREAM_HEADER_COMPLETE'
  | 'STREAM_HASH_MATCHES_DICTIONARY'
  | 'STREAM_PAYLOAD_PRESENT'
  | 'STREAM_WINDOW_WITHIN_LIMIT'
  | 'STREAM_DECODES'
  | 'STREAM_NO_TRAILING_GARBAGE'
  | 'STREAM_ROUND_TRIP';

interface MutableValidation {
  readonly findings: Finding[];
  readonly checks: CheckResult[];
}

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
export async function validateStream(
  input: StreamValidationInput,
): Promise<StreamValidationResult> {
  if (
    input.maxOutputBytes !== undefined &&
    (
      !Number.isSafeInteger(input.maxOutputBytes) ||
      input.maxOutputBytes < 0
    )
  ) {
    throw new RangeError('maxOutputBytes must be a non-negative safe integer');
  }

  const state: MutableValidation = { findings: [], checks: [] };
  const parsed = parseFramedHeader(input.stream, input.expectedEncoding);
  const framingError = parsed.ok ? null : parsed.error;
  let header = parsed.ok ? parsed.value : null;
  let encoding = header?.encoding ?? null;

  const magicValid =
    framingError === null ||
    framingError.kind === 'truncated-header' ||
    framingError.kind === 'empty-payload';
  if (encoding === null && magicValid) {
    encoding = sniffEncoding(input.stream) ??
      (
        framingError?.kind === 'truncated-header' &&
        (input.expectedEncoding !== undefined || input.stream.byteLength > 0)
          ? inferEncoding(input)
          : null
      );
  }
  if (magicValid) {
    pass(state, 'STREAM_MAGIC_VALID');
  } else {
    const expected = input.expectedEncoding;
    const observed = sniffEncoding(input.stream);
    fail(
      state,
      finding(
        'STREAM_MAGIC_VALID',
        sectionFor(expected ?? observed ?? 'dcb'),
        'error',
        'Stream does not begin with the expected dictionary encoding magic',
        magicErrorDetail(framingError, expected, observed),
        `Emit the fixed ${expected ?? 'dcb or dcz'} magic sequence before the dictionary digest`,
        0,
      ),
    );
  }

  if (!magicValid) {
    skip(
      state,
      'STREAM_HEADER_COMPLETE',
      'The fixed header cannot be checked until the stream magic is valid',
    );
  } else if (framingError?.kind === 'truncated-header') {
    fail(
      state,
      finding(
        'STREAM_HEADER_COMPLETE',
        sectionFor(inferEncoding(input)),
        'error',
        'Stream ends before the fixed header is complete',
        `Observed ${String(framingError.available)} bytes; the header requires ${String(framingError.required)}`,
        `Send the complete ${String(framingError.required)}-byte fixed header`,
        framingError.available,
      ),
    );
  } else {
    pass(state, 'STREAM_HEADER_COMPLETE');
  }

  if (framingError?.kind === 'empty-payload') {
    encoding = inferEncoding(input);
    header = completeHeaderWithoutPayload(input.stream, encoding);
  }

  if (header === null) {
    skip(
      state,
      'STREAM_HASH_MATCHES_DICTIONARY',
      'The embedded digest is unavailable because the fixed header is invalid or incomplete',
    );
  } else if (input.dictionary === undefined) {
    skip(
      state,
      'STREAM_HASH_MATCHES_DICTIONARY',
      'No dictionary was supplied, so its SHA-256 digest cannot be compared',
    );
  } else {
    const dictionaryHash = sha256(input.dictionary);
    if (digestsEqual(header.dictionaryHash, dictionaryHash)) {
      pass(state, 'STREAM_HASH_MATCHES_DICTIONARY');
    } else {
      fail(
        state,
        finding(
          'STREAM_HASH_MATCHES_DICTIONARY',
          'AVAILABLE_DICTIONARY',
          'error',
          'Embedded digest does not match the supplied dictionary',
          `Embedded ${Buffer.from(header.dictionaryHash).toString('base64')}; computed ${Buffer.from(dictionaryHash).toString('base64')}`,
          'Encode the payload with the supplied dictionary and embed the SHA-256 of those exact bytes',
          header.encoding === 'dcb' ? DCB_HASH_OFFSET : DCZ_HASH_OFFSET,
        ),
      );
    }
  }

  const payloadPresent = framingError?.kind !== 'empty-payload' && header !== null;
  if (!magicValid || framingError?.kind === 'truncated-header') {
    skip(
      state,
      'STREAM_PAYLOAD_PRESENT',
      'The payload boundary is unavailable because the fixed header is invalid or incomplete',
    );
  } else if (!payloadPresent) {
    fail(
      state,
      finding(
        'STREAM_PAYLOAD_PRESENT',
        sectionFor(encoding ?? inferEncoding(input)),
        'error',
        'No compressed payload follows the fixed header',
        undefined,
        'Append a complete Brotli or Zstandard stream after the fixed header',
        input.stream.byteLength,
      ),
    );
  } else {
    pass(state, 'STREAM_PAYLOAD_PRESENT');
  }

  let windowInfo: StreamWindowInfo | null = null;
  let frameWindows: readonly StreamWindowInfo[] = [];
  let oversizedWindow = false;

  if (header === null || !payloadPresent) {
    skip(
      state,
      'STREAM_WINDOW_WITHIN_LIMIT',
      'A complete compressed payload is required to inspect its window',
    );
  } else {
    const payload = input.stream.subarray(header.payloadOffset);
    if (header.encoding === 'dcb') {
      windowInfo = readBrotliWindow(payload);
      frameWindows = windowInfo === null ? [] : [windowInfo];
      if (windowInfo === null) {
        skip(
          state,
          'STREAM_WINDOW_WITHIN_LIMIT',
          'The Brotli window cannot be read from the available payload bytes',
        );
      } else if (windowInfo.windowBytes > DCB_MAX_WINDOW_BYTES) {
        oversizedWindow = true;
        fail(
          state,
          windowFinding(
            header.encoding,
            windowInfo,
            DCB_MAX_WINDOW_BYTES,
          ),
        );
      } else {
        pass(state, 'STREAM_WINDOW_WITHIN_LIMIT');
      }
    } else if (input.dictionary === undefined) {
      const scan = readZstdWindows(payload);
      windowInfo = scan.max;
      frameWindows = scan.frames;
      if (
        windowInfo !== null &&
        windowInfo.windowBytes > DCZ_MAX_REQUIRED_WINDOW_BYTES
      ) {
        oversizedWindow = true;
        fail(
          state,
          windowFinding(
            header.encoding,
            windowInfo,
            DCZ_MAX_REQUIRED_WINDOW_BYTES,
          ),
        );
      } else {
        skip(
          state,
          'STREAM_WINDOW_WITHIN_LIMIT',
          'No dictionary was supplied, so the dictionary-dependent dcz window limit cannot be calculated',
        );
      }
    } else {
      const scan = readZstdWindows(payload);
      windowInfo = scan.max;
      frameWindows = scan.frames;
      const limit = dczMaxWindowBytes(input.dictionary.byteLength);
      if (windowInfo !== null && windowInfo.windowBytes > limit) {
        oversizedWindow = true;
        fail(state, windowFinding(header.encoding, windowInfo, limit));
      } else if (scan.incomplete || windowInfo === null) {
        skip(
          state,
          'STREAM_WINDOW_WITHIN_LIMIT',
          scan.incomplete
            ? 'The Zstandard frame scan ended before every frame header could be inspected'
            : 'No Zstandard frame window could be read from the payload',
        );
      } else {
        pass(state, 'STREAM_WINDOW_WITHIN_LIMIT');
      }
    }
  }

  let decoded: Uint8Array | null = null;
  let decodedByteLength: number | null = null;
  let bytesConsumed: number | null = null;

  if (header === null || !payloadPresent) {
    skip(
      state,
      'STREAM_DECODES',
      'A complete fixed header and compressed payload are required before decoding',
    );
  } else if (input.dictionary === undefined) {
    skip(
      state,
      'STREAM_DECODES',
      'No dictionary was supplied, so the compressed payload cannot be decoded',
    );
  } else {
    const payload = input.stream.subarray(header.payloadOffset);
    try {
      const decoder = await loadDecoder(header.encoding);
      const result = await decoder.decode(payload, {
        dictionary: input.dictionary,
        maxOutputBytes: input.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES,
        allowOversizedWindow: oversizedWindow,
      });
      decoded = result.output;
      decodedByteLength = result.output.byteLength;
      bytesConsumed = result.bytesConsumed;
      pass(state, 'STREAM_DECODES');
    } catch (error) {
      fail(
        state,
        finding(
          'STREAM_DECODES',
          sectionFor(header.encoding),
          'error',
          'Compressed payload does not decode cleanly with the supplied dictionary',
          errorMessage(error),
          `Re-encode the payload as ${header.encoding} with the dictionary named by the fixed header`,
          header.payloadOffset,
        ),
      );
    }
  }

  if (header === null || !payloadPresent) {
    skip(
      state,
      'STREAM_NO_TRAILING_GARBAGE',
      'A complete compressed payload is required to check trailing bytes',
    );
  } else if (bytesConsumed === null) {
    skip(
      state,
      'STREAM_NO_TRAILING_GARBAGE',
      'Trailing bytes cannot be distinguished because decoding did not complete',
    );
  } else {
    const payloadLength = input.stream.byteLength - header.payloadOffset;
    if (bytesConsumed === payloadLength) {
      pass(state, 'STREAM_NO_TRAILING_GARBAGE');
    } else {
      const trailingBytes = payloadLength - bytesConsumed;
      warn(
        state,
        finding(
          'STREAM_NO_TRAILING_GARBAGE',
          sectionFor(header.encoding),
          'warning',
          'Bytes remain after the compressed stream ends',
          `The decoder consumed ${String(bytesConsumed)} of ${String(payloadLength)} payload bytes, leaving ${String(trailingBytes)}`,
          'Remove bytes after the final compressed frame',
          header.payloadOffset + bytesConsumed,
        ),
      );
    }
  }

  if (input.original === undefined) {
    skip(
      state,
      'STREAM_ROUND_TRIP',
      'No original asset was supplied for byte-for-byte comparison',
    );
  } else if (decoded === null) {
    skip(
      state,
      'STREAM_ROUND_TRIP',
      'Round-trip comparison requires a successfully decoded payload',
    );
  } else if (bytesEqual(decoded, input.original)) {
    pass(state, 'STREAM_ROUND_TRIP');
  } else {
    fail(
      state,
      finding(
        'STREAM_ROUND_TRIP',
        sectionFor(header?.encoding ?? encoding ?? inferEncoding(input)),
        'error',
        'Decoded output is not byte-identical to the original asset',
        firstDifferenceDetail(decoded, input.original),
        'Encode the exact original asset and verify the result before publishing it',
      ),
    );
  }

  return {
    encoding,
    header,
    windowInfo,
    frameWindows,
    decoded,
    decodedByteLength,
    findings: state.findings,
    checks: state.checks,
  };
}

function inferEncoding(input: StreamValidationInput): DictionaryEncoding {
  if (input.expectedEncoding !== undefined) return input.expectedEncoding;
  const sniffed = sniffEncoding(input.stream);
  if (sniffed !== null) return sniffed;
  return input.stream.byteLength > 0 && isPrefix(input.stream, DCZ_MAGIC)
    ? 'dcz'
    : 'dcb';
}

function completeHeaderWithoutPayload(
  stream: Uint8Array,
  encoding: DictionaryEncoding,
): FramedStreamHeader {
  const headerLength = encoding === 'dcb' ? DCB_HEADER_LENGTH : DCZ_HEADER_LENGTH;
  const hashOffset = encoding === 'dcb' ? DCB_HASH_OFFSET : DCZ_HASH_OFFSET;
  const dictionaryHash = stream.slice(hashOffset, headerLength);
  return {
    encoding,
    headerLength,
    dictionaryHash,
    dictionaryHashBase64: Buffer.from(dictionaryHash).toString('base64'),
    payloadOffset: headerLength,
  };
}

function isPrefix(bytes: Uint8Array, complete: readonly number[]): boolean {
  return bytes.length <= complete.length &&
    bytes.every((byte, index) => byte === complete[index]);
}

function sectionFor(encoding: DictionaryEncoding): 'DCB' | 'DCZ' {
  return encoding === 'dcb' ? 'DCB' : 'DCZ';
}

function magicErrorDetail(
  error: FramingError,
  expected: DictionaryEncoding | undefined,
  observed: DictionaryEncoding | null,
): string {
  if (error.kind === 'malformed-header') return error.detail;
  if (expected !== undefined && observed !== null && expected !== observed) {
    return `Expected ${expected} framing but observed ${observed} framing`;
  }
  if (error.kind === 'unknown-magic') {
    const leading = Buffer.from(error.leadingBytes).toString('hex') || '(empty)';
    return `Observed leading bytes ${leading}`;
  }
  return 'The stream magic is invalid';
}

function windowFinding(
  encoding: DictionaryEncoding,
  observed: StreamWindowInfo,
  limit: number,
): ConformanceFinding {
  return finding(
    'STREAM_WINDOW_WITHIN_LIMIT',
    sectionFor(encoding),
    'error',
    'Compression window exceeds the limit for this dictionary encoding',
    `Observed ${formatBytes(observed.windowBytes)} (windowLog ${String(observed.windowLog)}); limit ${formatBytes(limit)}`,
    `Encode with a window no larger than ${formatBytes(limit)}`,
  );
}

function finding(
  check: StreamCheckId,
  section: RfcSectionKey,
  severity: Severity,
  message: string,
  detail: string | undefined,
  remediation: string,
  byteOffset?: number,
): ConformanceFinding {
  return {
    kind: 'conformance',
    check,
    code: check,
    severity,
    message,
    ...(detail === undefined ? {} : { detail }),
    remediation,
    ...(byteOffset === undefined ? {} : { subject: { byteOffset } }),
    rfc: cite(section),
  };
}

function pass(state: MutableValidation, id: StreamCheckId): void {
  state.checks.push({ id, status: 'pass', findings: [] });
}

function skip(
  state: MutableValidation,
  id: StreamCheckId,
  skipReason: string,
): void {
  state.checks.push({ id, status: 'skip', skipReason, findings: [] });
}

function fail(state: MutableValidation, item: ConformanceFinding): void {
  addFinding(state, item, 'fail');
}

function warn(state: MutableValidation, item: ConformanceFinding): void {
  addFinding(state, item, 'warn');
}

function addFinding(
  state: MutableValidation,
  item: ConformanceFinding,
  status: 'fail' | 'warn',
): void {
  const findingIndex = state.findings.push(item) - 1;
  state.checks.push({
    id: item.check,
    status,
    findings: [findingIndex],
  });
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  return left.byteLength === right.byteLength && digestsEqual(left, right);
}

function firstDifferenceDetail(
  decoded: Uint8Array,
  original: Uint8Array,
): string {
  const sharedLength = Math.min(decoded.byteLength, original.byteLength);
  for (let offset = 0; offset < sharedLength; offset += 1) {
    if (decoded[offset] !== original[offset]) {
      return `First difference at byte ${String(offset)}; decoded length ${String(decoded.byteLength)}, original length ${String(original.byteLength)}`;
    }
  }
  return `The common ${String(sharedLength)} bytes match, but decoded length is ${String(decoded.byteLength)} and original length is ${String(original.byteLength)}`;
}

function formatBytes(value: number): string {
  if (value >= 1024 * 1024) {
    return `${(value / (1024 * 1024)).toFixed(2)} MiB`;
  }
  if (value >= 1024) return `${(value / 1024).toFixed(2)} KiB`;
  return `${String(value)} bytes`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
