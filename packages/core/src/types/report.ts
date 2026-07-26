/**
 * The report envelope — the `--json` output contract.
 *
 * FROZEN CONTRACT, and versioned from day one. `schemaVersion` is a literal
 * type so that changing it is a compile error everywhere the report is
 * constructed, not a silent drift.
 *
 * Compatibility rules for `schemaVersion` (semver over the *schema*, not the
 * tool):
 *  - patch: documentation-only changes,
 *  - minor: new optional fields, new finding codes, new check ids,
 *  - major: any removal, rename, or type change of an existing field.
 *
 * Consumers must ignore unknown fields and must not assume `findings` ordering
 * beyond "errors are not guaranteed first".
 *
 * The machine-readable JSON Schema lives at `schema/report-1.1.0.json` and is
 * kept in sync by a test, not by hand.
 */

import type { CheckResult, Finding, Verdict } from './findings.js';
import type { DictionaryEncoding } from '../spec/constants.js';
import type { StreamWindowInfo } from './dictionary.js';
import type { HttpProtocol } from './http.js';
import type { JsonObject } from './json.js';

export const REPORT_SCHEMA_VERSION = '1.1.0';
export type ReportSchemaVersion = typeof REPORT_SCHEMA_VERSION;

/**
 * Identification of every implementation whose behaviour could change a
 * verdict. Printed in every report, human-readable or JSON.
 *
 * This is not decoration. A conformance verdict that cannot be attributed to
 * specific codec builds is not reproducible, and "works on my compdict" is
 * exactly the argument the tool exists to end.
 */
export interface ImplementationVersions {
  /** compdict's own version. */
  readonly compdict: string;
  /** Upstream google/brotli commit the bundled wasm was built from. */
  readonly brotli: { readonly commit: string; readonly version: string };
  /** Upstream facebook/zstd commit the bundled wasm was built from. */
  readonly zstd: { readonly commit: string; readonly version: string };
  /** Exact pinned `urlpattern-polyfill` version. Never the native URLPattern. */
  readonly urlpattern: { readonly package: 'urlpattern-polyfill'; readonly version: string };
  /** Host runtime, for the record. Must not affect the verdict. */
  readonly runtime: string;
}

/** What was tested. Discriminated so consumers can branch without guessing. */
export type ReportTarget =
  | {
      readonly kind: 'http';
      /** The resource under test. */
      readonly url: string;
      /** The dictionary used, when one was involved. */
      readonly dictionaryUrl: string | null;
      readonly protocols: readonly HttpProtocol[];
    }
  | {
      readonly kind: 'file';
      readonly path: string;
      readonly dictionaryPath: string | null;
      readonly encoding: DictionaryEncoding | null;
    };

export interface ReportSummary {
  readonly errors: number;
  readonly warnings: number;
  readonly infos: number;
  readonly checksRun: number;
  readonly checksPassed: number;
  readonly checksFailed: number;
  readonly checksSkipped: number;
}

/** One size/time measurement, for the savings comparison. */
export interface EncodingMeasurement {
  /** `dcb`, `dcz`, `br`, `zstd`, `gzip`, or `identity`. */
  readonly encoding: string;
  readonly byteLength: number;
  /** Ratio against the identity size, 0..1. Lower is better. */
  readonly ratio: number | null;
  /** Wall-clock encode time in milliseconds, when compdict did the encoding. */
  readonly encodeMs: number | null;
  /** Where the number came from: measured locally or observed from the origin. */
  readonly origin: 'local' | 'observed';
}

export interface SavingsReport {
  readonly identityByteLength: number | null;
  readonly measurements: readonly EncodingMeasurement[];
  /**
   * Set when the dictionary-compressed size is close enough to plain
   * compression that the dictionary was probably ignored.
   */
  readonly suspectedDictionaryIgnored: boolean;
}

/** Command-specific data needed to render an encode run without hidden state. */
export interface EncodeCommandReport {
  readonly kind: 'encode';
  readonly inputPath: string;
  readonly dictionaryPath: string;
  readonly outputPath: string;
  readonly encoding: DictionaryEncoding;
  readonly inputByteLength: number;
  readonly dictionaryByteLength: number;
  readonly dictionaryHashBase64: string;
  readonly outputByteLength: number;
  readonly encodeMs: number;
  /** Effective codec quality after applying the default. */
  readonly quality: number;
  readonly windowInfo: StreamWindowInfo;
  /** Null when round-trip verification was disabled. */
  readonly verified: boolean | null;
}

/** Command-specific data needed to render an inspect run. */
export interface InspectCommandReport {
  readonly kind: 'inspect';
  readonly streamPath: string;
  readonly outputPath: string | null;
  readonly expectPath: string | null;
  readonly embeddedDictionaryHashBase64: string | null;
  readonly windowInfo: StreamWindowInfo | null;
  readonly decodedByteLength: number | null;
}

/** The result of testing one candidate URL in a `match` run. */
export interface MatchCandidateReport {
  readonly url: string;
  readonly matches: boolean;
  readonly sameOrigin: boolean;
}

/** Command-specific data needed to render a match run. */
export interface MatchCommandReport {
  readonly kind: 'match';
  /** Effective `match` pattern, whether supplied bare or parsed from a field. */
  readonly pattern: string;
  readonly dictionaryUrl: string;
  readonly destination: string | null;
  readonly valid: boolean;
  readonly candidates: readonly MatchCandidateReport[];
}

/**
 * Details that do not fit the generic HTTP/file target.
 *
 * Optional so a 1.0 report remains structurally meaningful to 1.1 consumers.
 * `validate` needs no branch because its complete subject is the HTTP target.
 */
export type ReportCommand =
  | EncodeCommandReport
  | InspectCommandReport
  | MatchCommandReport;

/**
 * The top-level report. One run produces exactly one of these.
 */
export interface Report {
  readonly schemaVersion: ReportSchemaVersion;
  /** RFC 3339 timestamp. */
  readonly generatedAt: string;
  readonly implementations: ImplementationVersions;
  readonly target: ReportTarget;
  readonly verdict: Verdict;
  readonly summary: ReportSummary;
  /** All findings, in the order they were produced. */
  readonly findings: readonly Finding[];
  /** One entry per check that was considered, including skipped ones. */
  readonly checks: readonly CheckResult[];
  /** Present for commands whose rendering needs data beyond the generic target. */
  readonly command?: ReportCommand;
  readonly savings?: SavingsReport;
  /** The exchanges compdict performed, when `--verbose` is set. */
  readonly exchanges?: readonly JsonObject[];
}
