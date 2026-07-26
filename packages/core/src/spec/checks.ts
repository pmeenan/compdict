/**
 * The conformance check registry.
 *
 * FROZEN CONTRACT, and the single source of truth for three things at once:
 *
 *  1. the `CheckId` union used throughout the codebase,
 *  2. `docs/conformance-matrix.md`, which is **generated** from this file by
 *     `npm run gen:conformance-matrix` (never hand-edit it), and
 *  3. the implementation checklist and test plan — a check with no test is a
 *     visible gap in the generated matrix.
 *
 * Adding a check means adding an entry here first, and every entry cites a
 * section of RFC 9842.
 *
 * **Be honest about `requirement`.** A normative keyword label means a literal
 * keyword in the cited section that binds a **server**, with one deliberate
 * exception: a `self`-scope check may carry a **client** keyword, because those
 * are obligations compdict itself must satisfy as the client.
 *
 * Outside `self` scope, a client keyword is not a server conformance requirement
 * and must not be reported as though it were. That mistake produced, and then
 * removed, `MATCH_DEST_HONOURED`. `definitional` covers format and syntax the
 * RFC states without a keyword; `derived` covers everything else.
 *
 * `spec/constants.test.ts` pins the exact set of keyword-labelled checks, so
 * adding one forces a deliberate look at who the keyword binds.
 *
 * A `derived` or `definitional` check may carry `error` severity only where the
 * thing checked makes dictionary compression demonstrably not work. The tool
 * does not invent MUSTs.
 */

import type { Severity } from '../types/findings.js';
import type { RfcSectionKey } from './rfc.js';

/** Which stage of a run a check belongs to. */
export type CheckScope =
  /** Byte-level structure of a dcb/dcz stream or file. */
  | 'stream'
  /** The response that carries `Use-As-Dictionary`. */
  | 'dictionary-response'
  /** The request compdict sends on behalf of a client. */
  | 'request'
  /** The dictionary-compressed response under test. */
  | 'compressed-response'
  /** Requires more than one request to observe (negative tests, fleet checks). */
  | 'cross-request'
  /** Build-pipeline concerns: on-disk artifacts vs what the origin serves. */
  | 'pipeline'
  /**
   * compdict's own behaviour as a client, verified before conclusions are drawn
   * from any response. Covers both the requests it constructs and the dictionary
   * it selects.
   *
   * These are **client** obligations, which compdict is fulfilling because it is
   * the client. A failure is a compdict bug, so it is reported as an
   * `OperationalFinding` and yields `inconclusive`. It must never contribute to
   * a `non-conformant` verdict about the server.
   */
  | 'self';

/** Which audience a check primarily serves. Used to group CLI output. */
export type CheckAudience = 'server' | 'application';

export type RequirementLevel =
  /**
   * A literal normative keyword in the cited section that binds a **server**.
   *
   * One exception: a `self`-scope check may carry a **client** keyword, since
   * those are obligations compdict itself must satisfy as the client. Anywhere
   * else, a client keyword is not a server conformance requirement.
   */
  | 'MUST'
  | 'MUST NOT'
  | 'SHOULD'
  | 'SHOULD NOT'
  | 'MAY'
  /**
   * The RFC defines the format or field syntax this way without a normative
   * keyword. Deviating means the artifact is not the thing the RFC defines, and
   * implementations reject it. Error severity is justified by the rejection, not
   * by a keyword.
   */
  | 'definitional'
  /**
   * Not stated in the RFC, but follows from it or from an observed failure mode.
   * May be an error **only** where the thing checked makes dictionary
   * compression demonstrably not work. Never on the strength of the RFC alone.
   */
  | 'derived';

export interface CheckDefinition {
  readonly title: string;
  readonly section: RfcSectionKey;
  readonly requirement: RequirementLevel;
  readonly defaultSeverity: Severity;
  readonly scope: CheckScope;
  readonly audience: readonly CheckAudience[];
  /** One sentence: what passing means. Rendered into the conformance matrix. */
  readonly summary: string;
}

/**
 * Every check compdict can run.
 *
 * Ids are `SCREAMING_SNAKE_CASE`, stable forever once published, and appear
 * verbatim in `--json` output. Renaming one is a breaking change to the report
 * schema.
 */
export const CHECKS = {
  /* ---------------------------------------------------------------------- */
  /* Stream / file level                                                     */
  /* ---------------------------------------------------------------------- */

  STREAM_MAGIC_VALID: {
    title: 'Stream begins with the correct magic number',
    section: 'DCB',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'stream',
    audience: ['server', 'application'],
    summary:
      'A dcb stream starts with 0xff 0x44 0x43 0x42; a dcz stream starts with the 8-byte skippable-frame sequence 0x5e 0x2a 0x4d 0x18 0x20 0x00 0x00 0x00.',
  },
  STREAM_HEADER_COMPLETE: {
    title: 'Fixed header is present in full',
    section: 'DCB',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'stream',
    audience: ['server', 'application'],
    summary:
      'At least 36 bytes are present for dcb, or 40 for dcz, so that the magic number and the 32-byte digest are both complete.',
  },
  STREAM_HASH_MATCHES_DICTIONARY: {
    title: 'Embedded digest matches the SHA-256 of the supplied dictionary',
    section: 'AVAILABLE_DICTIONARY',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'stream',
    audience: ['server', 'application'],
    summary:
      'The 32-byte digest in the header equals the SHA-256 of the dictionary bytes, computed over the decoded (content-encoding removed) representation.',
  },
  STREAM_PAYLOAD_PRESENT: {
    title: 'A compressed payload follows the header',
    section: 'DCB',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'stream',
    audience: ['server', 'application'],
    summary: 'The stream contains at least one byte after the fixed header.',
  },
  STREAM_WINDOW_WITHIN_LIMIT: {
    title: 'Compression window is within the limit clients must support',
    section: 'DCB',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'stream',
    audience: ['server', 'application'],
    summary:
      'dcb uses a window of at most 16 MB (Brotli lgwin <= 24). dcz uses a window no larger than the next power of two at or above max(8 MiB, 1.25 x dictionary size), capped at 128 MiB, inclusive at both limits. Section 4 states the dcb limit descriptively and its MUST binds the client; Section 5 carries a producer-binding MUST on the encoded window. Either way a stream outside the limit is one conformant clients need not decode.',
  },
  STREAM_DECODES: {
    title: 'Stream decodes cleanly with the dictionary attached',
    section: 'DCB',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'stream',
    audience: ['server', 'application'],
    summary:
      'The payload decompresses to completion with the dictionary attached as a Brotli prefix dictionary or a Zstandard raw prefix, with no decoder error.',
  },
  STREAM_NO_TRAILING_GARBAGE: {
    title: 'No trailing bytes after the compressed stream',
    section: 'DCB',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'stream',
    audience: ['server', 'application'],
    summary:
      'The decoder consumes the input exactly; bytes remaining after the final frame usually mean a concatenation or framing bug upstream.',
  },
  STREAM_ROUND_TRIP: {
    title: 'Decoded output is byte-identical to the original asset',
    section: 'DCB',
    requirement: 'derived',
    defaultSeverity: 'error',
    scope: 'stream',
    audience: ['application'],
    summary:
      'Given the original uncompressed asset, decoding the stream reproduces it byte for byte. Encoders that emit valid-but-wrong output exist and nothing else catches them.',
  },

  /* ---------------------------------------------------------------------- */
  /* The dictionary response                                                 */
  /* ---------------------------------------------------------------------- */

  UAD_PRESENT: {
    title: 'Use-As-Dictionary response header is present',
    section: 'USE_AS_DICTIONARY',
    requirement: 'derived',
    defaultSeverity: 'error',
    scope: 'dictionary-response',
    audience: ['server', 'application'],
    summary:
      'The resource nominated as a dictionary actually advertises itself with a Use-As-Dictionary response header.',
  },
  UAD_PARSES: {
    title: 'Use-As-Dictionary parses as a Structured Field Dictionary',
    section: 'USE_AS_DICTIONARY',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      'The field parses as a Structured Fields Dictionary. A parse failure means the entire header is ignored, not partially honoured.',
  },
  UAD_MATCH_REQUIRED: {
    title: '"match" is present',
    section: 'UAD_MATCH',
    requirement: 'MUST',
    defaultSeverity: 'error',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      '"match" is required and must be included for the dictionary to be considered valid.',
  },
  UAD_MATCH_IS_STRING: {
    title: '"match" is a String',
    section: 'UAD_MATCH',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      '"match" is a Structured Fields String, i.e. double-quoted. A bare token is a common and silent mistake.',
  },
  UAD_MATCH_NO_REGEXP: {
    title: '"match" contains no regular-expression groups',
    section: 'UAD_MATCH',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      'Running "has regexp groups" over the created URL pattern returns false. The MUST NOT in Section 2.1.1 binds whoever uses the pattern, but a pattern with regexp groups is one no client will use, so the dictionary is dead on arrival.',
  },
  UAD_MATCH_SAME_ORIGIN: {
    title: '"match" cannot escape the dictionary origin',
    section: 'CROSS_ORIGIN_PROTECTION',
    requirement: 'derived',
    defaultSeverity: 'error',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      'No candidate URL outside the dictionary origin can match the pattern, so a dictionary can only affect same-origin content.',
  },
  UAD_MATCH_DEST_VALID: {
    title: '"match-dest" is an Inner List of known Fetch destinations',
    section: 'UAD_MATCH_DEST',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      '"match-dest" is an Inner List of String values; an empty list matches all destinations. Unrecognised destination names are reported as warnings.',
  },
  UAD_MATCH_DEST_ALL_UNRECOGNISED: {
    title: '"match-dest" lists at least one destination clients will recognise',
    section: 'UAD_MATCH_DEST',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      'A non-empty match-dest whose entries are all unrecognised matches nothing, and deliberately does not fall back to matching everything. A single typo in the only listed destination therefore disables the dictionary silently. Note that an empty list written as match-dest=() is different: that is a wildcard and matches all destinations.',
  },
  UAD_MATCH_DEST_EMPTY_STRING: {
    title: '"match-dest" uses the empty string, not the word "empty"',
    section: 'UAD_MATCH_DEST',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      'A match-dest listing "empty" never matches a fetch() or XHR request, whose destination is the empty string. "empty" is only how Sec-Fetch-Dest represents that destination on the wire, because a header cannot carry an empty value.',
  },
  UAD_ID_LENGTH: {
    title: '"id" is at most 1024 characters',
    section: 'UAD_ID',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'dictionary-response',
    audience: ['server'],
    summary: 'The "id" value supports up to 1024 characters after any decoding.',
  },
  UAD_TYPE_KNOWN: {
    title: '"type" is a Token naming a dictionary format compdict understands',
    section: 'UAD_TYPE',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      '"type" is a Token and defaults to "raw". The MUST NOT in Section 2.1.4 binds the client, not the server: an extension type is not a violation, it just narrows which clients can use the dictionary. compdict warns, skips the checks that need to decode, and reports inconclusive rather than non-conformant.',
  },
  DICT_SECURE_CONTEXT: {
    title: 'Dictionary is served over HTTPS',
    section: 'COMPATIBILITY',
    requirement: 'MUST',
    defaultSeverity: 'error',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      'The dictionary is served from a potentially trustworthy origin. HTTPS qualifies, and so do http://localhost, 127.0.0.1 and [::1], which are secure contexts without TLS.',
  },
  DICT_CACHEABLE: {
    title: 'Dictionary is cacheable long enough to be useful',
    section: 'DICTIONARY_FRESHNESS',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'dictionary-response',
    audience: ['server', 'application'],
    summary:
      'To be a match the dictionary must be fresh or servable stale. `no-store`, or a max-age too short to survive to the next request, makes the dictionary unusable in practice.',
  },
  DICT_HASH_OVER_DECODED_BYTES: {
    title: 'Dictionary hash is computed over decoded bytes',
    section: 'AVAILABLE_DICTIONARY',
    requirement: 'derived',
    defaultSeverity: 'error',
    scope: 'dictionary-response',
    audience: ['server', 'application'],
    summary:
      'A dictionary served with a Content-Encoding must be decompressed before hashing. Hashing the transfer-encoded bytes yields a digest no client will ever send.',
  },
  DICT_WITHIN_BROTLI_REACH: {
    title: 'Dictionary is small enough for Brotli to reference all of it',
    section: 'DCB',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'dictionary-response',
    audience: ['application'],
    summary:
      'For dcb, the dictionary is no larger than Brotli can address (BROTLI_MAX_DISTANCE, about 64 MB). RFC 9842 sets no dictionary size limit and a larger dictionary is still legal, but its earliest bytes cannot contribute to any delta. Note this is unrelated to the 16 MB window, which bounds neither dictionary nor resource size.',
  },
  LINK_REL_DICTIONARY: {
    title: 'compression-dictionary link relation is well formed',
    section: 'LINK_RELATION',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      'Where a Link header advertises rel="compression-dictionary", the target resolves and itself returns a Use-As-Dictionary header plus caching headers.',
  },

  LINK_DICTIONARY_COVERS_RESOURCE: {
    title: 'A linked dictionary matches the resource that linked to it',
    section: 'LINK_RELATION',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'dictionary-response',
    audience: ['server'],
    summary:
      'Where a resource advertises Link: rel="compression-dictionary", the linked dictionary\'s match pattern covers that resource\'s own URL. RFC 9842 Section 3 frames the link as a hint about future requests, so a dictionary aimed at a different set of resources is legitimate. It is far more often a wrong pattern, and the client pays to download a dictionary it will never use here.',
  },

  /* ---------------------------------------------------------------------- */
  /* The request                                                             */
  /* ---------------------------------------------------------------------- */

  AD_BYTE_SEQUENCE: {
    title: 'Available-Dictionary is a Structured Field Byte Sequence',
    section: 'AVAILABLE_DICTIONARY',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'self',
    audience: ['server', 'application'],
    summary:
'compdict emits Available-Dictionary as a Structured Fields Byte Sequence: colon-delimited base64 of the 32-byte digest, never hex and never bare base64. Verified before any conclusion is drawn from the response, because a malformed request makes the whole run meaningless.',
  },
  AD_SINGLE_HEADER: {
    title: 'Exactly one Available-Dictionary header with one hash',
    section: 'AVAILABLE_DICTIONARY',
    requirement: 'MUST',
    defaultSeverity: 'error',
    scope: 'self',
    audience: ['server', 'application'],
    summary:
'compdict sends exactly one Available-Dictionary header carrying one hash, as Section 2.2 requires of a client.',
  },
  DID_ECHOED: {
    title: 'Dictionary-ID is echoed when the dictionary declared an id',
    section: 'DICTIONARY_ID',
    requirement: 'MUST',
    defaultSeverity: 'error',
    scope: 'self',
    audience: ['server', 'application'],
    summary:
'When the dictionary declared a non-empty "id", compdict echoes it in a Dictionary-ID header, identical and as a Structured Fields String, as Section 2.3 requires of a client.',
  },

  /* ---------------------------------------------------------------------- */
  /* The dictionary-compressed response                                      */
  /* ---------------------------------------------------------------------- */

  CE_IS_DICTIONARY_ENCODING: {
    title: 'Content-Encoding names the negotiated dictionary encoding',
    section: 'CONTENT_ENCODING',
    requirement: 'definitional',
    defaultSeverity: 'error',
    scope: 'compressed-response',
    audience: ['server'],
    summary:
      'A dictionary-compressed response sets Content-Encoding to exactly `dcb` or `dcz`, matching the stream framing actually returned.',
  },
  CE_NOT_STACKED: {
    title: 'Content-Encoding is not stacked with another encoding',
    section: 'CONTENT_ENCODING',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'compressed-response',
    audience: ['server'],
    summary:
      'Values such as `dcb, gzip` are flagged. RFC 9110 Section 8.4 permits multiple content codings and RFC 9842 does not forbid them, so this is a warning. It is likely still fatal in practice: the Fetch integration decodes the body with the dictionary algorithm and deletes Content-Encoding without unwrapping any outer coding, so a stacked response would fail to decode. Promote to error only with a reproduction against a real client.',
  },
  CE_ONLY_IF_OFFERED: {
    title: 'A dictionary encoding is only returned when it was offered',
    section: 'ACCEPT_ENCODING',
    requirement: 'derived',
    defaultSeverity: 'error',
    scope: 'cross-request',
    audience: ['server'],
    summary:
      'A request whose Accept-Encoding omits dcb and dcz does not come back dictionary-compressed. Section 6.1 binds the client, and RFC 9110 Section 12.5.3 only has servers SHOULD NOT send an unacceptable coding, so this is derived. It is an error because a client that never offered dcb cannot decode it: the response is simply broken for that client.',
  },
  VARY_ACCEPT_ENCODING: {
    title: 'Vary includes accept-encoding',
    section: 'CONTENT_ENCODING',
    requirement: 'MUST',
    defaultSeverity: 'error',
    scope: 'compressed-response',
    audience: ['server'],
    summary:
      'A cacheable dictionary-compressed response varies on accept-encoding so caches cannot serve it to clients that do not support the encoding.',
  },
  VARY_AVAILABLE_DICTIONARY: {
    title: 'Vary includes available-dictionary',
    section: 'CONTENT_ENCODING',
    requirement: 'MUST',
    defaultSeverity: 'error',
    scope: 'compressed-response',
    audience: ['server'],
    summary:
      'A cacheable dictionary-compressed response varies on available-dictionary, preventing a cache from serving a response compressed with the wrong dictionary. Omitting it is a cache-poisoning bug invisible to a single-request test.',
  },
  VARY_DICTIONARY_ID: {
    title: 'Vary includes dictionary-id when the dictionary declares an id',
    section: 'CONTENT_ENCODING',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'compressed-response',
    audience: ['server'],
    summary:
      'Where the server keys dictionary selection off Dictionary-ID, the cache key must include it too. The RFC names only accept-encoding and available-dictionary; this is the consistent extension of the same rule.',
  },
  RESPONSE_SECURE_CONTEXT: {
    title: 'Dictionary-compressed response is served over HTTPS',
    section: 'COMPATIBILITY',
    requirement: 'MUST',
    defaultSeverity: 'error',
    scope: 'compressed-response',
    audience: ['server'],
    summary:
      'The dictionary-compressed response is served from a potentially trustworthy origin. HTTPS qualifies, and so do http://localhost, 127.0.0.1 and [::1].',
  },
  ID_TRUST_REQUIRES_HASH: {
    title: 'Server does not trust Dictionary-ID in place of the hash',
    section: 'UAD_ID',
    requirement: 'MUST NOT',
    defaultSeverity: 'error',
    scope: 'cross-request',
    audience: ['server'],
    summary:
      'Sending a valid Dictionary-ID with a hash the server has never issued must not produce a dictionary-compressed response. The identifier must not be relied upon to guarantee dictionary contents; the hash must be validated before use.',
  },
  SELF_DICTIONARY_DELTA: {
    title: 'A self-matching resource delta-compresses against itself',
    section: 'DICTIONARY_URL_MATCHING',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'cross-request',
    audience: ['server'],
    summary:
      'Where a resource advertises Use-As-Dictionary with a match pattern that covers its own URL, re-requesting it with its own digest in Available-Dictionary returns a dictionary-compressed response that decodes to identical bytes and is dramatically smaller than the plain-compressed response. Compressing a resource against itself is the smallest possible delta, so anything else means the dictionary was not applied.',
  },
  SELECTION_PRECEDENCE: {
    title: 'compdict selects the same dictionary a client would',
    section: 'MULTIPLE_MATCHING_DICTIONARIES',
    requirement: 'MUST',
    defaultSeverity: 'error',
    scope: 'self',
    audience: ['application'],
    summary:
      'With several matching dictionaries, compdict applies Section 2.2.3 precedence: match-dest first, then longest match, then most recently fetched. The MUST binds the client, and compdict is the client, so getting this wrong means compdict advertised the wrong dictionary and the whole run is measuring the wrong thing.',
  },
  CORS_READABLE: {
    title: 'Cross-origin dictionary and response are CORS-readable',
    section: 'RESPONSE_READABILITY',
    requirement: 'derived',
    defaultSeverity: 'error',
    scope: 'compressed-response',
    audience: ['server'],
    summary:
      'For clients that enforce response readability, dictionary compression is used only when both the dictionary and the compressed response are readable. In Fetch terms: a dictionary is stored only when response tainting is not opaque, it is used only when the request mode is not no-cors, and a dictionary-encoded response with opaque tainting is a network error.',
  },
  SEC_FETCH_CROSS_ORIGIN: {
    title: 'Dictionary compression is disabled for cross-origin request contexts',
    section: 'SERVER_RESPONSIBILITY',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'cross-request',
    audience: ['server'],
    summary:
      'Applying the Sec-Fetch-Site / Sec-Fetch-Mode algorithm, a request that resolves to false is not served dictionary-compressed.',
  },
  PROTOCOL_PARITY: {
    title: 'HTTP/1.1 and HTTP/2 behave identically',
    section: 'NEGOTIATING_CONTENT_ENCODING',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'cross-request',
    audience: ['server'],
    summary:
      'The same request produces the same negotiation outcome over both protocol versions. CDN edges do negotiate encodings differently per stack.',
  },
  FLEET_CONSISTENCY: {
    title: 'The fleet serves one consistent dictionary',
    section: 'AVAILABLE_DICTIONARY',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'cross-request',
    audience: ['server'],
    summary:
      'Repeated requests return the same embedded dictionary digest. A varying digest indicates a rolling deploy or a PoP holding a stale dictionary.',
  },

  /* ---------------------------------------------------------------------- */
  /* Build pipeline                                                          */
  /* ---------------------------------------------------------------------- */

  PIPELINE_DICTIONARY_UNMUTATED: {
    title: 'The dictionary on disk is the dictionary the origin serves',
    section: 'AVAILABLE_DICTIONARY',
    requirement: 'derived',
    defaultSeverity: 'error',
    scope: 'pipeline',
    audience: ['application'],
    summary:
      'The SHA-256 of the local dictionary artifact equals the SHA-256 of the decoded bytes the origin returns. A minify or banner step running after the hash was taken breaks every delta silently.',
  },
  PIPELINE_MATCH_COVERS_BUILD: {
    title: 'The match pattern covers the current build output',
    section: 'UAD_MATCH',
    requirement: 'derived',
    defaultSeverity: 'error',
    scope: 'pipeline',
    audience: ['application'],
    summary:
      'Every asset the build intends to delta-compress matches the advertised pattern, including content-hashed filenames.',
  },
  SAVINGS_VS_BASELINE: {
    title: 'Dictionary compression beats plain compression by a useful margin',
    section: 'INTRODUCTION',
    requirement: 'derived',
    defaultSeverity: 'warning',
    scope: 'pipeline',
    audience: ['application'],
    summary:
      'The dcb/dcz size is compared against br, zstd and gzip for the same asset. A delta within a few percent of plain br means the dictionary was almost certainly ignored.',
  },
  ENCODE_COST: {
    title: 'Encode time is reported alongside the ratio',
    section: 'INTRODUCTION',
    requirement: 'derived',
    defaultSeverity: 'info',
    scope: 'pipeline',
    audience: ['application'],
    summary:
      'Wall-clock encode time is measured and reported. Quality 11 with a large dictionary on a multi-megabyte bundle is slow enough to matter before it goes into every build.',
  },
} as const satisfies Record<string, CheckDefinition>;

export type CheckId = keyof typeof CHECKS;

export const CHECK_IDS = Object.keys(CHECKS) as readonly CheckId[];

export function getCheck(id: CheckId): CheckDefinition {
  return CHECKS[id];
}
