/**
 * Base64 and hex helpers.
 *
 * FROZEN CONTRACT.
 *
 * Standard base64 with padding, which is what a Structured Fields Byte Sequence
 * carries (RFC 9842 Section 2.2). Not base64url.
 */

import type { Result } from '../types/result.js';
import { err, ok } from '../types/result.js';

export function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

export type Base64DecodeError =
  | { readonly kind: 'invalid-character'; readonly index: number }
  | { readonly kind: 'invalid-padding' }
  | { readonly kind: 'invalid-length' };

/**
 * Strict base64 decode.
 *
 * Strict on purpose. `Buffer.from(s, 'base64')` silently ignores invalid
 * characters and missing padding, which is exactly the wrong behaviour here:
 * browsers emit canonical padded base64 in `Available-Dictionary`, so a server
 * that accepts sloppy input is accepting something no real client sends, and
 * compdict should be able to say so. Validate before decoding.
 */
export function base64ToBytes(text: string): Result<Uint8Array, Base64DecodeError> {
  for (let index = 0; index < text.length; index += 1) {
    if (!/^[A-Za-z0-9+/=]$/.test(text[index]!)) {
      return err({ kind: 'invalid-character', index });
    }
  }

  if (text.length % 4 !== 0) return err({ kind: 'invalid-length' });

  const firstPadding = text.indexOf('=');
  if (
    firstPadding !== -1 &&
    (!/^={1,2}$/.test(text.slice(firstPadding)) || firstPadding < text.length - 2)
  ) {
    return err({ kind: 'invalid-padding' });
  }

  const decoded = new Uint8Array(Buffer.from(text, 'base64'));
  if (bytesToBase64(decoded) !== text) {
    return err({ kind: 'invalid-padding' });
  }
  return ok(decoded);
}

/** Lowercase hex, for rendering digests in human-readable output. */
export function bytesToHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}
