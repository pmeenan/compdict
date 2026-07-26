/**
 * `Use-As-Dictionary` parsing and validation — RFC 9842 Section 2.1.
 *
 * FROZEN CONTRACT.
 */

import type { UseAsDictionary, UseAsDictionaryParse } from '../types/dictionary.js';
import type { Finding } from '../types/findings.js';
import { notImplemented } from '../types/result.js';

/**
 * Parse a `Use-As-Dictionary` field value.
 *
 * All-or-nothing, per RFC 9842 Section 2.1: the field is a Structured Fields
 * Dictionary, and a Structured Fields parse failure means the entire header is
 * ignored. There is no partial success — `ok: false` carries findings but no
 * value, so a caller physically cannot honour half a header.
 *
 * Applies the documented defaults on success: `match-dest` → `[]`,
 * `id` → `''`, `type` → `'raw'`.
 *
 * Does **not** validate `match` against the dictionary URL; that needs the URL
 * and lives in `matching/validate-match.ts`.
 */
export function parseUseAsDictionary(value: string): UseAsDictionaryParse {
  return notImplemented('parseUseAsDictionary', value);
}

/**
 * Validate a parsed field against the constraints in Sections 2.1.1 to 2.1.4
 * that do not need a URL: `match` present and a String, `id` length,
 * `type` known, `match-dest` shape and destination names.
 */
export function validateUseAsDictionary(
  parse: UseAsDictionaryParse,
  options: { readonly dictionaryUrl: string | null },
): readonly Finding[] {
  return notImplemented('validateUseAsDictionary', parse, options);
}

/**
 * Serialise back to a field value. Used by `compdict serve` and by fixture
 * generation; round-tripping a parse through this is a cheap parser test.
 */
export function serialiseUseAsDictionary(value: UseAsDictionary): string {
  return notImplemented('serialiseUseAsDictionary', value);
}
