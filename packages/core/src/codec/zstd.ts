/**
 * Zstandard codec, backed by a bundled wasm build of facebook/zstd.
 *
 * FROZEN CONTRACT.
 *
 * Licence note: facebook/zstd is dual-licensed BSD-3-Clause OR GPL-2.0. This
 * project elects **BSD-3-Clause**. The election is recorded in NOTICE,
 * THIRD-PARTY-LICENSES.md and license-allowlist.json so that a scanner
 * reporting "GPL detected" over the vendored tree resolves to a known non-issue.
 */

import type { Decoder, Encoder } from './types.js';
import { notImplemented } from '../types/result.js';

/**
 * Load the Zstandard decoder.
 *
 * The dictionary is attached with `ZSTD_DCtx_refPrefix` — the **raw prefix**
 * path of RFC 9842 Section 5, not `ZSTD_DCtx_loadDictionary`, which expects a
 * trained dictionary with its own magic and would silently produce different
 * output.
 *
 * Two things the implementation must get right, both of which produce confusing
 * failures otherwise:
 *
 *  - `refPrefix` applies to the **next frame only** and is cleared afterwards.
 *    It has to be re-applied per frame, not once per context.
 *  - The default decoder window limit (`ZSTD_d_windowLogMax`, 27 in most builds)
 *    rejects streams where dictionary plus content exceed it. RFC 9842 Section 5
 *    permits up to 128 MiB, so the limit must be raised explicitly or conformant
 *    streams get rejected as corrupt.
 *
 * Memoised.
 */
export function loadZstdDecoder(): Promise<Decoder> {
  return notImplemented('loadZstdDecoder');
}

/**
 * Load the Zstandard encoder.
 *
 * Uses `ZSTD_CCtx_refPrefix` with an explicitly set `ZSTD_c_windowLog`. The
 * window compdict must produce is a function of dictionary size, not of the
 * compression level: the next power of two at or above
 * `max(8 MiB, 1.25 x dictionary)`, capped at 128 MiB.
 *
 * Round that figure **up**, via `dczMaxWindowLog()`. Rounding down would give a
 * window smaller than the dictionary for anything above 8 MiB, and the zstd
 * dictionary drops out once input exceeds the window, so most of it would never
 * be referenced. Memoised.
 */
export function loadZstdEncoder(): Promise<Encoder> {
  return notImplemented('loadZstdEncoder');
}
