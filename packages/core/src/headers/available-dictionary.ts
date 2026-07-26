/**
 * `Available-Dictionary` and `Dictionary-ID` request headers — RFC 9842
 * Sections 2.2 and 2.3.
 *
 * FROZEN CONTRACT.
 */

import type { Result } from '../types/result.js';
import { notImplemented } from '../types/result.js';

export type AvailableDictionaryError =
  /** Not a Structured Fields Byte Sequence: missing colons, or hex, or bare base64. */
  | { readonly kind: 'not-byte-sequence'; readonly detail: string }
  | { readonly kind: 'invalid-base64'; readonly detail: string }
  /** Decoded to something other than 32 bytes. */
  | { readonly kind: 'wrong-length'; readonly actual: number };

/**
 * Parse an `Available-Dictionary` value into the 32-byte digest.
 *
 * The value is a Structured Fields Byte Sequence — colon-delimited base64, e.g.
 * `:pZGm1Av0IEBKARczz7exkNYsZb8LzaMrV7J32a2fFG4=:`. Hex is the single most
 * common server-side misreading of this field and gets its own error kind so the
 * report can say so plainly.
 */
export function parseAvailableDictionary(
  value: string,
): Result<Uint8Array, AvailableDictionaryError> {
  return notImplemented('parseAvailableDictionary', value);
}

/** Serialise a 32-byte digest as an `Available-Dictionary` value. */
export function serialiseAvailableDictionary(hash: Uint8Array): string {
  return notImplemented('serialiseAvailableDictionary', hash);
}

export type DictionaryIdError =
  | { readonly kind: 'not-a-string'; readonly detail: string }
  | { readonly kind: 'too-long'; readonly length: number };

/**
 * Parse a `Dictionary-ID` value — a Structured Fields String of up to 1024
 * characters after decoding, identical to the server-provided `id`.
 */
export function parseDictionaryId(value: string): Result<string, DictionaryIdError> {
  return notImplemented('parseDictionaryId', value);
}

/** Serialise an id as a `Dictionary-ID` value (a quoted Structured Fields String). */
export function serialiseDictionaryId(id: string): string {
  return notImplemented('serialiseDictionaryId', id);
}
