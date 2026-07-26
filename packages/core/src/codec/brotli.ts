/**
 * Brotli codec, backed by the committed google/brotli wasm artifacts.
 *
 * FROZEN CONTRACT: decoder and encoder load separately so validation never
 * instantiates the much larger encoder module.
 *
 * RFC 9842 Section 4 uses a Brotli prefix dictionary. The shim attaches it as
 * BROTLI_SHARED_DICTIONARY_RAW, where "raw" means a plain byte blob rather than
 * a serialised shared-dictionary container.
 */

import { performance } from 'node:perf_hooks';

import { DCB_MAX_WINDOW_LOG } from '../spec/constants.js';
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
import { BROTLI_BUILD } from './versions.generated.js';

const PUSH_NEEDS_MORE_INPUT = 0;
const PUSH_NEEDS_MORE_OUTPUT = 1;
const PUSH_DONE = 2;
const OUTPUT_CHUNK_BYTES = 64 * 1024;
const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024 * 1024;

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

class BrotliDecodeStream implements DecodeStream {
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

  constructor(
    private readonly exports: CodecWasmExports,
    options: DecodeOptions,
  ) {
    this.maxOutputBytes = checkedMaxOutputBytes(options.maxOutputBytes);
    const create = requireFunction(exports, 'cd_brotli_decoder_create');
    this.pushWasm = requireFunction(exports, 'cd_brotli_decoder_push');
    this.destroy = requireFunction(exports, 'cd_brotli_decoder_destroy');
    const attach = requireFunction(exports, 'cd_brotli_decoder_attach_dictionary');

    this.dictionaryPointer = putBytes(exports, options.dictionary);
    this.outputPointer = allocate(exports, OUTPUT_CHUNK_BYTES);
    this.consumedPointer = allocate(exports, 4);
    this.writtenPointer = allocate(exports, 4);
    this.handle = create(options.allowOversizedWindow === true ? 1 : 0);
    if (this.handle === 0) {
      this.releaseAllocations();
      throw new Error('Brotli decoder creation failed');
    }

    const rc = attach(
      this.handle,
      this.dictionaryPointer,
      options.dictionary.byteLength,
    );
    if (rc !== 0) {
      this.destroy(this.handle);
      this.releaseAllocations();
      throw new Error(`Brotli dictionary attachment failed (error ${rc})`);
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
    if (this.done) return new Uint8Array();

    const inputPointer = putBytes(this.exports, chunk);
    const output: Uint8Array[] = [];
    let offset = 0;

    try {
      for (;;) {
        const status = this.pushWasm(
          this.handle,
          inputPointer + offset,
          chunk.byteLength - offset,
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
            `Brotli decoded output exceeds maxOutputBytes (${this.maxOutputBytes})`,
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
          throw new Error(`Brotli decode failed (error ${status})`);
        }
        if (status === PUSH_DONE) {
          this.done = true;
          break;
        }
        if (consumed === 0 && written === 0 && status === PUSH_NEEDS_MORE_OUTPUT) {
          this.dispose();
          throw new Error('Brotli decoder made no progress while draining output');
        }
        if (status === PUSH_NEEDS_MORE_OUTPUT) continue;
        if (status !== PUSH_NEEDS_MORE_INPUT) {
          this.dispose();
          throw new Error(`Brotli decoder returned unknown status ${status}`);
        }
        if (offset < chunk.byteLength) continue;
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
      throw new Error('Brotli stream ended before the decoder reached the end');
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
    if (this.disposed) throw new Error('Brotli decode stream is disposed');
  }
}

class BrotliEncodeStream implements EncodeStream {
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
    const quality = checkedInteger('quality', options.quality ?? 11, 0, 11);
    const windowLog = checkedInteger(
      'windowLog',
      options.windowLog ?? DCB_MAX_WINDOW_LOG,
      10,
      30,
    );
    const sizeHint = options.sizeHint ?? 0;
    if (!Number.isSafeInteger(sizeHint) || sizeHint < 0) {
      throw new RangeError('sizeHint must be a non-negative safe integer');
    }

    const create = requireFunction(exports, 'cd_brotli_encoder_create');
    this.pushWasm = requireFunction(exports, 'cd_brotli_encoder_push');
    this.destroy = requireFunction(exports, 'cd_brotli_encoder_destroy');
    const attach = requireFunction(exports, 'cd_brotli_encoder_attach_dictionary');

    this.dictionaryPointer = putBytes(exports, options.dictionary);
    this.outputPointer = allocate(exports, OUTPUT_CHUNK_BYTES);
    this.consumedPointer = allocate(exports, 4);
    this.writtenPointer = allocate(exports, 4);
    this.handle = create(quality, windowLog, Math.min(sizeHint, 0xffff_ffff));
    if (this.handle === 0) {
      this.releaseAllocations();
      throw new Error('Brotli encoder creation failed');
    }

    const rc = attach(
      this.handle,
      this.dictionaryPointer,
      options.dictionary.byteLength,
      quality,
    );
    if (rc !== 0) {
      this.destroy(this.handle);
      this.releaseAllocations();
      throw new Error(`Brotli dictionary attachment failed (error ${rc})`);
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
    if (this.done) throw new Error('Brotli encode stream is already finished');
    return this.drain(chunk, false);
  }

  finish(): Uint8Array {
    this.assertUsable();
    if (this.done) return new Uint8Array();
    const output = this.drain(new Uint8Array(), true);
    if (!this.done) {
      this.dispose();
      throw new Error('Brotli encoder did not finish');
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
          throw new Error(`Brotli encode failed (error ${status})`);
        }
        if (status === PUSH_DONE) {
          this.done = true;
          break;
        }
        if (consumed === 0 && written === 0 && status === PUSH_NEEDS_MORE_OUTPUT) {
          this.dispose();
          throw new Error('Brotli encoder made no progress while draining output');
        }
        if (status === PUSH_NEEDS_MORE_OUTPUT) continue;
        if (status !== PUSH_NEEDS_MORE_INPUT) {
          this.dispose();
          throw new Error(`Brotli encoder returned unknown status ${status}`);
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
    if (this.disposed) throw new Error('Brotli encode stream is disposed');
  }
}

function createDecoder(exports: CodecWasmExports): Decoder {
  return {
    info: BROTLI_BUILD,
    async decode(input: Uint8Array, options: DecodeOptions): Promise<DecodeResult> {
      const stream = new BrotliDecodeStream(exports, {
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
      return new BrotliDecodeStream(exports, options);
    },
    dispose(): void {
      // The memoised module is process-scoped. Individual streams own all state.
    },
  };
}

function createEncoder(exports: CodecWasmExports): Encoder {
  return {
    info: BROTLI_BUILD,
    async encode(input: Uint8Array, options: EncodeOptions): Promise<EncodeResult> {
      const windowLog = checkedInteger(
        'windowLog',
        options.windowLog ?? DCB_MAX_WINDOW_LOG,
        10,
        30,
      );
      const started = performance.now();
      const stream = new BrotliEncodeStream(exports, {
        ...options,
        windowLog,
        sizeHint: options.sizeHint ?? input.byteLength,
      });
      try {
        const output = chunksToBytes([stream.push(input), stream.finish()]);
        return {
          output,
          encodeMs: performance.now() - started,
          windowInfo: {
            windowLog,
            windowBytes: 2 ** windowLog - 16,
          },
        };
      } finally {
        stream.dispose();
      }
    },
    createEncodeStream(options: EncodeOptions): EncodeStream {
      return new BrotliEncodeStream(exports, options);
    },
    dispose(): void {
      // The memoised module is process-scoped. Individual streams own all state.
    },
  };
}

let decoderPromise: Promise<Decoder> | undefined;
let encoderPromise: Promise<Encoder> | undefined;

/**
 * Load and memoise the Brotli decoder without touching the encoder artifact.
 */
export function loadBrotliDecoder(): Promise<Decoder> {
  decoderPromise ??= instantiateCodecWasm('brotli-decode').then(createDecoder);
  return decoderPromise;
}

/**
 * Load and memoise the Brotli encoder without touching the decoder artifact.
 */
export function loadBrotliEncoder(): Promise<Encoder> {
  encoderPromise ??= instantiateCodecWasm('brotli-encode').then(createEncoder);
  return encoderPromise;
}
