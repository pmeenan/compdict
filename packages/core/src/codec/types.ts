/**
 * The codec interface.
 *
 * FROZEN CONTRACT.
 *
 * Two properties drive this design:
 *
 *  1. **Lazy loading.** The Brotli encoder plus its static dictionary is most of
 *     the wasm payload, and the overwhelmingly common operation — validating a
 *     stream someone else produced — never needs it. Decoders and encoders are
 *     therefore separately loadable modules behind async factories, so a
 *     validation-only run never instantiates the encoder.
 *
 *  2. **Determinism.** These are bundled wasm builds of pinned upstream commits,
 *     not `node:zlib`. A verdict must not change because the host Node bundled a
 *     different Brotli. Every loaded codec reports the commit it was built from
 *     via {@link CodecInfo}, and that lands in the report. This is the one place
 *     the Node API surface is deliberately not used for the job it could do.
 */

import type { StreamWindowInfo } from '../types/dictionary.js';

export interface CodecInfo {
  readonly name: 'brotli' | 'zstd';
  /** Upstream release version, e.g. `1.1.0`. */
  readonly version: string;
  /** Exact upstream commit the wasm was built from. */
  readonly commit: string;
}

export interface DecodeOptions {
  /**
   * The raw dictionary bytes.
   *
   * Attached as a Brotli **prefix** dictionary (RFC 9842 Section 4, Shared
   * Brotli Section 8.2 — which is `BROTLI_SHARED_DICTIONARY_RAW` at the
   * libbrotli API level, an unfortunate collision of the word "raw") or as a
   * Zstandard **raw prefix** via `ZSTD_DCtx_refPrefix` (RFC 9842 Section 5).
   * Never the zstd trained-dictionary loading path.
   */
  readonly dictionary: Uint8Array;

  /**
   * Cap on decoded output, as a denial-of-service guard for network input: a
   * dictionary-compressed stream can expand enormously.
   *
   * This is a safety limit, not a format limit. RFC 9842 bounds neither
   * dictionary size nor resource size, so a value set here must be well clear of
   * anything legitimate. Prefer {@link Decoder.createDecodeStream} over raising
   * this: streaming keeps memory bounded without capping the resource at all.
   */
  readonly maxOutputBytes?: number;

  /**
   * Permit windows larger than the encoding's conformance limit.
   *
   * Off by default, which makes a decode failure on an over-large window the
   * *correct* conformance outcome. Validation turns it on for a second,
   * diagnostic-only pass so the report can say "this stream uses a 32 MB window,
   * which exceeds the 16 MB limit" instead of "corrupt input" — which is the
   * difference between an actionable finding and a support ticket.
   */
  readonly allowOversizedWindow?: boolean;
}

export interface DecodeResult {
  readonly output: Uint8Array;
  /** Bytes of input the decoder consumed. Less than the input means trailing data. */
  readonly bytesConsumed: number;
  readonly windowInfo: StreamWindowInfo | null;
}

/**
 * An incremental decode in progress.
 *
 * This is the interface with no resource-size ceiling: only the window and the
 * dictionary stay resident, never the whole input or output. RFC 9842 does not
 * bound resource size, and Section 4 explicitly contemplates resources larger
 * than the compression window, so the tool must not impose a bound of its own.
 * See docs/decisions/0015-streaming-codec-abi.md.
 */
export interface DecodeStream {
  /** Feed a chunk. Returns whatever output became ready, possibly empty. */
  push(chunk: Uint8Array): Uint8Array;
  /** Signal end of input. Returns any remaining output. */
  finish(): Uint8Array;
  /** Total input bytes consumed so far. */
  readonly bytesConsumed: number;
  /** Total output bytes produced so far. */
  readonly bytesProduced: number;
  /** True once the compressed stream has been fully decoded. */
  readonly finished: boolean;
  readonly windowInfo: StreamWindowInfo | null;
  dispose(): void;
}

export interface Decoder {
  readonly info: CodecInfo;
  /**
   * Decode a **bare** compressed stream. The dcb/dcz fixed header must already
   * have been stripped by the framing layer. Keeping framing out of the codec is
   * what lets the same decoder serve both a conformance run and a plain
   * `br`/`zstd` baseline measurement.
   *
   * Convenience for inputs that fit comfortably in memory. Use
   * {@link createDecodeStream} for anything large or of unknown size.
   */
  decode(input: Uint8Array, options: DecodeOptions): Promise<DecodeResult>;
  /** Begin an incremental decode. */
  createDecodeStream(options: DecodeOptions): DecodeStream;
  /** Release wasm memory. Safe to call more than once. */
  dispose(): void;
}

export interface EncodeOptions {
  /** Raw dictionary bytes; attached exactly as described in {@link DecodeOptions}. */
  readonly dictionary: Uint8Array;
  /**
   * Compression quality. Brotli 0..11, Zstandard 1..22. Defaults to the
   * codec's own maximum, since a conformance tool's default should show what the
   * format can do, not what is fast.
   */
  readonly quality?: number;
  /**
   * Base-2 log of the compression window. Defaults to the largest value the
   * encoding permits for this dictionary size: 24 for dcb, and for dcz
   * the next power of two at or above `max(8 MiB, 1.25 x dictionary)`, capped at 128 MiB.
   *
   * For dcb this bounds the window and nothing else. The dictionary may be much
   * larger than the window and is still fully reachable, up to
   * `DCB_MAX_REACHABLE_DICTIONARY_BYTES`. For dcz the window does bound how much
   * of the dictionary stays available, which is why its limit scales with
   * dictionary size. See docs/decisions/0011-window-limits-and-sizes.md.
   */
  readonly windowLog?: number;
  /**
   * Uncompressed size hint. Brotli uses it to pick internal parameters.
   *
   * Saturates above 4 GiB, since `BROTLI_PARAM_SIZE_HINT` is a uint32. A
   * saturated hint costs a little ratio and nothing else. Omit it when streaming
   * an input of unknown size.
   */
  readonly sizeHint?: number;
}

export interface EncodeResult {
  /** The bare compressed stream, without the dcb/dcz header. */
  readonly output: Uint8Array;
  /** Wall-clock encode time in milliseconds. */
  readonly encodeMs: number;
  readonly windowInfo: StreamWindowInfo;
}

/** An incremental encode in progress. Mirrors {@link DecodeStream}. */
export interface EncodeStream {
  push(chunk: Uint8Array): Uint8Array;
  finish(): Uint8Array;
  readonly bytesConsumed: number;
  readonly bytesProduced: number;
  readonly finished: boolean;
  dispose(): void;
}

export interface Encoder {
  readonly info: CodecInfo;
  /** Convenience for inputs that fit comfortably in memory. */
  encode(input: Uint8Array, options: EncodeOptions): Promise<EncodeResult>;
  /** Begin an incremental encode. */
  createEncodeStream(options: EncodeOptions): EncodeStream;
  dispose(): void;
}

/**
 * Async factories. Implementations must memoise: instantiating the wasm module
 * more than once per process is pure waste.
 */
export type DecoderLoader = () => Promise<Decoder>;
export type EncoderLoader = () => Promise<Encoder>;
