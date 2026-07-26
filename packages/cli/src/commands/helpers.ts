import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import {
  REPORT_SCHEMA_VERSION,
  bytesToBase64,
  codecVersions,
  sha256,
  urlPatternImplementationVersion,
} from '@compdict/core';
import type {
  CheckId,
  CheckResult,
  ConformanceFinding,
  Finding,
  ImplementationVersions,
  JsonObject,
  OperationalFinding,
  Report,
  ReportCommand,
  ReportTarget,
  SavingsReport,
} from '@compdict/core';
import {
  aggregateReportResults,
  exitCodeFor,
} from '../report/render.js';
import type { ReportFragment } from '../report/render.js';
import type { CommandResult, GlobalOptions } from './types.js';

const packageJson = createRequire(import.meta.url)('../../package.json') as {
  readonly version: string;
};

export async function readBytes(path: string): Promise<Uint8Array> {
  return new Uint8Array(await readFile(path));
}

export async function writeBytes(path: string, bytes: Uint8Array): Promise<void> {
  const temporaryPath = join(
    dirname(path),
    `.${basename(path)}.compdict-${process.pid}-${randomUUID()}.tmp`,
  );
  try {
    await writeFile(temporaryPath, bytes, { flag: 'wx' });
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

export async function readLines(path: string): Promise<readonly string[]> {
  return (await readFile(path, 'utf8'))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function implementationVersions(): ImplementationVersions {
  const versions = codecVersions();
  const brotli = versions.find(({ name }) => name === 'brotli');
  const zstd = versions.find(({ name }) => name === 'zstd');
  if (brotli === undefined || zstd === undefined) {
    throw new Error('Bundled codec version metadata is incomplete');
  }
  return {
    compdict: packageJson.version,
    brotli: { commit: brotli.commit, version: brotli.version },
    zstd: { commit: zstd.commit, version: zstd.version },
    urlpattern: {
      package: 'urlpattern-polyfill',
      version: urlPatternImplementationVersion(),
    },
    runtime: process.version,
  };
}

export function finishCommand(input: {
  readonly target: ReportTarget;
  readonly fragments: readonly ReportFragment[];
  readonly options: GlobalOptions & { readonly skipChecks?: readonly string[] };
  readonly command?: ReportCommand;
  readonly savings?: SavingsReport;
  readonly exchanges?: readonly JsonObject[];
}): CommandResult {
  const aggregated = aggregateReportResults(input.fragments, {
    skipChecks: input.options.skipChecks,
  });
  const report: Report = {
    schemaVersion: REPORT_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    implementations: implementationVersions(),
    target: input.target,
    verdict: aggregated.verdict,
    summary: aggregated.summary,
    findings: aggregated.findings,
    checks: aggregated.checks,
    ...(input.command === undefined ? {} : { command: input.command }),
    ...(input.savings === undefined ? {} : { savings: input.savings }),
    ...(input.exchanges === undefined ? {} : { exchanges: input.exchanges }),
  };
  return {
    report,
    exitCode: exitCodeFor(report.verdict, input.options.allowWarnings),
  };
}

export function operationalFinding(
  code: string,
  category: OperationalFinding['category'],
  message: string,
  options: {
    readonly severity?: OperationalFinding['severity'];
    readonly detail?: string;
    readonly remediation?: string;
    readonly url?: string;
    readonly path?: string;
  } = {},
): OperationalFinding {
  return {
    kind: 'operational',
    code,
    category,
    severity: options.severity ?? 'error',
    message,
    ...(options.detail === undefined ? {} : { detail: options.detail }),
    ...(options.remediation === undefined
      ? {}
      : { remediation: options.remediation }),
    ...(options.url === undefined && options.path === undefined
      ? {}
      : {
          subject: {
            ...(options.url === undefined ? {} : { url: options.url }),
            ...(options.path === undefined ? {} : { path: options.path }),
          },
        }),
  };
}

export function fragmentForOperational(finding: OperationalFinding): ReportFragment {
  return { findings: [finding], checks: [] };
}

export function fragmentForConformance(
  finding: ConformanceFinding,
): ReportFragment {
  return {
    findings: [finding],
    checks: [{
      id: finding.check,
      status: finding.severity === 'warning' ? 'warn' : 'fail',
      findings: [0],
    }],
  };
}

export function checkFragment(
  id: CheckId,
  status: CheckResult['status'],
  skipReason?: string,
): ReportFragment {
  return {
    findings: [],
    checks: [{
      id,
      status,
      findings: [],
      ...(skipReason === undefined ? {} : { skipReason }),
    }],
  };
}

export function localDictionaryMetadata(bytes: Uint8Array, path: string) {
  const hash = sha256(bytes);
  return {
    source: { kind: 'file' as const, path },
    hash,
    hashBase64: bytesToBase64(hash),
    byteLength: bytes.byteLength,
    removedContentEncoding: null,
    useAsDictionary: null,
    url: null,
  };
}

export function exchangeJson(exchange: {
  readonly request: {
    readonly method: string;
    readonly url: string;
    readonly headers: readonly { readonly name: string; readonly value: string }[];
    readonly body?: Uint8Array;
  };
  readonly response: {
    readonly status: number;
    readonly statusText: string;
    readonly headers: readonly { readonly name: string; readonly value: string }[];
    readonly body: Uint8Array;
    readonly protocol: string;
    readonly timings: { readonly timeToFirstByte: number; readonly total: number };
  };
}): JsonObject {
  return {
    request: {
      method: exchange.request.method,
      url: exchange.request.url,
      headers: exchange.request.headers.map(({ name, value }) => ({ name, value })),
      bodyBase64:
        exchange.request.body === undefined
          ? null
          : bytesToBase64(exchange.request.body),
    },
    response: {
      status: exchange.response.status,
      statusText: exchange.response.statusText,
      headers: exchange.response.headers.map(({ name, value }) => ({ name, value })),
      bodyBase64: bytesToBase64(exchange.response.body),
      protocol: exchange.response.protocol,
      timings: {
        timeToFirstByte: exchange.response.timings.timeToFirstByte,
        total: exchange.response.timings.total,
      },
    },
  };
}

export function normaliseCheckId(value: string): CheckId | null {
  return /^[A-Z][A-Z0-9_]*$/.test(value) ? value as CheckId : null;
}

export function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type { Finding, ReportFragment };
