/**
 * Constants transcribed directly from RFC 9842.
 *
 * FROZEN CONTRACT. Every value here was read out of the RFC text, and the
 * citation next to it is the exact place it came from. A wrong constant in this
 * file propagates into every check in the tool, so changes require re-reading
 * the cited section, not a code review nod.
 *
 * @see https://www.rfc-editor.org/rfc/rfc9842.html
 */

/** Content encodings defined by RFC 9842 (Sections 4, 5 and 7.1). */
export const DICTIONARY_ENCODINGS = ['dcb', 'dcz'] as const;
export type DictionaryEncoding = (typeof DICTIONARY_ENCODINGS)[number];

/* -------------------------------------------------------------------------- */
/* Dictionary-Compressed Brotli — RFC 9842 Section 4                          */
/* -------------------------------------------------------------------------- */

/**
 * RFC 9842 Section 4: "Magic_Number: 4 fixed bytes -- 0xff, 0x44, 0x43, 0x42."
 * 0x44 0x43 0x42 is ASCII "DCB".
 *
 * Held as a frozen number array rather than a `Uint8Array`: `Object.freeze` on a
 * populated typed array throws (`Cannot freeze array buffer views with
 * elements`), so a `Uint8Array` constant would be quietly mutable by any caller.
 * Use {@link magicBytes} where actual bytes are wanted.
 */
export const DCB_MAGIC: readonly number[] = Object.freeze([0xff, 0x44, 0x43, 0x42]);

/** RFC 9842 Section 4: "The 36-byte fixed header". 4 magic + 32 hash. */
export const DCB_HEADER_LENGTH = 36;

/** Byte offset of the SHA-256 digest within the dcb header. */
export const DCB_HASH_OFFSET = 4;

/**
 * RFC 9842 Section 4: the Shared Brotli stream is "created using the referenced
 * external dictionary and a compression window that is at most 16 MB in size",
 * and clients "MUST be able to decompress resources that were compressed with a
 * window size of up to 16 MB".
 *
 * Brotli encodes its window as a base-2 logarithm; lgwin = 24 yields a window of
 * 2^24 - 16 = 16_777_200 bytes, which is also the maximum window expressible
 * without Brotli's large-window extension. So "16 MB" here lands exactly on the
 * standard Brotli ceiling and the large-window extension is NOT required for a
 * conformant dcb decoder.
 *
 * READ THIS BEFORE USING IT FOR ANYTHING ELSE. This value bounds the **window
 * only**. It is not a dictionary size limit and it is not a resource size limit.
 * The same section of the RFC says so explicitly: "the full dictionary is
 * available during compression and decompression independent of the compression
 * window, allowing for delta-compression of resources larger than the compression
 * window." Brotli addresses the attached dictionary at distances beyond the
 * window, so a dictionary several times larger than 16 MB is fully reachable —
 * verified against a 17.6 MiB dictionary at lgwin 24 with large-window mode off.
 *
 * For what actually does bound the dictionary, see
 * {@link DCB_MAX_REACHABLE_DICTIONARY_BYTES}.
 *
 * See docs/decisions/0011-window-limits-and-sizes.md.
 */
export const DCB_MAX_WINDOW_LOG = 24;

/** Largest dcb window in bytes: 2^24 - 16, per Brotli's window encoding. */
export const DCB_MAX_WINDOW_BYTES = 2 ** DCB_MAX_WINDOW_LOG - 16;

/**
 * The largest dictionary whose contents Brotli can actually reference, in bytes.
 *
 * `BROTLI_MAX_DISTANCE` (`c/common/constants.h`) is `0x3FFFFFC` = 67_108_860
 * bytes, roughly 64 MB. That is the furthest backward distance encodable without
 * Brotli's large-window extension, and since the dcb dictionary is a prefix —
 * conceptually sitting immediately before the stream — it is the furthest into
 * the dictionary an encoder can reach.
 *
 * This is a property of Brotli's distance encoding, not of RFC 9842, which sets
 * no dictionary size limit at all. A larger dictionary is still legal and still
 * works; the portion beyond this distance simply cannot contribute to the delta.
 * Because the dictionary is a prefix, it is the **earliest** bytes of an
 * oversized dictionary that become unreachable, not the latest.
 *
 * compdict reports this as a warning, never an error: nothing in the RFC is
 * violated by an oversized dictionary, but silently paying to serve tens of
 * megabytes that cannot affect the output is worth knowing about.
 */
export const DCB_MAX_REACHABLE_DICTIONARY_BYTES = 0x3ff_fffc;

/* -------------------------------------------------------------------------- */
/* Dictionary-Compressed Zstandard — RFC 9842 Section 5                       */
/* -------------------------------------------------------------------------- */

/**
 * RFC 9842 Section 5: "Magic_Number: 8 fixed bytes -- 0x5e, 0x2a, 0x4d, 0x18,
 * 0x20, 0x00, 0x00, 0x00."
 *
 * This is a Zstandard skippable frame: little-endian magic 0x184D2A5E followed
 * by a little-endian 32-bit frame size of 0x00000020 (32 bytes, the digest).
 * The framing is therefore transparent to a stock Zstandard decoder.
 */
export const DCZ_MAGIC: readonly number[] = Object.freeze([
  0x5e, 0x2a, 0x4d, 0x18, 0x20, 0x00, 0x00, 0x00,
]);

/** Materialise a magic-number constant as bytes. Returns a fresh array each call. */
export function magicBytes(magic: readonly number[]): Uint8Array {
  return Uint8Array.from(magic);
}

/** RFC 9842 Section 5: "a 40-byte fixed header". 8 magic + 32 hash. */
export const DCZ_HEADER_LENGTH = 40;

/** Byte offset of the SHA-256 digest within the dcz header. */
export const DCZ_HASH_OFFSET = 8;

/**
 * RFC 9842 Section 5: clients "MUST be able to decompress resources that were
 * compressed with a window size of at least 8 MB or 1.25 times the size of the
 * dictionary, whichever is greater, up to a maximum of 128 MB."
 *
 * Read as MiB: 8 MiB = 2^23, 128 MiB = 2^27. The MiB reading is the one that
 * lines up with "this can be expressed in powers of two only" in the same
 * paragraph. See docs/decisions/0011-window-limits-and-sizes.md.
 */
export const DCZ_MIN_REQUIRED_WINDOW_BYTES = 8 * 1024 * 1024;
export const DCZ_MAX_REQUIRED_WINDOW_BYTES = 128 * 1024 * 1024;
export const DCZ_DICTIONARY_WINDOW_MULTIPLIER = 1.25;

/** 8 MiB floor and 128 MiB ceiling, as Zstandard window logs. */
export const DCZ_MIN_WINDOW_LOG = 23;
export const DCZ_MAX_WINDOW_LOG = 27;

/** Smallest n such that 2^n >= value. Exact, unlike Math.log2 rounding. */
function ceilLog2(value: number): number {
  let log = 0;
  while (2 ** log < value) log += 1;
  return log;
}

/**
 * The raw figure from RFC 9842 Section 5: `max(8 MiB, 1.25 x dictionary)`, capped
 * at 128 MiB. This is the size the client is required to support, before it is
 * expressed as a window.
 *
 * Usually not a power of two, so it is not itself a usable window size. Use
 * {@link dczMaxWindowLog}.
 */
export function dczRequiredWindowBytes(dictionaryByteLength: number): number {
  const scaled = Math.ceil(dictionaryByteLength * DCZ_DICTIONARY_WINDOW_MULTIPLIER);
  return Math.min(
    Math.max(DCZ_MIN_REQUIRED_WINDOW_BYTES, scaled),
    DCZ_MAX_REQUIRED_WINDOW_BYTES,
  );
}

/**
 * The largest window log a dcz stream may use for a given dictionary size.
 *
 * The **next power of two at or above** `max(8 MiB, 1.25 x dictionary)`, capped
 * at 2^27 (128 MiB).
 *
 * Rounding **up** is the whole point, and rounding down is the easy mistake.
 * Zstandard windows are powers of two, and RFC 9842 Section 5 explains why the
 * multiplier is there: "Using a compression window that is 1.25 times the size of
 * the dictionary allows for full delta compression of resources that have grown
 * by 25% between releases." Rounding down defeats that. A 16 MiB dictionary would
 * get a 16 MiB window with no room for growth, and a 50 MiB dictionary would get
 * a 32 MiB window, which is smaller than the dictionary itself. Since the
 * Zstandard dictionary becomes unavailable once input exceeds the window, most of
 * that dictionary could never be referenced.
 *
 * Rounding up keeps the window strictly larger than the dictionary for every
 * dictionary up to the 128 MiB cap. Past roughly 102.4 MiB the cap binds and the
 * window can no longer cover the dictionary; that is the deliberate
 * memory-bounding tradeoff in Section 5, not a bug here.
 */
export function dczMaxWindowLog(dictionaryByteLength: number): number {
  return Math.min(
    ceilLog2(dczRequiredWindowBytes(dictionaryByteLength)),
    DCZ_MAX_WINDOW_LOG,
  );
}

/**
 * The largest window in bytes a dcz stream may use for a given dictionary size.
 *
 * The comparison against this is **inclusive**: a window exactly equal to it is
 * conformant. Section 5's "MUST be lower than this limit" reads as exclusive, but
 * the permissive reading is the intended one, confirmed by an author of RFC 9842.
 * Do not change the comparison to `<`. See
 * docs/decisions/0011-window-limits-and-sizes.md.
 */
export function dczMaxWindowBytes(dictionaryByteLength: number): number {
  return 2 ** dczMaxWindowLog(dictionaryByteLength);
}

/* -------------------------------------------------------------------------- */
/* Hashing — RFC 9842 Sections 2.2, 4 and 5                                   */
/* -------------------------------------------------------------------------- */

/** RFC 9842 Sections 4 and 5: "SHA_256_Hash: 32 bytes." */
export const DICTIONARY_HASH_LENGTH = 32;

/* -------------------------------------------------------------------------- */
/* Header field names and values                                              */
/* -------------------------------------------------------------------------- */

/** RFC 9842 Section 7.2, registered field names (lowercase for comparison). */
export const HEADER_USE_AS_DICTIONARY = 'use-as-dictionary';
export const HEADER_AVAILABLE_DICTIONARY = 'available-dictionary';
export const HEADER_DICTIONARY_ID = 'dictionary-id';

/** RFC 9842 Section 3, registered link relation type. */
export const LINK_REL_COMPRESSION_DICTIONARY = 'compression-dictionary';

/**
 * RFC 9842 Sections 2.1.3 and 2.3: the "id" value and the Dictionary-ID header
 * support "up to 1024 characters" after any decoding.
 */
export const DICTIONARY_ID_MAX_LENGTH = 1024;

/** RFC 9842 Section 2.1.4: "The 'type' value is optional and defaults to 'raw'." */
export const DEFAULT_DICTIONARY_TYPE = 'raw';

/**
 * RFC 9842 Section 2.1.4 defines only "raw". A client "MUST NOT use" a
 * dictionary whose type it does not understand.
 */
export const KNOWN_DICTIONARY_TYPES = ['raw'] as const;

/**
 * Fetch request destinations, used to validate `match-dest` per RFC 9842
 * Section 2.1.2.
 *
 * Transcribed from Chromium's `services/network/public/cpp/request_destination.cc`
 * (`kRequestDestinationToStringMap`), which is the implementation that decides
 * whether a real dictionary gets used. It is a superset of the Fetch standard's
 * `RequestDestination` enum: some entries are Chromium-only or still being
 * standardised. That is deliberate. A `match-dest` naming a destination Chromium
 * knows about should not be reported as unknown just because the standard has not
 * caught up.
 *
 * Note the **empty string**, not the word "empty". That distinction is the trap;
 * see {@link SEC_FETCH_DEST_EMPTY}.
 *
 * `compression-dictionary` is the destination for the dictionary fetch itself.
 * Chromium already ships it; whatwg/fetch#1854 is standardising it.
 *
 * An unrecognised destination is always a warning, never an error. New
 * destinations are added regularly and a conformance tool must not fail a server
 * for being newer than the tool.
 */
export const FETCH_REQUEST_DESTINATIONS = [
  '',
  'audio',
  'audioworklet',
  'compression-dictionary',
  'document',
  'emailverification',
  'embed',
  'fencedframe',
  'font',
  'frame',
  'iframe',
  'image',
  'json',
  'manifest',
  'object',
  'paintworklet',
  'report',
  'script',
  'serviceworker',
  'sharedstorageworklet',
  'sharedworker',
  'speculationrules',
  'style',
  'text',
  'track',
  'video',
  'webbundle',
  'webidentity',
  'worker',
  'xslt',
] as const;

/**
 * The `Sec-Fetch-Dest` header value for the empty destination.
 *
 * Two vocabularies that look like one, and confusing them silently disables a
 * dictionary:
 *
 *   - A Fetch **destination**, which is what `match-dest` lists, is the empty
 *     string for `fetch()` and XHR. So `match-dest=("")`.
 *   - The **`Sec-Fetch-Dest` header** cannot carry an empty value, so it sends
 *     `empty` instead.
 *
 * Chromium implements exactly this split: `kEmpty` is `""` and
 * `kFiveCharEmptyString` is `"empty"`, the latter used only under
 * `EmptyRequestDestinationOption::kUseFiveCharEmptyString`.
 *
 * A server that writes `match-dest=("empty")`, copying what it sees on the wire,
 * will never match a `fetch()` request. `UAD_MATCH_DEST_EMPTY_STRING` catches it.
 */
export const SEC_FETCH_DEST_EMPTY = 'empty';

/** Map a Fetch destination to the value `Sec-Fetch-Dest` would carry. */
export function destinationToSecFetchDest(destination: string): string {
  return destination === '' ? SEC_FETCH_DEST_EMPTY : destination;
}

/** Map a `Sec-Fetch-Dest` header value back to a Fetch destination. */
export function secFetchDestToDestination(headerValue: string): string {
  return headerValue === SEC_FETCH_DEST_EMPTY ? '' : headerValue;
}
