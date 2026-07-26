/**
 * Report aggregation and rendering.
 *
 * Human-readable output and JSON are produced from the same {@link Report}, so
 * they cannot disagree about a verdict.
 */

import { isDeepStrictEqual } from 'node:util';
import {
  CHECK_IDS,
  EXIT_CODES,
  getCheck,
  isConformanceFinding,
} from '@compdict/core';
import type {
  CheckResult,
  CheckStatus,
  ExitCode,
  Finding,
  Report,
  ReportSummary,
  Verdict,
} from '@compdict/core';

export interface RenderOptions {
  readonly color: boolean;
  readonly verbose: boolean;
  readonly quiet: boolean;
  /** Terminal width for wrapping. Defaults to 80 when not a TTY. */
  readonly width?: number;
}

/** The common result shape returned by core validation stages. */
export interface ReportFragment {
  readonly findings: readonly Finding[];
  readonly checks: readonly CheckResult[];
  /** Label for the request matrix that produced this fragment. */
  readonly testCase?: string;
}

export interface AggregateReportOptions {
  /** Check ids supplied through `--skip-check`. */
  readonly skipChecks?: readonly string[] | undefined;
}

/** A report-ready combination of one or more validation stages. */
export interface AggregatedReportResults extends ReportFragment {
  readonly summary: ReportSummary;
  readonly verdict: Verdict;
}

interface MutableMergedCheck {
  readonly id: CheckResult['id'];
  status: CheckStatus;
  reasons: string[];
  findings: number[];
}

const STATUS_PRECEDENCE: Readonly<Record<CheckStatus, number>> = {
  'not-applicable': 0,
  skip: 1,
  pass: 2,
  warn: 3,
  fail: 4,
};

const ANSI = {
  red: '\u001b[31m',
  yellow: '\u001b[33m',
  blue: '\u001b[34m',
  green: '\u001b[32m',
  bold: '\u001b[1m',
  reset: '\u001b[0m',
} as const;

/**
 * Combine validation stages into one report payload.
 *
 * Finding indices in each input fragment are local to that fragment. This
 * function rebases them before merging duplicate check ids. Duplicate checks
 * can occur when the same check runs for more than one protocol. Their most
 * consequential status wins. Exact duplicate findings from labelled test cases
 * are collapsed and annotated with every case in which they occurred.
 */
export function aggregateReportResults(
  fragments: readonly ReportFragment[],
  options: AggregateReportOptions = {},
): AggregatedReportResults {
  const findings: Finding[] = [];
  const findingTestCases: string[][] = [];
  const mergedById = new Map<CheckResult['id'], MutableMergedCheck>();

  for (const fragment of fragments) {
    const localFindingIndices = fragment.findings.map((finding) => {
      if (fragment.testCase !== undefined) {
        const duplicateIndex = findings.findIndex(
          (candidate, index) =>
            findingTestCases[index]!.length > 0 &&
            isDeepStrictEqual(candidate, finding),
        );
        if (duplicateIndex !== -1) {
          const testCases = findingTestCases[duplicateIndex]!;
          if (!testCases.includes(fragment.testCase)) {
            testCases.push(fragment.testCase);
          }
          return duplicateIndex;
        }
      }
      const index = findings.length;
      findings.push(finding);
      findingTestCases.push(
        fragment.testCase === undefined ? [] : [fragment.testCase],
      );
      return index;
    });

    for (const check of fragment.checks) {
      const rebased = check.findings.map((index) => {
        if (!Number.isSafeInteger(index) || index < 0 || index >= fragment.findings.length) {
          throw new RangeError(
            `Check ${check.id} references finding ${String(index)}, ` +
              `but its fragment has ${String(fragment.findings.length)} findings`,
          );
        }
        return localFindingIndices[index]!;
      });
      const existing = mergedById.get(check.id);
      if (existing === undefined) {
        mergedById.set(check.id, {
          id: check.id,
          status: check.status,
          reasons:
            check.skipReason === undefined ? [] : [check.skipReason],
          findings: [...rebased],
        });
        continue;
      }

      if (STATUS_PRECEDENCE[check.status] > STATUS_PRECEDENCE[existing.status]) {
        existing.status = check.status;
      }
      if (
        check.skipReason !== undefined &&
        !existing.reasons.includes(check.skipReason)
      ) {
        existing.reasons.push(check.skipReason);
      }
      for (const findingIndex of rebased) {
        if (!existing.findings.includes(findingIndex)) {
          existing.findings.push(findingIndex);
        }
      }
    }
  }

  const annotatedFindings = findings.map((finding, index) => {
    const testCases = findingTestCases[index]!;
    if (testCases.length === 0) return finding;
    return {
      ...finding,
      data: {
        ...finding.data,
        testCases,
      },
    };
  });
  const skippedIds = new Set(options.skipChecks ?? []);
  const keepFinding = annotatedFindings.map(
    (finding) => !(isConformanceFinding(finding) && skippedIds.has(finding.check)),
  );
  const newFindingIndex = new Map<number, number>();
  const filteredFindings: Finding[] = [];
  for (const [index, finding] of annotatedFindings.entries()) {
    if (keepFinding[index] === true) {
      newFindingIndex.set(index, filteredFindings.length);
      filteredFindings.push(finding);
    }
  }

  const checks: CheckResult[] = [];
  for (const check of mergedById.values()) {
    if (skippedIds.has(check.id)) {
      checks.push({
        id: check.id,
        status: 'skip',
        skipReason: 'Skipped by --skip-check',
        findings: [],
      });
      continue;
    }

    const rebasedFindings = check.findings.flatMap((oldIndex) => {
      const newIndex = newFindingIndex.get(oldIndex);
      return newIndex === undefined ? [] : [newIndex];
    });
    if (check.status === 'skip') {
      checks.push({
        id: check.id,
        status: 'skip',
        skipReason:
          check.reasons.length === 0
            ? 'No reason was supplied'
            : check.reasons.join('; '),
        findings: rebasedFindings,
      });
    } else if (
      check.status === 'not-applicable' &&
      check.reasons.length > 0
    ) {
      checks.push({
        id: check.id,
        status: 'not-applicable',
        skipReason: check.reasons.join('; '),
        findings: rebasedFindings,
      });
    } else {
      checks.push({
        id: check.id,
        status: check.status,
        findings: rebasedFindings,
      });
    }
  }
  for (const id of skippedIds) {
    if (!CHECK_IDS.some((checkId) => checkId === id)) {
      throw new RangeError(`Unknown check id ${JSON.stringify(id)}`);
    }
    if (!mergedById.has(id as CheckResult['id'])) {
      checks.push({
        id: id as CheckResult['id'],
        status: 'skip',
        skipReason: 'Skipped by --skip-check',
        findings: [],
      });
    }
  }

  const summary = deriveSummary(filteredFindings, checks);
  return {
    findings: filteredFindings,
    checks,
    summary,
    verdict: deriveVerdict({ findings: filteredFindings }),
  };
}

/**
 * Render a report for a terminal.
 *
 * Every conformance error and warning carries its RFC section, the observation,
 * and a remediation. Operational failures are labelled by category instead
 * because they make no claim about the RFC.
 */
export function renderHuman(report: Report, options: RenderOptions): string {
  const width = normaliseWidth(options.width);
  const renderedFindings = report.findings
    .filter((finding) => !options.quiet || finding.severity === 'error')
    .map((finding) => renderFinding(finding, width, options.color));

  if (options.quiet) {
    return renderedFindings.length === 0 ? '' : `${renderedFindings.join('\n\n')}\n`;
  }

  const command = renderCommand(report);
  const sections: string[] =
    command === ''
      ? [
          `${style(`compdict ${report.implementations.compdict}`, 'bold', options.color)}   RFC 9842 conformance`,
          renderTarget(report),
        ]
      : [command];
  if (renderedFindings.length > 0) {
    sections.push(renderedFindings.join('\n\n'));
  }
  if (options.verbose) {
    sections.push(renderChecks(report.checks));
    if (report.exchanges !== undefined) {
      sections.push(`exchanges\n${indent(renderCanonicalJson(report.exchanges).trimEnd(), 2)}`);
    }
  }
  if (report.savings !== undefined) {
    sections.push(renderSavings(report.savings));
  }
  sections.push(renderVerdict(report, options.color));
  sections.push(renderVersions(report));

  return `${sections.join('\n\n')}\n`;
}

/** Serialise the report as the versioned JSON schema with canonical key order. */
export function renderJson(report: Report): string {
  return `${renderCanonicalJson(report)}\n`;
}

/**
 * Map a verdict to an exit code.
 *
 * `allowWarnings` folds `WARNINGS` into `CONFORMANT`; it never affects any other
 * verdict.
 */
export function exitCodeFor(verdict: Verdict, allowWarnings: boolean): ExitCode {
  switch (verdict) {
    case 'conformant':
      return EXIT_CODES.CONFORMANT;
    case 'conformant-with-warnings':
      return allowWarnings ? EXIT_CODES.CONFORMANT : EXIT_CODES.WARNINGS;
    case 'non-conformant':
      return EXIT_CODES.NON_CONFORMANT;
    case 'inconclusive':
      return EXIT_CODES.INCONCLUSIVE;
  }
}

/**
 * Derive the overall verdict from findings.
 *
 * An operational error wins over a conformance error because the run did not
 * complete. Warnings include both conformance and operational warnings.
 */
export function deriveVerdict(report: Pick<Report, 'findings'>): Verdict {
  if (
    report.findings.some(
      (finding) => finding.kind === 'operational' && finding.severity === 'error',
    )
  ) {
    return 'inconclusive';
  }
  if (
    report.findings.some(
      (finding) => finding.kind === 'conformance' && finding.severity === 'error',
    )
  ) {
    return 'non-conformant';
  }
  if (report.findings.some((finding) => finding.severity === 'warning')) {
    return 'conformant-with-warnings';
  }
  return 'conformant';
}

function deriveSummary(
  findings: readonly Finding[],
  checks: readonly CheckResult[],
): ReportSummary {
  return {
    errors: findings.filter((finding) => finding.severity === 'error').length,
    warnings: findings.filter((finding) => finding.severity === 'warning').length,
    infos: findings.filter((finding) => finding.severity === 'info').length,
    checksRun: checks.filter(
      (check) =>
        check.status === 'pass' || check.status === 'fail' || check.status === 'warn',
    ).length,
    checksPassed: checks.filter((check) => check.status === 'pass').length,
    checksFailed: checks.filter((check) => check.status === 'fail').length,
    checksSkipped: checks.filter((check) => check.status === 'skip').length,
  };
}

function renderTarget(report: Report): string {
  if (report.target.kind === 'http') {
    return [
      `  target      ${report.target.url}`,
      `  dictionary  ${report.target.dictionaryUrl ?? '(none)'}`,
      `  protocols   ${report.target.protocols.join(', ') || '(none)'}`,
    ].join('\n');
  }
  return [
    `  target      ${report.target.path}`,
    `  dictionary  ${report.target.dictionaryPath ?? '(none)'}`,
    `  encoding    ${report.target.encoding ?? '(unknown)'}`,
  ].join('\n');
}

function renderCommand(report: Report): string {
  const command = report.command;
  if (command === undefined) {
    return '';
  }
  switch (command.kind) {
    case 'encode':
      return [
        `encoded  ${command.outputPath}`,
        '',
        `  input       ${command.inputPath}  ${formatBytes(command.inputByteLength)}`,
        `  dictionary  ${command.dictionaryPath}  ` +
          `${formatBytes(command.dictionaryByteLength)}  ` +
          `sha256 ${abbreviateDigest(command.dictionaryHashBase64)}`,
        `  output      ${command.encoding} (quality ${String(command.quality)}, ` +
          `${command.encoding === 'dcb' ? 'lgwin' : 'window log'} ` +
          `${String(command.windowInfo.windowLog)})  ` +
          `${formatBytes(command.outputByteLength)}  encoded in ${formatDuration(command.encodeMs)}`,
        `  round-trip  ${renderVerification(command.verified)}`,
      ].join('\n');
    case 'inspect':
      return [
        `inspected  ${command.streamPath}`,
        '',
        `  output      ${command.outputPath ?? '(not written)'}`,
        `  expected    ${command.expectPath ?? '(not supplied)'}`,
        `  digest      ${command.embeddedDictionaryHashBase64 ?? '(unavailable)'}`,
        `  window      ${
          command.windowInfo === null ? '(unavailable)' : formatBytes(command.windowInfo.windowBytes)
        }`,
        `  decoded     ${
          command.decodedByteLength === null
            ? '(unavailable)'
            : formatBytes(command.decodedByteLength)
        }`,
      ].join('\n');
    case 'match':
      return [
        `match  ${command.pattern}`,
        '',
        `  dictionary  ${command.dictionaryUrl}`,
        `  destination ${command.destination ?? '(any)'}`,
        `  pattern     ${command.valid ? 'valid' : 'invalid'}`,
        ...command.candidates.map(
          (candidate) =>
            `  ${candidate.matches ? 'MATCH' : 'NO MATCH'}    ${candidate.url}` +
            `${candidate.sameOrigin ? '' : ' (cross-origin)'}`,
        ),
      ].join('\n');
  }
}

function renderFinding(finding: Finding, width: number, color: boolean): string {
  const severity = finding.severity === 'warning' ? 'WARN' : finding.severity.toUpperCase();
  const colouredSeverity =
    finding.severity === 'error'
      ? style(severity, 'red', color)
      : finding.severity === 'warning'
        ? style(severity, 'yellow', color)
        : style(severity, 'blue', color);
  const provenance = isConformanceFinding(finding)
    ? `${finding.rfc.rfc} §${finding.rfc.section}`
    : `operational/${finding.category}`;
  const headingGap = Math.max(2, 54 - severity.length - finding.code.length);
  const lines = [
    `${colouredSeverity}  ${finding.code}${' '.repeat(headingGap)}${provenance}`,
    ...wrapLine(finding.message, width, 2),
  ];

  if (finding.severity === 'error' || finding.severity === 'warning') {
    const testCases = findingTestCasesFromData(finding);
    if (testCases.length > 0) {
      lines.push(...wrapLabelled('tests', testCases.join(', '), width));
    }
    if (finding.detail !== undefined) {
      lines.push(...wrapLabelled('observed', finding.detail, width));
    }
    lines.push(
      ...wrapLabelled(
        'fix',
        finding.remediation ?? 'No remediation was supplied for this finding',
        width,
      ),
    );
  } else if (finding.detail !== undefined) {
    lines.push(...wrapLine(finding.detail, width, 4));
  }
  return lines.join('\n');
}

function findingTestCasesFromData(finding: Finding): readonly string[] {
  const testCases = finding.data?.testCases;
  return Array.isArray(testCases) &&
      testCases.every((testCase): testCase is string => typeof testCase === 'string')
    ? testCases
    : [];
}

function renderChecks(checks: readonly CheckResult[]): string {
  const lines = ['checks'];
  for (const check of checks) {
    const definition = getCheck(check.id);
    const reason =
      check.skipReason !== undefined
        ? `: ${check.skipReason}`
        : check.status === 'skip'
          ? ': No reason was supplied'
          : '';
    lines.push(`  ${check.status.padEnd(14)} ${check.id}  ${definition.title}${reason}`);
  }
  return lines.join('\n');
}

function renderSavings(savings: NonNullable<Report['savings']>): string {
  const uncompressed =
    savings.identityByteLength === null
      ? 'uncompressed unknown'
      : `uncompressed ${formatBytes(savings.identityByteLength)}`;
  const plainCompression = savings.measurements.find(
    ({ encoding }) =>
      encoding !== 'identity' &&
      !encoding.split(',').some(
        (coding) => coding.trim() === 'dcb' || coding.trim() === 'dcz',
      ),
  );
  const measurementLines =
    savings.measurements.length === 0
      ? ['         (no measurements)']
      : savings.measurements.map((measurement) => {
          const ratio =
            measurement.ratio === null
              ? ''
              : `, ${(100 * (1 - measurement.ratio)).toFixed(1)}% smaller`;
          const plainRatio =
            (measurement.encoding === 'dcb' ||
              measurement.encoding === 'dcz') &&
            plainCompression !== undefined &&
            plainCompression.byteLength > 0
              ? `, ${(100 * (1 -
                  measurement.byteLength / plainCompression.byteLength)).toFixed(1)}% smaller than ${plainCompression.encoding}`
              : '';
          return `         ${measurement.encoding} ${formatBytes(measurement.byteLength)}${ratio}${plainRatio}`;
        });
  return [
    `savings  ${uncompressed}`,
    ...measurementLines,
    ...(savings.suspectedDictionaryIgnored
      ? ['         warning: the response may have ignored the dictionary']
      : []),
  ].join('\n');
}

function renderVerdict(report: Report, color: boolean): string {
  const label = report.verdict.toUpperCase();
  const coloured =
    report.verdict === 'conformant'
      ? style(label, 'green', color)
      : report.verdict === 'conformant-with-warnings'
        ? style(label, 'yellow', color)
        : style(label, 'red', color);
  return (
    `${coloured}: ${formatCount(report.summary.checksPassed, 'check')} passed, ` +
    `${formatCount(report.summary.errors, 'error')}, ` +
    `${formatCount(report.summary.warnings, 'warning')}, ` +
    `${formatCount(report.summary.checksSkipped, 'check')} skipped`
  );
}

function renderVersions(report: Report): string {
  const { implementations } = report;
  return (
    `  brotli ${implementations.brotli.version} ` +
    `(${implementations.brotli.commit.slice(0, 8)})   ` +
    `zstd ${implementations.zstd.version} (${implementations.zstd.commit.slice(0, 8)})   ` +
    `${implementations.urlpattern.package} ${implementations.urlpattern.version}`
  );
}

function renderVerification(verified: boolean | null): string {
  if (verified === null) {
    return 'not requested';
  }
  return verified ? 'verified: decoded output matches the input' : 'failed';
}

function abbreviateDigest(digest: string): string {
  return digest.length <= 20 ? digest : `${digest.slice(0, 8)}…${digest.slice(-8)}`;
}

function formatDuration(milliseconds: number): string {
  return milliseconds < 1000
    ? `${milliseconds.toFixed(1)} ms`
    : `${(milliseconds / 1000).toFixed(1)} s`;
}

function normaliseWidth(width: number | undefined): number {
  if (width === undefined || !Number.isFinite(width)) {
    return 80;
  }
  return Math.max(40, Math.floor(width));
}

function formatBytes(bytes: number): string {
  if (bytes < 1000) {
    return `${String(bytes)} B`;
  }
  if (bytes < 1_000_000) {
    return `${(bytes / 1000).toFixed(1)} kB`;
  }
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function formatCount(value: number, noun: string): string {
  return `${String(value)} ${noun}${value === 1 ? '' : 's'}`;
}

function wrapLabelled(label: string, value: string, width: number): string[] {
  const prefix = `    ${label}  `;
  const wrapped = wrapText(value, Math.max(1, width - prefix.length));
  return wrapped.map((line, index) => `${index === 0 ? prefix : ' '.repeat(prefix.length)}${line}`);
}

function wrapLine(value: string, width: number, indentation: number): string[] {
  const prefix = ' '.repeat(indentation);
  return wrapText(value, Math.max(1, width - indentation)).map((line) => `${prefix}${line}`);
}

function wrapText(value: string, width: number): string[] {
  const output: string[] = [];
  for (const sourceLine of value.split('\n')) {
    const words = sourceLine.trim().split(/\s+/u).filter((word) => word.length > 0);
    if (words.length === 0) {
      output.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      if (line.length === 0) {
        line = word;
      } else if (line.length + 1 + word.length <= width) {
        line += ` ${word}`;
      } else {
        output.push(line);
        line = word;
      }
    }
    output.push(line);
  }
  return output;
}

function indent(value: string, spaces: number): string {
  const prefix = ' '.repeat(spaces);
  return value
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n');
}

function style(
  value: string,
  colour: keyof typeof ANSI,
  enabled: boolean,
): string {
  return enabled ? `${ANSI[colour]}${value}${ANSI.reset}` : value;
}

function renderCanonicalJson(value: unknown): string {
  return JSON.stringify(sortJson(value), null, 2);
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortJson(item));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, sortJson(item)]),
    );
  }
  return value;
}
