/**
 * SHA-256 over dictionary bytes (RFC 9842 Sections 2.2, 4 and 5).
 *
 * FROZEN CONTRACT.
 *
 * Synchronous, on `node:crypto`. Hashing is on the critical path of nearly every
 * operation, and a synchronous digest keeps it out of the async plumbing of
 * everything that touches a dictionary.
 *
 * This was async on WebCrypto until `@compdict/core` stopped needing to run in a
 * browser. See docs/decisions/0016-core-is-node-only.md.
 */

import { createHash, timingSafeEqual } from 'node:crypto';

import { DICTIONARY_HASH_LENGTH } from '../spec/constants.js';

/** SHA-256 digest of `bytes`. Always 32 bytes. */
export function sha256(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(createHash('sha256').update(bytes).digest());
}

/**
 * Compare two digests.
 *
 * Timing is not a real attack surface here, since both operands are local, but
 * `timingSafeEqual` is free and stops anyone copying a short-circuiting loop
 * somewhere it does matter. It throws on length mismatch, so lengths are checked
 * first.
 */
export function digestsEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** True when `bytes` is the right length to be a dictionary digest. */
export function isDigestLength(bytes: Uint8Array): boolean {
  return bytes.length === DICTIONARY_HASH_LENGTH;
}
