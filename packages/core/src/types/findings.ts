/**
 * Findings and verdicts.
 *
 * FROZEN CONTRACT. This is the vocabulary every part of compdict speaks, and
 * the JSON report schema is derived from it.
 *
 * The central design rule: **a conformance finding cannot exist without an RFC
 * citation.** That is enforced here in the type system rather than by review,
 * because "every failure message cites the relevant RFC section" is the property
 * that makes this tool arguable-with. Findings that are genuinely not about the
 * RFC — a DNS failure, a timeout — are a structurally different thing and are
 * modelled as {@link OperationalFinding}.
 */

import type { RfcCitation } from '../spec/rfc.js';
import type { JsonObject } from './json.js';
import type { CheckId } from '../spec/checks.js';

/**
 * Severity of a single finding.
 *
 * - `error`   — a violation of a MUST/MUST NOT, or a failure that makes the
 *               feature not work. Drives a `non-conformant` verdict.
 * - `warning` — a violation of a SHOULD, or a configuration that works today but
 *               is a latent bug (a too-short dictionary max-age, a missing
 *               `dictionary-id` in `Vary`). Drives `conformant-with-warnings`.
 * - `info`    — an observation with no conformance weight: measured savings,
 *               encode time, the negotiated protocol.
 */
export type Severity = 'error' | 'warning' | 'info';

/**
 * The overall verdict for a run.
 *
 * `inconclusive` is deliberately distinct from `non-conformant`: "your server is
 * wrong" and "I could not reach your server" are different claims and must not
 * be conflated in CI.
 */
export type Verdict =
  | 'conformant'
  | 'conformant-with-warnings'
  | 'non-conformant'
  | 'inconclusive';

/**
 * Process exit codes. Stable across versions — CI configurations depend on them.
 *
 * `WARNINGS` is a distinct non-zero code so that a pipeline can choose to fail
 * on warnings or not; `compdict --allow-warnings` maps it to `CONFORMANT`.
 */
export const EXIT_CODES = {
  CONFORMANT: 0,
  WARNINGS: 1,
  NON_CONFORMANT: 2,
  INCONCLUSIVE: 3,
  USAGE: 64,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];

/**
 * What a finding is about. Optional, but strongly preferred: a finding a reader
 * cannot locate is a finding they cannot act on.
 */
export interface FindingSubject {
  /** Absolute URL of the resource the finding concerns. */
  readonly url?: string;
  /** Filesystem path, for encode/inspect runs. */
  readonly path?: string;
  /** HTTP field name, lowercase, when the finding is about a header. */
  readonly header?: string;
  /** Byte offset into a stream or file, when the finding is about framing. */
  readonly byteOffset?: number;
  /** Which HTTP version the observation came from, when it is protocol-specific. */
  readonly protocol?: HttpProtocol;
}

/** HTTP versions compdict can exercise. `h3` is declared but not implemented in v1. */
export type HttpProtocol = 'http/1.1' | 'h2' | 'h3';

interface FindingBase {
  /** Stable machine-readable identifier, e.g. `VARY_AVAILABLE_DICTIONARY`. */
  readonly code: string;
  readonly severity: Severity;
  /** One line, no trailing period, written for a server engineer. */
  readonly message: string;
  /** Optional longer explanation: observed vs expected, decoded bytes, etc. */
  readonly detail?: string;
  /** What to actually change. Required for `error` and `warning` in practice. */
  readonly remediation?: string;
  readonly subject?: FindingSubject;
  /** Structured payload for machine consumers. Must be JSON-serialisable. */
  readonly data?: JsonObject;
}

/**
 * A finding that asserts something about conformance to RFC 9842. Carries a
 * mandatory citation and the id of the check that produced it.
 */
export interface ConformanceFinding extends FindingBase {
  readonly kind: 'conformance';
  readonly check: CheckId;
  readonly rfc: RfcCitation;
}

/**
 * A finding about the test run itself rather than about the subject's
 * conformance: connection refused, TLS failure, a dictionary that could not be
 * fetched, an unsupported option. Never contributes to `non-conformant`; an
 * `error`-severity operational finding yields `inconclusive`.
 */
export interface OperationalFinding extends FindingBase {
  readonly kind: 'operational';
  /** Coarse bucket for grouping in output, e.g. `network`, `tls`, `input`. */
  readonly category: 'network' | 'tls' | 'input' | 'codec' | 'internal';
}

export type Finding = ConformanceFinding | OperationalFinding;

export function isConformanceFinding(f: Finding): f is ConformanceFinding {
  return f.kind === 'conformance';
}

/** Outcome of a single check from the registry in `spec/checks.ts`. */
export type CheckStatus = 'pass' | 'fail' | 'warn' | 'skip' | 'not-applicable';

export interface CheckResult {
  readonly id: CheckId;
  readonly status: CheckStatus;
  /**
   * Why a check was skipped, or why it was not applicable.
   * Required when `status` is `skip`.
   */
  readonly skipReason?: string;
  /** Indices into {@link import('./report.js').Report.findings}. */
  readonly findings: readonly number[];
}
