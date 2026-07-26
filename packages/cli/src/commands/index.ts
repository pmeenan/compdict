/**
 * Command implementations.
 *
 * FROZEN CONTRACT for the signatures; bodies are owned by Phase 2 tasks.
 */

import { runValidate } from './validate.js';
import { runEncode } from './encode.js';
import { runInspect } from './inspect.js';
import { runMatch } from './match.js';
import { runServe } from './serve.js';

/**
 * Validate a live origin.
 *
 * Discovers or loads the dictionary, then runs the request matrix: the positive
 * request, the negative `Accept-Encoding` request, the forged-hash request, the
 * the self-dictionary request where applicable, and the repetitions. It does
 * this over each requested protocol independently.
 */
export { runValidate };

/** Encode an asset against a dictionary and write a dcb or dcz artifact. */
export { runEncode };

/** Decode and explain a local dcb or dcz stream. */
export { runInspect };

/** Evaluate a `match` pattern against candidate URLs. */
export { runMatch };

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
export { runServe };

export type * from './types.js';
