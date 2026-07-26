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

/** Every value for `name`, case-insensitively, in wire order. */
export function getAll(fields: readonly HeaderField[], name: string): readonly string[] {
  const lowerName = name.toLowerCase();
  return fields
    .filter((field) => field.name.toLowerCase() === lowerName)
    .map((field) => field.value);
}

/**
 * The single value for `name`, or undefined when absent.
 *
 * Returns undefined and does not merge when the field appears more than once:
 * silently combining duplicates is how a duplicate-header bug becomes invisible.
 * Use {@link getAll} when several are legal.
 */
export function getOne(fields: readonly HeaderField[], name: string): string | undefined {
  const values = getAll(fields, name);
  return values.length === 1 ? values[0] : undefined;
}

export function count(fields: readonly HeaderField[], name: string): number {
  return getAll(fields, name).length;
}

/**
 * Split a comma-separated list field into trimmed, lowercased tokens, following
 * the values across repeated field lines as RFC 9110 Section 5.3 allows.
 * Used for `Vary`, `Accept-Encoding` and `Content-Encoding`.
 */
export function splitListField(fields: readonly HeaderField[], name: string): readonly string[] {
  return getAll(fields, name)
    .flatMap((value) => value.split(','))
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length > 0);
}
