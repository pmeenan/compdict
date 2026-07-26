/**
 * Command implementations.
 *
 * FROZEN CONTRACT for the signatures; bodies are owned by Phase 2 tasks.
 */

import { notImplemented } from '@compdict/core';
import type {
  CommandResult,
  ServeOrigins,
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
 * the self-dictionary request where applicable, and the repetitions — over each requested protocol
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
 * Resolves **once every listener is bound**, with the origins to talk to and a
 * `close()`. It does not wait for the server to stop: callers need the origins
 * in order to send anything, and tests bind port 0 and cannot know the port
 * until then.
 *
 * There is no `CommandResult` because serving is not a conformance run.
 */
export function runServe(
  options: ServeOptions,
): Promise<{ readonly origins: ServeOrigins; close(): Promise<void> }> {
  return notImplemented('runServe', options);
}

export type * from './types.js';
