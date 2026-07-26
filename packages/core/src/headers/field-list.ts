/**
 * Helpers over the ordered header list.
 *
 * FROZEN CONTRACT.
 *
 * These exist so that no other module is tempted to collapse
 * `readonly HeaderField[]` into a map. Duplicate-field detection is a
 * conformance concern in its own right (`AD_SINGLE_HEADER`), and a map cannot
 * express it.
 */

import type { HeaderField } from '../types/http.js';
import { notImplemented } from '../types/result.js';

/** Every value for `name`, case-insensitively, in wire order. */
export function getAll(fields: readonly HeaderField[], name: string): readonly string[] {
  return notImplemented('getAll', fields, name);
}

/**
 * The single value for `name`, or undefined when absent.
 *
 * Returns undefined and does not merge when the field appears more than once:
 * silently combining duplicates is how a duplicate-header bug becomes invisible.
 * Use {@link getAll} when several are legal.
 */
export function getOne(fields: readonly HeaderField[], name: string): string | undefined {
  return notImplemented('getOne', fields, name);
}

export function count(fields: readonly HeaderField[], name: string): number {
  return notImplemented('count', fields, name);
}

/**
 * Split a comma-separated list field into trimmed, lowercased tokens, following
 * the values across repeated field lines as RFC 9110 Section 5.3 allows.
 * Used for `Vary`, `Accept-Encoding` and `Content-Encoding`.
 */
export function splitListField(fields: readonly HeaderField[], name: string): readonly string[] {
  return notImplemented('splitListField', fields, name);
}
