#!/usr/bin/env node
/**
 * Generate docs/conformance-matrix.md from the check registry.
 *
 *   npm run gen:conformance-matrix
 *
 * The matrix is generated, never hand-edited. It is simultaneously the
 * implementation checklist, the test plan, and the answer to "which RFC section
 * does this check come from": three things that drift apart the moment they are
 * maintained separately. `packages/core/src/spec/checks.ts` is the source of
 * truth; CI regenerates and fails if the committed file differs.
 *
 * Reads the compiled dist/, so `npm run build` must have run first.
 */

import { writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'docs/conformance-matrix.md');

const { CHECKS } = await import(
  new URL('../packages/core/dist/spec/checks.js', import.meta.url).href
);
const { RFC_SECTIONS, RFC_SECTION_TITLES, RFC_URL } = await import(
  new URL('../packages/core/dist/spec/rfc.js', import.meta.url).href
);

const SCOPE_TITLES = {
  self: "compdict's own client behaviour",
  stream: 'Stream and file level',
  'dictionary-response': 'The dictionary response',
  'compressed-response': 'The dictionary-compressed response',
  'cross-request': 'Across several requests',
  pipeline: 'Build pipeline',
};

const SCOPE_INTROS = {
  self:
    'Obligations RFC 9842 places on the **client**, which compdict must satisfy because it is the client. They cover both the requests it sends and the dictionary it selects. A failure here is a bug in compdict, reported as an operational finding and yielding `inconclusive`. **These never contribute to a non-conformant verdict about the server.**',
  stream:
    'Byte-level structure of a `dcb` or `dcz` stream. These run against a local file or a response body and need no network.',
  'dictionary-response':
    'The response that advertises itself with `Use-As-Dictionary`. A fault here means no dictionary is ever stored, so nothing downstream can work.',
  'compressed-response':
    'A single dictionary-compressed response. `Vary` faults in this group are cache-poisoning bugs and are invisible to a single-request test that only looks at the body.',
  'cross-request':
    'Properties that only become observable across several requests. These are the checks that a hand-rolled `curl` test cannot make.',
  pipeline:
    'Concerns for teams delta-compressing artifacts in a build. Mostly about the gap between what the build produced and what the origin actually serves.',
};

const SCOPE_ORDER = [
  'self',
  'stream',
  'dictionary-response',
  'compressed-response',
  'cross-request',
  'pipeline',
];

const severityLabel = { error: 'Error', warning: 'Warning', info: 'Info' };

function sectionLink(sectionKey) {
  const number = RFC_SECTIONS[sectionKey];
  const title = RFC_SECTION_TITLES[sectionKey];
  return `[§${number}](${RFC_URL}#section-${number} "${title}")`;
}

const entries = Object.entries(CHECKS);
const counts = {
  total: entries.length,
  error: entries.filter(([, c]) => c.defaultSeverity === 'error').length,
  warning: entries.filter(([, c]) => c.defaultSeverity === 'warning').length,
  info: entries.filter(([, c]) => c.defaultSeverity === 'info').length,
  derived: entries.filter(([, c]) => c.requirement === 'derived').length,
};

let out = `<!--
  GENERATED FILE. DO NOT EDIT.

  Source: packages/core/src/spec/checks.ts
  Regenerate: npm run gen:conformance-matrix

  CI regenerates this file and fails if the result differs from what is
  committed. Edit the registry, not this document.
-->

# Conformance matrix

Every check compdict can run, mapped to the section of [RFC 9842](${RFC_URL}) it
comes from. This is the implementation checklist and the test plan as well as
reference documentation: a check listed here with no test behind it is a visible
gap, which is the point.

**${counts.total} checks**: ${counts.error} error, ${counts.warning} warning, ${counts.info} info.

## How to read this

**Requirement**:

- \`MUST\` / \`SHOULD\`: a literal normative keyword in the cited section **that
  binds a server**, with one exception: checks in the *compdict's own client
  behaviour* group carry **client** keywords, because those are obligations
  compdict itself must satisfy. Elsewhere, a client keyword is not a server
  conformance requirement and is not labelled as one.
- \`definitional\`: the RFC defines the format or syntax this way without using a
  keyword. Deviating means the artifact is not what the RFC defines, and
  implementations reject it.
- \`derived\`: follows from the RFC, or from an observed failure mode, but is not
  stated in it.

A \`derived\` or \`definitional\` check carries \`error\` severity only where the
thing checked makes dictionary compression demonstrably not work. The tool does
not invent MUSTs.

**Severity** is the default. Some checks are downgraded in context. The
dictionary-specific \`Vary\` checks apply when an opaque intermediary can reuse
the encoded response. They do not apply to responses carrying bare
\`no-store\`, \`no-cache\` or \`private\` directives. A decoding client stores
the decoded response, which has no dependency on the dictionary.

**Audience**: \`server\` matters to someone implementing or configuring an origin
or CDN; \`application\` matters to someone producing artifacts in a build pipeline.

Findings carry the check id verbatim in \`--json\` output. Ids are stable; renaming
one is a breaking change to the report schema.

`;

for (const scope of SCOPE_ORDER) {
  const inScope = entries.filter(([, c]) => c.scope === scope);
  if (inScope.length === 0) continue;

  out += `## ${SCOPE_TITLES[scope]}\n\n${SCOPE_INTROS[scope]}\n\n`;
  out += '| Check | RFC | Requirement | Severity | Audience | What passing means |\n';
  out += '| --- | --- | --- | --- | --- | --- |\n';

  for (const [id, check] of inScope) {
    const cells = [
      `\`${id}\``,
      sectionLink(check.section),
      check.requirement === 'derived' || check.requirement === 'definitional'
        ? `_${check.requirement}_`
        : `**${check.requirement}**`,
      severityLabel[check.defaultSeverity],
      check.audience.join(', '),
      check.summary.replace(/\|/g, '\\|'),
    ];
    out += `| ${cells.join(' | ')} |\n`;
  }
  out += '\n';
}

out += `## Coverage by RFC section

Sections of RFC 9842 that carry at least one check.

| Section | Title | Checks |
| --- | --- | --- |
`;

const bySection = new Map();
for (const [id, check] of entries) {
  const list = bySection.get(check.section) ?? [];
  list.push(id);
  bySection.set(check.section, list);
}
const ordered = [...bySection].sort((a, b) =>
  RFC_SECTIONS[a[0]].localeCompare(RFC_SECTIONS[b[0]], undefined, { numeric: true }),
);
for (const [sectionKey, ids] of ordered) {
  out += `| ${sectionLink(sectionKey)} | ${RFC_SECTION_TITLES[sectionKey]} | ${ids.length} |\n`;
}

out += `
## Deliberately not checked

Sections of RFC 9842 that compdict does not test, and why.

| Section | Why not |
| --- | --- |
| ${sectionLink('DICTIONARY_FRESHNESS')} (partly) | Whether a dictionary is *actually* fresh at the moment a future request is made depends on the client's cache state and elapsed time. compdict checks that the response is cacheable and warns on a max-age too short to be useful, which is the part that is observable from outside. |
| ${sectionLink('DICTIONARY_URL_MATCHING')} | Dictionary matching is a **client-side** algorithm, run before the request is made. Once a client has sent \`Available-Dictionary\`, a server is under no obligation to repeat it, so probing a server with a \`Sec-Fetch-Dest\` outside \`match-dest\` and expecting a refusal would fail a conformant server. compdict evaluates this algorithm locally instead, via \`compdict match\` and the pattern corpus. |
| ${sectionLink('MULTIPLE_MATCHING_DICTIONARIES')} (partly) | The "most recently fetched" tie-break is a property of client cache state, not of the server. compdict evaluates it over a candidate set the caller supplies rather than over anything it can observe on the wire. |
| ${sectionLink('PRIVACY')} | Dictionary partitioning and clearing alongside cookies is a client obligation. There is nothing a server-side or artifact-side tool can observe about it. |
| ${sectionLink('SECURITY_READING_CONTENT')} | The compression side-channel concerns are advice to implementers about what to compress, not a testable property of a response. |
`;

await writeFile(OUT, out, 'utf8');
console.log(`wrote ${OUT} (${counts.total} checks)`);
