/**
 * Transport construction.
 *
 * FROZEN CONTRACT.
 */

import { notImplemented } from '@compdict/core';
import type { HttpProtocol } from '@compdict/core';
import type { Transport, TransportOptions } from './types.js';

/**
 * Open a transport for `origin` over `protocol`.
 *
 * The protocol is forced through `ALPNProtocols`: `['http/1.1']` or `['h2']`,
 * never both. A server that will not negotiate the requested protocol produces a
 * connection error, which is the honest outcome — silently falling back would
 * mean reporting HTTP/2 results from an HTTP/1.1 connection.
 *
 * Throws for `h3`, which is out of scope for v1. `compdict` may shell out to a
 * curl with h3 support as a documented best-effort path; that lives in
 * `transport/h3-curl.ts` and is never the default.
 */
export function openTransport(
  protocol: HttpProtocol,
  origin: string,
  options?: TransportOptions,
): Promise<Transport> {
  return notImplemented('openTransport', protocol, origin, options);
}

export type { Transport, TransportCapabilities, TransportFactory, TransportOptions, RequestOptions } from './types.js';
