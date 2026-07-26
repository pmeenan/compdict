import type { Transport, TransportOptions } from './types.js';

/**
 * HTTP/3 is deliberately unavailable in v1.
 *
 * See ADR 0008 before adding a curl-backed implementation. It must remain an
 * explicit best-effort path and cannot become the default transport.
 */
export function openHttp3Transport(
  _origin: string,
  _options: TransportOptions = {},
): Promise<Transport> {
  return Promise.reject(
    new Error(
      'HTTP/3 is out of scope for v1; see docs/decisions/0008-http3-out-of-scope.md',
    ),
  );
}
