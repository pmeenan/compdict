/*
 * Stable wasm ABI for the Brotli codec.
 *
 * FROZEN CONTRACT: the exported symbol names and signatures here are what
 * `packages/core/src/codec/brotli.ts` binds to. Changing one means changing both
 * sides and rebuilding the artifacts.
 *
 * Deliberately a flat C ABI over linear memory with explicit malloc/free rather
 * than an emscripten-generated JS wrapper. The glue emscripten emits branches on
 * the host environment and reaches for Node APIs, which would break the
 * browser-safety rule that `@compdict/core` depends on.
 *
 * SIZE MODEL — read this before changing anything here.
 *
 *   The dcb compression window is capped at 16 MB (RFC 9842 Section 4). That cap
 *   applies to the WINDOW ONLY. It does not bound the dictionary and it does not
 *   bound the resource:
 *
 *     - Brotli addresses the attached dictionary at distances BEYOND the window
 *       (see the compound-dictionary branch in brotli's dec/decode.c), so a
 *       dictionary far larger than 16 MB is fully reachable. Verified: a 17.6 MiB
 *       dictionary at lgwin=24 with large-window mode OFF round-trips exactly.
 *     - RFC 9842 Section 4 states outright that the full dictionary is available
 *       "independent of the compression window, allowing for delta-compression
 *       of resources larger than the compression window".
 *
 *   Resources are therefore unbounded in principle, and the STREAMING entry
 *   points below are the ones that deliver that: they hold only the window plus
 *   the dictionary, never the whole input or output. The one-shot helpers are a
 *   convenience for inputs that comfortably fit in memory and MUST NOT be the
 *   only path.
 *
 *   The dictionary must be fully resident (libbrotli requires it), so it is
 *   bounded by the wasm address space — ~4 GiB under wasm32. That is a limit of
 *   this build, not of the format. See docs/decisions/0015-size-limits.md.
 *
 * All int-returning functions use 0 for success and negative values for failure,
 * except the *_push functions, which return a positive status. See CD_PUSH_*.
 */

#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

#include <brotli/decode.h>
#include <brotli/encode.h>
#include <brotli/shared_dictionary.h>

#define CD_OK 0
#define CD_ERR_ALLOC -1
#define CD_ERR_DICTIONARY -2
#define CD_ERR_STREAM -3
#define CD_ERR_OUTPUT_TOO_SMALL -4
#define CD_ERR_PARAM -5

/* *_push status codes. */
#define CD_PUSH_NEEDS_MORE_INPUT 0
#define CD_PUSH_NEEDS_MORE_OUTPUT 1
#define CD_PUSH_DONE 2

__attribute__((export_name("cd_malloc"))) void *cd_malloc(size_t size) {
  return malloc(size);
}

__attribute__((export_name("cd_free"))) void cd_free(void *ptr) { free(ptr); }

#ifdef CD_BUILD_DECODER

typedef struct {
  BrotliDecoderState *state;
} CdBrotliDecoder;

/*
 * Create a streaming decoder.
 *
 * large_window: 0 keeps the decoder at the standard lgwin <= 24 ceiling, which is
 * exactly the 16 MB dcb limit, so an over-large window fails here and that is the
 * correct conformance outcome. 1 enables large-window mode purely so validation
 * can run a second diagnostic pass and report the actual window instead of
 * "corrupt input".
 */
__attribute__((export_name("cd_brotli_decoder_create"))) CdBrotliDecoder *
cd_brotli_decoder_create(int large_window) {
  CdBrotliDecoder *d = (CdBrotliDecoder *)malloc(sizeof(CdBrotliDecoder));
  if (d == NULL) return NULL;
  d->state = BrotliDecoderCreateInstance(NULL, NULL, NULL);
  if (d->state == NULL) {
    free(d);
    return NULL;
  }
  if (large_window) {
    if (!BrotliDecoderSetParameter(d->state, BROTLI_DECODER_PARAM_LARGE_WINDOW,
                                   1u)) {
      BrotliDecoderDestroyInstance(d->state);
      free(d);
      return NULL;
    }
  }
  return d;
}

/*
 * Attach the raw (prefix) dictionary. Must be called before the first push.
 *
 * The dcb dictionary is a prefix dictionary per RFC 9842 Section 4 and Shared
 * Brotli Section 8.2. At this API that is BROTLI_SHARED_DICTIONARY_RAW — "raw"
 * meaning a plain byte blob rather than a serialised shared-dictionary
 * container. It is unrelated to the `type=raw` of RFC 9842 Section 2.1.4.
 *
 * The caller must keep the dictionary bytes resident for the decoder's lifetime.
 */
__attribute__((export_name("cd_brotli_decoder_attach_dictionary"))) int
cd_brotli_decoder_attach_dictionary(CdBrotliDecoder *d, const uint8_t *dictionary,
                                    size_t dictionary_len) {
  if (d == NULL) return CD_ERR_PARAM;
  if (dictionary == NULL || dictionary_len == 0) return CD_OK;
  if (!BrotliDecoderAttachDictionary(d->state, BROTLI_SHARED_DICTIONARY_RAW,
                                     dictionary_len, dictionary)) {
    return CD_ERR_DICTIONARY;
  }
  return CD_OK;
}

/*
 * Push one chunk of input and drain whatever output is ready.
 *
 * Returns CD_PUSH_NEEDS_MORE_INPUT, CD_PUSH_NEEDS_MORE_OUTPUT, CD_PUSH_DONE, or
 * a negative CD_ERR_*. On CD_PUSH_NEEDS_MORE_OUTPUT the caller drains `out` and
 * calls again with the remaining input (in + *in_consumed).
 *
 * Neither the total input nor the total output is bounded by anything here: only
 * the window and the dictionary stay resident.
 */
__attribute__((export_name("cd_brotli_decoder_push"))) int
cd_brotli_decoder_push(CdBrotliDecoder *d, const uint8_t *input, size_t input_len,
                       uint8_t *output, size_t output_cap, size_t *in_consumed,
                       size_t *out_written) {
  if (d == NULL) return CD_ERR_PARAM;

  size_t available_in = input_len;
  const uint8_t *next_in = input;
  size_t available_out = output_cap;
  uint8_t *next_out = output;

  BrotliDecoderResult result = BrotliDecoderDecompressStream(
      d->state, &available_in, &next_in, &available_out, &next_out, NULL);

  if (in_consumed != NULL) *in_consumed = input_len - available_in;
  if (out_written != NULL) *out_written = output_cap - available_out;

  switch (result) {
    case BROTLI_DECODER_RESULT_SUCCESS:
      return CD_PUSH_DONE;
    case BROTLI_DECODER_RESULT_NEEDS_MORE_INPUT:
      return CD_PUSH_NEEDS_MORE_INPUT;
    case BROTLI_DECODER_RESULT_NEEDS_MORE_OUTPUT:
      return CD_PUSH_NEEDS_MORE_OUTPUT;
    default:
      return CD_ERR_STREAM;
  }
}

/* True once the stream has been fully decoded. */
__attribute__((export_name("cd_brotli_decoder_is_finished"))) int
cd_brotli_decoder_is_finished(CdBrotliDecoder *d) {
  if (d == NULL) return 0;
  return BrotliDecoderIsFinished(d->state) ? 1 : 0;
}

__attribute__((export_name("cd_brotli_decoder_destroy"))) void
cd_brotli_decoder_destroy(CdBrotliDecoder *d) {
  if (d == NULL) return;
  BrotliDecoderDestroyInstance(d->state);
  free(d);
}

/*
 * One-shot decode. Convenience only, for inputs that fit in memory; the
 * streaming path above is the one with no size ceiling.
 */
__attribute__((export_name("cd_brotli_decode"))) int cd_brotli_decode(
    const uint8_t *input, size_t input_len, const uint8_t *dictionary,
    size_t dictionary_len, uint8_t *output, size_t output_cap, int large_window,
    size_t *out_written, size_t *out_consumed) {
  CdBrotliDecoder *d = cd_brotli_decoder_create(large_window);
  if (d == NULL) return CD_ERR_ALLOC;

  int rc = cd_brotli_decoder_attach_dictionary(d, dictionary, dictionary_len);
  if (rc != CD_OK) {
    cd_brotli_decoder_destroy(d);
    return rc;
  }

  size_t consumed = 0;
  size_t written = 0;
  int status = cd_brotli_decoder_push(d, input, input_len, output, output_cap,
                                      &consumed, &written);

  if (out_written != NULL) *out_written = written;
  if (out_consumed != NULL) *out_consumed = consumed;

  cd_brotli_decoder_destroy(d);

  if (status < 0) return status;
  if (status == CD_PUSH_NEEDS_MORE_OUTPUT) return CD_ERR_OUTPUT_TOO_SMALL;
  if (status == CD_PUSH_NEEDS_MORE_INPUT) return CD_ERR_STREAM; /* truncated */
  return CD_OK;
}

/* Upstream version, as BROTLI_VERSION (0xMMmmmppp). */
__attribute__((export_name("cd_brotli_version"))) uint32_t
cd_brotli_version(void) {
  return (uint32_t)BrotliDecoderVersion();
}

#endif /* CD_BUILD_DECODER */

#ifdef CD_BUILD_ENCODER

typedef struct {
  BrotliEncoderState *state;
  BrotliEncoderPreparedDictionary *prepared;
} CdBrotliEncoder;

/*
 * Create a streaming encoder.
 *
 * size_hint is the uncompressed size. BROTLI_PARAM_SIZE_HINT is a uint32, so it
 * saturates for inputs above 4 GiB — the hint only helps the encoder pick
 * parameters and a saturated value costs a little ratio, nothing more. Pass 0
 * when the size is unknown, which is the normal case when streaming.
 */
__attribute__((export_name("cd_brotli_encoder_create"))) CdBrotliEncoder *
cd_brotli_encoder_create(int quality, int lgwin, uint32_t size_hint) {
  if (quality < BROTLI_MIN_QUALITY || quality > BROTLI_MAX_QUALITY) return NULL;

  CdBrotliEncoder *e = (CdBrotliEncoder *)malloc(sizeof(CdBrotliEncoder));
  if (e == NULL) return NULL;
  e->prepared = NULL;
  e->state = BrotliEncoderCreateInstance(NULL, NULL, NULL);
  if (e->state == NULL) {
    free(e);
    return NULL;
  }

  int ok = BrotliEncoderSetParameter(e->state, BROTLI_PARAM_QUALITY,
                                     (uint32_t)quality) &&
           BrotliEncoderSetParameter(e->state, BROTLI_PARAM_LGWIN,
                                     (uint32_t)lgwin) &&
           BrotliEncoderSetParameter(e->state, BROTLI_PARAM_SIZE_HINT, size_hint);

  /*
   * lgwin > 24 needs large-window mode on the encoder. dcb never wants it
   * (RFC 9842 Section 4 caps the window at 16 MB, which is lgwin 24), but this
   * export also serves plain-br baseline measurement, so it is permitted rather
   * than rejected here.
   */
  if (ok && lgwin > BROTLI_MAX_WINDOW_BITS) {
    ok = BrotliEncoderSetParameter(e->state, BROTLI_PARAM_LARGE_WINDOW, 1u);
  }

  if (!ok) {
    BrotliEncoderDestroyInstance(e->state);
    free(e);
    return NULL;
  }
  return e;
}

/*
 * Prepare and attach the raw dictionary. Must be called before the first push.
 *
 * The prepared dictionary is owned by this encoder and freed by
 * cd_brotli_encoder_destroy. The caller must keep the source bytes resident
 * until then.
 */
__attribute__((export_name("cd_brotli_encoder_attach_dictionary"))) int
cd_brotli_encoder_attach_dictionary(CdBrotliEncoder *e, const uint8_t *dictionary,
                                    size_t dictionary_len, int quality) {
  if (e == NULL) return CD_ERR_PARAM;
  if (dictionary == NULL || dictionary_len == 0) return CD_OK;

  e->prepared = BrotliEncoderPrepareDictionary(BROTLI_SHARED_DICTIONARY_RAW,
                                               dictionary_len, dictionary,
                                               quality, NULL, NULL, NULL);
  if (e->prepared == NULL) return CD_ERR_DICTIONARY;
  if (!BrotliEncoderAttachPreparedDictionary(e->state, e->prepared)) {
    return CD_ERR_DICTIONARY;
  }
  return CD_OK;
}

/*
 * Push one chunk of input and drain whatever output is ready.
 *
 * `finish` non-zero signals end of input; keep calling until the return value is
 * CD_PUSH_DONE. Returns CD_PUSH_NEEDS_MORE_INPUT, CD_PUSH_NEEDS_MORE_OUTPUT,
 * CD_PUSH_DONE, or a negative CD_ERR_*.
 */
__attribute__((export_name("cd_brotli_encoder_push"))) int
cd_brotli_encoder_push(CdBrotliEncoder *e, const uint8_t *input, size_t input_len,
                       int finish, uint8_t *output, size_t output_cap,
                       size_t *in_consumed, size_t *out_written) {
  if (e == NULL) return CD_ERR_PARAM;

  size_t available_in = input_len;
  const uint8_t *next_in = input;
  size_t available_out = output_cap;
  uint8_t *next_out = output;

  BrotliEncoderOperation op =
      finish ? BROTLI_OPERATION_FINISH : BROTLI_OPERATION_PROCESS;

  if (!BrotliEncoderCompressStream(e->state, op, &available_in, &next_in,
                                   &available_out, &next_out, NULL)) {
    return CD_ERR_STREAM;
  }

  if (in_consumed != NULL) *in_consumed = input_len - available_in;
  if (out_written != NULL) *out_written = output_cap - available_out;

  if (BrotliEncoderIsFinished(e->state)) return CD_PUSH_DONE;
  if (BrotliEncoderHasMoreOutput(e->state) || available_in > 0) {
    return CD_PUSH_NEEDS_MORE_OUTPUT;
  }
  return CD_PUSH_NEEDS_MORE_INPUT;
}

__attribute__((export_name("cd_brotli_encoder_destroy"))) void
cd_brotli_encoder_destroy(CdBrotliEncoder *e) {
  if (e == NULL) return;
  BrotliEncoderDestroyInstance(e->state);
  if (e->prepared != NULL) BrotliEncoderDestroyPreparedDictionary(e->prepared);
  free(e);
}

/*
 * One-shot encode. Convenience only; the streaming path above is the one with no
 * size ceiling.
 */
__attribute__((export_name("cd_brotli_encode"))) int cd_brotli_encode(
    const uint8_t *input, size_t input_len, const uint8_t *dictionary,
    size_t dictionary_len, uint8_t *output, size_t output_cap, int quality,
    int lgwin, size_t size_hint, size_t *out_written) {
  uint32_t hint =
      size_hint > 0xffffffffu ? 0xffffffffu : (uint32_t)size_hint;

  CdBrotliEncoder *e = cd_brotli_encoder_create(quality, lgwin, hint);
  if (e == NULL) return CD_ERR_PARAM;

  int rc = cd_brotli_encoder_attach_dictionary(e, dictionary, dictionary_len,
                                               quality);
  if (rc != CD_OK) {
    cd_brotli_encoder_destroy(e);
    return rc;
  }

  size_t written = 0;
  int status = cd_brotli_encoder_push(e, input, input_len, 1, output, output_cap,
                                      NULL, &written);

  if (out_written != NULL) *out_written = written;
  cd_brotli_encoder_destroy(e);

  if (status < 0) return status;
  if (status != CD_PUSH_DONE) return CD_ERR_OUTPUT_TOO_SMALL;
  return CD_OK;
}

__attribute__((export_name("cd_brotli_version"))) uint32_t
cd_brotli_version(void) {
  return (uint32_t)BrotliEncoderVersion();
}

#endif /* CD_BUILD_ENCODER */
