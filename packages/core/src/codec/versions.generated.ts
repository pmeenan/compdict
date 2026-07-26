/**
 * GENERATED FILE. DO NOT EDIT.
 *
 * Source: wasm/versions.json
 * Regenerate: npm run gen:codec-versions
 *
 * The pins are baked in rather than read from disk so that `codecVersions()`
 * works from the published package and needs no file access. See
 * scripts/gen-codec-versions.mjs.
 */

import type { CodecInfo } from './types.js';

export const BROTLI_BUILD: CodecInfo = {
  name: 'brotli',
  version: "1.2.0",
  commit: "028fb5a23661f123017c060daa546b55cf4bde29",
};

export const ZSTD_BUILD: CodecInfo = {
  name: 'zstd',
  version: "1.5.7",
  commit: "f8745da6ff1ad1e7bab384bd1f9d742439278e99",
};

export const CODEC_BUILDS: readonly CodecInfo[] = [BROTLI_BUILD, ZSTD_BUILD];
