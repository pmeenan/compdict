/**
 * Argument parsing and dispatch.
 *
 * FROZEN CONTRACT for `main`'s signature and exit-code behaviour.
 *
 * Uses `node:util`'s `parseArgs`. No argument-parsing dependency: the surface is
 * five commands, and every dependency is a licence surface and a supply-chain
 * surface on a tool whose entire value is being trustworthy.
 */

import { notImplemented } from '@compdict/core';

/**
 * Entry point.
 *
 * Returns the process exit code rather than calling `process.exit`, so the CLI
 * is testable in-process and so buffered stdout is not truncated on exit.
 */
export function main(argv: readonly string[]): Promise<number> {
  return notImplemented('main', argv);
}
