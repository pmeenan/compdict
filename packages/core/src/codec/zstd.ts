/**
 * Zstandard codec, backed by the committed facebook/zstd wasm artifacts.
 *
 * FROZEN CONTRACT: decoder and encoder load separately.
 *
 * facebook/zstd is dual-licensed BSD-3-Clause OR GPL-2.0. This project elects
 * BSD-3-Clause, as recorded in NOTICE and the licence metadata.
 */

import { performance } from 'node:perf_hooks';

import {
  DCZ_MAX_WINDOW_LOG,
  dczMaxWindowLog,
} from '../spec/constants.js';
import type { StreamWindowInfo } from '../types/dictionary.js';
import {
  allocate,
  instantiateCodecWasm,
  memoryView,
  putBytes,
  readSize,
  requireFunction,
  type CodecWasmExports,
  type WasmFunction,
} from './loader.js';
import type {
  DecodeOptions,
  DecodeResult,
  DecodeStream,
  Decoder,
  EncodeOptions,
  EncodeResult,
  EncodeStream,
  Encoder,
} from './types.js';
import { ZSTD_BUILD } from './versions.generated.js';

const PUSH_NEEDS_MORE_INPUT = 0;
const PUSH_NEEDS_MORE_OUTPUT = 1;
const PUSH_DONE = 2;
const OUTPUT_CHUNK_BYTES = 64 * 1024;
const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024 * 1024;
const ZSTD_DIAGNOSTIC_WINDOW_LOG_MAX = 30;

function chunksToBytes(chunks: readonly Uint8Array[]): Uint8Array {
  const length = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const output = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function checkedMaxOutputBytes(value: number | undefined): number {
  const result = value ?? Number.POSITIVE_INFINITY;
  if (result === Number.POSITIVE_INFINITY) return result;
  if (!Number.isSafeInteger(result) || result < 0) {
    throw new RangeError('maxOutputBytes must be a non-negative safe integer');
  }
  return result;
}

function checkedInteger(
  name: string,
  value: number,
  minimum: number,
  maximum: number,
): number {
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${name} must be an integer from ${minimum} to ${maximum}`);
  }
  return value;
}

function startsZstdFrame(input: Uint8Array, offset: number): boolean {
  if (input.byteLength - offset < 4) return false;
  const magic =
    input[offset]! |
    (input[offset + 1]! << 8) |
    (input[offset + 2]! << 16) |
    (input[offset + 3]! << 24);
  return (magic >>> 0) === 0xfd2f_b528 || (magic & 0xffff_fff0) === 0x184d_2a50;
}

function couldStartZstdFrame(input: Uint8Array, offset: number): boolean {
  const remaining = input.subarray(offset);
  if (remaining.byteLength === 0 || remaining.byteLength >= 4) return false;
  const zstdMagic = [0x28, 0xb5, 0x2f, 0xfd] as const;
  const matchesZstd = remaining.every((byte, index) => byte === zstdMagic[index]);
  if (matchesZstd) return true;

  if (remaining[0] === undefined || remaining[0] < 0x50 || remaining[0] > 0x5f) {
    return false;
  }
  const skippableSuffix = [0x2a, 0x4d, 0x18] as const;
  return remaining
    .subarray(1)
    .every((byte, index) => byte === skippableSuffix[index]);
}

class ZstdDecodeStream implements DecodeStream {
  readonly windowInfo: StreamWindowInfo | null = null;

  private readonly destroy: WasmFunction;
  private readonly pushWasm: WasmFunction;
  private readonly handle: number;
  private readonly dictionaryPointer: number;
  private readonly outputPointer: number;
  private readonly consumedPointer: number;
  private readonly writtenPointer: number;
  private readonly maxOutputBytes: number;
  private disposed = false;
  private done = false;
  private consumed = 0;
  private produced = 0;
  private pendingFramePrefix: Uint8Array = new Uint8Array();

  constructor(
    private readonly exports: CodecWasmExports,
    options: DecodeOptions,
  ) {
    this.maxOutputBytes = checkedMaxOutputBytes(options.maxOutputBytes);
    const create = requireFunction(exports, 'cd_zstd_decoder_create');
    this.pushWasm = requireFunction(exports, 'cd_zstd_decoder_push');
    this.destroy = requireFunction(exports, 'cd_zstd_decoder_destroy');
    const setDictionary = requireFunction(exports, 'cd_zstd_decoder_set_dictionary');

    this.dictionaryPointer = putBytes(exports, options.dictionary);
    this.outputPointer = allocate(exports, OUTPUT_CHUNK_BYTES);
    this.consumedPointer = allocate(exports, 4);
    this.writtenPointer = allocate(exports, 4);
    this.handle = create(
      options.allowOversizedWindow === true
        ? ZSTD_DIAGNOSTIC_WINDOW_LOG_MAX
        : DCZ_MAX_WINDOW_LOG,
    );
    if (this.handle === 0) {
      this.releaseAllocations();
      throw new Error('Zstandard decoder creation failed');
    }

    const rc = setDictionary(
      this.handle,
      this.dictionaryPointer,
      options.dictionary.byteLength,
    );
    if (rc !== 0) {
      this.destroy(this.handle);
      this.releaseAllocations();
      throw new Error(`Zstandard dictionary attachment failed (error ${rc})`);
    }
  }

  get bytesConsumed(): number {
    return this.consumed;
  }

  get bytesProduced(): number {
    return this.produced;
  }

  get finished(): boolean {
    return this.done;
  }

  push(chunk: Uint8Array): Uint8Array {
    this.assertUsable();
    // A completed zstd frame can be followed by another frame. The C shim
    // re-applies refPrefix when this push begins the next one.
    let input = chunk;
    if (this.done) {
      if (chunk.byteLength === 0) return new Uint8Array();
      input = chunksToBytes([this.pendingFramePrefix, chunk]);
      this.pendingFramePrefix = new Uint8Array();
      if (couldStartZstdFrame(input, 0)) {
        this.pendingFramePrefix = input;
        return new Uint8Array();
      }
      if (!startsZstdFrame(input, 0)) return new Uint8Array();
      this.done = false;
    }

    const inputPointer = putBytes(this.exports, input);
    const output: Uint8Array[] = [];
    let offset = 0;

    try {
      for (;;) {
        const status = this.pushWasm(
          this.handle,
          inputPointer + offset,
          input.byteLength - offset,
          this.outputPointer,
          OUTPUT_CHUNK_BYTES,
          this.consumedPointer,
          this.writtenPointer,
        );
        const consumed = readSize(this.exports, this.consumedPointer);
        const written = readSize(this.exports, this.writtenPointer);
        offset += consumed;
        this.consumed += consumed;
        this.produced += written;

        if (this.produced > this.maxOutputBytes) {
          this.dispose();
          throw new Error(
            `Zstandard decoded output exceeds maxOutputBytes (${this.maxOutputBytes})`,
          );
        }
        if (written > 0) {
          output.push(
            memoryView(this.exports).slice(
              this.outputPointer,
              this.outputPointer + written,
            ),
          );
        }
        if (status < 0) {
          this.dispose();
          throw new Error(`Zstandard decode failed (error ${status})`);
        }
        if (status === PUSH_DONE) {
          this.done = true;
          break;
        }
        if (consumed === 0 && written === 0 && status === PUSH_NEEDS_MORE_OUTPUT) {
          this.dispose();
          throw new Error('Zstandard decoder made no progress while draining output');
        }
        if (status === PUSH_NEEDS_MORE_OUTPUT) continue;
        if (status !== PUSH_NEEDS_MORE_INPUT) {
          this.dispose();
          throw new Error(`Zstandard decoder returned unknown status ${status}`);
        }
        if (offset < input.byteLength) {
          // The shim returns NEEDS_MORE_INPUT at a frame boundary when bytes
          // remain. Continue only for another zstd frame. Other bytes are
          // trailing data and must remain unconsumed for the conformance check.
          if (startsZstdFrame(input, offset)) continue;
          if (couldStartZstdFrame(input, offset)) {
            this.pendingFramePrefix = input.slice(offset);
          }
          this.done = true;
        }
        break;
      }
    } finally {
      if (inputPointer !== 0) this.exports.cd_free(inputPointer);
    }
    return chunksToBytes(output);
  }

  finish(): Uint8Array {
    this.assertUsable();
    if (this.done) return new Uint8Array();
    const output = this.push(new Uint8Array());
    if (!this.done) {
      this.dispose();
      throw new Error('Zstandard stream ended before the decoder reached the end');
    }
    return output;
  }

  dispose(): void {
    if (this.disposed) return;
    this.destroy(this.handle);
    this.releaseAllocations();
    this.disposed = true;
  }

  private releaseAllocations(): void {
    if (this.dictionaryPointer !== 0) this.exports.cd_free(this.dictionaryPointer);
    this.exports.cd_free(this.outputPointer);
    this.exports.cd_free(this.consumedPointer);
    this.exports.cd_free(this.writtenPointer);
  }

  private assertUsable(): void {
    if (this.disposed) throw new Error('Zstandard decode stream is disposed');
  }
}

class ZstdEncodeStream implements EncodeStream {
  private readonly destroy: WasmFunction;
  private readonly pushWasm: WasmFunction;
  private readonly handle: number;
  private readonly dictionaryPointer: number;
  private readonly outputPointer: number;
  private readonly consumedPointer: number;
  private readonly writtenPointer: number;
  private disposed = false;
  private done = false;
  private consumed = 0;
  private produced = 0;

  constructor(
    private readonly exports: CodecWasmExports,
    options: EncodeOptions,
  ) {
    const quality = checkedInteger('quality', options.quality ?? 22, 1, 22);
    const windowLog = checkedInteger(
      'windowLog',
      options.windowLog ?? dczMaxWindowLog(options.dictionary.byteLength),
      10,
      ZSTD_DIAGNOSTIC_WINDOW_LOG_MAX,
    );

    const create = requireFunction(exports, 'cd_zstd_encoder_create');
    this.pushWasm = requireFunction(exports, 'cd_zstd_encoder_push');
    this.destroy = requireFunction(exports, 'cd_zstd_encoder_destroy');
    const setDictionary = requireFunction(exports, 'cd_zstd_encoder_set_dictionary');

    this.dictionaryPointer = putBytes(exports, options.dictionary);
    this.outputPointer = allocate(exports, OUTPUT_CHUNK_BYTES);
    this.consumedPointer = allocate(exports, 4);
    this.writtenPointer = allocate(exports, 4);
    this.handle = create(quality, windowLog);
    if (this.handle === 0) {
      this.releaseAllocations();
      throw new Error('Zstandard encoder creation failed');
    }

    const rc = setDictionary(
      this.handle,
      this.dictionaryPointer,
      options.dictionary.byteLength,
    );
    if (rc !== 0) {
      this.destroy(this.handle);
      this.releaseAllocations();
      throw new Error(`Zstandard dictionary attachment failed (error ${rc})`);
    }
  }

  get bytesConsumed(): number {
    return this.consumed;
  }

  get bytesProduced(): number {
    return this.produced;
  }

  get finished(): boolean {
    return this.done;
  }

  push(chunk: Uint8Array): Uint8Array {
    this.assertUsable();
    if (this.done) throw new Error('Zstandard encode stream is already finished');
    return this.drain(chunk, false);
  }

  finish(): Uint8Array {
    this.assertUsable();
    if (this.done) return new Uint8Array();
    const output = this.drain(new Uint8Array(), true);
    if (!this.done) {
      this.dispose();
      throw new Error('Zstandard encoder did not finish');
    }
    return output;
  }

  dispose(): void {
    if (this.disposed) return;
    this.destroy(this.handle);
    this.releaseAllocations();
    this.disposed = true;
  }

  private drain(chunk: Uint8Array, finish: boolean): Uint8Array {
    const inputPointer = putBytes(this.exports, chunk);
    const output: Uint8Array[] = [];
    let offset = 0;

    try {
      for (;;) {
        const status = this.pushWasm(
          this.handle,
          inputPointer + offset,
          chunk.byteLength - offset,
          finish ? 1 : 0,
          this.outputPointer,
          OUTPUT_CHUNK_BYTES,
          this.consumedPointer,
          this.writtenPointer,
        );
        const consumed = readSize(this.exports, this.consumedPointer);
        const written = readSize(this.exports, this.writtenPointer);
        offset += consumed;
        this.consumed += consumed;
        this.produced += written;
        if (written > 0) {
          output.push(
            memoryView(this.exports).slice(
              this.outputPointer,
              this.outputPointer + written,
            ),
          );
        }
        if (status < 0) {
          this.dispose();
          throw new Error(`Zstandard encode failed (error ${status})`);
        }
        if (status === PUSH_DONE) {
          this.done = true;
          break;
        }
        if (consumed === 0 && written === 0 && status === PUSH_NEEDS_MORE_OUTPUT) {
          this.dispose();
          throw new Error('Zstandard encoder made no progress while draining output');
        }
        if (status === PUSH_NEEDS_MORE_OUTPUT) continue;
        if (status !== PUSH_NEEDS_MORE_INPUT) {
          this.dispose();
          throw new Error(`Zstandard encoder returned unknown status ${status}`);
        }
        if (offset < chunk.byteLength) continue;
        break;
      }
    } finally {
      if (inputPointer !== 0) this.exports.cd_free(inputPointer);
    }
    return chunksToBytes(output);
  }

  private releaseAllocations(): void {
    if (this.dictionaryPointer !== 0) this.exports.cd_free(this.dictionaryPointer);
    this.exports.cd_free(this.outputPointer);
    this.exports.cd_free(this.consumedPointer);
    this.exports.cd_free(this.writtenPointer);
  }

  private assertUsable(): void {
    if (this.disposed) throw new Error('Zstandard encode stream is disposed');
  }
}

function createDecoder(exports: CodecWasmExports): Decoder {
  return {
    info: ZSTD_BUILD,
    async decode(input: Uint8Array, options: DecodeOptions): Promise<DecodeResult> {
      const stream = new ZstdDecodeStream(exports, {
        ...options,
        maxOutputBytes: options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES,
      });
      try {
        const output = chunksToBytes([stream.push(input), stream.finish()]);
        return {
          output,
          bytesConsumed: stream.bytesConsumed,
          windowInfo: stream.windowInfo,
        };
      } finally {
        stream.dispose();
      }
    },
    createDecodeStream(options: DecodeOptions): DecodeStream {
      return new ZstdDecodeStream(exports, options);
    },
    dispose(): void {
      // The memoised module is process-scoped. Individual streams own all state.
    },
  };
}

function createEncoder(exports: CodecWasmExports): Encoder {
  return {
    info: ZSTD_BUILD,
    async encode(input: Uint8Array, options: EncodeOptions): Promise<EncodeResult> {
      const windowLog = checkedInteger(
        'windowLog',
        options.windowLog ?? dczMaxWindowLog(options.dictionary.byteLength),
        10,
        ZSTD_DIAGNOSTIC_WINDOW_LOG_MAX,
      );
      const started = performance.now();
      const stream = new ZstdEncodeStream(exports, { ...options, windowLog });
      try {
        const output = chunksToBytes([stream.push(input), stream.finish()]);
        return {
          output,
          encodeMs: performance.now() - started,
          windowInfo: {
            windowLog,
            windowBytes: 2 ** windowLog,
          },
        };
      } finally {
        stream.dispose();
      }
    },
    createEncodeStream(options: EncodeOptions): EncodeStream {
      return new ZstdEncodeStream(exports, options);
    },
    dispose(): void {
      // The memoised module is process-scoped. Individual streams own all state.
    },
  };
}

let decoderPromise: Promise<Decoder> | undefined;
let encoderPromise: Promise<Encoder> | undefined;

/**
 * Load and memoise the Zstandard decoder without touching the encoder artifact.
 *
 * The C shim raises ZSTD_d_windowLogMax and re-applies refPrefix at each frame.
 */
export function loadZstdDecoder(): Promise<Decoder> {
  decoderPromise ??= instantiateCodecWasm('zstd-decode').then(createDecoder);
  return decoderPromise;
}

/** Load and memoise the Zstandard encoder without touching the decoder artifact. */
export function loadZstdEncoder(): Promise<Encoder> {
  encoderPromise ??= instantiateCodecWasm('zstd-encode').then(createEncoder);
  return encoderPromise;
}
