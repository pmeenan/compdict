import * as http2 from 'node:http2';
import { connect as connectTcp } from 'node:net';
import { performance } from 'node:perf_hooks';
import { connect as connectTls, TLSSocket } from 'node:tls';
import type {
  HeaderField,
  HttpRequestMessage,
  HttpResponseMessage,
  TlsInfo,
} from '@compdict/core';
import type { RequestOptions, Transport, TransportOptions } from './types.js';

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BODY_BYTES = 256 * 1024 * 1024;
const MAX_REDIRECTS = 10;
const CONNECTION_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
]);

export async function openHttp2Transport(
  origin: string,
  options: TransportOptions = {},
): Promise<Transport> {
  const configuredOrigin = parseOrigin(origin);
  const defaultTimeoutMs = validateNonNegativeInteger(
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    'timeoutMs',
  );
  const connectTo = validateConnectTo(options.connectTo);
  const sessions = new Map<string, http2.ClientHttp2Session>();
  let closed = false;

  await sessionFor(
    configuredOrigin,
    performance.now() + defaultTimeoutMs,
    defaultTimeoutMs,
  );

  return {
    capabilities: {
      protocol: 'h2',
      preservesHeaderCase: false,
      reportsTls: configuredOrigin.protocol === 'https:',
    },

    async request(
      message: HttpRequestMessage,
      requestOptions: RequestOptions = {},
    ): Promise<HttpResponseMessage> {
      if (closed) throw new Error('HTTP/2 transport is closed');
      const requestUrl = parseRequestUrl(message.url);
      if (requestUrl.origin !== configuredOrigin.origin) {
        throw new Error(
          `Request URL origin ${requestUrl.origin} does not match transport origin ${configuredOrigin.origin}`,
        );
      }

      const timeoutMs = validateNonNegativeInteger(
        requestOptions.timeoutMs ?? defaultTimeoutMs,
        'timeoutMs',
      );
      const maxBodyBytes = validateNonNegativeInteger(
        requestOptions.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
        'maxBodyBytes',
      );
      const followRedirects = requestOptions.followRedirects === true;
      const deadline = performance.now() + timeoutMs;

      let currentMessage = message;
      for (let redirectCount = 0; ; redirectCount += 1) {
        const response = await sendRequest(
          currentMessage,
          deadline,
          timeoutMs,
          maxBodyBytes,
        );
        const location = redirectLocation(response);
        if (!followRedirects || location === null) return response;
        if (redirectCount >= MAX_REDIRECTS) {
          throw new Error(`Redirect limit of ${MAX_REDIRECTS} exceeded`);
        }
        const nextUrl = parseRequestUrl(
          new URL(location, currentMessage.url).href,
        );
        if (nextUrl.origin !== configuredOrigin.origin) {
          throw new Error(
            `Refusing cross-origin redirect from ${configuredOrigin.origin} to ${nextUrl.origin}`,
          );
        }
        currentMessage = redirectMessage(currentMessage, response.status, nextUrl.href);
      }
    },

    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      for (const session of sessions.values()) session.destroy();
      sessions.clear();
    },
  };

  async function sessionFor(
    url: URL,
    deadline: number,
    timeoutMs: number,
  ): Promise<http2.ClientHttp2Session> {
    const existing = sessions.get(url.origin);
    if (existing !== undefined && !existing.closed && !existing.destroyed) return existing;
    if (closed) throw new Error('HTTP/2 transport is closed');

    const session = createSession(url);
    sessions.set(url.origin, session);
    session.on('error', () => {
      // Stream requests receive their own error. This listener prevents an idle
      // session failure from becoming an uncaught process error.
    });
    session.once('close', () => {
      if (sessions.get(url.origin) === session) sessions.delete(url.origin);
    });

    try {
      await waitForConnection(session, url, deadline, timeoutMs);
      return session;
    } catch (error) {
      session.destroy();
      if (sessions.get(url.origin) === session) sessions.delete(url.origin);
      throw error;
    }
  }

  function createSession(url: URL): http2.ClientHttp2Session {
    const secure = url.protocol === 'https:';
    return http2.connect(url.origin, {
      ...(secure
        ? {
            rejectUnauthorized: options.insecure !== true,
            ALPNProtocols: ['h2'],
          }
        : {}),
      ...(connectTo === undefined
        ? {}
        : {
            createConnection: () =>
              secure
                ? connectTls({
                    host: socketHost(connectTo.host),
                    port: connectTo.port,
                    servername: socketHost(url.hostname),
                    rejectUnauthorized: options.insecure !== true,
                    ALPNProtocols: ['h2'],
                  })
                : connectTcp({
                    host: socketHost(connectTo.host),
                    port: connectTo.port,
                  }),
          }),
    });
  }

  async function sendRequest(
    message: HttpRequestMessage,
    deadline: number,
    timeoutMs: number,
    maxBodyBytes: number,
  ): Promise<HttpResponseMessage> {
    const url = parseRequestUrl(message.url);
    const startedAt = performance.now();
    const session = await sessionFor(url, deadline, timeoutMs);
    const requestHeaders = wireHeaders(message, url);

    return await new Promise<HttpResponseMessage>((resolve, reject) => {
      let settled = false;
      const timeoutState: { timer?: NodeJS.Timeout } = {};
      let status = 0;
      let responseHeaders: readonly HeaderField[] = [];
      let firstByteAt = 0;
      let responseTls: TlsInfo | null = null;
      const chunks: Buffer[] = [];
      let bodyBytes = 0;

      const finishReject = (error: Error): void => {
        if (settled) return;
        settled = true;
        if (timeoutState.timer !== undefined) clearTimeout(timeoutState.timer);
        reject(error);
      };
      const finishResolve = (): void => {
        if (settled) return;
        settled = true;
        if (timeoutState.timer !== undefined) clearTimeout(timeoutState.timer);
        resolve({
          status,
          statusText: '',
          headers: responseHeaders,
          body: Uint8Array.from(Buffer.concat(chunks, bodyBytes)),
          protocol: 'h2',
          timings: {
            timeToFirstByte: firstByteAt - startedAt,
            total: performance.now() - startedAt,
          },
          tls: responseTls,
        });
      };

      const stream = session.request(requestHeaders, {
        endStream: message.body === undefined,
      });
      timeoutState.timer = setTimeout(() => {
        const error = new Error(`HTTP/2 request timed out after ${timeoutMs} ms`);
        finishReject(error);
        stream.destroy(error);
      }, remainingTime(deadline));

      stream.once('response', (headers, _flags, rawHeaders) => {
        firstByteAt = performance.now();
        status = Number(headers[':status'] ?? 0);
        responseHeaders = rawHeaderFields(rawHeaders);
        responseTls = tlsInfo(session.socket);
      });
      stream.on('data', (chunk: Buffer | string) => {
        if (settled) return;
        const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        bodyBytes += bytes.byteLength;
        if (bodyBytes > maxBodyBytes) {
          const error = new Error(
            `HTTP/2 response body exceeded the ${maxBodyBytes}-byte limit`,
          );
          finishReject(error);
          stream.destroy(error);
          return;
        }
        chunks.push(bytes);
      });
      stream.once('error', (error) => {
        finishReject(asError(error));
      });
      stream.once('aborted', () => {
        finishReject(new Error('HTTP/2 response was aborted'));
      });
      stream.once('end', () => {
        if (firstByteAt === 0) {
          finishReject(new Error('HTTP/2 stream ended before response headers'));
          return;
        }
        finishResolve();
      });

      if (message.body !== undefined) stream.end(message.body);
    });
  }
}

function waitForConnection(
  session: http2.ClientHttp2Session,
  url: URL,
  deadline: number,
  timeoutMs: number,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      finish(new Error(`HTTP/2 connection timed out after ${timeoutMs} ms`));
    }, remainingTime(deadline));
    const finish = (error?: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      session.off('connect', connected);
      session.off('error', failed);
      session.off('close', closed);
      if (error === undefined) resolve();
      else reject(error);
    };
    const connected = (): void => {
      if (
        url.protocol === 'https:' &&
        (!(session.socket instanceof TLSSocket) || session.socket.alpnProtocol !== 'h2')
      ) {
        finish(new Error('Server did not negotiate the required h2 protocol'));
        return;
      }
      finish();
    };
    const failed = (error: Error): void => {
      finish(error);
    };
    const closed = (): void => {
      finish(new Error('HTTP/2 session closed before connecting'));
    };
    session.once('connect', connected);
    session.once('error', failed);
    session.once('close', closed);
  });
}

function parseOrigin(origin: string): URL {
  const parsed = parseRequestUrl(origin);
  if (
    parsed.pathname !== '/' ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0 ||
    parsed.username.length > 0 ||
    parsed.password.length > 0
  ) {
    throw new TypeError(`Transport origin must be an origin, got ${origin}`);
  }
  return parsed;
}

function parseRequestUrl(value: string): URL {
  const parsed = new URL(value);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new TypeError(`Unsupported URL scheme ${parsed.protocol}`);
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new TypeError('Request URLs must not contain credentials');
  }
  return parsed;
}

function validateConnectTo(
  connectTo: TransportOptions['connectTo'],
): { readonly host: string; readonly port: number } | undefined {
  if (connectTo === undefined) return undefined;
  if (connectTo.host.length === 0) throw new TypeError('connectTo.host must not be empty');
  if (!Number.isInteger(connectTo.port) || connectTo.port < 1 || connectTo.port > 65_535) {
    throw new RangeError('connectTo.port must be an integer from 1 to 65535');
  }
  return connectTo;
}

function socketHost(host: string): string {
  return host.startsWith('[') && host.endsWith(']')
    ? host.slice(1, -1)
    : host;
}

function remainingTime(deadline: number): number {
  return Math.max(0, deadline - performance.now());
}

function validateNonNegativeInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
  return value;
}

function wireHeaders(
  message: HttpRequestMessage,
  url: URL,
): http2.OutgoingHttpHeaders {
  const result: http2.OutgoingHttpHeaders = {
    ':method': message.method,
    ':scheme': url.protocol.slice(0, -1),
    ':authority': authority(message.headers, url),
    ':path': `${url.pathname}${url.search}`,
  };

  for (const field of message.headers) {
    const name = field.name.toLowerCase();
    if (name.startsWith(':')) {
      throw new TypeError(`HTTP/2 request header must not be a pseudo-header: ${field.name}`);
    }
    if (name === 'host' || CONNECTION_HEADERS.has(name)) continue;
    if (name === 'te' && field.value.toLowerCase() !== 'trailers') continue;
    const existing = result[name];
    if (existing === undefined) {
      result[name] = field.value;
    } else if (Array.isArray(existing)) {
      existing.push(field.value);
    } else {
      result[name] = [String(existing), field.value];
    }
  }
  return result;
}

function authority(fields: readonly HeaderField[], url: URL): string {
  const host = fields.find(({ name }) => name.toLowerCase() === 'host');
  return host?.value ?? url.host;
}

function rawHeaderFields(rawHeaders: readonly string[]): readonly HeaderField[] {
  const fields: HeaderField[] = [];
  for (let offset = 0; offset < rawHeaders.length; offset += 2) {
    const name = rawHeaders[offset]!;
    if (name.startsWith(':')) continue;
    fields.push({
      name,
      value: stripOws(rawHeaders[offset + 1] ?? ''),
    });
  }
  return fields;
}

function stripOws(value: string): string {
  return value.replace(/^[\t ]+|[\t ]+$/g, '');
}

function tlsInfo(socket: unknown): TlsInfo | null {
  if (!(socket instanceof TLSSocket)) return null;
  return {
    protocol: socket.getProtocol(),
    cipher: socket.getCipher()?.name ?? null,
    alpnProtocol:
      typeof socket.alpnProtocol === 'string' && socket.alpnProtocol.length > 0
        ? socket.alpnProtocol
        : null,
    servername: typeof socket.servername === 'string' ? socket.servername : null,
  };
}

function redirectLocation(response: HttpResponseMessage): string | null {
  if (![301, 302, 303, 307, 308].includes(response.status)) return null;
  const locations = response.headers.filter(
    ({ name }) => name.toLowerCase() === 'location',
  );
  return locations.length === 1 ? locations[0]!.value : null;
}

function redirectMessage(
  message: HttpRequestMessage,
  status: number,
  url: string,
): HttpRequestMessage {
  const method = message.method.toUpperCase();
  const becomesGet =
    (status === 303 && method !== 'HEAD') ||
    ((status === 301 || status === 302) && method === 'POST');
  if (!becomesGet) {
    return { ...message, url };
  }
  return {
    method: 'GET',
    url,
    headers: message.headers.filter(
      ({ name }) => !REDIRECT_BODY_HEADERS.has(name.toLowerCase()),
    ),
  };
}

const REDIRECT_BODY_HEADERS = new Set([
  'content-encoding',
  'content-language',
  'content-length',
  'content-location',
  'content-type',
  'trailer',
  'transfer-encoding',
]);

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
