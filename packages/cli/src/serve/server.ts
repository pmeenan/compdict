import { readFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import type { IncomingMessage, Server as HttpServer, ServerResponse } from 'node:http';
import {
  createSecureServer,
  createServer as createHttp2Server,
} from 'node:http2';
import type {
  Http2SecureServer,
  Http2Server,
  Http2ServerRequest,
  Http2ServerResponse,
} from 'node:http2';
import type { Socket } from 'node:net';
import { gzipSync } from 'node:zlib';

import {
  buildFramedHeader,
  bytesToHex,
  digestsEqual,
  encodeStream,
  parseAvailableDictionary,
  parseDictionaryId,
  serialiseUseAsDictionary,
  sha256,
} from '@compdict/core';

import type {
  Misconfiguration,
  ServeOptions,
  ServeOrigins,
} from '../commands/types.js';

type Request = IncomingMessage | Http2ServerRequest;
type Response = ServerResponse | Http2ServerResponse;
type Server = HttpServer | Http2Server | Http2SecureServer;

interface PreparedPayloads {
  readonly dictionary: Uint8Array;
  readonly alternateDictionary: Uint8Array;
  readonly resource: Uint8Array;
  readonly dictionaryHash: Uint8Array;
  readonly alternateDictionaryHash: Uint8Array;
  readonly gzippedDictionary: Uint8Array;
  readonly gzippedDictionaryHash: Uint8Array;
  readonly dcb: Uint8Array;
  readonly dcz: Uint8Array;
  readonly dcbHashMismatch: Uint8Array;
  readonly dcbTruncated: Uint8Array;
  readonly dcbTrailing: Uint8Array;
  readonly dcbOversized: Uint8Array;
  readonly dcbGzippedDictionaryHash: Uint8Array;
  readonly dcbAlternateDictionary: Uint8Array;
}

interface OriginState {
  readonly faults: ReadonlySet<Misconfiguration>;
  readonly payloads: PreparedPayloads;
  dictionaryRequests: number;
  compressedRequests: number;
}

interface DictionaryCodingPreferences {
  readonly dcb: boolean;
  readonly dcz: boolean;
}

const DICTIONARY_ID = 'dictionary-v1';
const HOST = '127.0.0.1';
const TRAILING_BYTES = Uint8Array.of(0xde, 0xad, 0xbe, 0xef);

const MISCONFIGURATION_IMPLEMENTATIONS: Record<Misconfiguration, true> = {
  none: true,
  'missing-vary': true,
  'missing-vary-available-dictionary': true,
  'missing-vary-dictionary-id': true,
  'stacked-content-encoding': true,
  'wrong-content-encoding': true,
  'hash-mismatch': true,
  'truncated-stream': true,
  'trailing-garbage': true,
  'oversized-window': true,
  'ignores-accept-encoding': true,
  'trusts-dictionary-id': true,
  'hex-available-dictionary': true,
  'unparseable-use-as-dictionary': true,
  'cross-origin-match': true,
  'no-store-dictionary': true,
  'gzipped-dictionary-hashed-encoded': true,
  'rolling-dictionary': true,
};
const MISCONFIGURATIONS = new Set(
  Object.keys(MISCONFIGURATION_IMPLEMENTATIONS) as Misconfiguration[],
);

let preparedPayloads: Promise<PreparedPayloads> | undefined;

export async function createTestOrigin(
  options: ServeOptions,
): Promise<{ readonly origins: ServeOrigins; close(): Promise<void> }> {
  const ports = resolvePorts(options);
  const faults = validateMisconfigurations(options.misconfigure);
  const tlsMaterial = options.tls
    ? await loadTlsMaterial(options.certPath, options.keyPath)
    : null;
  const payloads = await preparePayloads();
  const state: OriginState = {
    faults,
    payloads,
    dictionaryRequests: 0,
    compressedRequests: 0,
  };
  const handler = (request: Request, response: Response): void => {
    try {
      handleRequest(request, response, state);
    } catch {
      if (!response.headersSent) writeStatus(response, 500);
      endResponse(response);
    }
  };

  const http1 = createHttpServer(handler);
  const h2c = createHttp2Server(handler);
  const tls =
    tlsMaterial === null
      ? null
      : createSecureServer(
          {
            allowHTTP1: true,
            cert: tlsMaterial.cert,
            key: tlsMaterial.key,
            ALPNProtocols: ['h2', 'http/1.1'],
          },
          handler,
        );
  const servers = [http1, h2c, ...(tls === null ? [] : [tls])];
  const sockets = trackSockets(servers);

  try {
    const http1Port = await listen(http1, ports.http1);
    const h2cPort = await listen(h2c, ports.h2c);
    const tlsPort =
      tls === null || ports.tls === null ? null : await listen(tls, ports.tls);
    const origins: ServeOrigins = {
      http1: `http://${HOST}:${String(http1Port)}`,
      h2c: `http://${HOST}:${String(h2cPort)}`,
      ...(tlsPort === null ? {} : { https: `https://${HOST}:${String(tlsPort)}` }),
    };
    let closePromise: Promise<void> | undefined;

    return {
      origins,
      close(): Promise<void> {
        closePromise ??= closeServers(servers, sockets);
        return closePromise;
      },
    };
  } catch (error) {
    await closeServers(servers, sockets);
    throw error;
  }
}

function handleRequest(request: Request, response: Response, state: OriginState): void {
  const method = request.method ?? 'GET';
  const pathname = requestPathname(request.url);

  if (pathname === '/dictionary') {
    serveDictionary(method, response, state);
    return;
  }
  if (pathname === '/resource') {
    serveResource(method, request, response, state);
    return;
  }
  if (pathname === '/health') {
    send(response, method, 200, [['Content-Type', 'text/plain']], utf8('ok\n'));
    return;
  }
  send(response, method, 404, [['Content-Type', 'text/plain']], utf8('not found\n'));
}

function serveDictionary(method: string, response: Response, state: OriginState): void {
  const rolling = state.faults.has('rolling-dictionary');
  const useAlternate = rolling && state.dictionaryRequests % 2 === 1;
  state.dictionaryRequests += 1;

  const body = useAlternate
    ? state.payloads.alternateDictionary
    : state.payloads.dictionary;
  const gzipped = state.faults.has('gzipped-dictionary-hashed-encoded');
  const responseBody = gzipped ? state.payloads.gzippedDictionary : body;
  const match = state.faults.has('cross-origin-match')
    ? 'https://evil.example/*'
    : '/resource';
  const useAsDictionary = state.faults.has('unparseable-use-as-dictionary')
    ? 'match=/resource, id="dictionary-v1"'
    : serialiseUseAsDictionary({
        match,
        matchDest: [],
        id: DICTIONARY_ID,
        type: 'raw',
        unknownMembers: [],
      });
  const cacheControl = state.faults.has('no-store-dictionary')
    ? 'no-store'
    : 'public, max-age=3600';
  const headers: [string, string][] = [
    ['Content-Type', 'application/octet-stream'],
    ['Cache-Control', cacheControl],
    ['Use-As-Dictionary', useAsDictionary],
  ];
  if (gzipped) headers.push(['Content-Encoding', 'gzip']);
  send(response, method, 200, headers, responseBody);
}

function serveResource(
  method: string,
  request: Request,
  response: Response,
  state: OriginState,
): void {
  const available = headerValue(request, 'available-dictionary');
  const dictionaryId = headerValue(request, 'dictionary-id');
  const acceptEncoding = headerValue(request, 'accept-encoding') ?? '';
  const offered = dictionaryCodingPreferences(acceptEncoding);
  const hexHash = bytesToHex(state.payloads.dictionaryHash);
  const parsedId =
    dictionaryId === undefined ? null : parseDictionaryId(dictionaryId);
  const validId =
    parsedId?.ok === true && parsedId.value === DICTIONARY_ID;
  const parsedAvailable =
    available === undefined ? null : availableDictionaryDigest(available);
  const validAvailable = state.faults.has('hex-available-dictionary')
    ? available === hexHash
    : parsedAvailable !== null &&
      (
        digestsEqual(parsedAvailable, state.payloads.dictionaryHash) ||
        (
          state.faults.has('rolling-dictionary') &&
          digestsEqual(
            parsedAvailable,
            state.payloads.alternateDictionaryHash,
          )
        ) ||
        (
          state.faults.has('gzipped-dictionary-hashed-encoded') &&
          digestsEqual(
            parsedAvailable,
            state.payloads.gzippedDictionaryHash,
          )
        )
      );
  const availableById =
    state.faults.has('trusts-dictionary-id') && validId;
  const hasDictionary = validAvailable || availableById;
  const offeredDictionaryEncoding = offered.dcb || offered.dcz;
  const mayCompress =
    hasDictionary &&
    validId &&
    (offeredDictionaryEncoding || state.faults.has('ignores-accept-encoding')) &&
    passesServerCrossOriginPrecaution(request);

  if (!mayCompress) {
    send(
      response,
      method,
      200,
      [
        ['Content-Type', 'application/javascript'],
        ['Cache-Control', 'public, max-age=60'],
        ['Link', '</dictionary>; rel="compression-dictionary"'],
      ],
      state.payloads.resource,
    );
    return;
  }

  state.compressedRequests += 1;
  const selected = selectCompressedResponse(state, offered);
  const headers: [string, string][] = [
    ['Content-Type', 'application/javascript'],
    ['Cache-Control', 'public, max-age=60'],
    ['Content-Encoding', selected.contentEncoding],
  ];
  const vary = varyValue(state.faults);
  if (vary !== null) headers.push(['Vary', vary]);
  send(response, method, 200, headers, selected.body);
}

function selectCompressedResponse(
  state: OriginState,
  offered: DictionaryCodingPreferences,
): { readonly contentEncoding: string; readonly body: Uint8Array } {
  if (state.faults.has('stacked-content-encoding')) {
    return {
      contentEncoding: 'dcb, gzip',
      body: new Uint8Array(gzipSync(state.payloads.dcb)),
    };
  }
  if (state.faults.has('wrong-content-encoding')) {
    return { contentEncoding: 'dcb', body: state.payloads.dcz };
  }
  if (state.faults.has('hash-mismatch')) {
    return { contentEncoding: 'dcb', body: state.payloads.dcbHashMismatch };
  }
  if (state.faults.has('truncated-stream')) {
    return { contentEncoding: 'dcb', body: state.payloads.dcbTruncated };
  }
  if (state.faults.has('trailing-garbage')) {
    return { contentEncoding: 'dcb', body: state.payloads.dcbTrailing };
  }
  if (state.faults.has('oversized-window')) {
    return { contentEncoding: 'dcb', body: state.payloads.dcbOversized };
  }
  if (state.faults.has('gzipped-dictionary-hashed-encoded')) {
    return {
      contentEncoding: 'dcb',
      body: state.payloads.dcbGzippedDictionaryHash,
    };
  }
  if (state.faults.has('rolling-dictionary')) {
    return {
      contentEncoding: 'dcb',
      body:
        state.compressedRequests % 2 === 0
          ? state.payloads.dcbAlternateDictionary
          : state.payloads.dcb,
    };
  }
  if (!offered.dcb && offered.dcz) {
    return { contentEncoding: 'dcz', body: state.payloads.dcz };
  }
  return { contentEncoding: 'dcb', body: state.payloads.dcb };
}

function varyValue(faults: ReadonlySet<Misconfiguration>): string | null {
  if (faults.has('missing-vary')) return null;
  if (faults.has('missing-vary-available-dictionary')) {
    return 'accept-encoding, dictionary-id';
  }
  if (faults.has('missing-vary-dictionary-id')) {
    return 'accept-encoding, available-dictionary';
  }
  return 'accept-encoding, available-dictionary, dictionary-id';
}

async function prepare(): Promise<PreparedPayloads> {
  const dictionary = utf8(
    [
      'export const version = "one";',
      'export function render(value) { return `<main>${value}</main>`; }',
      '',
    ].join('\n').repeat(64),
  );
  const alternateDictionary = utf8(
    [
      'export const version = "two";',
      'export function render(value) { return `<main class="v2">${value}</main>`; }',
      '',
    ].join('\n').repeat(64),
  );
  const resource = utf8(
    [
      'export const version = "three";',
      'export function render(value) { return `<main class="v3">${value}</main>`; }',
      '',
    ].join('\n').repeat(64),
  );
  const dictionaryHash = sha256(dictionary);
  const alternateDictionaryHash = sha256(alternateDictionary);
  const gzippedDictionary = new Uint8Array(gzipSync(dictionary));
  const gzippedDictionaryHash = sha256(gzippedDictionary);
  const [dcb, dcz, dcbOversized, dcbAlternate] = await Promise.all([
    encodeStream(resource, {
      encoding: 'dcb',
      dictionary,
      quality: 5,
      windowLog: 24,
      verify: false,
    }),
    encodeStream(resource, {
      encoding: 'dcz',
      dictionary,
      quality: 3,
      windowLog: 23,
      verify: false,
    }),
    encodeStream(resource, {
      encoding: 'dcb',
      dictionary,
      quality: 5,
      windowLog: 25,
      verify: false,
    }),
    encodeStream(resource, {
      encoding: 'dcb',
      dictionary: alternateDictionary,
      quality: 5,
      windowLog: 24,
      verify: false,
    }),
  ]);
  const dcbHashMismatch = dcb.stream.slice();
  dcbHashMismatch[4] = dcbHashMismatch[4]! ^ 0xff;
  const dcbGzippedDictionaryHash = concat(
    buildFramedHeader('dcb', gzippedDictionaryHash),
    dcb.stream.subarray(36),
  );

  return {
    dictionary,
    alternateDictionary,
    resource,
    dictionaryHash,
    alternateDictionaryHash,
    gzippedDictionary,
    gzippedDictionaryHash,
    dcb: dcb.stream,
    dcz: dcz.stream,
    dcbHashMismatch,
    dcbTruncated: dcb.stream.slice(0, -1),
    dcbTrailing: concat(dcb.stream, TRAILING_BYTES),
    dcbOversized: dcbOversized.stream,
    dcbGzippedDictionaryHash,
    dcbAlternateDictionary: dcbAlternate.stream,
  };
}

function preparePayloads(): Promise<PreparedPayloads> {
  preparedPayloads ??= prepare();
  return preparedPayloads;
}

function validateMisconfigurations(
  values: readonly Misconfiguration[],
): ReadonlySet<Misconfiguration> {
  const faults = new Set<Misconfiguration>();
  for (const value of values) {
    if (!MISCONFIGURATIONS.has(value)) {
      throw new RangeError(`unknown serve misconfiguration ${JSON.stringify(value)}`);
    }
    if (value !== 'none') faults.add(value);
  }
  if (faults.size > 1) {
    throw new RangeError(
      `serve accepts at most one non-none misconfiguration, received ${[...faults].join(', ')}`,
    );
  }
  return faults;
}

function resolvePorts(options: ServeOptions): {
  readonly http1: number;
  readonly h2c: number;
  readonly tls: number | null;
} {
  const http1 = validatePort(options.port, 'port');
  const h2c = validatePort(
    options.h2cPort ?? (http1 === 0 ? 0 : http1 + 1),
    'h2cPort',
  );
  const tls = options.tls
    ? validatePort(
        options.tlsPort ?? (http1 === 0 ? 0 : http1 + 2),
        'tlsPort',
      )
    : null;
  return { http1, h2c, tls };
}

function validatePort(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value > 65_535) {
    throw new RangeError(`${name} must be an integer from 0 to 65535`);
  }
  return value;
}

async function loadTlsMaterial(
  certPath: string | undefined,
  keyPath: string | undefined,
): Promise<{ readonly cert: Buffer; readonly key: Buffer }> {
  if (certPath === undefined || keyPath === undefined) {
    throw new TypeError('TLS serving requires both certPath and keyPath');
  }
  const [cert, key] = await Promise.all([readFile(certPath), readFile(keyPath)]);
  return { cert, key };
}

function requestPathname(value: string | undefined): string {
  if (value === undefined) return '/';
  try {
    return new URL(value, 'http://localhost').pathname;
  } catch {
    return '/';
  }
}

function headerValue(request: Request, name: string): string | undefined {
  const value = request.headers[name];
  if (Array.isArray(value)) return value.join(', ');
  return value;
}

function availableDictionaryDigest(value: string): Uint8Array | null {
  const parsed = parseAvailableDictionary(value);
  if (parsed.ok) return parsed.value;

  const trimmed = value.replace(/^ +| +$/g, '');
  const closingColon = trimmed.indexOf(':', 1);
  if (!trimmed.startsWith(':') || closingColon === -1) return null;
  const encoded = trimmed.slice(1, closingColon);
  if (!/^[A-Za-z0-9+/]+$/.test(encoded)) return null;
  const missingPadding = (4 - (encoded.length % 4)) % 4;
  if (missingPadding === 0 || missingPadding === 3) return null;

  const canonical = [
    ':',
    encoded,
    '='.repeat(missingPadding),
    trimmed.slice(closingColon),
  ].join('');
  const reparsed = parseAvailableDictionary(canonical);
  return reparsed.ok ? reparsed.value : null;
}

/**
 * RFC 9842 Section 9.3.3.
 *
 * This origin does not emit Access-Control-Allow-Origin, so the CORS branch
 * cannot return true. The earlier branches are kept in RFC order.
 */
function passesServerCrossOriginPrecaution(request: Request): boolean {
  // Step 1.
  const site = headerValue(request, 'sec-fetch-site');
  if (site === undefined) return true;
  // Step 2.
  if (site === 'same-origin') return true;
  // Step 3.
  const mode = headerValue(request, 'sec-fetch-mode');
  if (mode === undefined) return true;
  // Step 4.
  if (mode === 'navigate' || mode === 'same-origin') return true;
  // Step 5 cannot pass without an Access-Control-Allow-Origin response field.
  // Step 6.
  return false;
}

function dictionaryCodingPreferences(value: string): DictionaryCodingPreferences {
  const qualities = new Map<string, number>();
  for (const entry of value.split(',')) {
    const [rawCoding = '', ...parameters] = entry.trim().split(';');
    const coding = rawCoding.toLowerCase();
    if (coding.length === 0) continue;
    const qualityParameter = parameters
      .map((parameter) => parameter.trim())
      .find((parameter) => parameter.toLowerCase().startsWith('q='));
    const quality =
      qualityParameter === undefined
        ? 1
        : Number(qualityParameter.slice(qualityParameter.indexOf('=') + 1));
    qualities.set(
      coding,
      Number.isFinite(quality) && quality >= 0 && quality <= 1 ? quality : 0,
    );
  }
  const wildcard = qualities.get('*') ?? 0;
  return {
    dcb: (qualities.get('dcb') ?? wildcard) > 0,
    dcz: (qualities.get('dcz') ?? wildcard) > 0,
  };
}

function send(
  response: Response,
  method: string,
  status: number,
  headers: readonly (readonly [string, string])[],
  body: Uint8Array,
): void {
  response.sendDate = false;
  for (const [name, value] of headers) response.setHeader(name, value);
  response.setHeader('Content-Length', String(body.byteLength));
  writeStatus(response, status);
  if (method === 'HEAD') endResponse(response);
  else endResponse(response, body);
}

function writeStatus(response: Response, status: number): void {
  (response.writeHead as (statusCode: number) => unknown)(status);
}

function endResponse(response: Response, body?: Uint8Array): void {
  if (body === undefined) {
    (response.end as () => unknown)();
  } else {
    (response.end as (data: Uint8Array) => unknown)(body);
  }
}

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function concat(...parts: readonly Uint8Array[]): Uint8Array {
  const output = new Uint8Array(
    parts.reduce((total, part) => total + part.byteLength, 0),
  );
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

function trackSockets(servers: readonly Server[]): ReadonlySet<Socket> {
  const sockets = new Set<Socket>();
  for (const server of servers) {
    server.on('connection', (socket: Socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
  }
  return sockets;
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off('error', onError);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('test origin did not bind a TCP address'));
        return;
      }
      resolve(address.port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, HOST);
  });
}

async function closeServers(
  servers: readonly Server[],
  sockets: ReadonlySet<Socket>,
): Promise<void> {
  for (const socket of sockets) socket.destroy();
  await Promise.all(
    servers.map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          if (!server.listening) {
            resolve();
            return;
          }
          server.close((error) => {
            if (error === undefined) resolve();
            else reject(error);
          });
        }),
    ),
  );
}
