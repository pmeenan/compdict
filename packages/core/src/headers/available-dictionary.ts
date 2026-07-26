/**
 * `Available-Dictionary` and `Dictionary-ID` request headers — RFC 9842
 * Sections 2.2 and 2.3.
 *
 * FROZEN CONTRACT.
 */

import type { Result } from '../types/result.js';
import { DICTIONARY_HASH_LENGTH, DICTIONARY_ID_MAX_LENGTH } from '../spec/constants.js';
import { err, ok } from '../types/result.js';
import { base64ToBytes, bytesToBase64 } from '../util/base64.js';
import { parseItem } from './structured-fields.js';

export type AvailableDictionaryError =
  /** Not a Structured Fields Byte Sequence: missing the colon delimiters. */
  | { readonly kind: 'not-byte-sequence'; readonly detail: string }
  /**
   * 64 hex characters where base64 was expected. Called out separately because
   * it is the single most common server-side misreading of Section 2.2, and
   * "invalid base64" is a useless thing to tell someone who wrote valid hex.
   */
  | { readonly kind: 'hex-encoded'; readonly decoded: Uint8Array }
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
  const trimmed = trimSpaces(value);
  if (/^[0-9A-Fa-f]{64}$/.test(trimmed)) {
    return err({
      kind: 'hex-encoded',
      decoded: new Uint8Array(Buffer.from(trimmed, 'hex')),
    });
  }
  if (!trimmed.startsWith(':')) {
    return err({
      kind: 'not-byte-sequence',
      detail: 'expected a colon-delimited Structured Fields Byte Sequence',
    });
  }

  const closingColon = trimmed.indexOf(':', 1);
  if (closingColon === -1) {
    return err({
      kind: 'not-byte-sequence',
      detail: 'the Byte Sequence is missing its closing colon',
    });
  }
  const encoded = trimmed.slice(1, closingColon);
  if (/^[0-9A-Fa-f]{64}$/.test(encoded)) {
    return err({
      kind: 'hex-encoded',
      decoded: new Uint8Array(Buffer.from(encoded, 'hex')),
    });
  }

  const decoded = base64ToBytes(encoded);
  if (!decoded.ok) {
    return err({
      kind: 'invalid-base64',
      detail: describeBase64Error(decoded.error),
    });
  }

  const parsed = parseItem(trimmed);
  if (!parsed.ok || parsed.value.value.type !== 'byte-sequence') {
    const detail = parsed.ok
      ? 'expected a Structured Fields Byte Sequence'
      : `offset ${parsed.error.offset}: expected ${parsed.error.expected}, found ${parsed.error.found}`;
    return err({ kind: 'not-byte-sequence', detail });
  }
  if (decoded.value.length !== DICTIONARY_HASH_LENGTH) {
    return err({ kind: 'wrong-length', actual: decoded.value.length });
  }
  return ok(decoded.value);
}

/** Serialise a 32-byte digest as an `Available-Dictionary` value. */
export function serialiseAvailableDictionary(hash: Uint8Array): string {
  if (hash.length !== DICTIONARY_HASH_LENGTH) {
    throw new RangeError(
      `Available-Dictionary requires a ${DICTIONARY_HASH_LENGTH}-byte SHA-256 digest`,
    );
  }
  return `:${bytesToBase64(hash)}:`;
}

export type DictionaryIdError =
  | { readonly kind: 'not-a-string'; readonly detail: string }
  | { readonly kind: 'too-long'; readonly length: number };

/**
 * Parse a `Dictionary-ID` value — a Structured Fields String of up to 1024
 * characters after decoding, identical to the server-provided `id`.
 */
export function parseDictionaryId(value: string): Result<string, DictionaryIdError> {
  const parsed = parseItem(value);
  if (!parsed.ok || parsed.value.value.type !== 'string') {
    const detail = parsed.ok
      ? 'Dictionary-ID must be a Structured Fields String'
      : `offset ${parsed.error.offset}: expected ${parsed.error.expected}, found ${parsed.error.found}`;
    return err({ kind: 'not-a-string', detail });
  }
  if (parsed.value.value.value.length > DICTIONARY_ID_MAX_LENGTH) {
    return err({ kind: 'too-long', length: parsed.value.value.value.length });
  }
  return ok(parsed.value.value.value);
}

/** Serialise an id as a `Dictionary-ID` value (a quoted Structured Fields String). */
export function serialiseDictionaryId(id: string): string {
  if (id.length > DICTIONARY_ID_MAX_LENGTH) {
    throw new RangeError(`Dictionary-ID cannot exceed ${DICTIONARY_ID_MAX_LENGTH} characters`);
  }
  return serialiseSfString(id);
}

function trimSpaces(value: string): string {
  return value.replace(/^ +| +$/g, '');
}

function describeBase64Error(
  error:
    | { readonly kind: 'invalid-character'; readonly index: number }
    | { readonly kind: 'invalid-padding' }
    | { readonly kind: 'invalid-length' },
): string {
  switch (error.kind) {
    case 'invalid-character':
      return `invalid base64 character at offset ${error.index}`;
    case 'invalid-padding':
      return 'invalid or non-canonical base64 padding';
    case 'invalid-length':
      return 'base64 must use canonical "=" padding to a multiple of four characters';
  }
}

function serialiseSfString(value: string): string {
  let output = '"';
  for (let offset = 0; offset < value.length; offset += 1) {
    const character = value[offset]!;
    const code = character.charCodeAt(0);
    if (code < 0x20 || code > 0x7e) {
      throw new TypeError('Structured Fields Strings contain printable ASCII only');
    }
    if (character === '"' || character === '\\') output += '\\';
    output += character;
  }
  return `${output}"`;
}
