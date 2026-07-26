import * as http from 'node:http';
import * as https from 'node:https';
import { performance } from 'node:perf_hooks';
import { TLSSocket } from 'node:tls';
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

export function openHttp1Transport(
  origin: string,
  options: TransportOptions = {},
): Transport {
  const configuredOrigin = parseOrigin(origin);
  const defaultTimeoutMs = validateNonNegativeInteger(
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    'timeoutMs',
  );
  const connectTo = validateConnectTo(options.connectTo);
  const httpAgent = new http.Agent({ keepAlive: true });
  const httpsAgent = new https.Agent({
    keepAlive: true,
    rejectUnauthorized: options.insecure !== true,
    ALPNProtocols: ['http/1.1'],
  });
  let closed = false;

  return {
    capabilities: {
      protocol: 'http/1.1',
      preservesHeaderCase: true,
      reportsTls: configuredOrigin.protocol === 'https:',
    },

    async request(
      message: HttpRequestMessage,
      requestOptions: RequestOptions = {},
    ): Promise<HttpResponseMessage> {
      if (closed) throw new Error('HTTP/1.1 transport is closed');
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
      httpAgent.destroy();
      httpsAgent.destroy();
    },
  };

  function sendRequest(
    message: HttpRequestMessage,
    deadline: number,
    timeoutMs: number,
    maxBodyBytes: number,
  ): Promise<HttpResponseMessage> {
    const url = parseRequestUrl(message.url);
    const secure = url.protocol === 'https:';
    const targetHost = socketHost(connectTo?.host ?? url.hostname);
    const targetPort = connectTo?.port ?? explicitPort(url);
    const headers = wireHeaders(message.headers, url, message.body);
    const startedAt = performance.now();

    return new Promise<HttpResponseMessage>((resolve, reject) => {
      let settled = false;
      const timeoutState: { timer?: NodeJS.Timeout } = {};
      const finishReject = (error: Error): void => {
        if (settled) return;
        settled = true;
        if (timeoutState.timer !== undefined) clearTimeout(timeoutState.timer);
        reject(error);
      };
      const finishResolve = (response: HttpResponseMessage): void => {
        if (settled) return;
        settled = true;
        if (timeoutState.timer !== undefined) clearTimeout(timeoutState.timer);
        resolve(response);
      };

      const request = (secure ? https.request : http.request)({
        protocol: url.protocol,
        hostname: targetHost,
        port: targetPort,
        method: message.method,
        path: `${url.pathname}${url.search}`,
        headers,
        setHost: false,
        setDefaultHeaders: false,
        agent: secure ? httpsAgent : httpAgent,
        ...(secure
          ? {
              servername: socketHost(url.hostname),
              rejectUnauthorized: options.insecure !== true,
              ALPNProtocols: ['http/1.1'],
            }
          : {}),
      });

      timeoutState.timer = setTimeout(() => {
        const error = new Error(`HTTP/1.1 request timed out after ${timeoutMs} ms`);
        finishReject(error);
        request.destroy(error);
      }, remainingTime(deadline));

      request.once('error', (error) => {
        finishReject(asError(error));
      });
      request.once('response', (response) => {
        const firstByteAt = performance.now();
        if (
          secure &&
          (!(response.socket instanceof TLSSocket) ||
            response.socket.alpnProtocol !== 'http/1.1')
        ) {
          const error = new Error(
            'Server did not negotiate the required HTTP/1.1 protocol',
          );
          finishReject(error);
          response.destroy(error);
          return;
        }
        if (response.httpVersion !== '1.1') {
          const error = new Error(
            `Server responded with HTTP/${response.httpVersion}; HTTP/1.1 was required`,
          );
          finishReject(error);
          response.destroy(error);
          return;
        }

        const chunks: Buffer[] = [];
        let bodyBytes = 0;
        response.on('data', (chunk: Buffer | string) => {
          if (settled) return;
          const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
          bodyBytes += bytes.byteLength;
          if (bodyBytes > maxBodyBytes) {
            const error = new Error(
              `HTTP/1.1 response body exceeded the ${maxBodyBytes}-byte limit`,
            );
            finishReject(error);
            response.destroy(error);
            request.destroy(error);
            return;
          }
          chunks.push(bytes);
        });
        response.once('error', (error) => {
          finishReject(asError(error));
        });
        response.once('aborted', () => {
          finishReject(new Error('HTTP/1.1 response was aborted'));
        });
        response.once('end', () => {
          finishResolve({
            status: response.statusCode ?? 0,
            statusText: response.statusMessage ?? '',
            headers: rawHeaderFields(response.rawHeaders),
            body: Uint8Array.from(Buffer.concat(chunks, bodyBytes)),
            protocol: 'http/1.1',
            timings: {
              timeToFirstByte: firstByteAt - startedAt,
              total: performance.now() - startedAt,
            },
            tls: tlsInfo(response.socket),
          });
        });
      });

      if (message.body !== undefined) request.write(message.body);
      request.end();
    });
  }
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

function explicitPort(url: URL): number {
  if (url.port.length > 0) return Number(url.port);
  return url.protocol === 'https:' ? 443 : 80;
}

function socketHost(host: string): string {
  return host.startsWith('[') && host.endsWith(']')
    ? host.slice(1, -1)
    : host;
}

function remainingTime(deadline: number): number {
  return Math.max(0, deadline - performance.now());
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

function validateNonNegativeInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
  return value;
}

function wireHeaders(
  fields: readonly HeaderField[],
  url: URL,
  body: Uint8Array | undefined,
): readonly string[] {
  const result: string[] = [];
  const hasHost = fields.some(({ name }) => name.toLowerCase() === 'host');
  if (!hasHost) result.push('Host', url.host);
  for (const field of fields) result.push(field.name, field.value);
  const hasFraming = fields.some(({ name }) => {
    const lowerName = name.toLowerCase();
    return lowerName === 'content-length' || lowerName === 'transfer-encoding';
  });
  if (body !== undefined && !hasFraming) {
    result.push('Content-Length', String(body.byteLength));
  }
  return result;
}

function rawHeaderFields(rawHeaders: readonly string[]): readonly HeaderField[] {
  const fields: HeaderField[] = [];
  for (let offset = 0; offset < rawHeaders.length; offset += 2) {
    fields.push({
      name: rawHeaders[offset]!,
      value: stripOws(rawHeaders[offset + 1] ?? ''),
    });
  }
  return fields;
}

function stripOws(value: string): string {
  return value.replace(/^[\t ]+|[\t ]+$/g, '');
}

function tlsInfo(socket: NodeJS.ReadableStream): TlsInfo | null {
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
