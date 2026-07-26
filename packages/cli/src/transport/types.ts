/**
 * The transport interface.
 *
 * FROZEN CONTRACT.
 *
 * compdict does not use `fetch` or `undici`. Both normalise header case and
 * ordering, manage `Accept-Encoding` on the caller's behalf, and transparently
 * decompress the body — which between them destroy every observation this tool
 * exists to make. HTTP/1.1 runs on `node:https`, HTTP/2 on `node:http2`, and the
 * protocol is **pinned** per request rather than negotiated, via `ALPNProtocols`
 * for `https:` and direct client selection for `http:`, so a run
 * labelled `http/1.1` really did happen over HTTP/1.1.
 *
 * HTTP/3 is out of scope for v1 (docs/decisions/0008-http3-out-of-scope.md).
 * The interface is shaped so it can be added without touching a single caller:
 * an h3 transport is another {@link Transport} implementation, and
 * {@link TransportCapabilities} lets callers discover what a given one can do.
 */

import type { HttpProtocol, HttpRequestMessage, HttpResponseMessage } from '@compdict/core';

export interface TransportCapabilities {
  readonly protocol: HttpProtocol;
  /** Whether request header case and order survive to the wire. False for h2/h3. */
  readonly preservesHeaderCase: boolean;
  /** Whether the transport can report TLS details. */
  readonly reportsTls: boolean;
}

export interface RequestOptions {
  /** Milliseconds for the whole exchange. Defaults to 30_000. */
  readonly timeoutMs?: number;
  /**
   * Follow redirects. Defaults to false — a redirect changes the URL that
   * `match` is evaluated against, so following one silently would make the
   * matching checks answer a question nobody asked.
   */
  readonly followRedirects?: boolean;
  /** Cap on response body size. Defaults to 256 MiB. */
  readonly maxBodyBytes?: number;
}

export interface Transport {
  readonly capabilities: TransportCapabilities;
  /**
   * Send one request and return the raw response.
   *
   * Implementations MUST NOT add, reorder or rewrite request headers beyond what
   * the protocol strictly requires, MUST NOT add `Accept-Encoding` of their own,
   * and MUST return the body with content coding intact.
   */
  request(message: HttpRequestMessage, options?: RequestOptions): Promise<HttpResponseMessage>;
  close(): Promise<void>;
}

export interface TransportOptions {
  /** Ignore TLS verification errors. Off by default; a warning is emitted when on. */
  readonly insecure?: boolean;
  /** Connect to this host/port instead of resolving the URL. For PoP targeting. */
  readonly connectTo?: { readonly host: string; readonly port: number };
  readonly timeoutMs?: number;
}

/** Open a transport for a protocol. Throws for `h3` in v1. */
export type TransportFactory = (
  protocol: HttpProtocol,
  origin: string,
  options?: TransportOptions,
) => Promise<Transport>;
