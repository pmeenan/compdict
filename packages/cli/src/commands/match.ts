import {
  cite,
  findCrossOriginEscape,
  isValidMatchPattern,
  matchPatternCoversOnlyDictionaryOrigin,
  parseUseAsDictionary,
  requestMatchesDictionary,
  validateUseAsDictionary,
} from '@compdict/core';
import type {
  CheckId,
  CheckResult,
  ConformanceFinding,
  Finding,
  UseAsDictionary,
} from '@compdict/core';
import type { CommandResult, MatchOptions } from './types.js';
import {
  errorDetail,
  finishCommand,
  fragmentForConformance,
  fragmentForOperational,
  operationalFinding,
  readLines,
} from './helpers.js';
import type { ReportFragment } from './helpers.js';

export async function runMatch(options: MatchOptions): Promise<CommandResult> {
  const target = {
    kind: 'http' as const,
    url: options.dictionaryUrl,
    dictionaryUrl: options.dictionaryUrl,
    protocols: [],
  };

  try {
    const dictionaryUrl = new URL(options.dictionaryUrl).href;
    const fileUrls =
      options.urlsFrom === undefined ? [] : await readLines(options.urlsFrom);
    const urls = [...options.urls, ...fileUrls];
    const parsed = parsePattern(options.pattern, dictionaryUrl);
    const fragments: ReportFragment[] = [];
    if (parsed.findings.length > 0) {
      fragments.push(fragmentFromFindings(parsed.findings));
    }

    const valid =
      parsed.dictionary !== null &&
      isValidMatchPattern(parsed.dictionary.match, dictionaryUrl);
    if (parsed.dictionary !== null) {
      if (valid) {
        fragments.push({
          findings: [],
          checks: [{
            id: 'UAD_MATCH_NO_REGEXP',
            status: 'pass',
            findings: [],
          }],
        });
      } else {
        fragments.push(
          fragmentForConformance(invalidPatternFinding(parsed.dictionary.match)),
        );
      }
    }

    if (valid && parsed.dictionary !== null) {
      const escapes = findCrossOriginEscape({
        match: parsed.dictionary.match,
        dictionaryUrl,
        candidateUrls: urls.map((candidate) => new URL(candidate).href),
      });
      if (
        matchPatternCoversOnlyDictionaryOrigin(
          parsed.dictionary.match,
          dictionaryUrl,
        )
      ) {
        fragments.push({
          findings: [],
          checks: [{
            id: 'UAD_MATCH_SAME_ORIGIN',
            status: 'pass',
            findings: [],
          }],
        });
      } else {
        fragments.push(
          fragmentForConformance(
            crossOriginEscapeFinding(
              escapes,
              parsed.dictionary.match,
              dictionaryUrl,
            ),
          ),
        );
      }
    }

    const candidates = urls.map((candidate) => {
      const url = new URL(candidate).href;
      const sameOrigin = new URL(url).origin === new URL(dictionaryUrl).origin;
      return {
        url,
        sameOrigin,
        matches:
          valid &&
          parsed.dictionary !== null &&
          requestMatchesDictionary({
            dictionary: parsed.dictionary,
            dictionaryUrl,
            requestUrl: url,
            requestDestination: options.dest ?? null,
          }),
      };
    });

    return finishCommand({
      target,
      fragments,
      options,
      command: {
        kind: 'match',
        pattern: parsed.dictionary?.match ?? options.pattern,
        dictionaryUrl,
        destination: options.dest ?? null,
        valid,
        candidates,
      },
    });
  } catch (error) {
    return finishCommand({
      target,
      fragments: [
        fragmentForOperational(
          operationalFinding(
            'MATCH_INPUT_INVALID',
            'input',
            'Could not evaluate the match pattern',
            {
              detail: errorDetail(error),
              remediation:
                'Check the dictionary URL, candidate URLs, and pattern syntax',
              url: options.dictionaryUrl,
            },
          ),
        ),
      ],
      options,
    });
  }
}

function parsePattern(
  value: string,
  dictionaryUrl: string,
): {
  readonly dictionary: UseAsDictionary | null;
  readonly findings: readonly Finding[];
} {
  if (!looksLikeUseAsDictionary(value)) {
    return {
      dictionary: {
        match: value,
        matchDest: [],
        id: '',
        type: 'raw',
        unknownMembers: [],
      },
      findings: [],
    };
  }

  const parsed = parseUseAsDictionary(value);
  const findings = validateUseAsDictionary(parsed, { dictionaryUrl });
  return {
    dictionary: parsed.ok ? parsed.value : null,
    findings,
  };
}

function looksLikeUseAsDictionary(value: string): boolean {
  return /(?:^|,)[\t ]*(?:match|match-dest|id|type)\b/i.test(value);
}

function invalidPatternFinding(pattern: string): ConformanceFinding {
  return {
    kind: 'conformance',
    check: 'UAD_MATCH_NO_REGEXP',
    code: 'UAD_MATCH_NO_REGEXP',
    severity: 'error',
    message: 'The match pattern is not usable',
    detail: `Pattern ${JSON.stringify(pattern)} does not compile or contains regexp groups`,
    remediation:
      'Use a URL Pattern that compiles without custom regexp groups',
    subject: { header: 'use-as-dictionary' },
    rfc: cite('UAD_MATCH'),
  };
}

function crossOriginEscapeFinding(
  escapes: readonly string[],
  pattern: string,
  dictionaryUrl: string,
): ConformanceFinding {
  const witness = escapes[0];
  return {
    kind: 'conformance',
    check: 'UAD_MATCH_SAME_ORIGIN',
    code: 'UAD_MATCH_SAME_ORIGIN',
    severity: 'error',
    message: 'The match pattern reaches outside the dictionary origin',
    detail:
      witness === undefined
        ? `Pattern ${JSON.stringify(pattern)} is not confined to ${new URL(dictionaryUrl).origin}`
        : `Matched ${escapes.join(', ')}`,
    remediation: 'Use a relative pattern confined to the dictionary origin',
    subject: {
      header: 'use-as-dictionary',
      url: witness ?? dictionaryUrl,
    },
    rfc: cite('CROSS_ORIGIN_PROTECTION'),
  };
}

function fragmentFromFindings(findings: readonly Finding[]): ReportFragment {
  const checks = new Map<CheckId, {
    status: CheckResult['status'];
    findings: number[];
  }>();
  findings.forEach((finding, index) => {
    if (finding.kind !== 'conformance') return;
    const existing = checks.get(finding.check);
    const status = finding.severity === 'warning' ? 'warn' : 'fail';
    if (existing === undefined) {
      checks.set(finding.check, { status, findings: [index] });
    } else {
      existing.findings.push(index);
      if (status === 'fail') existing.status = 'fail';
    }
  });
  return {
    findings,
    checks: [...checks].map(([id, result]) => ({
      id,
      status: result.status,
      findings: result.findings,
    })),
  };
}
