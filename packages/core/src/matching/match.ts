/**
 * Dictionary matching and selection — RFC 9842 Sections 2.1.1, 2.2.2 and 2.2.3.
 *
 * FROZEN CONTRACT. Each exported function implements one numbered algorithm
 * from the RFC, step for step, and the implementation is expected to carry the
 * step numbers in comments. Divergence from the printed algorithm is a bug even
 * when the result happens to agree.
 */

import type { DictionaryMetadata, UseAsDictionary } from '../types/dictionary.js';
import type { Finding } from '../types/findings.js';
import { notImplemented } from '../types/result.js';

/**
 * RFC 9842 Section 2.1.1: validate that `match` is a usable URL Pattern.
 *
 * Returns true only when the pattern compiles and "has regexp groups" is false;
 * a pattern for which this returns false MUST NOT be used.
 *
 * The RFC's prose also says the pattern is "for the same Origin as the
 * dictionary", but the printed five-step algorithm does not itself test origin —
 * the same-origin guarantee is delivered by step 4 of Section 2.2.2 instead.
 * This function implements the algorithm as printed; use
 * {@link findCrossOriginEscape} for the origin property.
 */
export function isValidMatchPattern(match: string, dictionaryUrl: string): boolean {
  return notImplemented('isValidMatchPattern', match, dictionaryUrl);
}

/**
 * RFC 9842 Section 2.2.2: does an outbound request match this dictionary?
 *
 * Implements all seven steps including the `match-dest` precondition and the
 * same-origin test. `requestDestination` is the Fetch destination of the
 * outbound request; pass null for a client that does not support destinations,
 * which per Section 2.1.2 must then match all destinations.
 *
 * IMPORTANT: the pattern is compiled with baseURL = the DICTIONARY url, not the
 * request URL. Step 6 as printed in the RFC says `baseURL=URL`, meaning the
 * request URL, but that is an editorial slip: step 2 defines `BASEURL` as the
 * dictionary URL and then appears unused. Confirmed by an author of RFC 9842.
 * Following the printed text literally makes relative patterns match more
 * broadly than intended. See docs/decisions/0012-match-base-url-asymmetry.md.
 */
export function requestMatchesDictionary(input: {
  readonly dictionary: UseAsDictionary;
  readonly dictionaryUrl: string;
  readonly requestUrl: string;
  readonly requestDestination: string | null;
}): boolean {
  return notImplemented('requestMatchesDictionary', input);
}

/**
 * Probe a pattern for cross-origin reach (RFC 9842 Section 9.3.1).
 *
 * Returns the candidate URLs, if any, that match the pattern despite being on a
 * different origin from the dictionary. Takes a candidate corpus rather than
 * attempting a proof: URL patterns are not a decidable-by-inspection language,
 * and a corpus of adversarial candidates catches the mistakes people actually
 * make. The corpus lives in `fixtures/patterns/`.
 */
export function findCrossOriginEscape(input: {
  readonly match: string;
  readonly dictionaryUrl: string;
  readonly candidateUrls: readonly string[];
}): readonly string[] {
  return notImplemented('findCrossOriginEscape', input);
}

/** A dictionary considered during selection, with the data the tie-breaks need. */
export interface SelectionCandidate {
  readonly metadata: DictionaryMetadata;
  /** Ordinal fetch time; larger is more recent. Only the ordering matters. */
  readonly fetchedAtOrdinal: number;
}

export interface SelectionResult {
  readonly selected: SelectionCandidate | null;
  /** Candidates that matched but lost, best first, with the rule that decided. */
  readonly rejected: readonly {
    readonly candidate: SelectionCandidate;
    readonly reason: 'match-dest-precedence' | 'shorter-match' | 'less-recent';
  }[];
  readonly findings: readonly Finding[];
}

/**
 * RFC 9842 Section 2.2.3: pick one dictionary from several matches.
 *
 * Precedence, in order: a dictionary that specifies and matches `match-dest`
 * beats one that does not; then the longest `match`; then the most recently
 * fetched.
 */
export function selectDictionary(input: {
  readonly candidates: readonly SelectionCandidate[];
  readonly requestUrl: string;
  readonly requestDestination: string | null;
}): SelectionResult {
  return notImplemented('selectDictionary', input);
}
