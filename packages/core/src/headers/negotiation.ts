/**
 * Content negotiation fields — RFC 9842 Section 6, plus the caching and link
 * fields the checks depend on.
 *
 * FROZEN CONTRACT.
 */

import type { DictionaryEncoding } from '../spec/constants.js';
import type { HeaderField } from '../types/http.js';
import { count, getAll, splitListField } from './field-list.js';

export interface ContentEncodingAnalysis {
  /** Codings in order, lowercased. */
  readonly codings: readonly string[];
  /** The dictionary encoding, when exactly one is present and it is alone. */
  readonly dictionaryEncoding: DictionaryEncoding | null;
  /** True when a dictionary encoding appears alongside another coding. */
  readonly stacked: boolean;
  /** True when the field appeared more than once. */
  readonly duplicated: boolean;
}

/**
 * Analyse `Content-Encoding` (RFC 9842 Section 6.2).
 *
 * A conformant dictionary-compressed response carries exactly one coding, `dcb`
 * or `dcz`. Stacked values such as `dcb, gzip` are surfaced separately because
 * they are a distinct, commonly-seen CDN misconfiguration rather than a generic
 * parse failure.
 */
export function analyseContentEncoding(
  fields: readonly HeaderField[],
): ContentEncodingAnalysis {
  const codings = splitListField(fields, 'content-encoding');
  const dictionaryCodings = codings.filter(
    (coding): coding is DictionaryEncoding => coding === 'dcb' || coding === 'dcz',
  );
  return {
    codings,
    dictionaryEncoding:
      codings.length === 1 && dictionaryCodings.length === 1
        ? dictionaryCodings[0]!
        : null,
    stacked: dictionaryCodings.length > 0 && codings.length > 1,
    duplicated: count(fields, 'content-encoding') > 1,
  };
}

export interface VaryAnalysis {
  /** Lowercased field names named in `Vary`, across all field lines. */
  readonly names: readonly string[];
  /** True when `Vary: *` is present. */
  readonly wildcard: boolean;
  readonly hasAcceptEncoding: boolean;
  readonly hasAvailableDictionary: boolean;
  readonly hasDictionaryId: boolean;
}

/** Analyse `Vary` (RFC 9842 Section 6.2). */
export function analyseVary(fields: readonly HeaderField[]): VaryAnalysis {
  const names = splitListField(fields, 'vary');
  return {
    names,
    wildcard: names.includes('*'),
    hasAcceptEncoding: names.includes('accept-encoding'),
    hasAvailableDictionary: names.includes('available-dictionary'),
    hasDictionaryId: names.includes('dictionary-id'),
  };
}

export interface CacheDirectives {
  readonly noStore: boolean;
  readonly noCache: boolean;
  readonly private: boolean;
  readonly immutable: boolean;
  readonly maxAge: number | null;
  readonly sMaxAge: number | null;
  readonly staleWhileRevalidate: number | null;
  readonly staleIfError: number | null;
}

/**
 * Parse `Cache-Control` far enough to answer the freshness question in RFC 9842
 * Section 2.2.1: a dictionary must be fresh, or allowed to be served stale, to
 * be considered a match at all.
 */
export function parseCacheControl(fields: readonly HeaderField[]): CacheDirectives {
  const directives = splitDelimited(getAll(fields, 'cache-control').join(','), ',')
    .map((part) => {
      const equals = part.indexOf('=');
      if (equals === -1) {
        return { name: part.trim().toLowerCase(), value: null };
      }
      return {
        name: part.slice(0, equals).trim().toLowerCase(),
        value: unquote(part.slice(equals + 1).trim()),
      };
    })
    .filter(({ name }) => name.length > 0);

  const has = (name: string): boolean => directives.some((directive) => directive.name === name);
  const seconds = (name: string): number | null => {
    const matches = directives.filter((directive) => directive.name === name);
    if (matches.length === 0) return null;
    const values = matches.map(({ value }) =>
      value !== null && /^\d+$/.test(value) ? Number(value) : Number.NaN,
    );
    if (
      values.some((value) => !Number.isSafeInteger(value)) ||
      values.some((value) => value !== values[0])
    ) {
      return null;
    }
    return values[0]!;
  };

  return {
    noStore: has('no-store'),
    noCache: has('no-cache'),
    private: has('private'),
    immutable: has('immutable'),
    maxAge: seconds('max-age'),
    sMaxAge: seconds('s-maxage'),
    staleWhileRevalidate: seconds('stale-while-revalidate'),
    staleIfError: seconds('stale-if-error'),
  };
}

export interface LinkRelation {
  readonly target: string;
  readonly rels: readonly string[];
  readonly parameters: readonly (readonly [string, string])[];
}

/**
 * Parse `Link` (RFC 8288 syntax) so the `compression-dictionary` relation of
 * RFC 9842 Section 3 can be followed.
 */
export function parseLink(fields: readonly HeaderField[]): readonly LinkRelation[] {
  const relations: LinkRelation[] = [];
  for (const rawEntry of splitLinkEntries(getAll(fields, 'link').join(','))) {
    const entry = rawEntry.trim();
    if (!entry.startsWith('<')) continue;
    const targetEnd = entry.indexOf('>');
    if (targetEnd === -1) continue;
    const target = entry.slice(1, targetEnd);
    const suffix = entry.slice(targetEnd + 1);
    if (suffix.trim().length > 0 && !suffix.trimStart().startsWith(';')) continue;
    const rawParameters = splitDelimited(suffix, ';').slice(1);
    const parameters: (readonly [string, string])[] = [];
    const rels: string[] = [];
    const seenParameterNames = new Set<string>();
    let valid = true;

    for (const rawParameter of rawParameters) {
      const part = rawParameter.trim();
      if (part.length === 0) continue;
      const equals = part.indexOf('=');
      const name = (equals === -1 ? part : part.slice(0, equals)).trim().toLowerCase();
      if (!/^[!#$%&'*+\-.^_`|~A-Za-z0-9]+$/.test(name)) {
        valid = false;
        break;
      }
      // RFC 8288 Sections 3.3 and 3.4.1: parameter names do not repeat.
      // Recipients ignore occurrences after the first.
      if (seenParameterNames.has(name)) continue;
      seenParameterNames.add(name);
      const rawValue = equals === -1 ? '' : part.slice(equals + 1).trim();
      const decoded = parseLinkParameterValue(rawValue);
      if (decoded === null) {
        valid = false;
        break;
      }
      parameters.push([name, decoded]);
      if (name === 'rel') {
        rels.push(
          ...decoded
            .split(/\s+/)
            .filter((rel) => rel.length > 0)
            .map((rel) => rel.toLowerCase()),
        );
      }
    }

    if (valid) relations.push({ target, rels, parameters });
  }
  return relations;
}

/**
 * Build the `Accept-Encoding` value for a run, given which dictionary encodings
 * to offer. An empty `encodings` list produces the baseline value used by the
 * negative test in RFC 9842 Section 6.1 — no `dcb`, no `dcz`.
 */
export function buildAcceptEncoding(
  encodings: readonly DictionaryEncoding[],
  options?: { readonly baseline?: readonly string[] },
): string {
  const baseline = options?.baseline ?? ['gzip', 'deflate', 'br', 'zstd'];
  return [...baseline, ...encodings].join(', ');
}

function splitDelimited(value: string, delimiter: ',' | ';'): string[] {
  const parts: string[] = [];
  let start = 0;
  let quoted = false;
  let escaped = false;

  for (let offset = 0; offset < value.length; offset += 1) {
    const character = value[offset]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quoted && character === '\\') {
      escaped = true;
      continue;
    }
    if (character === '"') {
      quoted = !quoted;
      continue;
    }
    if (!quoted && character === delimiter) {
      parts.push(value.slice(start, offset));
      start = offset + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

function splitLinkEntries(value: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  let inTarget = false;

  for (let offset = 0; offset < value.length; offset += 1) {
    const character = value[offset]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quoted && character === '\\') {
      escaped = true;
      continue;
    }
    if (character === '"') {
      quoted = !quoted;
      continue;
    }
    if (!quoted && character === '<') inTarget = true;
    else if (!quoted && character === '>') inTarget = false;
    else if (!quoted && !inTarget && character === ',') {
      parts.push(value.slice(start, offset));
      start = offset + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

function unquote(value: string): string {
  if (!value.startsWith('"') || !value.endsWith('"')) return value;
  return value.slice(1, -1).replace(/\\(.)/g, '$1');
}

function parseLinkParameterValue(value: string): string | null {
  if (!value.startsWith('"')) {
    return /^[!#$%&'*+\-.^_`|~A-Za-z0-9]*$/.test(value) ? value : null;
  }
  if (!value.endsWith('"')) return null;
  let output = '';
  for (let offset = 1; offset < value.length - 1; offset += 1) {
    const character = value[offset]!;
    if (character !== '\\') {
      output += character;
      continue;
    }
    offset += 1;
    if (offset >= value.length - 1) return null;
    output += value[offset]!;
  }
  return output;
}
