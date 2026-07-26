/**
 * Producing dcb and dcz artifacts — the build-pipeline entry point.
 *
 * FROZEN CONTRACT.
 */

import { performance } from 'node:perf_hooks';
import { gzipSync } from 'node:zlib';

import { loadEncoder } from './codec/registry.js';
import { buildFramedHeader } from './framing/framed.js';
import { sha256 } from './hash/sha256.js';
import type { DictionaryEncoding } from './spec/constants.js';
import { cite } from './spec/rfc.js';
import type {
  CheckResult,
  ConformanceFinding,
  Finding,
} from './types/findings.js';
import type { StreamWindowInfo } from './types/dictionary.js';
import { validateStream } from './validate/stream.js';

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
  /**
   * Checks performed while verifying, plus `ENCODE_COST`.
   *
   * Finding indices address this result's `findings` array directly, so callers
   * can merge the result into a report without re-running validation or
   * fabricating check results.
   */
  readonly checks: readonly CheckResult[];
}

/**
 * Encode `input` against `dictionary`, emitting a complete dcb or dcz stream.
 *
 * Computes the dictionary digest, builds the fixed header (RFC 9842 Sections 4
 * and 5), compresses with the dictionary attached as a prefix, and — unless
 * disabled — decodes the result and byte-compares it against the input.
 */
export async function encodeStream(
  input: Uint8Array,
  options: EncodeStreamOptions,
): Promise<EncodeStreamResult> {
  const dictionaryHash = sha256(options.dictionary);
  const encoder = await loadEncoder(options.encoding);
  const encoded = await encoder.encode(input, {
    dictionary: options.dictionary,
    ...(options.quality === undefined ? {} : { quality: options.quality }),
    ...(options.windowLog === undefined ? {} : { windowLog: options.windowLog }),
    sizeHint: input.byteLength,
  });
  const header = buildFramedHeader(options.encoding, dictionaryHash);
  const stream = concatBytes(header, encoded.output);
  const findings: Finding[] = [];
  const checks: CheckResult[] = [];
  let verified: boolean | null = null;

  if (options.verify !== false) {
    const validation = await validateStream({
      stream,
      dictionary: options.dictionary,
      original: input,
      expectedEncoding: options.encoding,
      maxOutputBytes: input.byteLength,
    });
    findings.push(...validation.findings);
    checks.push(...validation.checks);
    verified =
      validation.checks.find((check) => check.id === 'STREAM_ROUND_TRIP')
        ?.status === 'pass';
  }

  const encodeCostIndex = findings.length;
  findings.push(
    encodeCostFinding(options.encoding, encoded.encodeMs, input.byteLength),
  );
  checks.push({
    id: 'ENCODE_COST',
    status: 'pass',
    findings: [encodeCostIndex],
  });

  return {
    stream,
    encoding: options.encoding,
    dictionaryHash,
    windowInfo: encoded.windowInfo,
    inputByteLength: input.byteLength,
    outputByteLength: stream.byteLength,
    encodeMs: encoded.encodeMs,
    verified,
    findings,
    checks,
  };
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
export async function measureBaselines(
  input: Uint8Array,
  options?: BaselineOptions,
): Promise<readonly BaselineMeasurement[]> {
  const encodings = options?.encodings ?? ['br', 'zstd', 'gzip'];
  const measurements: BaselineMeasurement[] = [];

  for (const encoding of encodings) {
    if (encoding === 'br' || encoding === 'zstd') {
      const dictionaryEncoding = encoding === 'br' ? 'dcb' : 'dcz';
      const encoder = await loadEncoder(dictionaryEncoding);
      const encoded = await encoder.encode(input, {
        dictionary: new Uint8Array(),
        ...(options?.quality === undefined
          ? {}
          : { quality: options.quality }),
        sizeHint: input.byteLength,
      });
      measurements.push({
        encoding,
        byteLength: encoded.output.byteLength,
        encodeMs: encoded.encodeMs,
      });
      continue;
    }

    if (encoding === 'gzip') {
      const started = performance.now();
      const output = gzipSync(input, {
        level: options?.quality ?? 9,
      });
      measurements.push({
        encoding,
        byteLength: output.byteLength,
        encodeMs: performance.now() - started,
      });
      continue;
    }

    throw new RangeError(
      `unsupported baseline encoding ${JSON.stringify(encoding)}; expected br, zstd, or gzip`,
    );
  }

  return measurements;
}

function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const byteLength = parts.reduce(
    (total, part) => total + part.byteLength,
    0,
  );
  const output = new Uint8Array(byteLength);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

function encodeCostFinding(
  encoding: DictionaryEncoding,
  encodeMs: number,
  inputByteLength: number,
): ConformanceFinding {
  return {
    kind: 'conformance',
    check: 'ENCODE_COST',
    code: 'ENCODE_COST',
    severity: 'info',
    message: `${encoding} encode completed in ${encodeMs.toFixed(2)} ms`,
    detail: `Encoded ${String(inputByteLength)} input bytes`,
    rfc: cite('INTRODUCTION'),
    data: {
      encoding,
      encodeMs,
      inputByteLength,
    },
  };
}
