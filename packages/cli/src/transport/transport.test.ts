import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import test from 'node:test';
import { runServe } from '../commands/serve.js';
import { buildRequestHeaders } from '../request/headers.js';
import { openTransport } from './index.js';
import type { Transport } from './types.js';

test('HTTP/1.1 and h2 return identical raw bytes from the test origin', async (t) => {
  const serve = await runServe(serveOptions());
  t.after(async () => {
    await serve.close();
  });
  const clients = await Promise.all([
    openTransport('http/1.1', serve.origins.http1),
    openTransport('h2', serve.origins.h2c),
  ]);
  t.after(async () => {
    await Promise.all(clients.map(async (client) => client.close()));
  });

  const [http1, h2] = await Promise.all([
    get(clients[0], `${serve.origins.http1}/dictionary`),
    get(clients[1], `${serve.origins.h2c}/dictionary`),
  ]);

  assert.equal(http1.status, 200);
  assert.equal(h2.status, 200);
  assert.deepEqual(http1.body, h2.body);
  assert.equal(http1.protocol, 'http/1.1');
  assert.equal(h2.protocol, 'h2');
  assert.equal(http1.tls, null);
  assert.equal(h2.tls, null);
  assert.ok(http1.timings.total >= http1.timings.timeToFirstByte);
  assert.ok(h2.timings.total >= h2.timings.timeToFirstByte);
  assert.equal(headerName(http1.headers, 'content-type'), 'Content-Type');
  assert.equal(headerName(h2.headers, 'content-type'), 'content-type');
});

test('HTTP/1.1 preserves request header order and omitted defaults stay absent', async (t) => {
  let receivedRawHeaders: readonly string[] = [];
  const origin = await listenHttp((request, response) => {
    receivedRawHeaders = request.rawHeaders;
    response.end('ok');
  });
  t.after(async () => {
    await closeServer(origin.server);
  });
  const transport = await openTransport('http/1.1', origin.url);
  t.after(async () => {
    await transport.close();
  });

  const response = await transport.request({
    method: 'GET',
    url: `${origin.url}/headers`,
    headers: [
      { name: 'Host', value: new URL(origin.url).host },
      { name: 'x-Zed', value: 'last alphabetically' },
      { name: 'X-Alpha', value: 'first alphabetically' },
    ],
  });

  assert.equal(response.status, 200);
  assert.deepEqual(
    receivedRawHeaders.filter((_value, index) => index % 2 === 0),
    ['Host', 'x-Zed', 'X-Alpha'],
  );
  assert.equal(
    receivedRawHeaders.some(
      (value, index) => index % 2 === 0 && value.toLowerCase() === 'accept-encoding',
    ),
    false,
  );
  assert.equal(
    receivedRawHeaders.some(
      (value, index) => index % 2 === 0 && value.toLowerCase() === 'connection',
    ),
    false,
  );
});

test('body caps and whole-exchange timeouts are enforced for both protocols', async (t) => {
  const serve = await runServe(serveOptions());
  t.after(async () => {
    await serve.close();
  });
  const clients = await Promise.all([
    openTransport('http/1.1', serve.origins.http1),
    openTransport('h2', serve.origins.h2c),
  ]);
  t.after(async () => {
    await Promise.all(clients.map(async (client) => client.close()));
  });

  await Promise.all(
    clients.map(async (client, index) => {
      const origin = index === 0 ? serve.origins.http1 : serve.origins.h2c;
      await assert.rejects(
        client.request(
          { method: 'GET', url: `${origin}/health`, headers: [] },
          { maxBodyBytes: 2 },
        ),
        /exceeded the 2-byte limit/,
      );
      await assert.rejects(
        client.request(
          { method: 'GET', url: `${origin}/health`, headers: [] },
          { timeoutMs: 0 },
        ),
        /timed out after 0 ms/,
      );
    }),
  );
});

test('content coding remains intact', async (t) => {
  const serve = await runServe(
    serveOptions(['gzipped-dictionary-hashed-encoded']),
  );
  t.after(async () => {
    await serve.close();
  });
  const transport = await openTransport('http/1.1', serve.origins.http1);
  t.after(async () => {
    await transport.close();
  });

  const response = await get(transport, `${serve.origins.http1}/dictionary`);

  assert.equal(headerValue(response.headers, 'content-encoding'), 'gzip');
  assert.deepEqual(response.body.slice(0, 2), Uint8Array.of(0x1f, 0x8b));
});

test('redirects are returned by default and followed only when requested', async (t) => {
  const origin = await listenHttp((request, response) => {
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: '/final' });
      response.end('redirect');
      return;
    }
    response.end('final');
  });
  t.after(async () => {
    await closeServer(origin.server);
  });
  const transport = await openTransport('http/1.1', origin.url);
  t.after(async () => {
    await transport.close();
  });
  const message = {
    method: 'GET',
    url: `${origin.url}/redirect`,
    headers: [],
  } as const;

  const notFollowed = await transport.request(message);
  const followed = await transport.request(message, { followRedirects: true });

  assert.equal(notFollowed.status, 302);
  assert.equal(text(notFollowed.body), 'redirect');
  assert.equal(followed.status, 200);
  assert.equal(text(followed.body), 'final');
});

test('cross-origin redirects are rejected before request headers are forwarded', async (t) => {
  let targetRequests = 0;
  const target = await listenHttp((_request, response) => {
    targetRequests += 1;
    response.end('unexpected');
  });
  const source = await listenHttp((_request, response) => {
    response.writeHead(302, { Location: `${target.url}/target` });
    response.end();
  });
  t.after(async () => {
    await Promise.all([
      closeServer(source.server),
      closeServer(target.server),
    ]);
  });
  const transport = await openTransport('http/1.1', source.url);
  t.after(async () => {
    await transport.close();
  });

  await assert.rejects(
    transport.request(
      {
        method: 'GET',
        url: `${source.url}/redirect`,
        headers: [
          { name: 'Authorization', value: 'Bearer secret' },
          { name: 'Dictionary-ID', value: '"secret-dictionary"' },
        ],
      },
      { followRedirects: true },
    ),
    /Refusing cross-origin redirect/,
  );
  assert.equal(targetRequests, 0);
});

test('redirect chains share one cumulative timeout', async (t) => {
  const origin = await listenHttp((request, response) => {
    setTimeout(() => {
      if (request.url === '/first') {
        response.writeHead(302, { Location: '/second' });
        response.end();
      } else {
        response.end('final');
      }
    }, 50);
  });
  t.after(async () => {
    await closeServer(origin.server);
  });
  const transport = await openTransport('http/1.1', origin.url);
  t.after(async () => {
    await transport.close();
  });

  await assert.rejects(
    transport.request(
      { method: 'GET', url: `${origin.url}/first`, headers: [] },
      { followRedirects: true, timeoutMs: 75 },
    ),
    /timed out after 75 ms/,
  );
});

test('browser redirect conversions remove the body and its headers', async (t) => {
  const received: {
    readonly method: string | undefined;
    readonly headers: IncomingMessage['headers'];
    readonly body: string;
  }[] = [];
  const origin = await listenHttp((request, response) => {
    if (request.url?.startsWith('/redirect-') === true) {
      request.resume();
      request.once('end', () => {
        response.writeHead(Number(request.url?.slice('/redirect-'.length)), {
          Location: '/final',
        });
        response.end();
      });
      return;
    }
    void readRequestBody(request).then((body) => {
      received.push({
        method: request.method,
        headers: request.headers,
        body,
      });
      response.end('final');
    });
  });
  t.after(async () => {
    await closeServer(origin.server);
  });
  const transport = await openTransport('http/1.1', origin.url);
  t.after(async () => {
    await transport.close();
  });

  for (const [status, method] of [
    [301, 'POST'],
    [302, 'POST'],
    [303, 'PUT'],
  ] as const) {
    await transport.request(
      {
        method,
        url: `${origin.url}/redirect-${String(status)}`,
        headers: [
          { name: 'Content-Type', value: 'text/plain' },
          { name: 'Content-Encoding', value: 'gzip' },
          { name: 'Content-Language', value: 'en' },
          { name: 'Content-Location', value: '/original' },
          { name: 'Transfer-Encoding', value: 'chunked' },
          { name: 'Trailer', value: 'Digest' },
          { name: 'X-Keep', value: 'yes' },
        ],
        body: new TextEncoder().encode('request body'),
      },
      { followRedirects: true },
    );
  }

  assert.equal(received.length, 3);
  for (const item of received) {
    assert.equal(item.method, 'GET');
    assert.equal(item.body, '');
    assert.equal(item.headers['content-length'], undefined);
    assert.equal(item.headers['content-type'], undefined);
    assert.equal(item.headers['content-encoding'], undefined);
    assert.equal(item.headers['content-language'], undefined);
    assert.equal(item.headers['content-location'], undefined);
    assert.equal(item.headers['transfer-encoding'], undefined);
    assert.equal(item.headers.trailer, undefined);
    assert.equal(item.headers['x-keep'], 'yes');
  }
});

test('HTTP/1.1 accepts an IPv6 loopback URL when IPv6 is available', async (t) => {
  const server = createHttpServer((_request, response) => {
    response.end('ok');
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '::1', () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch {
    t.skip('IPv6 loopback is unavailable');
    return;
  }
  t.after(async () => {
    await closeServer(server);
  });
  const address = server.address();
  assert.ok(address !== null && typeof address !== 'string');
  const origin = `http://[::1]:${String(address.port)}`;
  const transport = await openTransport('http/1.1', origin);
  t.after(async () => {
    await transport.close();
  });

  const response = await get(transport, `${origin}/health`);
  assert.equal(response.status, 200);
  assert.equal(text(response.body), 'ok');
});

test('HTTP/2 lowercases and removes connection-only request fields', async (t) => {
  const serve = await runServe(serveOptions());
  t.after(async () => {
    await serve.close();
  });
  const transport = await openTransport('h2', serve.origins.h2c);
  t.after(async () => {
    await transport.close();
  });

  const response = await transport.request({
    method: 'GET',
    url: `${serve.origins.h2c}/health`,
    headers: buildRequestHeaders(`${serve.origins.h2c}/health`, {
      offerEncodings: [],
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(transport.capabilities.preservesHeaderCase, false);
});

test('protocol mismatch errors and HTTP/3 points at its ADR', async (t) => {
  const serve = await runServe(serveOptions());
  t.after(async () => {
    await serve.close();
  });
  const h2OnHttp1 = await openTransport('h2', serve.origins.http1);
  t.after(async () => {
    await h2OnHttp1.close();
  });

  await assert.rejects(
    get(h2OnHttp1, `${serve.origins.http1}/health`),
  );
  await assert.rejects(
    openTransport('h3', serve.origins.http1),
    /docs\/decisions\/0008-http3-out-of-scope\.md/,
  );
});

async function get(transport: Transport, url: string) {
  return await transport.request({
    method: 'GET',
    url,
    headers: [],
  });
}

function serveOptions(
  misconfigure: readonly (
    | 'gzipped-dictionary-hashed-encoded'
  )[] = [],
) {
  return {
    json: false,
    allowWarnings: false,
    quiet: false,
    color: 'never' as const,
    verbose: false,
    port: 0,
    misconfigure,
    tls: false,
  };
}

function headerValue(
  headers: readonly { readonly name: string; readonly value: string }[],
  name: string,
): string | undefined {
  return headers.find(({ name: candidate }) => candidate.toLowerCase() === name)?.value;
}

function headerName(
  headers: readonly { readonly name: string; readonly value: string }[],
  name: string,
): string | undefined {
  return headers.find(({ name: candidate }) => candidate.toLowerCase() === name)?.name;
}

function text(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

async function readRequestBody(request: IncomingMessage): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    request.once('error', reject);
    request.once('end', () => {
      resolve(Buffer.concat(chunks).toString());
    });
  });
}

async function listenHttp(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<{ readonly server: Server; readonly url: string }> {
  const server = createHttpServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  assert.ok(address !== null && typeof address !== 'string');
  return { server, url: `http://127.0.0.1:${String(address.port)}` };
}

async function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error === undefined) resolve();
      else reject(error);
    });
  });
}
