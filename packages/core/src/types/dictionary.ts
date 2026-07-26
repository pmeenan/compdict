/**
 * Dictionary metadata and the parsed `Use-As-Dictionary` field.
 *
 * FROZEN CONTRACT.
 */

import type { DictionaryEncoding } from '../spec/constants.js';
import type { Finding } from './findings.js';

/**
 * A parsed, validated `Use-As-Dictionary` field (RFC 9842 Section 2.1).
 *
 * Defaults are applied here: absent `match-dest` becomes `[]` (matches all
 * destinations, Section 2.1.2), absent `id` becomes `''` (Section 2.1.3),
 * absent `type` becomes `'raw'` (Section 2.1.4). Callers therefore never have
 * to remember which fields default to what.
 */
export interface UseAsDictionary {
  /** RFC 9842 Section 2.1.1. Required; a URL Pattern string, not a regexp. */
  readonly match: string;
  /**
   * RFC 9842 Section 2.1.2. An empty list matches **all** destinations, and that
   * is true both when the member is absent and when it is written as
   * `match-dest=()`.
   *
   * Do not confuse that with the other way a list can end up empty. A client
   * discards entries it does not recognise, and a list that is non-empty as
   * written but empty after that filtering matches **nothing**. It deliberately
   * does not degrade into a wildcard, which is why the Fetch integration drops
   * such a dictionary outright. `UAD_MATCH_DEST_ALL_UNRECOGNISED` reports it.
   */
  readonly matchDest: readonly string[];
  /** RFC 9842 Section 2.1.3. Empty string means no id was supplied. */
  readonly id: string;
  /** RFC 9842 Section 2.1.4. Defaults to `raw`. */
  readonly type: string;
  /**
   * Members present in the field that this specification does not define.
   * Retained rather than dropped: unknown members are not an error, and showing
   * them helps diagnose typos such as `matchdest`.
   */
  readonly unknownMembers: readonly string[];
}

/**
 * The result of parsing `Use-As-Dictionary`.
 *
 * RFC 9842 Section 2.1 treats the field as a Structured Fields Dictionary.
 * Structured Fields parsing and known-member constraints are all-or-nothing:
 * **a syntax or field-specific constraint failure means the whole header is
 * ignored, not partially honoured.** `ok: false` therefore carries no partial
 * value, deliberately. Downstream code cannot accidentally use half a header.
 */
export type UseAsDictionaryParse =
  | { readonly ok: true; readonly value: UseAsDictionary; readonly findings: readonly Finding[] }
  | { readonly ok: false; readonly findings: readonly Finding[] };

/** How the dictionary bytes were obtained, for reporting. */
export type DictionarySource =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'http'; readonly url: string }
  | { readonly kind: 'memory' };

/**
 * Everything compdict knows about one dictionary.
 *
 * `hash` is over the **decoded** representation: a dictionary served with
 * `Content-Encoding: gzip` is decompressed before hashing. Hashing the
 * transfer-encoded bytes produces a digest no client will ever send, which is a
 * failure mode common enough to have its own check
 * (`DICT_HASH_OVER_DECODED_BYTES`).
 */
export interface DictionaryMetadata {
  readonly source: DictionarySource;
  /** SHA-256 of the decoded dictionary bytes. Exactly 32 bytes. */
  readonly hash: Uint8Array;
  /** The same digest, base64 — the form carried in `Available-Dictionary`. */
  readonly hashBase64: string;
  /** Length of the decoded dictionary in bytes. */
  readonly byteLength: number;
  /** Content-Encoding that was removed before hashing, if any. */
  readonly removedContentEncoding: string | null;
  /** Parsed `Use-As-Dictionary`, or null when absent or unparseable. */
  readonly useAsDictionary: UseAsDictionary | null;
  /** URL the dictionary was fetched from; the base URL for `match` resolution. */
  readonly url: string | null;
}

/** A dictionary plus its bytes. Kept separate so metadata can be logged freely. */
export interface LoadedDictionary {
  readonly metadata: DictionaryMetadata;
  readonly bytes: Uint8Array;
}

/**
 * The fixed header of a dcb or dcz stream (RFC 9842 Sections 4 and 5).
 */
export interface FramedStreamHeader {
  readonly encoding: DictionaryEncoding;
  /** 36 for dcb, 40 for dcz. */
  readonly headerLength: number;
  /** The 32-byte SHA-256 digest carried in the header. */
  readonly dictionaryHash: Uint8Array;
  /** Base64 form of {@link dictionaryHash}. */
  readonly dictionaryHashBase64: string;
  /** Offset of the first byte of the compressed payload. */
  readonly payloadOffset: number;
}

/**
 * Window parameters recovered from a compressed stream without decoding it.
 *
 * Reading the window from the stream header keeps the oversized-window check
 * cheap and, more importantly, keeps it *diagnosable*: a decoder configured to
 * reject an over-large window reports "corrupt input", which is useless to the
 * person who has to fix it.
 */
export interface StreamWindowInfo {
  /** Base-2 log of the window, as encoded in the stream. */
  readonly windowLog: number;
  /** Window size in bytes implied by {@link windowLog}. */
  readonly windowBytes: number;
}
