/**
 * HTTP-level validation.
 *
 * FROZEN CONTRACT.
 *
 * Pure: these functions take **already-captured** exchanges and return findings.
 * They perform no I/O. That is a testability decision, not a portability one:
 * every check can be driven from a table of synthetic exchanges with no server
 * and no network, which is what makes the cross-request checks tractable to test
 * at all. Fetching lives in `@compdict/cli`'s transport layer.
 */

import {
  analyseContentEncoding,
  analyseVary,
  parseCacheControl,
  responseFreshnessIssue,
} from '../headers/negotiation.js';
import {
  parseAvailableDictionary,
  parseDictionaryId,
} from '../headers/available-dictionary.js';
import { getAll, getOne, splitListField } from '../headers/field-list.js';
import {
  getMember,
  parseDictionary,
} from '../headers/structured-fields.js';
import {
  parseUseAsDictionary,
  validateUseAsDictionary,
} from '../headers/use-as-dictionary.js';
import { parseFramedHeader } from '../framing/framed.js';
import { sha256 } from '../hash/sha256.js';
import {
  findCrossOriginEscape,
  isValidMatchPattern,
  matchPatternCoversOnlyDictionaryOrigin,
  requestMatchesDictionary,
} from '../matching/match.js';
import {
  DCB_MAX_REACHABLE_DICTIONARY_BYTES,
  type DictionaryEncoding,
} from '../spec/constants.js';
import type { CheckId } from '../spec/checks.js';
import { cite, type RfcSectionKey } from '../spec/rfc.js';
import type {
  CheckResult,
  CheckStatus,
  ConformanceFinding,
  Finding,
  Severity,
} from '../types/findings.js';
import type {
  DictionaryMetadata,
  UseAsDictionaryParse,
} from '../types/dictionary.js';
import type { HttpExchange } from '../types/http.js';
import {
  applyServerResponsibilityAlgorithm,
  isCorsReadable,
  sameOrigin,
} from './cors.js';

const MIN_USEFUL_DICTIONARY_MAX_AGE_SECONDS = 3600;
const SELF_DICTIONARY_MAX_RATIO = 0.25;

const USE_AS_DICTIONARY_VALUE_CHECKS = [
  'UAD_PARSES',
  'UAD_MATCH_REQUIRED',
  'UAD_MATCH_IS_STRING',
  'UAD_MATCH_NO_REGEXP',
  'UAD_MATCH_SAME_ORIGIN',
  'UAD_MATCH_DEST_VALID',
  'UAD_MATCH_DEST_ALL_UNRECOGNISED',
  'UAD_MATCH_DEST_EMPTY_STRING',
  'UAD_ID_LENGTH',
  'UAD_TYPE_KNOWN',
] as const satisfies readonly CheckId[];

const USE_AS_DICTIONARY_MEMBER_CHECKS = [
  'UAD_PARSES',
  'UAD_MATCH_REQUIRED',
  'UAD_MATCH_IS_STRING',
  'UAD_MATCH_DEST_VALID',
  'UAD_MATCH_DEST_ALL_UNRECOGNISED',
  'UAD_MATCH_DEST_EMPTY_STRING',
  'UAD_ID_LENGTH',
  'UAD_TYPE_KNOWN',
] as const satisfies readonly CheckId[];

const STRUCTURED_DICTIONARY_DEPENDENT_CHECKS = [
  'UAD_MATCH_REQUIRED',
  'UAD_MATCH_IS_STRING',
  'UAD_MATCH_DEST_VALID',
  'UAD_MATCH_DEST_ALL_UNRECOGNISED',
  'UAD_MATCH_DEST_EMPTY_STRING',
  'UAD_ID_LENGTH',
  'UAD_TYPE_KNOWN',
] as const satisfies readonly CheckId[];

const DICTIONARY_RESPONSE_CHECKS = [
  'UAD_PRESENT',
  ...USE_AS_DICTIONARY_VALUE_CHECKS,
  'DICT_SECURE_CONTEXT',
  'DICT_CACHEABLE',
  'DICT_HASH_OVER_DECODED_BYTES',
  'DICT_WITHIN_BROTLI_REACH',
  'LINK_REL_DICTIONARY',
  'LINK_DICTIONARY_COVERS_RESOURCE',
] as const satisfies readonly CheckId[];

const COMPRESSED_RESPONSE_CHECKS = [
  'CE_IS_DICTIONARY_ENCODING',
  'CE_NOT_STACKED',
  'VARY_ACCEPT_ENCODING',
  'VARY_AVAILABLE_DICTIONARY',
  'VARY_DICTIONARY_ID',
  'RESPONSE_SECURE_CONTEXT',
  'CORS_READABLE',
] as const satisfies readonly CheckId[];

const CROSS_REQUEST_CHECKS = [
  'CE_ONLY_IF_OFFERED',
  'ID_TRUST_REQUIRES_HASH',
  'SELF_DICTIONARY_DELTA',
  'SEC_FETCH_CROSS_ORIGIN',
  'PROTOCOL_PARITY',
  'FLEET_CONSISTENCY',
] as const satisfies readonly CheckId[];

interface ValidationState {
  readonly findings: Finding[];
  readonly outcomes: Map<CheckId, {
    readonly status: CheckStatus;
    readonly skipReason?: string;
  }>;
}

export interface DictionaryResponseInput {
  readonly exchange: HttpExchange;
  /** Decoded dictionary bytes, so the digest can be verified. */
  readonly decodedBytes: Uint8Array;
  /**
   * Wall-clock observation time used with Date to calculate current age.
   * Supply this when checking whether a linked response can be reused now.
   */
  readonly nowMs?: number;
  /**
   * URL of the resource that pointed at this dictionary via
   * `Link: rel="compression-dictionary"`, when the dictionary was reached that
   * way. Enables `LINK_DICTIONARY_COVERS_RESOURCE`; omit it and that check is
   * skipped rather than assumed to pass.
   */
  readonly linkedFromUrl?: string;
}

export interface DictionaryResponseResult {
  readonly metadata: DictionaryMetadata;
  readonly findings: readonly Finding[];
  readonly checks: readonly CheckResult[];
}

/**
 * Validate the response that advertises a dictionary: `Use-As-Dictionary`
 * shape and members (Section 2.1), secure context (Section 8), cacheability and
 * freshness (Section 2.2.1), and that the digest is taken over decoded bytes.
 */
export async function validateDictionaryResponse(
  input: DictionaryResponseInput,
): Promise<DictionaryResponseResult> {
  const state = createState();
  const url = input.exchange.request.url;
  const responseHeaders = input.exchange.response.headers;
  const rawUseAsDictionary = getAll(responseHeaders, 'use-as-dictionary');
  let parsed: UseAsDictionaryParse | null = null;

  if (rawUseAsDictionary.length === 0) {
    addFinding(
      state,
      finding(
        'UAD_PRESENT',
        'USE_AS_DICTIONARY',
        'error',
        'Dictionary response has no Use-As-Dictionary header',
        undefined,
        'Add a Use-As-Dictionary response header with a quoted match pattern',
        url,
        'use-as-dictionary',
      ),
    );
    for (const check of USE_AS_DICTIONARY_VALUE_CHECKS) {
      setSkip(
        state,
        check,
        'Use-As-Dictionary validation requires the response header',
      );
    }
  } else {
    setPass(state, 'UAD_PRESENT');
    const combinedUseAsDictionary = rawUseAsDictionary.join(',');
    parsed = parseUseAsDictionary(combinedUseAsDictionary);
    appendFindings(
      state,
      validateUseAsDictionary(parsed, { dictionaryUrl: url }),
    );
    applyUseAsDictionaryChecks(
      state,
      parsed,
      combinedUseAsDictionary,
      url,
    );
  }

  if (isPotentiallyTrustworthy(url)) {
    setPass(state, 'DICT_SECURE_CONTEXT');
  } else {
    addFinding(
      state,
      finding(
        'DICT_SECURE_CONTEXT',
        'COMPATIBILITY',
        'error',
        'Dictionary is not served from a potentially trustworthy origin',
        `Observed ${url}`,
        'Serve the dictionary over HTTPS or from a loopback development origin',
        url,
      ),
    );
  }

  const cacheIssue = dictionaryCacheIssue(responseHeaders);
  if (cacheIssue === null) {
    setPass(state, 'DICT_CACHEABLE');
  } else {
    addFinding(
      state,
      finding(
        'DICT_CACHEABLE',
        'DICTIONARY_FRESHNESS',
        'warning',
        'Dictionary response is not cacheable long enough to be useful',
        cacheIssue,
        'Serve the dictionary with a long freshness lifetime and a content-hashed URL',
        url,
        'cache-control',
      ),
    );
  }

  // The observable contract supplies the decoded representation. Metadata must
  // hash those bytes, never the content-coded response body.
  setPass(state, 'DICT_HASH_OVER_DECODED_BYTES');

  if (input.decodedBytes.byteLength <= DCB_MAX_REACHABLE_DICTIONARY_BYTES) {
    setPass(state, 'DICT_WITHIN_BROTLI_REACH');
  } else {
    addFinding(
      state,
      finding(
        'DICT_WITHIN_BROTLI_REACH',
        'DCB',
        'warning',
        'Brotli cannot reference the earliest part of this dictionary',
        `Dictionary length ${String(input.decodedBytes.byteLength)} exceeds Brotli's ${String(DCB_MAX_REACHABLE_DICTIONARY_BYTES)}-byte maximum distance`,
        'Use a smaller dictionary when every byte must be able to contribute to dcb output',
        url,
      ),
    );
  }

  if (input.linkedFromUrl === undefined) {
    setSkip(
      state,
      'LINK_REL_DICTIONARY',
      'The dictionary was not supplied as the target of a compression-dictionary link',
    );
    setSkip(
      state,
      'LINK_DICTIONARY_COVERS_RESOURCE',
      'No linking resource URL was supplied',
    );
  } else {
    const linkCacheIssue = dictionaryCurrentUsabilityIssue(
      responseHeaders,
      input.nowMs,
    );
    const usable = parsed?.ok === true && linkCacheIssue === null;
    if (usable) {
      setPass(state, 'LINK_REL_DICTIONARY');
    } else {
      addFinding(
        state,
        finding(
          'LINK_REL_DICTIONARY',
          'LINK_RELATION',
          'warning',
          'Linked dictionary target is not usable as a dictionary',
          parsed?.ok !== true
            ? 'The target has no valid Use-As-Dictionary value'
            : linkCacheIssue ?? undefined,
          'Make the link target return a valid Use-As-Dictionary header and cacheable response',
          url,
        ),
      );
    }

    if (parsed?.ok !== true) {
      setSkip(
        state,
        'LINK_DICTIONARY_COVERS_RESOURCE',
        'A valid Use-As-Dictionary match is required to test the linking resource',
      );
    } else if (
      requestMatchesDictionary({
        dictionary: parsed.value,
        dictionaryUrl: url,
        requestUrl: input.linkedFromUrl,
        requestDestination: null,
      })
    ) {
      setPass(state, 'LINK_DICTIONARY_COVERS_RESOURCE');
    } else {
      addFinding(
        state,
        finding(
          'LINK_DICTIONARY_COVERS_RESOURCE',
          'LINK_RELATION',
          'warning',
          'Linked dictionary does not match the resource that linked to it',
          `Pattern ${JSON.stringify(parsed.value.match)} does not cover ${input.linkedFromUrl}`,
          'Point at a dictionary whose match pattern covers the intended future resources',
          input.linkedFromUrl,
          'link',
        ),
      );
    }
  }

  const contentCodings = splitListField(responseHeaders, 'content-encoding');
  const dictionaryHash = sha256(input.decodedBytes);
  const metadata: DictionaryMetadata = {
    source: { kind: 'http', url },
    hash: dictionaryHash,
    hashBase64: Buffer.from(dictionaryHash).toString('base64'),
    byteLength: input.decodedBytes.byteLength,
    removedContentEncoding:
      contentCodings.length === 0 ? null : contentCodings.join(', '),
    useAsDictionary: parsed?.ok === true ? parsed.value : null,
    url,
  };

  return finish(state, DICTIONARY_RESPONSE_CHECKS, { metadata });
}

export interface CompressedResponseInput {
  readonly exchange: HttpExchange;
  /** The dictionary compdict advertised on the request. */
  readonly dictionary: DictionaryMetadata;
  /** Page URL and credentials mode, when CORS behaviour is being checked. */
  readonly context?: {
    readonly pageUrl: string;
    readonly credentialsMode: 'omit' | 'same-origin' | 'include';
    /**
     * Captured dictionary response when the dictionary came from HTTP.
     *
     * RFC 9842 Section 9.3.2 requires both the dictionary and compressed
     * resource to pass the CORS check. This can be omitted for file and memory
     * dictionaries, or when the dictionary is same-origin with the page.
     */
    readonly dictionaryExchange?: HttpExchange;
  };
}

export interface CompressedResponseResult {
  readonly findings: readonly Finding[];
  readonly checks: readonly CheckResult[];
}

/**
 * Validate a single dictionary-compressed response: `Content-Encoding` exact and
 * unstacked (Section 6.2), `Vary` completeness (Section 6.2), secure context
 * (Section 8), and CORS readability (Section 9.3.2).
 *
 * Stream-level validation is not performed here; the caller pairs this with
 * {@link import('./stream.js').validateStream}.
 */
export async function validateCompressedResponse(
  input: CompressedResponseInput,
): Promise<CompressedResponseResult> {
  const state = createState();
  const exchange = input.exchange;
  const url = exchange.request.url;
  const contentEncoding = analyseContentEncoding(exchange.response.headers);

  if (contentEncoding.dictionaryEncoding === null) {
    addFinding(
      state,
      finding(
        'CE_IS_DICTIONARY_ENCODING',
        'CONTENT_ENCODING',
        'error',
        'Content-Encoding is not exactly one dictionary encoding',
        contentEncoding.codings.length === 0
          ? 'Content-Encoding is absent'
          : `Observed ${contentEncoding.codings.join(', ')}`,
        'Set Content-Encoding to dcb or dcz alone',
        url,
        'content-encoding',
      ),
    );
  } else {
    setPass(state, 'CE_IS_DICTIONARY_ENCODING');
  }

  if (contentEncoding.stacked || contentEncoding.duplicated) {
    addFinding(
      state,
      finding(
        'CE_NOT_STACKED',
        'CONTENT_ENCODING',
        'warning',
        'Dictionary Content-Encoding is stacked or duplicated',
        `Observed ${contentEncoding.codings.join(', ') || '(empty)'}`,
        'Return one Content-Encoding field containing only dcb or dcz',
        url,
        'content-encoding',
      ),
    );
  } else {
    setPass(state, 'CE_NOT_STACKED');
  }

  const opaqueIntermediaryCanReuse =
    canOpaqueIntermediaryReuse(exchange);
  const vary = analyseVary(exchange.response.headers);
  if (!opaqueIntermediaryCanReuse) {
    for (const check of [
      'VARY_ACCEPT_ENCODING',
      'VARY_AVAILABLE_DICTIONARY',
      'VARY_DICTIONARY_ID',
    ] as const) {
      setNotApplicable(
        state,
        check,
        'Vary protects opaque intermediary cache reuse, which this response does not permit',
      );
    }
  } else {
    if (vary.wildcard || vary.hasAcceptEncoding) {
      setPass(state, 'VARY_ACCEPT_ENCODING');
    } else {
      addFinding(
        state,
        finding(
          'VARY_ACCEPT_ENCODING',
          'CONTENT_ENCODING',
          'error',
          'Vary does not include accept-encoding',
          `Observed ${vary.names.join(', ') || '(no Vary field)'}`,
          'Add accept-encoding to Vary',
          url,
          'vary',
        ),
      );
    }

    if (vary.wildcard || vary.hasAvailableDictionary) {
      setPass(state, 'VARY_AVAILABLE_DICTIONARY');
    } else {
      addFinding(
        state,
        finding(
          'VARY_AVAILABLE_DICTIONARY',
          'CONTENT_ENCODING',
          'error',
          'Vary does not include available-dictionary',
          `Observed ${vary.names.join(', ') || '(no Vary field)'}`,
          'Add available-dictionary to Vary',
          url,
          'vary',
        ),
      );
    }

    if (input.dictionary.useAsDictionary?.id === '') {
      setNotApplicable(
        state,
        'VARY_DICTIONARY_ID',
        'The dictionary declares no id',
      );
    } else if (input.dictionary.useAsDictionary === null) {
      setSkip(
        state,
        'VARY_DICTIONARY_ID',
        'No parsed Use-As-Dictionary metadata is available',
      );
    } else if (vary.wildcard || vary.hasDictionaryId) {
      setPass(state, 'VARY_DICTIONARY_ID');
    } else {
      addFinding(
        state,
        finding(
          'VARY_DICTIONARY_ID',
          'CONTENT_ENCODING',
          'warning',
          'Vary does not include dictionary-id',
          `Dictionary id is ${JSON.stringify(input.dictionary.useAsDictionary.id)}`,
          'Add dictionary-id to Vary if the server uses it when selecting a dictionary',
          url,
          'vary',
        ),
      );
    }
  }

  if (isPotentiallyTrustworthy(url)) {
    setPass(state, 'RESPONSE_SECURE_CONTEXT');
  } else {
    addFinding(
      state,
      finding(
        'RESPONSE_SECURE_CONTEXT',
        'COMPATIBILITY',
        'error',
        'Dictionary-compressed response is not in a secure context',
        `Observed ${url}`,
        'Serve dictionary-compressed responses over HTTPS or from a loopback development origin',
        url,
      ),
    );
  }

  const fetchMode = getOne(exchange.request.headers, 'sec-fetch-mode');
  if (fetchMode === 'no-cors') {
    addFinding(
      state,
      finding(
        'CORS_READABLE',
        'RESPONSE_READABILITY',
        'error',
        'Dictionary compression was used for a no-cors request',
        undefined,
        'Do not use dcb or dcz when the request mode is no-cors',
        url,
        'sec-fetch-mode',
      ),
    );
  } else if (input.context === undefined) {
    setSkip(
      state,
      'CORS_READABLE',
      'No page URL and credentials context was supplied',
    );
  } else {
    const resourceReadable = isCorsReadable({
      pageUrl: input.context.pageUrl,
      resourceUrl: url,
      responseHeaders: exchange.response.headers,
      credentialsMode: input.context.credentialsMode,
    });
    const dictionaryReadability = dictionaryCorsReadability(
      input.dictionary,
      input.context,
    );

    if (dictionaryReadability === null) {
      setSkip(
        state,
        'CORS_READABLE',
        'The cross-origin HTTP dictionary response was not supplied, so its CORS readability cannot be checked',
      );
    } else if (resourceReadable && dictionaryReadability) {
      setPass(state, 'CORS_READABLE');
    } else {
      const unreadable = [
        ...(dictionaryReadability ? [] : ['dictionary']),
        ...(resourceReadable ? [] : ['compressed resource']),
      ].join(' and ');
      addFinding(
        state,
        finding(
          'CORS_READABLE',
          'RESPONSE_READABILITY',
          'error',
          `${unreadable[0]!.toUpperCase()}${unreadable.slice(1)} is not CORS-readable`,
          `Page ${input.context.pageUrl}; credentials mode ${input.context.credentialsMode}`,
          'Return matching Access-Control-Allow-Origin and, for credentials, Access-Control-Allow-Credentials: true on both responses',
          resourceReadable
            ? input.context.dictionaryExchange?.request.url
            : url,
          'access-control-allow-origin',
        ),
      );
    }
  }

  return finish(state, COMPRESSED_RESPONSE_CHECKS);
}

export interface CrossRequestInput {
  /** The positive control: dcb/dcz offered, dictionary advertised. */
  readonly positive: HttpExchange;
  /** The negative control: neither dcb nor dcz in `Accept-Encoding`. */
  readonly negative?: HttpExchange;
  /**
   * A clean ordinary-compression response for the self-dictionary size
   * comparison. Falls back to `negative` when omitted.
   */
  readonly plainCompressed?: HttpExchange;
  /** A request carrying a valid `Dictionary-ID` with a digest never issued. */
  readonly forgedHash?: HttpExchange;
  /** Repeated fetches of the same resource, for the fleet-consistency check. */
  readonly repeats?: readonly HttpExchange[];
  /** The same request over each protocol, for the parity check. */
  readonly protocolRuns?: readonly HttpExchange[];
  /**
   * Requests sent with a specific `Sec-Fetch-Dest`, for reproducing a request
   * shape. Not a `match-dest` conformance probe: Section 2.2.2 matching is a
   * client-side algorithm run before the request, so a server is under no
   * obligation to reject a mismatched destination.
   */
  readonly destinationProbes?: readonly HttpExchange[];
  /**
   * Severity for an unsafe compressed destination probe. Defaults to warning.
   * Use info when the probe is synthetic rather than a declared deployment
   * context.
   */
  readonly crossOriginProbeSeverity?: 'info' | 'warning';
  /**
   * The resource re-requested with its own digest as the dictionary, for
   * `SELF_DICTIONARY_DELTA`. Only meaningful when the resource's `match` pattern
   * covers its own URL.
   */
  readonly selfDictionary?: HttpExchange;
  readonly dictionary: DictionaryMetadata;
}

/**
 * Validate the properties that only become visible across several requests: the
 * negative Accept-Encoding test (Section 6.1), Dictionary-ID trust
 * (Section 2.1.3), the self-dictionary delta, fleet consistency and protocol
 * parity.
 *
 * Deliberately **not** `match-dest` enforcement. Section 2.2.2 matching is a
 * client-side algorithm run before the request, so a server has no obligation to
 * repeat it and probing for a refusal would fail a conformant server.
 *
 * Each sub-check reports `skip` with a reason when its input was not supplied,
 * so a partial run never silently claims a pass it did not earn.
 */
export async function validateCrossRequest(
  input: CrossRequestInput,
): Promise<CompressedResponseResult> {
  const state = createState();

  if (input.negative === undefined) {
    setSkip(
      state,
      'CE_ONLY_IF_OFFERED',
      'No negative Accept-Encoding exchange was supplied',
    );
  } else {
    const negative = input.negative;
    const offered = splitListField(
      negative.request.headers,
      'accept-encoding',
    );
    const returnedDictionaryEncodings =
      responseDictionaryEncodings(negative);
    const unacceptableReturnedEncoding = returnedDictionaryEncodings.find(
      (encoding) =>
        !acceptEncodingOffers(negative.request.headers, encoding),
    );
    if (unacceptableReturnedEncoding !== undefined) {
      addFinding(
        state,
        finding(
          'CE_ONLY_IF_OFFERED',
          'ACCEPT_ENCODING',
          'error',
          `Server returned ${unacceptableReturnedEncoding} when that coding was not offered`,
          `Accept-Encoding was ${offered.join(', ') || '(absent)'}`,
          'Return a non-dictionary representation or an acceptable dictionary encoding',
          negative.request.url,
          'content-encoding',
        ),
      );
    } else if (acceptEncodingOffersDictionary(negative.request.headers)) {
      setSkip(
        state,
        'CE_ONLY_IF_OFFERED',
        'The supplied negative exchange still offers a dictionary encoding',
      );
    } else {
      setPass(state, 'CE_ONLY_IF_OFFERED');
    }
  }

  const dictionaryId = input.dictionary.useAsDictionary?.id ?? '';
  if (input.forgedHash === undefined) {
    setSkip(
      state,
      'ID_TRUST_REQUIRES_HASH',
      'No forged-hash exchange was supplied',
    );
  } else if (dictionaryId === '') {
    setSkip(
      state,
      'ID_TRUST_REQUIRES_HASH',
      'The dictionary declares no id to probe',
    );
  } else {
    const probeIssue = forgedHashProbeIssue(
      input.forgedHash,
      dictionaryId,
      input.dictionary.hash,
    );
    if (probeIssue !== null) {
      setSkip(state, 'ID_TRUST_REQUIRES_HASH', probeIssue);
    } else if (hasDictionaryEncoding(input.forgedHash)) {
      addFinding(
        state,
        finding(
          'ID_TRUST_REQUIRES_HASH',
          'UAD_ID',
          'error',
          'Server trusted Dictionary-ID despite an unknown dictionary hash',
          `The forged request used dictionary id ${JSON.stringify(dictionaryId)}`,
          'Validate Available-Dictionary against dictionary contents before using Dictionary-ID',
          input.forgedHash.request.url,
          'dictionary-id',
        ),
      );
    } else {
      setPass(state, 'ID_TRUST_REQUIRES_HASH');
    }
  }

  const selfDictionaryBaseline = input.plainCompressed ?? input.negative;
  if (input.selfDictionary === undefined) {
    setSkip(
      state,
      'SELF_DICTIONARY_DELTA',
      'No self-dictionary exchange was supplied',
    );
  } else if (selfDictionaryBaseline === undefined) {
    setSkip(
      state,
      'SELF_DICTIONARY_DELTA',
      'No plain-compressed baseline exchange was supplied',
    );
  } else if (
    selfDictionaryBaseline.request.url !== input.selfDictionary.request.url
  ) {
    setSkip(
      state,
      'SELF_DICTIONARY_DELTA',
      'The self-dictionary and baseline exchanges must request the same URL',
    );
  } else if (
    acceptEncodingOffersDictionary(selfDictionaryBaseline.request.headers) ||
    hasDictionaryEncoding(selfDictionaryBaseline)
  ) {
    setSkip(
      state,
      'SELF_DICTIONARY_DELTA',
      'The plain-compressed baseline must neither offer nor return a dictionary encoding',
    );
  } else if (
    input.dictionary.useAsDictionary !== null &&
    input.dictionary.url === null
  ) {
    setSkip(
      state,
      'SELF_DICTIONARY_DELTA',
      'The dictionary URL is required to evaluate its match pattern',
    );
  } else if (
    input.dictionary.useAsDictionary !== null &&
    !requestMatchesDictionary({
      dictionary: input.dictionary.useAsDictionary,
      dictionaryUrl: input.dictionary.url ?? '',
      requestUrl: input.selfDictionary.request.url,
      requestDestination: null,
    })
  ) {
    setSkip(
      state,
      'SELF_DICTIONARY_DELTA',
      'The dictionary match pattern does not cover the self-dictionary request URL',
    );
  } else if (selfDictionaryBaseline.response.body.byteLength <= 0) {
    setSkip(
      state,
      'SELF_DICTIONARY_DELTA',
      'A non-empty plain-compressed baseline is required for the size comparison',
    );
  } else {
    const selfStreamIssue = framedStreamIssue(
      input.selfDictionary,
      input.dictionary.hash,
    );
    const ratio =
      input.selfDictionary.response.body.byteLength /
      selfDictionaryBaseline.response.body.byteLength;
    if (selfStreamIssue === null && ratio <= SELF_DICTIONARY_MAX_RATIO) {
      setPass(state, 'SELF_DICTIONARY_DELTA');
    } else {
      addFinding(
        state,
        finding(
          'SELF_DICTIONARY_DELTA',
          'DICTIONARY_URL_MATCHING',
          'warning',
          'Self-dictionary response does not show a strong dictionary delta',
          selfStreamIssue ??
            `Encoded response is ${(ratio * 100).toFixed(1)}% of the plain-compressed response`,
          'Apply the advertised dictionary when its own URL is requested with its digest',
          input.selfDictionary.request.url,
        ),
      );
    }
  }

  const probes = input.destinationProbes;
  if (probes === undefined || probes.length === 0) {
    setSkip(
      state,
      'SEC_FETCH_CROSS_ORIGIN',
      'No Sec-Fetch cross-origin probes were supplied',
    );
  } else {
    const unsafeCompressed = probes.filter(
      (exchange) =>
        !passesCrossOriginCheck(exchange) && hasDictionaryEncoding(exchange),
    );
    if (unsafeCompressed.length === 0) {
      setPass(state, 'SEC_FETCH_CROSS_ORIGIN');
    } else {
      const severity = input.crossOriginProbeSeverity ?? 'warning';
      addFinding(
        state,
        finding(
          'SEC_FETCH_CROSS_ORIGIN',
          'SERVER_RESPONSIBILITY',
          severity,
          'Server used dictionary compression for a cross-origin request context',
          severity === 'info'
            ? `${String(unsafeCompressed.length)} synthetic probe${unsafeCompressed.length === 1 ? '' : 's'} failed the Section 9.3.3 algorithm; no explicit cross-origin page URL was supplied`
            : `${String(unsafeCompressed.length)} probe${unsafeCompressed.length === 1 ? '' : 's'} failed the Section 9.3.3 algorithm`,
          'Disable dictionary compression when the Sec-Fetch algorithm returns false',
          unsafeCompressed[0]!.request.url,
        ),
      );
    }
  }

  if (
    input.protocolRuns === undefined ||
    input.protocolRuns.length < 2
  ) {
    setSkip(
      state,
      'PROTOCOL_PARITY',
      'At least two protocol exchanges are required',
    );
  } else if (
    new Set(input.protocolRuns.map((run) => run.response.protocol)).size < 2
  ) {
    setSkip(
      state,
      'PROTOCOL_PARITY',
      'The supplied exchanges do not cover distinct HTTP protocols',
    );
  } else {
    const outcomes = input.protocolRuns.map(negotiationOutcome);
    if (outcomes.every((outcome) => outcome === outcomes[0])) {
      setPass(state, 'PROTOCOL_PARITY');
    } else {
      addFinding(
        state,
        finding(
          'PROTOCOL_PARITY',
          'NEGOTIATING_CONTENT_ENCODING',
          'warning',
          'Negotiation outcome differs across HTTP protocols',
          input.protocolRuns
            .map(
              (run, index) =>
                `${run.response.protocol}: ${outcomes[index] ?? '(unknown)'}`,
            )
            .join('; '),
          'Use the same dictionary negotiation configuration on every protocol stack',
          input.positive.request.url,
        ),
      );
    }
  }

  if (input.repeats === undefined || input.repeats.length < 2) {
    setSkip(
      state,
      'FLEET_CONSISTENCY',
      'At least two repeated exchanges are required',
    );
  } else {
    const hashes = input.repeats.map(embeddedDictionaryHash);
    if (hashes.some((hash) => hash === null)) {
      setSkip(
        state,
        'FLEET_CONSISTENCY',
        'Every repeated response must contain a parseable dictionary-compressed stream',
      );
    } else if (hashes.every((hash) => hash === hashes[0])) {
      setPass(state, 'FLEET_CONSISTENCY');
    } else {
      addFinding(
        state,
        finding(
          'FLEET_CONSISTENCY',
          'AVAILABLE_DICTIONARY',
          'warning',
          'Repeated responses embed different dictionary digests',
          `Observed ${hashes.join(', ')}`,
          'Deploy one dictionary version consistently across every origin and CDN node',
          input.positive.request.url,
        ),
      );
    }
  }

  return finish(state, CROSS_REQUEST_CHECKS);
}

/**
 * Is this URL a potentially trustworthy origin?
 *
 * RFC 9842 Section 8 says dictionary transport "MUST only be used in secure
 * contexts (HTTPS)". The parenthetical is shorthand: the requirement is a secure
 * context, and `http://localhost`, `127.0.0.1` and `[::1]` are secure contexts
 * without TLS, per the W3C Secure Contexts definition of a potentially
 * trustworthy origin.
 *
 * This matters in practice. `compdict serve` runs plain HTTP on localhost, and
 * so does most local development. Reporting either as non-conformant would be
 * wrong and would train people to ignore the finding.
 *
 * @see https://w3c.github.io/webappsec-secure-contexts/
 */
export function isPotentiallyTrustworthy(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'wss:') return true;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'ws:') return false;

    const hostname = parsed.hostname
      .toLowerCase()
      .replace(/\.$/, '');
    if (hostname === 'localhost' || hostname.endsWith('.localhost')) return true;
    if (hostname === '[::1]') return true;
    return /^127(?:\.\d{1,3}){3}$/.test(hostname) &&
      hostname
        .split('.')
        .slice(1)
        .every((part) => Number(part) <= 255);
  } catch {
    return false;
  }
}

/**
 * RFC 9842 Section 9.3.3: the six-step algorithm returning false for
 * cross-origin request contexts where dictionary compression should be avoided.
 *
 * Exported on its own because it is short, exactly specified, and the thing
 * server implementers most often want to test in isolation.
 */
export function passesCrossOriginCheck(exchange: HttpExchange): boolean {
  return applyServerResponsibilityAlgorithm(exchange);
}

function dictionaryCorsReadability(
  dictionary: DictionaryMetadata,
  context: NonNullable<CompressedResponseInput['context']>,
): boolean | null {
  if (dictionary.source.kind !== 'http') return true;

  const dictionaryUrl = dictionary.url;
  if (dictionaryUrl === null) return null;
  if (sameOrigin(context.pageUrl, dictionaryUrl)) return true;

  const dictionaryExchange = context.dictionaryExchange;
  if (dictionaryExchange === undefined) return null;
  return isCorsReadable({
    pageUrl: context.pageUrl,
    resourceUrl: dictionaryExchange.request.url,
    responseHeaders: dictionaryExchange.response.headers,
    credentialsMode: context.credentialsMode,
  });
}

function applyUseAsDictionaryChecks(
  state: ValidationState,
  parsed: UseAsDictionaryParse,
  rawField: string,
  dictionaryUrl: string,
): void {
  for (const check of USE_AS_DICTIONARY_MEMBER_CHECKS) {
    if (!hasFinding(state, check)) setPass(state, check);
  }

  if (!parsed.ok) {
    const diagnosticMatch = extractDiagnosticMatch(rawField);
    if (diagnosticMatch === null) {
      setSkip(
        state,
        'UAD_MATCH_NO_REGEXP',
        'A valid Structured Fields String match member is required',
      );
      setSkip(
        state,
        'UAD_MATCH_SAME_ORIGIN',
        'A valid Structured Fields String match member is required',
      );
    } else {
      applyUseAsDictionaryMatchChecks(
        state,
        diagnosticMatch,
        dictionaryUrl,
      );
    }
    if (hasFinding(state, 'UAD_PARSES')) {
      for (const check of STRUCTURED_DICTIONARY_DEPENDENT_CHECKS) {
        if (!hasFinding(state, check)) {
          setSkip(
            state,
            check,
            'The Structured Fields Dictionary did not parse',
          );
        }
      }
    }
    return;
  }

  applyUseAsDictionaryMatchChecks(state, parsed.value.match, dictionaryUrl);
}

function extractDiagnosticMatch(rawField: string): string | null {
  const dictionary = parseDictionary(rawField);
  if (!dictionary.ok) return null;
  const member = getMember(dictionary.value, 'match');
  return member?.kind === 'item' && member.value.type === 'string'
    ? member.value.value
    : null;
}

function applyUseAsDictionaryMatchChecks(
  state: ValidationState,
  match: string,
  dictionaryUrl: string,
): void {
  if (!isValidMatchPattern(match, dictionaryUrl)) {
    addFinding(
      state,
      finding(
        'UAD_MATCH_NO_REGEXP',
        'UAD_MATCH',
        'error',
        '"match" is not a usable URL Pattern without regular-expression groups',
        `Observed ${JSON.stringify(match)}`,
        'Use a valid URL Pattern with no custom regular-expression groups',
        dictionaryUrl,
        'use-as-dictionary',
      ),
    );
    setSkip(
      state,
      'UAD_MATCH_SAME_ORIGIN',
      'Cross-origin reach cannot be tested for an invalid match pattern',
    );
    return;
  }
  setPass(state, 'UAD_MATCH_NO_REGEXP');

  if (
    matchPatternCoversOnlyDictionaryOrigin(
      match,
      dictionaryUrl,
    )
  ) {
    setPass(state, 'UAD_MATCH_SAME_ORIGIN');
  } else {
    const escapes = findCrossOriginEscape({
      match,
      dictionaryUrl,
      candidateUrls: crossOriginCandidates(match, dictionaryUrl),
    });
    const detail =
      escapes.length === 0
        ? `Observed origin components in ${JSON.stringify(match)} are not confined to ${new URL(dictionaryUrl).origin}`
        : `Matched ${escapes.join(', ')}`;
    addFinding(
      state,
      finding(
        'UAD_MATCH_SAME_ORIGIN',
        'CROSS_ORIGIN_PROTECTION',
        'error',
        '"match" names URLs outside the dictionary origin',
        detail,
        'Use a relative pattern that covers only resources on the dictionary origin',
        dictionaryUrl,
        'use-as-dictionary',
      ),
    );
  }
}

function crossOriginCandidates(
  match: string,
  dictionaryUrl: string,
): readonly string[] {
  try {
    const base = new URL(dictionaryUrl);
    const candidates = new Set<string>([
      `${base.protocol}//evil.example/probe`,
      `${base.protocol}//other.example${base.pathname}`,
    ]);

    const labels = base.hostname.split('.');
    if (labels.length >= 2) {
      const suffix = labels.slice(-2).join('.');
      candidates.add(`${base.protocol}//cdn.${suffix}/probe`);
    }

    const materialised = match
      .replace(/\*/g, 'probe')
      .replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, 'probe')
      .replace(/\([^)]*\)/g, 'probe');
    try {
      candidates.add(new URL(materialised, base).href);
    } catch {
      // Invalid patterns are handled before this helper runs.
    }
    return [...candidates];
  } catch {
    return [];
  }
}

function dictionaryCacheIssue(
  headers: HttpExchange['response']['headers'],
): string | null {
  const cache = parseCacheControl(headers);
  if (cache.noStore) return 'Cache-Control contains no-store';
  if (cache.noCache) return 'Cache-Control contains no-cache';

  const staleAllowance = cache.mustRevalidate
    ? 0
    : Math.max(
        cache.staleWhileRevalidate ?? 0,
        cache.staleIfError ?? 0,
      );
  if (staleAllowance > 0) return null;

  if (cache.maxAge !== null) {
    return cache.maxAge >= MIN_USEFUL_DICTIONARY_MAX_AGE_SECONDS
      ? null
      : `max-age=${String(cache.maxAge)} is shorter than ${String(MIN_USEFUL_DICTIONARY_MAX_AGE_SECONDS)} seconds`;
  }

  const date = httpDate(getOne(headers, 'date'));
  const expires = httpDate(getOne(headers, 'expires'));
  if (date !== null && expires !== null) {
    const lifetimeSeconds = Math.max(0, (expires - date) / 1000);
    return lifetimeSeconds >= MIN_USEFUL_DICTIONARY_MAX_AGE_SECONDS
      ? null
      : `Expires provides only ${String(lifetimeSeconds)} seconds of freshness`;
  }

  return 'No explicit freshness lifetime or stale allowance is present';
}

function dictionaryCurrentUsabilityIssue(
  headers: HttpExchange['response']['headers'],
  nowMs: number | undefined,
): string | null {
  return responseFreshnessIssue(
    headers,
    nowMs === undefined ? {} : { nowMs },
  );
}

function httpDate(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function canOpaqueIntermediaryReuse(exchange: HttpExchange): boolean {
  const cache = parseCacheControl(exchange.response.headers);
  if (cache.noStore || cache.noCache || cache.private) return false;
  const method = exchange.request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return false;

  const explicitlyFresh =
    cache.maxAge !== null ||
    cache.sMaxAge !== null ||
    getOne(exchange.response.headers, 'expires') !== undefined;
  if (explicitlyFresh || cache.public) return true;

  // Dictionary decoders sit between the network and the client cache, so client
  // caches store decoded bytes. Vary protects intermediary caches that retain
  // the dictionary-compressed response as an opaque representation. Bare
  // private prevents those caches from storing it, and bare no-cache prevents
  // reuse without origin validation. Qualified forms do neither for the body.
  //
  // s-maxage counts because it enables shared-cache reuse. Dictionary freshness
  // checks separately model the browser's private cache and ignore s-maxage.
  return new Set([
    200, 203, 204, 206, 300, 301, 308, 404, 405, 410, 414, 501,
  ]).has(exchange.response.status);
}

function hasDictionaryEncoding(exchange: HttpExchange): boolean {
  return responseDictionaryEncodings(exchange).length > 0;
}

function acceptEncodingOffersDictionary(
  headers: HttpExchange['request']['headers'],
): boolean {
  return (['dcb', 'dcz'] as const).some((coding) =>
    acceptEncodingOffers(headers, coding)
  );
}

function acceptEncodingOffers(
  headers: HttpExchange['request']['headers'],
  coding: DictionaryEncoding,
): boolean {
  const entries = getAll(headers, 'accept-encoding')
    .flatMap((value) => value.split(','))
    .map((value) => {
      const [rawCoding = '', ...parameters] = value.split(';');
      const coding = rawCoding.trim().toLowerCase();
      const qualityParameter = parameters.find((parameter) =>
        parameter.trimStart().toLowerCase().startsWith('q='),
      );
      const quality = qualityParameter === undefined
        ? 1
        : parseQuality(qualityParameter.slice(qualityParameter.indexOf('=') + 1));
      return { coding, quality };
    });

  const exact = entries.filter((entry) => entry.coding === coding);
  if (exact.length > 0) {
    return exact.some((entry) => entry.quality > 0);
  }
  return entries.some((entry) => entry.coding === '*' && entry.quality > 0);
}

function parseQuality(raw: string): number {
  const value = raw.trim();
  if (!/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(value)) {
    // An invalid field value is not reliable negative-control evidence.
    return 1;
  }
  return Number(value);
}

function negotiationOutcome(exchange: HttpExchange): string {
  const codings = analyseContentEncoding(exchange.response.headers).codings;
  return `${String(exchange.response.status)}:${codings.join(',') || 'identity'}`;
}

function embeddedDictionaryHash(exchange: HttpExchange): string | null {
  const encoding = responseDictionaryEncoding(exchange);
  if (encoding === null) return null;
  const parsed = parseFramedHeader(exchange.response.body, encoding);
  return parsed.ok ? parsed.value.dictionaryHashBase64 : null;
}

function responseDictionaryEncoding(
  exchange: HttpExchange,
): DictionaryEncoding | null {
  const coding = analyseContentEncoding(exchange.response.headers).codings.find(
    (value): value is DictionaryEncoding => value === 'dcb' || value === 'dcz',
  );
  return coding ?? null;
}

function responseDictionaryEncodings(
  exchange: HttpExchange,
): readonly DictionaryEncoding[] {
  return analyseContentEncoding(exchange.response.headers).codings.filter(
    (value): value is DictionaryEncoding => value === 'dcb' || value === 'dcz',
  );
}

function forgedHashProbeIssue(
  exchange: HttpExchange,
  expectedId: string,
  knownHash: Uint8Array,
): string | null {
  const idValues = getAll(exchange.request.headers, 'dictionary-id');
  if (idValues.length !== 1) {
    return 'The forged-hash exchange must contain exactly one Dictionary-ID header';
  }
  const parsedId = parseDictionaryId(idValues[0]!);
  if (!parsedId.ok) {
    return 'The forged-hash exchange contains an invalid Dictionary-ID value';
  }
  if (parsedId.value !== expectedId) {
    return 'The forged-hash Dictionary-ID does not match the dictionary declaration';
  }

  const hashValues = getAll(exchange.request.headers, 'available-dictionary');
  if (hashValues.length !== 1) {
    return 'The forged-hash exchange must contain exactly one Available-Dictionary header';
  }
  const parsedHash = parseAvailableDictionary(hashValues[0]!);
  if (!parsedHash.ok) {
    return 'The forged-hash exchange contains an invalid Available-Dictionary value';
  }
  if (bytesEqual(parsedHash.value, knownHash)) {
    return 'The forged-hash exchange advertises the known dictionary digest';
  }
  return null;
}

function framedStreamIssue(
  exchange: HttpExchange,
  expectedHash: Uint8Array,
): string | null {
  const encoding =
    analyseContentEncoding(exchange.response.headers).dictionaryEncoding;
  if (encoding === null) {
    return 'The self-dictionary response is not exactly one dictionary encoding';
  }
  const parsed = parseFramedHeader(exchange.response.body, encoding);
  if (!parsed.ok) {
    return 'The self-dictionary response does not contain a valid framed stream';
  }
  if (!bytesEqual(parsed.value.dictionaryHash, expectedHash)) {
    return 'The self-dictionary stream embeds a different dictionary digest';
  }
  return null;
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  return left.byteLength === right.byteLength &&
    left.every((value, index) => value === right[index]);
}

function createState(): ValidationState {
  return { findings: [], outcomes: new Map() };
}

function setPass(state: ValidationState, check: CheckId): void {
  state.outcomes.set(check, { status: 'pass' });
}

function setSkip(
  state: ValidationState,
  check: CheckId,
  skipReason: string,
): void {
  state.outcomes.set(check, { status: 'skip', skipReason });
}

function setNotApplicable(
  state: ValidationState,
  check: CheckId,
  reason: string,
): void {
  state.outcomes.set(check, {
    status: 'not-applicable',
    skipReason: reason,
  });
}

function addFinding(state: ValidationState, item: ConformanceFinding): void {
  state.findings.push(item);
}

function appendFindings(
  state: ValidationState,
  findings: readonly Finding[],
): void {
  state.findings.push(...findings);
}

function hasFinding(state: ValidationState, check: CheckId): boolean {
  return state.findings.some(
    (item) => item.kind === 'conformance' && item.check === check,
  );
}

function finish(
  state: ValidationState,
  order: readonly CheckId[],
): CompressedResponseResult;
function finish(
  state: ValidationState,
  order: readonly CheckId[],
  extra: { readonly metadata: DictionaryMetadata },
): DictionaryResponseResult;
function finish(
  state: ValidationState,
  order: readonly CheckId[],
  extra?: { readonly metadata: DictionaryMetadata },
): CompressedResponseResult | DictionaryResponseResult {
  const checks = order.map((id): CheckResult => {
    const findingIndices = state.findings.flatMap((item, index) =>
      item.kind === 'conformance' && item.check === id ? [index] : [],
    );
    if (findingIndices.length > 0) {
      const severities = findingIndices.map(
        (index) => state.findings[index]!.severity,
      );
      return {
        id,
        status: severities.includes('error')
          ? 'fail'
          : severities.includes('warning')
            ? 'warn'
            : 'pass',
        findings: findingIndices,
      };
    }

    const outcome = state.outcomes.get(id);
    if (outcome === undefined) {
      throw new Error(`Validation did not record an outcome for ${id}`);
    }
    return {
      id,
      status: outcome.status,
      ...(outcome.skipReason === undefined
        ? {}
        : { skipReason: outcome.skipReason }),
      findings: [],
    };
  });

  return extra === undefined
    ? { findings: state.findings, checks }
    : { metadata: extra.metadata, findings: state.findings, checks };
}

function finding(
  check: CheckId,
  section: RfcSectionKey,
  severity: Severity,
  message: string,
  detail: string | undefined,
  remediation: string,
  url?: string,
  header?: string,
): ConformanceFinding {
  return {
    kind: 'conformance',
    check,
    code: check,
    severity,
    message,
    ...(detail === undefined ? {} : { detail }),
    remediation,
    ...(
      url === undefined && header === undefined
        ? {}
        : {
            subject: {
              ...(url === undefined ? {} : { url }),
              ...(header === undefined ? {} : { header }),
            },
          }
    ),
    rfc: cite(section),
  };
}
