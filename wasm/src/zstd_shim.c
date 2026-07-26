/*
 * Stable wasm ABI for the Zstandard codec.
 *
 * FROZEN CONTRACT: bound by `packages/core/src/codec/zstd.ts`.
 *
 * facebook/zstd is dual-licensed BSD-3-Clause OR GPL-2.0. This project elects
 * BSD-3-Clause; see NOTICE and license-allowlist.json.
 *
 * SIZE MODEL — note how this differs from Brotli.
 *
 *   For dcz the window DOES bound dictionary reach. RFC 9842 Section 5: "the full
 *   dictionary is available during compression and decompression until the size
 *   of the input exceeds the compression window. Beyond that point, the
 *   dictionary becomes unavailable." That is exactly why the dcz window scales
 *   with dictionary size: the next power of two at or above
 *   max(8 MiB, 1.25 x dictionary), capped at 128 MiB. The dcb window, by
 *   contrast, is a flat 16 MB and bounds nothing but itself.
 *
 *   The resource is still unbounded either way; past the window it simply stops
 *   benefiting from the dictionary. The streaming entry points below keep memory
 *   bounded regardless of resource size.
 *
 * All int-returning functions use 0 for success and negative values for failure,
 * except the *_push functions, which return a positive status. See CD_PUSH_*.
 */

#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

#include <zstd.h>

#define CD_OK 0
#define CD_ERR_ALLOC -1
#define CD_ERR_DICTIONARY -2
#define CD_ERR_STREAM -3
#define CD_ERR_OUTPUT_TOO_SMALL -4
#define CD_ERR_PARAM -5

#define CD_PUSH_NEEDS_MORE_INPUT 0
#define CD_PUSH_NEEDS_MORE_OUTPUT 1
#define CD_PUSH_DONE 2

__attribute__((export_name("cd_malloc"))) void *cd_malloc(size_t size) {
  return malloc(size);
}

__attribute__((export_name("cd_free"))) void cd_free(void *ptr) { free(ptr); }

__attribute__((export_name("cd_zstd_version"))) uint32_t cd_zstd_version(void) {
  return (uint32_t)ZSTD_versionNumber();
}

#ifdef CD_BUILD_DECODER

typedef struct {
  ZSTD_DCtx *dctx;
  const uint8_t *dictionary;
  size_t dictionary_len;
  int frame_boundary; /* 1 when the next push starts a new frame */
} CdZstdDecoder;

/*
 * Create a streaming decoder.
 *
 * window_log_max must be raised explicitly: the default (27 in most builds)
 * rejects streams RFC 9842 Section 5 explicitly permits, reporting them as
 * corrupt. Pass 27 for the dcz ceiling of 128 MiB.
 */
__attribute__((export_name("cd_zstd_decoder_create"))) CdZstdDecoder *
cd_zstd_decoder_create(int window_log_max) {
  CdZstdDecoder *d = (CdZstdDecoder *)malloc(sizeof(CdZstdDecoder));
  if (d == NULL) return NULL;
  d->dctx = ZSTD_createDCtx();
  if (d->dctx == NULL) {
    free(d);
    return NULL;
  }
  d->dictionary = NULL;
  d->dictionary_len = 0;
  d->frame_boundary = 1;

  if (window_log_max > 0 &&
      ZSTD_isError(
          ZSTD_DCtx_setParameter(d->dctx, ZSTD_d_windowLogMax, window_log_max))) {
    ZSTD_freeDCtx(d->dctx);
    free(d);
    return NULL;
  }
  return d;
}

/*
 * Record the raw prefix dictionary. The caller must keep the bytes resident for
 * the decoder's lifetime: refPrefix does not copy, and it is re-applied at every
 * frame boundary (see cd_zstd_decoder_push).
 */
__attribute__((export_name("cd_zstd_decoder_set_dictionary"))) int
cd_zstd_decoder_set_dictionary(CdZstdDecoder *d, const uint8_t *dictionary,
                               size_t dictionary_len) {
  if (d == NULL) return CD_ERR_PARAM;
  d->dictionary = dictionary;
  d->dictionary_len = dictionary_len;
  return CD_OK;
}

/*
 * Push one chunk of input and drain whatever output is ready.
 *
 * ZSTD_DCtx_refPrefix applies to the NEXT FRAME ONLY and is re-applied here at
 * every frame boundary. Setting it once per context is a bug that only shows up
 * on multi-frame input, which is exactly the kind of thing that survives testing
 * and fails in production.
 */
__attribute__((export_name("cd_zstd_decoder_push"))) int cd_zstd_decoder_push(
    CdZstdDecoder *d, const uint8_t *input, size_t input_len, uint8_t *output,
    size_t output_cap, size_t *in_consumed, size_t *out_written) {
  if (d == NULL) return CD_ERR_PARAM;

  if (d->frame_boundary && d->dictionary != NULL && d->dictionary_len > 0) {
    if (ZSTD_isError(
            ZSTD_DCtx_refPrefix(d->dctx, d->dictionary, d->dictionary_len))) {
      return CD_ERR_DICTIONARY;
    }
  }

  ZSTD_inBuffer in = {input, input_len, 0};
  ZSTD_outBuffer out = {output, output_cap, 0};

  size_t remaining = ZSTD_decompressStream(d->dctx, &out, &in);

  if (in_consumed != NULL) *in_consumed = in.pos;
  if (out_written != NULL) *out_written = out.pos;

  if (ZSTD_isError(remaining)) return CD_ERR_STREAM;

  d->frame_boundary = (remaining == 0);

  if (remaining == 0 && in.pos == in.size) return CD_PUSH_DONE;
  if (out.pos == out.size) return CD_PUSH_NEEDS_MORE_OUTPUT;
  return CD_PUSH_NEEDS_MORE_INPUT;
}

__attribute__((export_name("cd_zstd_decoder_destroy"))) void
cd_zstd_decoder_destroy(CdZstdDecoder *d) {
  if (d == NULL) return;
  ZSTD_freeDCtx(d->dctx);
  free(d);
}

/* One-shot decode. Convenience for inputs that fit comfortably in memory. */
__attribute__((export_name("cd_zstd_decode"))) int cd_zstd_decode(
    const uint8_t *input, size_t input_len, const uint8_t *dictionary,
    size_t dictionary_len, uint8_t *output, size_t output_cap,
    int window_log_max, size_t *out_written, size_t *out_consumed) {
  CdZstdDecoder *d = cd_zstd_decoder_create(window_log_max);
  if (d == NULL) return CD_ERR_ALLOC;
  cd_zstd_decoder_set_dictionary(d, dictionary, dictionary_len);

  size_t total_in = 0;
  size_t total_out = 0;
  int status = CD_PUSH_NEEDS_MORE_INPUT;

  while (total_in < input_len) {
    size_t consumed = 0;
    size_t written = 0;
    status = cd_zstd_decoder_push(d, input + total_in, input_len - total_in,
                                  output + total_out, output_cap - total_out,
                                  &consumed, &written);
    total_in += consumed;
    total_out += written;

    if (status < 0) break;
    if (status == CD_PUSH_DONE) break;
    if (consumed == 0 && written == 0) {
      status = CD_ERR_OUTPUT_TOO_SMALL;
      break;
    }
    if (total_out == output_cap && total_in < input_len) {
      status = CD_ERR_OUTPUT_TOO_SMALL;
      break;
    }
  }

  if (out_written != NULL) *out_written = total_out;
  if (out_consumed != NULL) *out_consumed = total_in;
  cd_zstd_decoder_destroy(d);

  if (status < 0) return status;
  if (status != CD_PUSH_DONE) return CD_ERR_STREAM; /* truncated */
  return CD_OK;
}

/*
 * Upper bound on decompressed size, from the frame header. Returns 0 when the
 * size is unknown or the header is unreadable, so the caller grows and retries.
 */
__attribute__((export_name("cd_zstd_frame_content_size"))) uint64_t
cd_zstd_frame_content_size(const uint8_t *input, size_t input_len) {
  unsigned long long size = ZSTD_getFrameContentSize(input, input_len);
  if (size == ZSTD_CONTENTSIZE_ERROR || size == ZSTD_CONTENTSIZE_UNKNOWN) {
    return 0;
  }
  return (uint64_t)size;
}

#endif /* CD_BUILD_DECODER */

#ifdef CD_BUILD_ENCODER

typedef struct {
  ZSTD_CCtx *cctx;
} CdZstdEncoder;

/*
 * Create a streaming encoder.
 *
 * window_log is set explicitly rather than derived from the compression level:
 * the window dcz must produce is a function of dictionary size, namely the next
 * power of two at or above max(8 MiB, 1.25 x dictionary) capped at 128 MiB per
 * RFC 9842 Section 5, and has nothing to do with how hard the encoder is trying.
 * Round that figure UP, not down: rounding down gives a window smaller than the
 * dictionary for anything above 8 MiB, and the dictionary drops out silently
 * partway through a large resource.
 */
__attribute__((export_name("cd_zstd_encoder_create"))) CdZstdEncoder *
cd_zstd_encoder_create(int level, int window_log) {
  CdZstdEncoder *e = (CdZstdEncoder *)malloc(sizeof(CdZstdEncoder));
  if (e == NULL) return NULL;
  e->cctx = ZSTD_createCCtx();
  if (e->cctx == NULL) {
    free(e);
    return NULL;
  }

  int ok = !ZSTD_isError(
      ZSTD_CCtx_setParameter(e->cctx, ZSTD_c_compressionLevel, level));

  if (ok && window_log > 0) {
    ok = !ZSTD_isError(
             ZSTD_CCtx_setParameter(e->cctx, ZSTD_c_windowLog, window_log)) &&
         !ZSTD_isError(ZSTD_CCtx_setParameter(
             e->cctx, ZSTD_c_enableLongDistanceMatching, 1));
  }

  if (!ok) {
    ZSTD_freeCCtx(e->cctx);
    free(e);
    return NULL;
  }
  return e;
}

/* Reference the raw prefix for the next frame. Caller keeps the bytes resident. */
__attribute__((export_name("cd_zstd_encoder_set_dictionary"))) int
cd_zstd_encoder_set_dictionary(CdZstdEncoder *e, const uint8_t *dictionary,
                               size_t dictionary_len) {
  if (e == NULL) return CD_ERR_PARAM;
  if (dictionary == NULL || dictionary_len == 0) return CD_OK;
  if (ZSTD_isError(ZSTD_CCtx_refPrefix(e->cctx, dictionary, dictionary_len))) {
    return CD_ERR_DICTIONARY;
  }
  return CD_OK;
}

__attribute__((export_name("cd_zstd_encoder_push"))) int cd_zstd_encoder_push(
    CdZstdEncoder *e, const uint8_t *input, size_t input_len, int finish,
    uint8_t *output, size_t output_cap, size_t *in_consumed,
    size_t *out_written) {
  if (e == NULL) return CD_ERR_PARAM;

  ZSTD_inBuffer in = {input, input_len, 0};
  ZSTD_outBuffer out = {output, output_cap, 0};
  ZSTD_EndDirective op = finish ? ZSTD_e_end : ZSTD_e_continue;

  size_t remaining = ZSTD_compressStream2(e->cctx, &out, &in, op);

  if (in_consumed != NULL) *in_consumed = in.pos;
  if (out_written != NULL) *out_written = out.pos;

  if (ZSTD_isError(remaining)) return CD_ERR_STREAM;
  if (finish && remaining == 0) return CD_PUSH_DONE;
  if (out.pos == out.size) return CD_PUSH_NEEDS_MORE_OUTPUT;
  return CD_PUSH_NEEDS_MORE_INPUT;
}

__attribute__((export_name("cd_zstd_encoder_destroy"))) void
cd_zstd_encoder_destroy(CdZstdEncoder *e) {
  if (e == NULL) return;
  ZSTD_freeCCtx(e->cctx);
  free(e);
}

/* One-shot encode. Convenience for inputs that fit comfortably in memory. */
__attribute__((export_name("cd_zstd_encode"))) int cd_zstd_encode(
    const uint8_t *input, size_t input_len, const uint8_t *dictionary,
    size_t dictionary_len, uint8_t *output, size_t output_cap, int level,
    int window_log, size_t *out_written) {
  CdZstdEncoder *e = cd_zstd_encoder_create(level, window_log);
  if (e == NULL) return CD_ERR_PARAM;

  int rc = cd_zstd_encoder_set_dictionary(e, dictionary, dictionary_len);
  if (rc != CD_OK) {
    cd_zstd_encoder_destroy(e);
    return rc;
  }

  size_t written = 0;
  int status = cd_zstd_encoder_push(e, input, input_len, 1, output, output_cap,
                                    NULL, &written);

  if (out_written != NULL) *out_written = written;
  cd_zstd_encoder_destroy(e);

  if (status < 0) return status;
  if (status != CD_PUSH_DONE) return CD_ERR_OUTPUT_TOO_SMALL;
  return CD_OK;
}

__attribute__((export_name("cd_zstd_compress_bound"))) size_t
cd_zstd_compress_bound(size_t input_len) {
  return ZSTD_compressBound(input_len);
}

#endif /* CD_BUILD_ENCODER */
