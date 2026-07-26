import type { ServeOptions } from './types.js';
import type { ServeOrigins } from './types.js';
import { createTestOrigin } from '../serve/server.js';

/**
 * Run the local RFC 9842 test origin.
 *
 * Resolves after every requested listener is bound. Callers own the returned
 * handle and must close it.
 */
export function runServe(
  options: ServeOptions,
): Promise<{ readonly origins: ServeOrigins; close(): Promise<void> }> {
  return createTestOrigin(options);
}
