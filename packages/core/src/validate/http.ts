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

import type { CheckResult, Finding } from '../types/findings.js';
import type { DictionaryMetadata } from '../types/dictionary.js';
import type { HttpExchange } from '../types/http.js';
import { notImplemented } from '../types/result.js';

export interface DictionaryResponseInput {
  readonly exchange: HttpExchange;
  /** Decoded dictionary bytes, so the digest can be verified. */
  readonly decodedBytes: Uint8Array;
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
export function validateDictionaryResponse(
  input: DictionaryResponseInput,
): Promise<DictionaryResponseResult> {
  return notImplemented('validateDictionaryResponse', input);
}

export interface CompressedResponseInput {
  readonly exchange: HttpExchange;
  /** The dictionary compdict advertised on the request. */
  readonly dictionary: DictionaryMetadata;
  /** Page URL and credentials mode, when CORS behaviour is being checked. */
  readonly context?: {
    readonly pageUrl: string;
    readonly credentialsMode: 'omit' | 'same-origin' | 'include';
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
export function validateCompressedResponse(
  input: CompressedResponseInput,
): Promise<CompressedResponseResult> {
  return notImplemented('validateCompressedResponse', input);
}

export interface CrossRequestInput {
  /** The positive control: dcb/dcz offered, dictionary advertised. */
  readonly positive: HttpExchange;
  /** The negative control: neither dcb nor dcz in `Accept-Encoding`. */
  readonly negative?: HttpExchange;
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
export function validateCrossRequest(
  input: CrossRequestInput,
): Promise<CompressedResponseResult> {
  return notImplemented('validateCrossRequest', input);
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
  return notImplemented('isPotentiallyTrustworthy', url);
}

/**
 * RFC 9842 Section 9.3.3: the six-step algorithm returning false for
 * cross-origin request contexts where dictionary compression should be avoided.
 *
 * Exported on its own because it is short, exactly specified, and the thing
 * server implementers most often want to test in isolation.
 */
export function passesCrossOriginCheck(exchange: HttpExchange): boolean {
  return notImplemented('passesCrossOriginCheck', exchange);
}
