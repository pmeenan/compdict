/**
 * A minimal RFC 9651 Structured Fields parser, covering exactly what RFC 9842
 * uses: Dictionary, Item, Inner List, String, Token, Byte Sequence.
 *
 * FROZEN CONTRACT.
 *
 * Written rather than depended upon, for two reasons. First, the zero-dependency
 * preference. Second and more important: a conformance checker needs to report
 * *why* a field failed to parse and at which offset, and general-purpose
 * Structured Fields libraries throw away that information. "Use-As-Dictionary
 * was ignored" is not a useful thing to tell someone; "Use-As-Dictionary was
 * ignored: unexpected character at offset 23, expected DQUOTE" is.
 *
 * Parsing is strict. RFC 9842 Section 2.1 makes the consequence of a parse
 * failure total — the entire header is ignored — so being lenient here would
 * make compdict report a passing grade for a header that no browser will honour.
 */

import type { Result } from '../types/result.js';
import { notImplemented } from '../types/result.js';

/**
 * Every bare item type in RFC 9651.
 *
 * All of them, including Date and Display String, which RFC 9842 itself never
 * uses. That is the point: RFC 9651 requires unknown members and parameters to
 * be **ignored**, and Structured Fields parsing is all-or-nothing, so a parser
 * that cannot represent a type it does not care about will fail the whole field
 * and make a conformant `Use-As-Dictionary` look malformed. A future extension
 * member carrying a Date would silently turn every dictionary on a site off.
 */
export type BareItemValue =
  | { readonly type: 'string'; readonly value: string }
  | { readonly type: 'token'; readonly value: string }
  | { readonly type: 'byte-sequence'; readonly value: Uint8Array }
  | { readonly type: 'integer'; readonly value: number }
  | { readonly type: 'decimal'; readonly value: number }
  | { readonly type: 'boolean'; readonly value: boolean }
  /** RFC 9651 Section 3.3.7: `@` followed by an integer, seconds since epoch. */
  | { readonly type: 'date'; readonly value: number }
  /**
   * RFC 9651 Section 3.3.8: `%"..."`, percent-encoded UTF-8. `value` is the
   * decoded string.
   */
  | { readonly type: 'display-string'; readonly value: string };

export interface SfParameters {
  readonly entries: readonly (readonly [string, BareItemValue])[];
}

export interface SfItem {
  readonly kind: 'item';
  readonly value: BareItemValue;
  readonly parameters: SfParameters;
}

export interface SfInnerList {
  readonly kind: 'inner-list';
  readonly items: readonly SfItem[];
  readonly parameters: SfParameters;
}

export type SfMember = SfItem | SfInnerList;

export interface SfDictionary {
  /** Ordered; duplicate keys resolved last-wins, per RFC 9651. */
  readonly entries: readonly (readonly [string, SfMember])[];
}

export interface SfParseError {
  /** Byte offset into the field value where parsing failed. */
  readonly offset: number;
  /** What the parser expected, phrased for a human reading a terminal. */
  readonly expected: string;
  /** What it found instead. */
  readonly found: string;
}

/** Parse a field value as a Structured Fields Dictionary. */
export function parseDictionary(input: string): Result<SfDictionary, SfParseError> {
  return notImplemented('parseDictionary', input);
}

/** Parse a field value as a Structured Fields Item. */
export function parseItem(input: string): Result<SfItem, SfParseError> {
  return notImplemented('parseItem', input);
}

/** Look up a member by key. Returns undefined when absent. */
export function getMember(dict: SfDictionary, key: string): SfMember | undefined {
  return notImplemented('getMember', dict, key);
}
