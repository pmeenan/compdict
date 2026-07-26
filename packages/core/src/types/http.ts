/**
 * HTTP message shapes.
 *
 * FROZEN CONTRACT.
 *
 * Headers are an **ordered list of name/value pairs with case preserved**, not a
 * map. compdict exists partly to catch servers that mis-handle field casing,
 * duplicate `Available-Dictionary`, or emit a `Vary` split across several lines;
 * a `Record<string, string>` destroys exactly the evidence needed to see those.
 * Convenience lookups live in `headers/field-list.ts`.
 */

import type { HttpProtocol } from './findings.js';

export type { HttpProtocol };

export interface HeaderField {
  /** Field name exactly as sent or received, casing preserved. */
  readonly name: string;
  /** Field value with leading and trailing OWS stripped, otherwise verbatim. */
  readonly value: string;
}

export interface HttpRequestMessage {
  readonly method: string;
  /** Absolute URL. */
  readonly url: string;
  /**
   * Headers in the exact order they will be written. For HTTP/2 the transport
   * is responsible for lowercasing at the wire boundary, but the recorded
   * request keeps what the caller asked for so reports can show it.
   */
  readonly headers: readonly HeaderField[];
  readonly body?: Uint8Array;
}

export interface TlsInfo {
  readonly protocol: string | null;
  readonly cipher: string | null;
  readonly alpnProtocol: string | null;
  readonly servername: string | null;
}

export interface ResponseTimings {
  /** Milliseconds from request start to first response byte. */
  readonly timeToFirstByte: number;
  /** Milliseconds from request start to last response byte. */
  readonly total: number;
}

export interface HttpResponseMessage {
  readonly status: number;
  readonly statusText: string;
  readonly headers: readonly HeaderField[];
  /**
   * The response body exactly as received on the wire, with transfer coding
   * removed but **content coding intact**. Never auto-decompressed: the encoded
   * bytes are the subject under test.
   */
  readonly body: Uint8Array;
  readonly protocol: HttpProtocol;
  readonly timings: ResponseTimings;
  readonly tls: TlsInfo | null;
}

/** A request and its response, as captured. The unit of validation. */
export interface HttpExchange {
  readonly request: HttpRequestMessage;
  readonly response: HttpResponseMessage;
  /** Any redirects followed, oldest first. */
  readonly redirects?: readonly HttpExchange[];
}
