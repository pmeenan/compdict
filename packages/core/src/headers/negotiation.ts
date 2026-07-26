/**
 * Content negotiation fields — RFC 9842 Section 6, plus the caching and link
 * fields the checks depend on.
 *
 * FROZEN CONTRACT.
 */

import type { DictionaryEncoding } from '../spec/constants.js';
import type { HeaderField } from '../types/http.js';
import { notImplemented } from '../types/result.js';

export interface ContentEncodingAnalysis {
  /** Codings in order, lowercased. */
  readonly codings: readonly string[];
  /** The dictionary encoding, when exactly one is present and it is alone. */
  readonly dictionaryEncoding: DictionaryEncoding | null;
  /** True when a dictionary encoding appears alongside another coding. */
  readonly stacked: boolean;
  /** True when the field appeared more than once. */
  readonly duplicated: boolean;
}

/**
 * Analyse `Content-Encoding` (RFC 9842 Section 6.2).
 *
 * A conformant dictionary-compressed response carries exactly one coding, `dcb`
 * or `dcz`. Stacked values such as `dcb, gzip` are surfaced separately because
 * they are a distinct, commonly-seen CDN misconfiguration rather than a generic
 * parse failure.
 */
export function analyseContentEncoding(
  fields: readonly HeaderField[],
): ContentEncodingAnalysis {
  return notImplemented('analyseContentEncoding', fields);
}

export interface VaryAnalysis {
  /** Lowercased field names named in `Vary`, across all field lines. */
  readonly names: readonly string[];
  /** True when `Vary: *` is present. */
  readonly wildcard: boolean;
  readonly hasAcceptEncoding: boolean;
  readonly hasAvailableDictionary: boolean;
  readonly hasDictionaryId: boolean;
}

/** Analyse `Vary` (RFC 9842 Section 6.2). */
export function analyseVary(fields: readonly HeaderField[]): VaryAnalysis {
  return notImplemented('analyseVary', fields);
}

export interface CacheDirectives {
  readonly noStore: boolean;
  readonly noCache: boolean;
  readonly private: boolean;
  readonly immutable: boolean;
  readonly maxAge: number | null;
  readonly sMaxAge: number | null;
  readonly staleWhileRevalidate: number | null;
  readonly staleIfError: number | null;
}

/**
 * Parse `Cache-Control` far enough to answer the freshness question in RFC 9842
 * Section 2.2.1: a dictionary must be fresh, or allowed to be served stale, to
 * be considered a match at all.
 */
export function parseCacheControl(fields: readonly HeaderField[]): CacheDirectives {
  return notImplemented('parseCacheControl', fields);
}

export interface LinkRelation {
  readonly target: string;
  readonly rels: readonly string[];
  readonly parameters: readonly (readonly [string, string])[];
}

/**
 * Parse `Link` (RFC 8288 syntax) so the `compression-dictionary` relation of
 * RFC 9842 Section 3 can be followed.
 */
export function parseLink(fields: readonly HeaderField[]): readonly LinkRelation[] {
  return notImplemented('parseLink', fields);
}

/**
 * Build the `Accept-Encoding` value for a run, given which dictionary encodings
 * to offer. An empty `encodings` list produces the baseline value used by the
 * negative test in RFC 9842 Section 6.1 — no `dcb`, no `dcz`.
 */
export function buildAcceptEncoding(
  encodings: readonly DictionaryEncoding[],
  options?: { readonly baseline?: readonly string[] },
): string {
  return notImplemented('buildAcceptEncoding', encodings, options);
}
