/**
 * Report rendering.
 *
 * FROZEN CONTRACT.
 *
 * Human-readable output is the default; `--json` emits the versioned schema
 * verbatim. Both are produced from the same {@link Report}, so the two can never
 * disagree about a verdict.
 */

import { notImplemented } from '@compdict/core';
import type { ExitCode, Report, Verdict } from '@compdict/core';

export interface RenderOptions {
  readonly color: boolean;
  readonly verbose: boolean;
  readonly quiet: boolean;
  /** Terminal width for wrapping. Defaults to 80 when not a TTY. */
  readonly width?: number;
}

/**
 * Render a report for a terminal.
 *
 * Every error and warning line carries its RFC section, the observed value, and
 * a remediation. That is the whole reason the citation is mandatory on the
 * finding type: the output has to be arguable-with by someone who has the RFC
 * open, without them having to trust the tool.
 */
export function renderHuman(report: Report, options: RenderOptions): string {
  return notImplemented('renderHuman', report, options);
}

/** Serialise the report as the versioned JSON schema. Stable key ordering. */
export function renderJson(report: Report): string {
  return notImplemented('renderJson', report);
}

/**
 * Map a verdict to an exit code.
 *
 * `allowWarnings` folds `WARNINGS` into `CONFORMANT`; it never affects any other
 * verdict. `inconclusive` is deliberately distinct from `non-conformant` —
 * "could not test" and "failed" must not be the same signal in CI.
 */
export function exitCodeFor(verdict: Verdict, allowWarnings: boolean): ExitCode {
  return notImplemented('exitCodeFor', verdict, allowWarnings);
}

/**
 * Derive the overall verdict from findings.
 *
 * Any operational error yields `inconclusive`; otherwise any conformance error
 * yields `non-conformant`; otherwise any warning yields
 * `conformant-with-warnings`; otherwise `conformant`.
 *
 * `inconclusive` wins over `non-conformant` on purpose: if part of the run could
 * not be completed, the tool does not know that the subject is non-conformant,
 * and claiming otherwise is how a conformance checker loses its credibility.
 */
export function deriveVerdict(report: Pick<Report, 'findings'>): Verdict {
  return notImplemented('deriveVerdict', report);
}
