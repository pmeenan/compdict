/**
 * Guard tests for the frozen spec constants.
 *
 * These do not test behaviour — there is none yet. They exist because a wrong
 * magic byte or header length in `spec/constants.ts` propagates into every
 * downstream task silently, and the cheapest place to catch that is a test that
 * restates the RFC text independently of the source file.
 *
 * If one of these fails, re-read the cited RFC section before changing either
 * side. Do not "fix" the test to match the code.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  DCB_HASH_OFFSET,
  DCB_HEADER_LENGTH,
  DCB_MAGIC,
  DCB_MAX_WINDOW_BYTES,
  DCB_MAX_WINDOW_LOG,
  DCZ_HASH_OFFSET,
  DCZ_HEADER_LENGTH,
  DCZ_MAGIC,
  DICTIONARY_HASH_LENGTH,
  DICTIONARY_ID_MAX_LENGTH,
  dczMaxWindowBytes,
  dczMaxWindowLog,
  dczRequiredWindowBytes,
  magicBytes,
} from './constants.js';
import { CHECKS, CHECK_IDS } from './checks.js';
import { RFC_SECTIONS, RFC_SECTION_TITLES, cite } from './rfc.js';

test('dcb magic is 0xff "DCB" (RFC 9842 Section 4)', () => {
  assert.deepEqual([...DCB_MAGIC], [0xff, 0x44, 0x43, 0x42]);
  assert.equal(String.fromCharCode(...DCB_MAGIC.slice(1)), 'DCB');
});

test('magic constants are actually immutable', () => {
  // Regression guard: these were Uint8Arrays until Object.freeze was found to
  // throw on populated typed arrays, which had left them silently mutable.
  assert.throws(() => {
    (DCB_MAGIC as number[])[0] = 0;
  }, TypeError);
  assert.throws(() => {
    (DCZ_MAGIC as number[])[0] = 0;
  }, TypeError);
  assert.equal(DCB_MAGIC[0], 0xff);
});

test('dcb header is 4 magic + 32 digest = 36 bytes (RFC 9842 Section 4)', () => {
  assert.equal(DCB_MAGIC.length, 4);
  assert.equal(DICTIONARY_HASH_LENGTH, 32);
  assert.equal(DCB_HASH_OFFSET, DCB_MAGIC.length);
  assert.equal(DCB_HEADER_LENGTH, DCB_MAGIC.length + DICTIONARY_HASH_LENGTH);
  assert.equal(DCB_HEADER_LENGTH, 36);
});

test('dcz magic is a zstd skippable frame with a 32-byte payload (RFC 9842 Section 5)', () => {
  assert.deepEqual([...DCZ_MAGIC], [0x5e, 0x2a, 0x4d, 0x18, 0x20, 0x00, 0x00, 0x00]);

  // The first four bytes are the little-endian skippable-frame magic 0x184D2A5E
  // and the next four are the little-endian frame size 0x00000020 (32).
  const bytes = magicBytes(DCZ_MAGIC);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  assert.equal(view.getUint32(0, true), 0x184d2a5e);
  assert.equal(view.getUint32(4, true), 0x20);
});

test('dcz header is 8 magic + 32 digest = 40 bytes (RFC 9842 Section 5)', () => {
  assert.equal(DCZ_MAGIC.length, 8);
  assert.equal(DCZ_HASH_OFFSET, DCZ_MAGIC.length);
  assert.equal(DCZ_HEADER_LENGTH, DCZ_MAGIC.length + DICTIONARY_HASH_LENGTH);
  assert.equal(DCZ_HEADER_LENGTH, 40);
});

test('dcb window ceiling is Brotli lgwin 24, i.e. 2^24 - 16 (RFC 9842 Section 4)', () => {
  assert.equal(DCB_MAX_WINDOW_LOG, 24);
  assert.equal(DCB_MAX_WINDOW_BYTES, 16_777_200);
});

test('dcz window rounds UP to the next power of two (RFC 9842 Section 5)', () => {
  const MiB = 1024 * 1024;

  // The limit is the next power of two at or above max(8 MiB, 1.25 x dictionary),
  // capped at 2^27. Rounding UP is what keeps the window larger than the
  // dictionary, which is the stated purpose of the 1.25 multiplier: it leaves
  // room for a resource that has grown by 25% since the dictionary was cut.
  //
  // Rounding down is the easy mistake and it is silently destructive: a 50 MiB
  // dictionary would get a 32 MiB window, and since the Zstandard dictionary
  // becomes unavailable once input exceeds the window, most of that dictionary
  // could never be referenced.

  // Small dictionaries: the 8 MiB floor wins and is already a power of two.
  assert.equal(dczMaxWindowLog(1024), 23);
  assert.equal(dczMaxWindowBytes(1024), 8 * MiB);
  assert.equal(dczMaxWindowBytes(6 * MiB), 8 * MiB);

  // 1.25x exceeds the floor and is not a power of two, so round up.
  assert.equal(dczRequiredWindowBytes(8 * MiB), 10 * MiB);
  assert.equal(dczMaxWindowBytes(8 * MiB), 16 * MiB);

  assert.equal(dczRequiredWindowBytes(16 * MiB), 20 * MiB);
  assert.equal(dczMaxWindowBytes(16 * MiB), 32 * MiB);

  assert.equal(dczRequiredWindowBytes(50 * MiB), 62.5 * MiB);
  assert.equal(dczMaxWindowBytes(50 * MiB), 64 * MiB);

  // The 128 MiB cap binds.
  assert.equal(dczMaxWindowLog(150 * MiB), 27);
  assert.equal(dczMaxWindowBytes(150 * MiB), 128 * MiB);
});

test('the dcz window is always larger than the dictionary, up to the 128 MiB cap', () => {
  const MiB = 1024 * 1024;
  // This is the property the 1.25 multiplier exists to provide. If a change to
  // the rounding breaks it, this is the test that should fail.
  for (const dict of [1, 5, 8, 12, 16, 30, 50, 64, 100].map((m) => m * MiB)) {
    assert.ok(
      dczMaxWindowBytes(dict) > dict,
      `window ${dczMaxWindowBytes(dict)} must exceed dictionary ${dict}`,
    );
  }
  // Past ~102.4 MiB the cap binds and the window can no longer cover the
  // dictionary. That is the deliberate memory-bounding tradeoff in Section 5.
  assert.ok(dczMaxWindowBytes(200 * MiB) < 200 * MiB);
});

test('the dcz window comparison is INCLUSIVE at the 8 MiB floor (RFC 9842 Section 5)', () => {
  const MiB = 1024 * 1024;

  // RFC 9842 §5 says the encoded window "MUST be lower than this limit", but the
  // permissive reading is the intended one, confirmed by an author of the RFC.
  // A window exactly equal to the limit is conformant.
  //
  // This is the one boundary where the strict and permissive readings disagree
  // for a typical dictionary, because zstd windows are powers of two and the
  // 8 MiB floor is 2^23. Under a strict `<` an encoder would be pushed down to
  // 4 MiB, halving the window for every dictionary up to 6.4 MiB.
  //
  // If you are here because you changed the comparison to `<`, read
  // docs/decisions/0011-window-limits-and-sizes.md before going further.
  const limit = dczMaxWindowBytes(1 * MiB);
  assert.equal(limit, 8 * MiB);

  const windowAtLimit = 2 ** 23;
  assert.ok(windowAtLimit <= limit, 'a window equal to the limit must be conformant');
  assert.equal(windowAtLimit, limit);

  // The next power of two up is over the limit and must not be conformant.
  assert.ok(!(2 ** 24 <= limit));

  // Same story at the 128 MiB cap.
  const capped = dczMaxWindowBytes(150 * MiB);
  assert.equal(capped, 128 * MiB);
  assert.ok(2 ** 27 <= capped, 'a 128 MiB window must be conformant at the cap');
});

test('id length limit is 1024 characters (RFC 9842 Sections 2.1.3 and 2.3)', () => {
  assert.equal(DICTIONARY_ID_MAX_LENGTH, 1024);
});

test('every RFC section key has a title and cites to a real anchor', () => {
  for (const key of Object.keys(RFC_SECTIONS) as (keyof typeof RFC_SECTIONS)[]) {
    assert.ok(RFC_SECTION_TITLES[key], `missing title for ${key}`);
    const citation = cite(key);
    assert.equal(citation.rfc, 'RFC 9842');
    assert.match(citation.section, /^\d+(\.\d+)*$/);
    assert.ok(citation.url.endsWith(`#section-${citation.section}`));
  }
});

test('every check is fully specified and cites a section that exists', () => {
  // Renamed. This previously claimed to assert "derived checks are never
  // errors", which it never checked and which is not the policy either: a
  // derived check may be an error where the thing checked demonstrably breaks
  // dictionary compression.
  assert.ok(CHECK_IDS.length > 0);
  for (const id of CHECK_IDS) {
    const check = CHECKS[id];
    assert.ok(
      check.section in RFC_SECTIONS,
      `check ${id} cites unknown section key ${check.section}`,
    );
    assert.ok(check.summary.length > 0, `check ${id} has no summary`);
    assert.ok(check.audience.length > 0, `check ${id} has no audience`);
  }
});

test('normative keywords are only used where they bind a server, or on self checks', () => {
  // The tripwire for the mistake that produced MATCH_DEST_HONOURED: labelling a
  // check MUST because the RFC says MUST, without checking who it binds. Most of
  // RFC 9842's keywords bind the *client*, and compdict is the client.
  //
  // This cannot be verified mechanically, so it is pinned. Adding a check with a
  // normative keyword fails here until you add it below, which is the moment to
  // confirm the keyword really binds a server, or that the check belongs in
  // `self` scope.
  const KEYWORDS = ['MUST', 'MUST NOT', 'SHOULD', 'SHOULD NOT', 'MAY'];
  const expected = new Set([
    // Server-binding keywords, each verified against the cited section.
    'UAD_MATCH_REQUIRED', //        §2.1.1 "MUST be included in the ... response header"
    'DICT_SECURE_CONTEXT', //       §8     "MUST only be used in secure contexts"
    'RESPONSE_SECURE_CONTEXT', //   §8     same
    'VARY_ACCEPT_ENCODING', //      §6.2   "it MUST include a Vary header"
    'VARY_AVAILABLE_DICTIONARY', // §6.2   same
    'ID_TRUST_REQUIRES_HASH', //    §2.1.3 "MUST NOT be relied upon by the server"
    // Client-binding keywords that compdict itself must satisfy: `self` scope.
    'AD_SINGLE_HEADER',
    'DID_ECHOED',
    'SELECTION_PRECEDENCE',
  ]);

  const actual = new Set(CHECK_IDS.filter((id) => KEYWORDS.includes(CHECKS[id].requirement)));
  assert.deepEqual([...actual].sort(), [...expected].sort());

  for (const id of actual) {
    const check = CHECKS[id];
    if (check.scope !== 'self') continue;
    assert.ok(
      ['AD_SINGLE_HEADER', 'DID_ECHOED', 'SELECTION_PRECEDENCE'].includes(id),
      `${id} is a self check with a normative keyword; confirm it is a client obligation compdict fulfils`,
    );
  }
});

test('check ids are SCREAMING_SNAKE_CASE and unique', () => {
  const seen = new Set<string>();
  for (const id of CHECK_IDS) {
    assert.match(id, /^[A-Z][A-Z0-9_]*$/, `check id ${id} is not SCREAMING_SNAKE_CASE`);
    assert.ok(!seen.has(id), `duplicate check id ${id}`);
    seen.add(id);
  }
});
