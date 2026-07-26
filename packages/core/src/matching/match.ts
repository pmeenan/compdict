/**
 * Dictionary matching and selection — RFC 9842 Sections 2.1.1, 2.2.2 and 2.2.3.
 *
 * FROZEN CONTRACT. Each exported function implements one numbered algorithm
 * from the RFC, step for step, and the implementation is expected to carry the
 * step numbers in comments. Divergence from the printed algorithm is a bug even
 * when the result happens to agree.
 */

import type { DictionaryMetadata, UseAsDictionary } from '../types/dictionary.js';
import { cite } from '../spec/rfc.js';
import type {
  CheckResult,
  ConformanceFinding,
  Finding,
} from '../types/findings.js';
import {
  compilePattern,
  isPatternConfinedToOrigin,
} from './url-pattern.js';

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
 * {@link matchPatternCoversOnlyDictionaryOrigin} for the origin property.
 */
export function isValidMatchPattern(match: string, dictionaryUrl: string): boolean {
  // RFC 9842 Section 2.1.1 step 1.
  const MATCH = match;

  // RFC 9842 Section 2.1.1 step 2.
  const URL = dictionaryUrl;

  // RFC 9842 Section 2.1.1 step 3.
  const PATTERN = compilePattern(MATCH, URL);
  if (!PATTERN.ok) return false;

  // RFC 9842 Section 2.1.1 step 4.
  if (PATTERN.value.hasRegexpGroups) return false;

  // RFC 9842 Section 2.1.1 step 5.
  return true;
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
  // RFC 9842 Section 2.2.2 step 1.
  if (input.requestDestination !== null) {
    const DEST = input.dictionary.matchDest;
    const REQUEST_DEST = input.requestDestination;
    if (DEST.length > 0 && !DEST.includes(REQUEST_DEST)) return false;
  }

  // RFC 9842 Section 2.2.2 step 2.
  const BASEURL = input.dictionaryUrl;

  // RFC 9842 Section 2.2.2 step 3.
  const URL = input.requestUrl;

  // RFC 9842 Section 2.2.2 step 4.
  if (!haveSameOrigin(BASEURL, URL)) return false;

  // RFC 9842 Section 2.2.2 step 5.
  const MATCH = input.dictionary.match;

  // RFC 9842 Section 2.2.2 step 6.
  // RFC 9842 prints baseURL=URL here. Per ADR 0012, that is an editorial slip:
  // the base is BASEURL, the dictionary request URL defined in step 2.
  const PATTERN = compilePattern(MATCH, BASEURL);
  if (!PATTERN.ok) return false;

  // RFC 9842 Section 2.2.2 step 7.
  return PATTERN.value.test(URL);
}

/** Test the complete same-origin property required of a dictionary pattern. */
export function matchPatternCoversOnlyDictionaryOrigin(
  match: string,
  dictionaryUrl: string,
): boolean {
  return isPatternConfinedToOrigin(match, dictionaryUrl);
}

/**
 * Find supplied cross-origin URLs that a pattern reaches.
 *
 * This returns diagnostic witnesses from a caller-supplied corpus. It does not
 * prove origin confinement. Use
 * {@link matchPatternCoversOnlyDictionaryOrigin} for the property check.
 */
export function findCrossOriginEscape(input: {
  readonly match: string;
  readonly dictionaryUrl: string;
  readonly candidateUrls: readonly string[];
}): readonly string[] {
  const compiled = compilePattern(input.match, input.dictionaryUrl);
  if (!compiled.ok || compiled.value.hasRegexpGroups) return [];

  return input.candidateUrls.filter(
    (candidateUrl) =>
      !haveSameOrigin(input.dictionaryUrl, candidateUrl) &&
      compiled.value.test(candidateUrl),
  );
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
  /** Runtime outcome for the registry's selection-precedence check. */
  readonly checks: readonly CheckResult[];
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
  const findings: Finding[] = [];
  const matched = input.candidates
    .map((candidate, index) => ({ candidate, index }))
    .filter(({ candidate }) => {
      const dictionary = candidate.metadata.useAsDictionary;
      const dictionaryUrl = candidate.metadata.url;
      if (dictionary === null || dictionaryUrl === null) return false;

      if (!isValidMatchPattern(dictionary.match, dictionaryUrl)) {
        findings.push(invalidPatternFinding(dictionary.match, dictionaryUrl));
        return false;
      }

      return requestMatchesDictionary({
        dictionary,
        dictionaryUrl,
        requestUrl: input.requestUrl,
        requestDestination: input.requestDestination,
      });
    })
    .sort((left, right) => {
      // RFC 9842 Section 2.2.3 step 1.
      const destinationDifference =
        Number(hasDestinationPrecedence(right.candidate, input.requestDestination)) -
        Number(hasDestinationPrecedence(left.candidate, input.requestDestination));
      if (destinationDifference !== 0) return destinationDifference;

      // RFC 9842 Section 2.2.3 step 2.
      const matchLengthDifference =
        matchLength(right.candidate) - matchLength(left.candidate);
      if (matchLengthDifference !== 0) return matchLengthDifference;

      // RFC 9842 Section 2.2.3 step 3.
      const recencyDifference =
        right.candidate.fetchedAtOrdinal - left.candidate.fetchedAtOrdinal;
      if (recencyDifference !== 0) return recencyDifference;

      return left.index - right.index;
    });

  const winner = matched[0]?.candidate ?? null;
  if (winner === null) {
    return {
      selected: null,
      rejected: [],
      findings,
      checks: [{
        id: 'SELECTION_PRECEDENCE',
        status: 'not-applicable',
        findings: [],
      }],
    };
  }

  const rejected = matched.slice(1).map(({ candidate }) => ({
    candidate,
    reason: rejectionReason(winner, candidate, input.requestDestination),
  }));

  return {
    selected: winner,
    rejected,
    findings,
    checks: [{
      id: 'SELECTION_PRECEDENCE',
      status: matched.length > 1 ? 'pass' : 'not-applicable',
      findings: [],
    }],
  };
}

export interface PipelineMatchCoverageInput {
  readonly dictionary: UseAsDictionary;
  readonly dictionaryUrl: string;
  readonly outputUrls: readonly string[];
  readonly requestDestination: string | null;
}

export interface PipelineMatchCoverageResult {
  readonly unmatchedUrls: readonly string[];
  readonly findings: readonly ConformanceFinding[];
  readonly checks: readonly CheckResult[];
}

/**
 * Check that every build output intended for dictionary compression matches.
 */
export function validatePipelineMatchCoverage(
  input: PipelineMatchCoverageInput,
): PipelineMatchCoverageResult {
  if (input.outputUrls.length === 0) {
    return {
      unmatchedUrls: [],
      findings: [],
      checks: [{
        id: 'PIPELINE_MATCH_COVERS_BUILD',
        status: 'not-applicable',
        findings: [],
      }],
    };
  }

  const unmatchedUrls = input.outputUrls.filter(
    (requestUrl) =>
      !requestMatchesDictionary({
        dictionary: input.dictionary,
        dictionaryUrl: input.dictionaryUrl,
        requestUrl,
        requestDestination: input.requestDestination,
      }),
  );
  if (unmatchedUrls.length === 0) {
    return {
      unmatchedUrls,
      findings: [],
      checks: [{
        id: 'PIPELINE_MATCH_COVERS_BUILD',
        status: 'pass',
        findings: [],
      }],
    };
  }

  const finding: ConformanceFinding = {
    kind: 'conformance',
    check: 'PIPELINE_MATCH_COVERS_BUILD',
    code: 'PIPELINE_MATCH_COVERS_BUILD',
    severity: 'error',
    message: 'The dictionary match pattern does not cover every build output',
    detail: `Unmatched output URLs: ${unmatchedUrls.join(', ')}`,
    remediation:
      'Update the match pattern or the build output list so every intended asset is covered',
    subject: {
      url: input.dictionaryUrl,
      header: 'use-as-dictionary',
    },
    rfc: cite('UAD_MATCH'),
  };
  return {
    unmatchedUrls,
    findings: [finding],
    checks: [{
      id: 'PIPELINE_MATCH_COVERS_BUILD',
      status: 'fail',
      findings: [0],
    }],
  };
}

function haveSameOrigin(left: string, right: string): boolean {
  try {
    const leftOrigin = new URL(left).origin;
    const rightOrigin = new URL(right).origin;
    return leftOrigin !== 'null' && leftOrigin === rightOrigin;
  } catch {
    return false;
  }
}

function hasDestinationPrecedence(
  candidate: SelectionCandidate,
  requestDestination: string | null,
): boolean {
  if (requestDestination === null) return false;
  const destinations = candidate.metadata.useAsDictionary?.matchDest ?? [];
  return destinations.length > 0 && destinations.includes(requestDestination);
}

function matchLength(candidate: SelectionCandidate): number {
  return candidate.metadata.useAsDictionary?.match.length ?? 0;
}

function rejectionReason(
  selected: SelectionCandidate,
  rejected: SelectionCandidate,
  requestDestination: string | null,
): 'match-dest-precedence' | 'shorter-match' | 'less-recent' {
  if (
    hasDestinationPrecedence(selected, requestDestination) !==
    hasDestinationPrecedence(rejected, requestDestination)
  ) {
    return 'match-dest-precedence';
  }
  if (matchLength(selected) !== matchLength(rejected)) return 'shorter-match';
  return 'less-recent';
}

function invalidPatternFinding(match: string, dictionaryUrl: string): ConformanceFinding {
  return {
    kind: 'conformance',
    check: 'UAD_MATCH_NO_REGEXP',
    code: 'UAD_MATCH_NO_REGEXP',
    severity: 'error',
    message: '"match" is not a usable URL Pattern without regular-expression groups',
    detail: `The pattern ${JSON.stringify(match)} either failed to compile or contains a regular-expression group`,
    remediation: 'Use a valid URL Pattern with wildcards or named groups and no custom regexp',
    subject: {
      url: dictionaryUrl,
      header: 'use-as-dictionary',
    },
    rfc: cite('UAD_MATCH'),
  };
}
