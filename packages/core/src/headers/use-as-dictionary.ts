/**
 * `Use-As-Dictionary` parsing and validation — RFC 9842 Section 2.1.
 *
 * FROZEN CONTRACT.
 */

import type { UseAsDictionary, UseAsDictionaryParse } from '../types/dictionary.js';
import type { CheckId } from '../spec/checks.js';
import {
  DEFAULT_DICTIONARY_TYPE,
  DICTIONARY_ID_MAX_LENGTH,
  FETCH_REQUEST_DESTINATIONS,
  KNOWN_DICTIONARY_TYPES,
  SEC_FETCH_DEST_EMPTY,
} from '../spec/constants.js';
import { cite } from '../spec/rfc.js';
import type { RfcSectionKey } from '../spec/rfc.js';
import type { ConformanceFinding, Finding, Severity } from '../types/findings.js';
import { getMember, parseDictionary } from './structured-fields.js';

/**
 * Parse a `Use-As-Dictionary` field value.
 *
 * All-or-nothing: the field must be a valid Structured Fields Dictionary and
 * every known member that is present must have the required form. A malformed
 * optional member is not treated as if it were absent. There is no partial
 * success: `ok: false` carries findings but no value, so a caller cannot honour
 * half a header.
 *
 * Applies the documented defaults on success: `match-dest` → `[]`,
 * `id` → `''`, `type` → `'raw'`.
 *
 * Does **not** validate `match` against the dictionary URL; that needs the URL
 * and lives in `matching/validate-match.ts`.
 */
export function parseUseAsDictionary(value: string): UseAsDictionaryParse {
  const parsed = parseDictionary(value);
  if (!parsed.ok) {
    const findings: Finding[] = [
      finding(
        'UAD_PARSES',
        'USE_AS_DICTIONARY',
        'error',
        'Use-As-Dictionary is not a valid Structured Fields Dictionary',
        `Offset ${parsed.error.offset}: expected ${parsed.error.expected}, found ${parsed.error.found}`,
        'Correct the field syntax; one malformed member invalidates the entire field',
      ),
    ];
    if (/(?:^|,)[ \t]*match[ \t]*=[ \t]*(?!")/.test(value)) {
      findings.push(
        finding(
          'UAD_MATCH_IS_STRING',
          'UAD_MATCH',
          'error',
          '"match" is not a Structured Fields String',
          'The match value must start with a double quote; a bare URL Pattern is invalid',
          'Quote the URL Pattern, for example match="/app/*"',
        ),
      );
    }
    return {
      ok: false,
      findings,
    };
  }

  const findings: Finding[] = [];
  const matchMember = getMember(parsed.value, 'match');
  let match: string | null = null;
  if (matchMember === undefined) {
    findings.push(
      finding(
        'UAD_MATCH_REQUIRED',
        'UAD_MATCH',
        'error',
        'Use-As-Dictionary is missing the required "match" member',
        undefined,
        'Add match as a double-quoted URL Pattern, for example match="/app/*"',
      ),
    );
  } else if (matchMember.kind !== 'item' || matchMember.value.type !== 'string') {
    findings.push(
      finding(
        'UAD_MATCH_IS_STRING',
        'UAD_MATCH',
        'error',
        '"match" is not a Structured Fields String',
        'The match value must be double-quoted; a bare value is a Token',
        'Quote the URL Pattern, for example match="/app/*"',
      ),
    );
  } else {
    match = matchMember.value.value;
  }

  const matchDestMember = getMember(parsed.value, 'match-dest');
  let matchDest: readonly string[] = [];
  if (matchDestMember !== undefined) {
    if (
      matchDestMember.kind !== 'inner-list' ||
      matchDestMember.items.some((item) => item.value.type !== 'string')
    ) {
      findings.push(
        finding(
          'UAD_MATCH_DEST_VALID',
          'UAD_MATCH_DEST',
          'error',
          '"match-dest" is not an Inner List of Strings',
          undefined,
          'Use an Inner List of quoted destinations, for example match-dest=("document" "script")',
        ),
      );
    } else {
      matchDest = matchDestMember.items.map((item) => {
        if (item.value.type !== 'string') throw new Error('unreachable match-dest item type');
        return item.value.value;
      });
    }
  }

  const idMember = getMember(parsed.value, 'id');
  let id = '';
  if (idMember !== undefined) {
    if (idMember.kind !== 'item' || idMember.value.type !== 'string') {
      findings.push(
        finding(
          'UAD_ID_LENGTH',
          'UAD_ID',
          'error',
          '"id" is not a Structured Fields String',
          undefined,
          'Encode the dictionary identifier as a double-quoted String',
        ),
      );
    } else {
      id = idMember.value.value;
      if (id.length > DICTIONARY_ID_MAX_LENGTH) {
        findings.push(
          finding(
            'UAD_ID_LENGTH',
            'UAD_ID',
            'error',
            `"id" is ${id.length} characters, exceeding the 1024-character limit`,
            undefined,
            'Shorten the dictionary identifier to at most 1024 characters',
          ),
        );
      }
    }
  }

  const typeMember = getMember(parsed.value, 'type');
  let type = DEFAULT_DICTIONARY_TYPE;
  if (typeMember !== undefined) {
    if (typeMember.kind !== 'item' || typeMember.value.type !== 'token') {
      findings.push(
        finding(
          'UAD_TYPE_KNOWN',
          'UAD_TYPE',
          'error',
          '"type" is not a Structured Fields Token',
          undefined,
          'Use the raw token for an unformatted dictionary, for example type=raw',
        ),
      );
    } else {
      type = typeMember.value.value;
    }
  }

  if (findings.some((entry) => entry.severity === 'error')) {
    return { ok: false, findings };
  }
  if (match === null) {
    throw new Error('Use-As-Dictionary validation lost the required match error');
  }

  const knownDestinations = new Set<string>(FETCH_REQUEST_DESTINATIONS);
  const unrecognised = matchDest.filter((destination) => !knownDestinations.has(destination));
  if (unrecognised.length > 0) {
    findings.push(
      finding(
        'UAD_MATCH_DEST_VALID',
        'UAD_MATCH_DEST',
        'warning',
        `"match-dest" contains unrecognised destination${unrecognised.length === 1 ? '' : 's'}: ${unrecognised.map(quoteForMessage).join(', ')}`,
        'Unrecognised destinations are ignored by clients',
        'Check for spelling mistakes and confirm that target clients support each destination',
      ),
    );
    if (unrecognised.length === matchDest.length) {
      findings.push(
        finding(
          'UAD_MATCH_DEST_ALL_UNRECOGNISED',
          'UAD_MATCH_DEST',
          'warning',
          'Every destination in "match-dest" is unrecognised, so the dictionary matches nothing',
          undefined,
          'Use recognised Fetch destination strings, or use an empty Inner List to match all destinations',
        ),
      );
    }
  }
  if (matchDest.includes(SEC_FETCH_DEST_EMPTY)) {
    findings.push(
      finding(
        'UAD_MATCH_DEST_EMPTY_STRING',
        'UAD_MATCH_DEST',
        'warning',
        '"match-dest" contains "empty", which is a Sec-Fetch-Dest value rather than a Fetch destination',
        'The Fetch destination for fetch() and XHR is the empty string',
        'Use match-dest=("") to match fetch() and XHR requests',
      ),
    );
  }

  if (!KNOWN_DICTIONARY_TYPES.some((known) => known === type)) {
    findings.push(
      finding(
        'UAD_TYPE_KNOWN',
        'UAD_TYPE',
        'warning',
        `Dictionary type ${quoteForMessage(type)} is not understood by compdict`,
        'Clients that do not understand this extension type cannot use the dictionary',
        'Use type=raw for an unformatted dictionary, or test with a client that supports this type',
      ),
    );
  }

  const knownMembers = new Set(['match', 'match-dest', 'id', 'type']);
  const unknownMembers = parsed.value.entries
    .map(([key]) => key)
    .filter((key) => !knownMembers.has(key));

  return {
    ok: true,
    value: { match, matchDest, id, type, unknownMembers },
    findings,
  };
}

/**
 * Attach the dictionary URL and header name to findings produced while parsing
 * and validating the field. `parseUseAsDictionary` has already checked the
 * constraints in Sections 2.1.1 to 2.1.4 that do not need URLPattern matching.
 */
export function validateUseAsDictionary(
  parse: UseAsDictionaryParse,
  options: { readonly dictionaryUrl: string | null },
): readonly Finding[] {
  return parse.findings.map((entry) => ({
    ...entry,
    subject: {
      ...entry.subject,
      ...(options.dictionaryUrl === null ? {} : { url: options.dictionaryUrl }),
      header: 'use-as-dictionary',
    },
  }));
}

/**
 * Serialise back to a field value. Used by `compdict serve` and by fixture
 * generation; round-tripping a parse through this is a cheap parser test.
 */
export function serialiseUseAsDictionary(value: UseAsDictionary): string {
  if (value.id.length > DICTIONARY_ID_MAX_LENGTH) {
    throw new RangeError(`Use-As-Dictionary id cannot exceed 1024 characters`);
  }
  const members = [`match=${serialiseSfString(value.match)}`];
  if (value.matchDest.length > 0) {
    members.push(`match-dest=(${value.matchDest.map(serialiseSfString).join(' ')})`);
  }
  if (value.id !== '') members.push(`id=${serialiseSfString(value.id)}`);
  if (value.type !== DEFAULT_DICTIONARY_TYPE) {
    if (!/^[A-Za-z*][!#$%&'*+\-.^_`|~:/A-Za-z0-9]*$/.test(value.type)) {
      throw new TypeError('Use-As-Dictionary type must be a Structured Fields Token');
    }
    members.push(`type=${value.type}`);
  }
  return members.join(', ');
}

function finding(
  check: CheckId,
  section: RfcSectionKey,
  severity: Severity,
  message: string,
  detail: string | undefined,
  remediation: string,
): ConformanceFinding {
  return {
    kind: 'conformance',
    check,
    code: check,
    severity,
    message,
    ...(detail === undefined ? {} : { detail }),
    remediation,
    subject: { header: 'use-as-dictionary' },
    rfc: cite(section),
  };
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

function quoteForMessage(value: string): string {
  return JSON.stringify(value);
}
