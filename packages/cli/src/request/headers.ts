/**
 * Building the request header set.
 *
 * FROZEN CONTRACT.
 *
 * compdict sends a realistic browser header set by default rather than a minimal
 * one. Real CDN configurations branch on `User-Agent`, on the `Sec-Fetch-*`
 * family, and on `Accept`; a request that carries none of them can pass while
 * the browser it is standing in for fails.
 */

import type { DictionaryEncoding, HeaderField } from '@compdict/core';
import { notImplemented } from '@compdict/core';

export interface RequestProfileOptions {
  /** Which dictionary encodings to offer. Empty runs the negative test. */
  readonly offerEncodings: readonly DictionaryEncoding[];
  /** Base codings offered alongside. Defaults to `['gzip', 'deflate', 'br', 'zstd']`. */
  readonly baselineEncodings?: readonly string[];
  /** 32-byte dictionary digest for `Available-Dictionary`. */
  readonly dictionaryHash?: Uint8Array;
  /** Value for `Dictionary-ID`, when the dictionary declared an id. */
  readonly dictionaryId?: string;
  /** `Sec-Fetch-Dest`. Defaults to `empty`; checked against `match-dest`. */
  readonly secFetchDest?: string;
  /** `Sec-Fetch-Mode`. Defaults to `cors`. */
  readonly secFetchMode?: string;
  /** `Sec-Fetch-Site`. Defaults to `same-origin`. */
  readonly secFetchSite?: string;
  /** `Origin`, for cross-origin and CORS scenarios. */
  readonly origin?: string;
  /** `Referer`, when a page context was supplied. */
  readonly referer?: string;
  /** Extra or overriding headers, applied last, in order. */
  readonly extraHeaders?: readonly HeaderField[];
  /** Drop a header entirely. Used by the negative tests. */
  readonly omitHeaders?: readonly string[];
}

/**
 * Build the ordered header list for a request.
 *
 * Order matters and is preserved: header order is observable over HTTP/1.1, some
 * middleboxes behave differently because of it, and reproducing a browser's
 * ordering is part of reproducing a browser.
 */
export function buildRequestHeaders(
  url: string,
  options: RequestProfileOptions,
): readonly HeaderField[] {
  return notImplemented('buildRequestHeaders', url, options);
}

/**
 * The Chrome-like default header set, minus negotiation headers. Exposed so the
 * CLI can print exactly what it will send with `--dry-run`.
 */
export function defaultBrowserHeaders(url: string): readonly HeaderField[] {
  return notImplemented('defaultBrowserHeaders', url);
}
