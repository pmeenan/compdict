/**
 * Command implementations.
 *
 * FROZEN CONTRACT for the signatures; bodies are owned by Phase 2 tasks.
 */

import { notImplemented } from '@compdict/core';
import type {
  CommandResult,
  EncodeOptions,
  InspectOptions,
  MatchOptions,
  ServeOptions,
  ValidateOptions,
} from './types.js';

/**
 * Validate a live origin.
 *
 * Discovers or loads the dictionary, then runs the request matrix: the positive
 * request, the negative `Accept-Encoding` request, the forged-hash request, the
 * destination probes, and the repetitions — over each requested protocol
 * independently.
 */
export function runValidate(options: ValidateOptions): Promise<CommandResult> {
  return notImplemented('runValidate', options);
}

/** Encode an asset against a dictionary and write a dcb or dcz artifact. */
export function runEncode(options: EncodeOptions): Promise<CommandResult> {
  return notImplemented('runEncode', options);
}

/** Decode and explain a local dcb or dcz stream. */
export function runInspect(options: InspectOptions): Promise<CommandResult> {
  return notImplemented('runInspect', options);
}

/** Evaluate a `match` pattern against candidate URLs. */
export function runMatch(options: MatchOptions): Promise<CommandResult> {
  return notImplemented('runMatch', options);
}

/**
 * Run the local test origin.
 *
 * Does not return until the server is stopped, so it has no `CommandResult`.
 * Resolves with the listening port, which matters because tests bind port 0.
 */
export function runServe(options: ServeOptions): Promise<{ readonly port: number; close(): Promise<void> }> {
  return notImplemented('runServe', options);
}

export type * from './types.js';
