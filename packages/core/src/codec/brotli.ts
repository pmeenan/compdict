/**
 * Brotli codec, backed by a bundled wasm build of google/brotli.
 *
 * FROZEN CONTRACT.
 *
 * Decoder and encoder load separately: the encoder plus Brotli's static
 * dictionary is most of the wasm payload, and a validation-only run must never
 * pay for it.
 *
 * Terminology trap worth reading once. RFC 9842 Section 4 says the dcb
 * dictionary is "treated as a prefix dictionary as defined in Section 8.2 of
 * [SHARED-BROTLI]". At the libbrotli API level that is
 * `BROTLI_SHARED_DICTIONARY_RAW` — "raw" there means "a plain byte blob" as
 * opposed to `SERIALIZED` (a structured shared-dictionary container), and has
 * nothing to do with the `type=raw` of RFC 9842 Section 2.1.4. Both names are
 * correct in their own layer and they refer to different things.
 */

import type { Decoder, Encoder } from './types.js';
import { notImplemented } from '../types/result.js';

/**
 * Load the Brotli decoder.
 *
 * Attaches the dictionary with `BrotliDecoderAttachDictionary` in raw/prefix
 * mode. Large-window mode stays **off** unless `allowOversizedWindow` is set:
 * with it off, a stream using lgwin > 24 fails to decode, which is the correct
 * conformance outcome for dcb (RFC 9842 Section 4 caps the window at 16 MB, and
 * lgwin 24 is exactly that ceiling).
 *
 * Memoised; repeated calls return the same instance.
 */
export function loadBrotliDecoder(): Promise<Decoder> {
  return notImplemented('loadBrotliDecoder');
}

/**
 * Load the Brotli encoder.
 *
 * Uses the prepared-dictionary path
 * (`BrotliEncoderPrepareDictionary` / `BrotliEncoderAttachPreparedDictionary`)
 * so that encoding many assets against one dictionary prepares it once.
 * Memoised.
 */
export function loadBrotliEncoder(): Promise<Encoder> {
  return notImplemented('loadBrotliEncoder');
}
