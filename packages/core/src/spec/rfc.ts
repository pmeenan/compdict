/**
 * The RFC 9842 section registry.
 *
 * FROZEN CONTRACT. Every conformance finding compdict emits carries a citation
 * drawn from this table — that requirement is what makes the tool
 * self-documenting, and it is enforced by the type system: a
 * {@link import('../types/findings.js').ConformanceFinding} cannot be
 * constructed without one.
 *
 * Section titles are copied verbatim from the RFC's table of contents so that
 * generated documentation and terminal output agree with the document a reader
 * has open next to them.
 */

export const RFC_NUMBER = 9842;
export const RFC_TITLE = 'Compression Dictionary Transport';
export const RFC_URL = 'https://www.rfc-editor.org/rfc/rfc9842.html';

/**
 * Section identifiers. Keys are stable machine names; values are the section
 * number as printed in the RFC.
 */
export const RFC_SECTIONS = {
  INTRODUCTION: '1',
  DICTIONARY_NEGOTIATION: '2',
  USE_AS_DICTIONARY: '2.1',
  UAD_MATCH: '2.1.1',
  UAD_MATCH_DEST: '2.1.2',
  UAD_ID: '2.1.3',
  UAD_TYPE: '2.1.4',
  AVAILABLE_DICTIONARY: '2.2',
  DICTIONARY_FRESHNESS: '2.2.1',
  DICTIONARY_URL_MATCHING: '2.2.2',
  MULTIPLE_MATCHING_DICTIONARIES: '2.2.3',
  DICTIONARY_ID: '2.3',
  LINK_RELATION: '3',
  DCB: '4',
  DCZ: '5',
  NEGOTIATING_CONTENT_ENCODING: '6',
  ACCEPT_ENCODING: '6.1',
  CONTENT_ENCODING: '6.2',
  COMPATIBILITY: '8',
  SECURITY: '9',
  SECURITY_CHANGING_CONTENT: '9.1',
  SECURITY_READING_CONTENT: '9.2',
  SECURITY_MITIGATIONS: '9.3',
  CROSS_ORIGIN_PROTECTION: '9.3.1',
  RESPONSE_READABILITY: '9.3.2',
  SERVER_RESPONSIBILITY: '9.3.3',
  PRIVACY: '10',
} as const;

export type RfcSectionKey = keyof typeof RFC_SECTIONS;

/** Human-readable titles, verbatim from the RFC table of contents. */
export const RFC_SECTION_TITLES: Record<RfcSectionKey, string> = {
  INTRODUCTION: 'Introduction',
  DICTIONARY_NEGOTIATION: 'Dictionary Negotiation',
  USE_AS_DICTIONARY: 'Use-As-Dictionary',
  UAD_MATCH: '"match"',
  UAD_MATCH_DEST: '"match-dest"',
  UAD_ID: '"id"',
  UAD_TYPE: '"type"',
  AVAILABLE_DICTIONARY: 'Available-Dictionary',
  DICTIONARY_FRESHNESS: 'Dictionary Freshness Requirement',
  DICTIONARY_URL_MATCHING: 'Dictionary URL Matching',
  MULTIPLE_MATCHING_DICTIONARIES: 'Multiple Matching Dictionaries',
  DICTIONARY_ID: 'Dictionary-ID',
  LINK_RELATION: 'The "compression-dictionary" Link Relation Type',
  DCB: 'Dictionary-Compressed Brotli',
  DCZ: 'Dictionary-Compressed Zstandard',
  NEGOTIATING_CONTENT_ENCODING: 'Negotiating the Content Encoding',
  ACCEPT_ENCODING: 'Accept-Encoding',
  CONTENT_ENCODING: 'Content-Encoding',
  COMPATIBILITY: 'Compatibility Considerations',
  SECURITY: 'Security Considerations',
  SECURITY_CHANGING_CONTENT: 'Changing Content',
  SECURITY_READING_CONTENT: 'Reading Content',
  SECURITY_MITIGATIONS: 'Security Mitigations',
  CROSS_ORIGIN_PROTECTION: 'Cross-Origin Protection',
  RESPONSE_READABILITY: 'Response Readability',
  SERVER_RESPONSIBILITY: 'Server Responsibility',
  PRIVACY: 'Privacy Considerations',
};

/** A resolved citation, as carried on every conformance finding. */
export interface RfcCitation {
  /** Always `RFC 9842` for this tool; spelled out so JSON output is unambiguous. */
  readonly rfc: `RFC ${typeof RFC_NUMBER}`;
  /** Section number as printed, e.g. `2.1.1`. */
  readonly section: string;
  /** Section title, verbatim from the RFC. */
  readonly title: string;
  /** Deep link to the section. */
  readonly url: string;
}

/**
 * Resolve a section key to a citation. This is the only supported way to build
 * an {@link RfcCitation}; hand-written citation objects drift.
 */
export function cite(key: RfcSectionKey): RfcCitation {
  const section = RFC_SECTIONS[key];
  return {
    rfc: `RFC ${RFC_NUMBER}`,
    section,
    title: RFC_SECTION_TITLES[key],
    url: `${RFC_URL}#section-${section}`,
  };
}
