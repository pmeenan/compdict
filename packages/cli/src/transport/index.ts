/**
 * Transport construction.
 *
 * FROZEN CONTRACT.
 */

import type { HttpProtocol } from '@compdict/core';
import { openHttp1Transport } from './http1.js';
import { openHttp2Transport } from './http2.js';
import { openHttp3Transport } from './h3-curl.js';
import type { Transport, TransportOptions } from './types.js';

/**
 * Open a transport for `origin` over `protocol`.
 *
 * How the protocol is forced depends on the scheme, because **ALPN is a TLS
 * negotiation and does not exist in cleartext**:
 *
 *  - `https:` — `ALPNProtocols` is set to `['http/1.1']` or `['h2']`, never both.
 *    A server that will not negotiate the requested protocol produces a
 *    connection error, which is the honest outcome. Silently falling back would
 *    mean reporting HTTP/2 results from an HTTP/1.1 connection.
 *  - `http:` — the protocol is chosen directly. `http/1.1` uses `node:http`, and
 *    `h2` uses `node:http2` with **prior knowledge**, which is what makes the
 *    cleartext test origin usable. There is no upgrade dance and no fallback.
 *
 * This is why `compdict serve` listens on two cleartext ports.
 *
 * Throws for `h3`, which is out of scope for v1. `compdict` may shell out to a
 * curl with h3 support as a documented best-effort path; that lives in
 * `transport/h3-curl.ts` and is never the default.
 */
export async function openTransport(
  protocol: HttpProtocol,
  origin: string,
  options?: TransportOptions,
): Promise<Transport> {
  switch (protocol) {
    case 'http/1.1':
      return openHttp1Transport(origin, options);
    case 'h2':
      return await openHttp2Transport(origin, options);
    case 'h3':
      return await openHttp3Transport(origin, options);
  }
}

export type { Transport, TransportCapabilities, TransportFactory, TransportOptions, RequestOptions } from './types.js';
