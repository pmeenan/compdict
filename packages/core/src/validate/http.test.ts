import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildFramedHeader } from '../framing/framed.js';
import { sha256 } from '../hash/sha256.js';
import {
  DCB_MAX_REACHABLE_DICTIONARY_BYTES,
  type DictionaryEncoding,
} from '../spec/constants.js';
import type { CheckId } from '../spec/checks.js';
import type { DictionaryMetadata } from '../types/dictionary.js';
import type {
  HeaderField,
  HttpExchange,
  HttpProtocol,
} from '../types/http.js';
import {
  isPotentiallyTrustworthy,
  passesCrossOriginCheck,
  validateCompressedResponse,
  validateCrossRequest,
  validateDictionaryResponse,
} from './http.js';

const textEncoder = new TextEncoder();
const dictionaryBytes = textEncoder.encode(
  'shared dictionary content for HTTP validation'.repeat(20),
);

function exchange(options: {
  readonly url?: string;
  readonly method?: string;
  readonly requestHeaders?: readonly HeaderField[];
  readonly responseHeaders?: readonly HeaderField[];
  readonly body?: Uint8Array;
  readonly status?: number;
  readonly protocol?: HttpProtocol;
} = {}): HttpExchange {
  return {
    request: {
      method: options.method ?? 'GET',
      url: options.url ?? 'https://example.com/assets/app.js',
      headers: options.requestHeaders ?? [],
    },
    response: {
      status: options.status ?? 200,
      statusText: 'OK',
      headers: options.responseHeaders ?? [],
      body: options.body ?? Uint8Array.of(1),
      protocol: options.protocol ?? 'http/1.1',
      timings: { timeToFirstByte: 1, total: 2 },
      tls: null,
    },
  };
}

function metadata(options: {
  readonly id?: string;
  readonly byteLength?: number;
  readonly url?: string | null;
} = {}): DictionaryMetadata {
  const hash = sha256(dictionaryBytes);
  return {
    source: { kind: 'memory' },
    hash,
    hashBase64: Buffer.from(hash).toString('base64'),
    byteLength: options.byteLength ?? dictionaryBytes.byteLength,
    removedContentEncoding: null,
    useAsDictionary: {
      match: '/assets/*',
      matchDest: [],
      id: options.id ?? 'dict-1',
      type: 'raw',
      unknownMembers: [],
    },
    url: options.url === undefined
      ? 'https://example.com/dictionary'
      : options.url,
  };
}

function framedBody(
  encoding: DictionaryEncoding,
  hash = sha256(dictionaryBytes),
  payloadLength = 1,
): Uint8Array {
  const header = buildFramedHeader(encoding, hash);
  const body = new Uint8Array(header.byteLength + payloadLength);
  body.set(header);
  body.fill(1, header.byteLength);
  return body;
}

function status(
  result: {
    readonly checks: readonly {
      readonly id: CheckId;
      readonly status: string;
      readonly skipReason?: string;
    }[];
  },
  id: CheckId,
) {
  const found = result.checks.find((check) => check.id === id);
  assert.ok(found, `missing check ${id}`);
  return found;
}

function findingCodes(result: {
  readonly findings: readonly { readonly code: string }[];
}): readonly string[] {
  return result.findings.map((finding) => finding.code);
}

test('passesCrossOriginCheck implements every RFC 9842 Section 9.3.3 branch', () => {
  const cases: readonly {
    readonly name: string;
    readonly request: readonly HeaderField[];
    readonly response?: readonly HeaderField[];
    readonly expected: boolean;
  }[] = [
    { name: 'step 1 no site', request: [], expected: true },
    {
      name: 'step 2 same origin',
      request: [{ name: 'Sec-Fetch-Site', value: 'same-origin' }],
      expected: true,
    },
    {
      name: 'step 3 no mode',
      request: [{ name: 'Sec-Fetch-Site', value: 'cross-site' }],
      expected: true,
    },
    {
      name: 'step 4 navigate',
      request: [
        { name: 'Sec-Fetch-Site', value: 'cross-site' },
        { name: 'Sec-Fetch-Mode', value: 'navigate' },
      ],
      expected: true,
    },
    {
      name: 'step 4 same-origin mode',
      request: [
        { name: 'Sec-Fetch-Site', value: 'cross-site' },
        { name: 'Sec-Fetch-Mode', value: 'same-origin' },
      ],
      expected: true,
    },
    {
      name: 'step 5 missing allow origin',
      request: [
        { name: 'Sec-Fetch-Site', value: 'cross-site' },
        { name: 'Sec-Fetch-Mode', value: 'cors' },
        { name: 'Origin', value: 'https://page.example' },
      ],
      expected: false,
    },
    {
      name: 'step 5 missing origin',
      request: [
        { name: 'Sec-Fetch-Site', value: 'cross-site' },
        { name: 'Sec-Fetch-Mode', value: 'cors' },
      ],
      response: [{ name: 'Access-Control-Allow-Origin', value: '*' }],
      expected: false,
    },
    {
      name: 'step 5 wildcard',
      request: [
        { name: 'Sec-Fetch-Site', value: 'cross-site' },
        { name: 'Sec-Fetch-Mode', value: 'cors' },
        { name: 'Origin', value: 'https://page.example' },
      ],
      response: [{ name: 'Access-Control-Allow-Origin', value: '*' }],
      expected: true,
    },
    {
      name: 'step 5 exact origin',
      request: [
        { name: 'Sec-Fetch-Site', value: 'cross-site' },
        { name: 'Sec-Fetch-Mode', value: 'cors' },
        { name: 'Origin', value: 'https://page.example' },
      ],
      response: [
        {
          name: 'Access-Control-Allow-Origin',
          value: 'https://page.example',
        },
      ],
      expected: true,
    },
    {
      name: 'step 6 mismatched origin',
      request: [
        { name: 'Sec-Fetch-Site', value: 'cross-site' },
        { name: 'Sec-Fetch-Mode', value: 'cors' },
        { name: 'Origin', value: 'https://page.example' },
      ],
      response: [
        {
          name: 'Access-Control-Allow-Origin',
          value: 'https://other.example',
        },
      ],
      expected: false,
    },
    {
      name: 'step 6 non-cors mode',
      request: [
        { name: 'Sec-Fetch-Site', value: 'cross-site' },
        { name: 'Sec-Fetch-Mode', value: 'no-cors' },
      ],
      expected: false,
    },
  ];

  for (const item of cases) {
    assert.equal(
      passesCrossOriginCheck(
        exchange({
          requestHeaders: item.request,
          ...(item.response === undefined
            ? {}
            : { responseHeaders: item.response }),
        }),
      ),
      item.expected,
      item.name,
    );
  }
});

test('passesCrossOriginCheck handles field names case-insensitively and duplicate values conservatively', () => {
  assert.equal(
    passesCrossOriginCheck(
      exchange({
        requestHeaders: [
          { name: 'sec-fetch-site', value: 'cross-site' },
          { name: 'SEC-FETCH-MODE', value: 'cors' },
          { name: 'origin', value: 'https://page.example' },
        ],
        responseHeaders: [
          { name: 'ACCESS-CONTROL-ALLOW-ORIGIN', value: '*' },
        ],
      }),
    ),
    true,
  );

  assert.equal(
    passesCrossOriginCheck(
      exchange({
        requestHeaders: [
          { name: 'Sec-Fetch-Site', value: 'same-origin' },
          { name: 'sec-fetch-site', value: 'cross-site' },
          { name: 'Sec-Fetch-Mode', value: 'cors' },
        ],
      }),
    ),
    false,
  );
});

test('isPotentiallyTrustworthy follows secure and loopback origins', () => {
  for (const url of [
    'https://example.com/x',
    'wss://example.com/x',
    'http://localhost/x',
    'http://app.localhost/x',
    'http://127.0.0.1/x',
    'http://127.200.3.4/x',
    'http://[::1]/x',
  ]) {
    assert.equal(isPotentiallyTrustworthy(url), true, url);
  }
  for (const url of [
    'http://example.com/x',
    'http://128.0.0.1/x',
    'data:text/plain,x',
    'not a URL',
  ]) {
    assert.equal(isPotentiallyTrustworthy(url), false, url);
  }
});

test('validateDictionaryResponse returns complete metadata and passing checks', async () => {
  const result = await validateDictionaryResponse({
    exchange: exchange({
      url: 'https://example.com/dictionary',
      responseHeaders: [
        { name: 'Use-As-Dictionary', value: 'match="/assets/*", id="dict-1"' },
        { name: 'Cache-Control', value: 'public, max-age=86400' },
        { name: 'Content-Encoding', value: 'gzip' },
      ],
    }),
    decodedBytes: dictionaryBytes,
    linkedFromUrl: 'https://example.com/assets/app.js',
  });

  assert.deepEqual(result.findings, []);
  assert.ok(result.checks.every((check) => check.status === 'pass'));
  assert.deepEqual(result.metadata.hash, sha256(dictionaryBytes));
  assert.equal(result.metadata.hashBase64, Buffer.from(sha256(dictionaryBytes)).toString('base64'));
  assert.equal(result.metadata.removedContentEncoding, 'gzip');
  assert.equal(result.metadata.byteLength, dictionaryBytes.byteLength);
  assert.equal(result.metadata.useAsDictionary?.match, '/assets/*');
  assert.deepEqual(result.metadata.source, {
    kind: 'http',
    url: 'https://example.com/dictionary',
  });
});

test('validateDictionaryResponse reports a missing or malformed directive and skips dependants', async () => {
  const missing = await validateDictionaryResponse({
    exchange: exchange({
      url: 'https://example.com/dictionary',
      responseHeaders: [
        { name: 'Cache-Control', value: 'max-age=86400' },
      ],
    }),
    decodedBytes: dictionaryBytes,
  });
  assert.deepEqual(findingCodes(missing), ['UAD_PRESENT']);
  assert.equal(status(missing, 'UAD_PRESENT').status, 'fail');
  assert.equal(status(missing, 'UAD_PARSES').status, 'skip');
  assert.ok(status(missing, 'UAD_PARSES').skipReason);

  const malformed = await validateDictionaryResponse({
    exchange: exchange({
      url: 'https://example.com/dictionary',
      responseHeaders: [
        { name: 'Use-As-Dictionary', value: 'match=/assets/*' },
        { name: 'Cache-Control', value: 'max-age=86400' },
      ],
    }),
    decodedBytes: dictionaryBytes,
  });
  assert.deepEqual(
    findingCodes(malformed),
    ['UAD_PARSES', 'UAD_MATCH_IS_STRING'],
  );
  assert.equal(status(malformed, 'UAD_MATCH_NO_REGEXP').status, 'skip');
});

test('validateDictionaryResponse detects a cross-origin match pattern', async () => {
  for (const match of [
    'https://evil.example/*',
    'https://example.com:*/foo',
  ]) {
    const result = await validateDictionaryResponse({
      exchange: exchange({
        url: 'https://example.com/dictionary',
        responseHeaders: [
          {
            name: 'Use-As-Dictionary',
            value: `match="${match}"`,
          },
          { name: 'Cache-Control', value: 'max-age=86400' },
        ],
      }),
      decodedBytes: dictionaryBytes,
    });

    assert.deepEqual(findingCodes(result), ['UAD_MATCH_SAME_ORIGIN'], match);
    assert.equal(status(result, 'UAD_MATCH_NO_REGEXP').status, 'pass');
  }
});

test('valid match diagnostics survive an unrelated malformed optional member', async () => {
  const result = await validateDictionaryResponse({
    exchange: exchange({
      url: 'https://example.com/dictionary',
      responseHeaders: [
        {
          name: 'Use-As-Dictionary',
          value: 'match="/assets/*", id=invalid-token',
        },
        { name: 'Cache-Control', value: 'max-age=86400' },
      ],
    }),
    decodedBytes: dictionaryBytes,
  });

  assert.equal(status(result, 'UAD_MATCH_NO_REGEXP').status, 'pass');
  assert.equal(status(result, 'UAD_MATCH_SAME_ORIGIN').status, 'pass');
  assert.equal(result.metadata.useAsDictionary, null);
});

test('match faults are reported alongside an unrelated malformed optional member', async () => {
  for (const item of [
    {
      match: 'https://evil.example/*',
      expected: 'UAD_MATCH_SAME_ORIGIN',
    },
    {
      match: '/assets/:id(foo|bar)',
      expected: 'UAD_MATCH_NO_REGEXP',
    },
  ] as const) {
    const result = await validateDictionaryResponse({
      exchange: exchange({
        url: 'https://example.com/dictionary',
        responseHeaders: [
          {
            name: 'Use-As-Dictionary',
            value: `match="${item.match}", type="invalid-string"`,
          },
          { name: 'Cache-Control', value: 'max-age=86400' },
        ],
      }),
      decodedBytes: dictionaryBytes,
    });

    assert.equal(status(result, item.expected).status, 'fail', item.match);
    assert.equal(status(result, 'UAD_TYPE_KNOWN').status, 'fail', item.match);
    assert.equal(result.metadata.useAsDictionary, null, item.match);
  }
});

test('validateDictionaryResponse reports cache, secure-context, reach and link faults', async () => {
  const tooLarge = new Uint8Array(
    DCB_MAX_REACHABLE_DICTIONARY_BYTES + 1,
  );
  const result = await validateDictionaryResponse({
    exchange: exchange({
      url: 'http://example.com/dictionary',
      responseHeaders: [
        { name: 'Use-As-Dictionary', value: 'match="/other/*"' },
        { name: 'Cache-Control', value: 'no-store' },
      ],
    }),
    decodedBytes: tooLarge,
    linkedFromUrl: 'http://example.com/assets/app.js',
  });

  assert.deepEqual(findingCodes(result), [
    'DICT_SECURE_CONTEXT',
    'DICT_CACHEABLE',
    'DICT_WITHIN_BROTLI_REACH',
    'LINK_REL_DICTIONARY',
    'LINK_DICTIONARY_COVERS_RESOURCE',
  ]);
  assert.equal(status(result, 'DICT_CACHEABLE').status, 'warn');
  assert.equal(status(result, 'DICT_WITHIN_BROTLI_REACH').status, 'warn');
  assert.equal(status(result, 'LINK_REL_DICTIONARY').status, 'warn');
});

test('validateDictionaryResponse accepts stale allowances and warns on short freshness', async () => {
  for (const [cacheControl, expected] of [
    ['max-age=60', 'warn'],
    ['max-age=0, stale-while-revalidate=60', 'pass'],
    ['max-age=3600', 'pass'],
  ] as const) {
    const result = await validateDictionaryResponse({
      exchange: exchange({
        url: 'https://example.com/dictionary',
        responseHeaders: [
          { name: 'Use-As-Dictionary', value: 'match="/*"' },
          { name: 'Cache-Control', value: cacheControl },
        ],
      }),
      decodedBytes: dictionaryBytes,
    });
    assert.equal(status(result, 'DICT_CACHEABLE').status, expected, cacheControl);
  }
});

test('a short but fresh linked dictionary remains currently usable', async () => {
  const result = await validateDictionaryResponse({
    exchange: exchange({
      url: 'https://example.com/dictionary',
      responseHeaders: [
        { name: 'Use-As-Dictionary', value: 'match="/assets/*"' },
        { name: 'Cache-Control', value: 'max-age=60' },
      ],
    }),
    decodedBytes: dictionaryBytes,
    linkedFromUrl: 'https://example.com/assets/app.js',
  });

  assert.equal(status(result, 'DICT_CACHEABLE').status, 'warn');
  assert.equal(status(result, 'LINK_REL_DICTIONARY').status, 'pass');
});

test('linked dictionary freshness uses the supplied observation time', async () => {
  const nowMs = Date.parse('2026-07-25T12:00:00Z');
  const result = await validateDictionaryResponse({
    exchange: exchange({
      url: 'https://example.com/dictionary',
      responseHeaders: [
        { name: 'Use-As-Dictionary', value: 'match="/assets/*"' },
        {
          name: 'Date',
          value: new Date(nowMs - 24 * 60 * 60 * 1000).toUTCString(),
        },
        { name: 'Cache-Control', value: 'max-age=60' },
      ],
    }),
    decodedBytes: dictionaryBytes,
    linkedFromUrl: 'https://example.com/assets/app.js',
    nowMs,
  });

  assert.equal(status(result, 'LINK_REL_DICTIONARY').status, 'warn');
});

function compressedHeaders(
  overrides: readonly HeaderField[] = [],
): readonly HeaderField[] {
  return [
    { name: 'Content-Encoding', value: 'dcb' },
    {
      name: 'Vary',
      value: 'accept-encoding, available-dictionary, dictionary-id',
    },
    ...overrides,
  ];
}

test('validateCompressedResponse passes a complete same-origin response', async () => {
  const result = await validateCompressedResponse({
    exchange: exchange({
      responseHeaders: compressedHeaders(),
      body: framedBody('dcb'),
    }),
    dictionary: metadata(),
    context: {
      pageUrl: 'https://example.com/page',
      credentialsMode: 'same-origin',
    },
  });

  assert.deepEqual(result.findings, []);
  assert.ok(result.checks.every((check) => check.status === 'pass'));
});

test('validateCompressedResponse separates missing and stacked Content-Encoding', async () => {
  const cases = [
    {
      name: 'missing',
      headers: [{ name: 'Vary', value: '*' }],
      expected: ['CE_IS_DICTIONARY_ENCODING'],
    },
    {
      name: 'stacked',
      headers: [
        { name: 'Content-Encoding', value: 'dcb, gzip' },
        { name: 'Vary', value: '*' },
      ],
      expected: ['CE_IS_DICTIONARY_ENCODING', 'CE_NOT_STACKED'],
    },
  ] as const;

  for (const item of cases) {
    const result = await validateCompressedResponse({
      exchange: exchange({ responseHeaders: item.headers }),
      dictionary: metadata({ id: '' }),
    });
    assert.deepEqual(findingCodes(result), item.expected, item.name);
  }
});

test('Vary requirements apply only when an opaque intermediary can reuse the response', async () => {
  for (const directive of ['no-store', 'no-cache', 'private'] as const) {
    const result = await validateCompressedResponse({
      exchange: exchange({
        responseHeaders: [
          { name: 'Content-Encoding', value: 'dcb' },
          { name: 'Cache-Control', value: directive },
        ],
      }),
      dictionary: metadata(),
    });
    for (const check of [
      'VARY_ACCEPT_ENCODING',
      'VARY_AVAILABLE_DICTIONARY',
    ] as const) {
      assert.equal(
        status(result, check).status,
        'not-applicable',
        `${directive}: ${check}`,
      );
      assert.equal(
        findingCodes(result).includes(check),
        false,
        `${directive}: ${check}`,
      );
    }
  }
});

test('available-dictionary Vary is sufficient when the dictionary declares an id', async () => {
  const result = await validateCompressedResponse({
    exchange: exchange({
      responseHeaders: [
        { name: 'Content-Encoding', value: 'dcb' },
        {
          name: 'Vary',
          value: 'accept-encoding, available-dictionary',
        },
      ],
    }),
    dictionary: metadata(),
  });

  assert.deepEqual(findingCodes(result), []);
  assert.equal(status(result, 'VARY_ACCEPT_ENCODING').status, 'pass');
  assert.equal(status(result, 'VARY_AVAILABLE_DICTIONARY').status, 'pass');
});

test('s-maxage makes a response cacheable for Vary validation', async () => {
  const result = await validateCompressedResponse({
    exchange: exchange({
      status: 302,
      responseHeaders: [
        { name: 'Content-Encoding', value: 'dcb' },
        { name: 'Cache-Control', value: 's-maxage=60' },
      ],
    }),
    dictionary: metadata({ id: '' }),
  });

  assert.equal(status(result, 'VARY_ACCEPT_ENCODING').status, 'fail');
  assert.equal(status(result, 'VARY_AVAILABLE_DICTIONARY').status, 'fail');
});

test('public makes an otherwise non-cacheable status subject to Vary', async () => {
  const result = await validateCompressedResponse({
    exchange: exchange({
      status: 302,
      responseHeaders: [
        { name: 'Content-Encoding', value: 'dcb' },
        { name: 'Cache-Control', value: 'public' },
      ],
    }),
    dictionary: metadata({ id: '' }),
  });

  assert.equal(status(result, 'VARY_ACCEPT_ENCODING').status, 'fail');
  assert.equal(status(result, 'VARY_AVAILABLE_DICTIONARY').status, 'fail');
});

test('qualified private and no-cache directives remain subject to Vary', async () => {
  for (const directive of [
    'private="set-cookie"',
    'no-cache="set-cookie"',
  ] as const) {
    const result = await validateCompressedResponse({
      exchange: exchange({
        status: 302,
        responseHeaders: [
          { name: 'Content-Encoding', value: 'dcb' },
          { name: 'Cache-Control', value: `${directive}, max-age=60` },
        ],
      }),
      dictionary: metadata({ id: '' }),
    });

    assert.equal(
      status(result, 'VARY_ACCEPT_ENCODING').status,
      'fail',
      directive,
    );
    assert.equal(
      status(result, 'VARY_AVAILABLE_DICTIONARY').status,
      'fail',
      directive,
    );
  }
});

test('validateCompressedResponse checks secure context and CORS readability', async () => {
  const cases: readonly {
    readonly name: string;
    readonly url: string;
    readonly request?: readonly HeaderField[];
    readonly response?: readonly HeaderField[];
    readonly context?: {
      readonly pageUrl: string;
      readonly credentialsMode: 'omit' | 'same-origin' | 'include';
    };
    readonly expectedCors: string;
  }[] = [
    {
      name: 'missing context',
      url: 'https://example.com/assets/app.js',
      expectedCors: 'skip',
    },
    {
      name: 'cross-origin wildcard',
      url: 'https://api.example/assets/app.js',
      response: [{ name: 'Access-Control-Allow-Origin', value: '*' }],
      context: {
        pageUrl: 'https://page.example/',
        credentialsMode: 'omit',
      },
      expectedCors: 'pass',
    },
    {
      name: 'credentialed wildcard',
      url: 'https://api.example/assets/app.js',
      response: [{ name: 'Access-Control-Allow-Origin', value: '*' }],
      context: {
        pageUrl: 'https://page.example/',
        credentialsMode: 'include',
      },
      expectedCors: 'fail',
    },
    {
      name: 'credentialed exact',
      url: 'https://api.example/assets/app.js',
      response: [
        {
          name: 'Access-Control-Allow-Origin',
          value: 'https://page.example',
        },
        { name: 'Access-Control-Allow-Credentials', value: 'true' },
      ],
      context: {
        pageUrl: 'https://page.example/',
        credentialsMode: 'include',
      },
      expectedCors: 'pass',
    },
    {
      name: 'no-cors mode',
      url: 'https://example.com/assets/app.js',
      request: [{ name: 'Sec-Fetch-Mode', value: 'no-cors' }],
      context: {
        pageUrl: 'https://example.com/',
        credentialsMode: 'same-origin',
      },
      expectedCors: 'fail',
    },
  ];

  for (const item of cases) {
    const result = await validateCompressedResponse({
      exchange: exchange({
        url: item.url,
        ...(item.request === undefined ? {} : { requestHeaders: item.request }),
        responseHeaders: compressedHeaders(item.response),
      }),
      dictionary: metadata(),
      ...(item.context === undefined ? {} : { context: item.context }),
    });
    assert.equal(status(result, 'CORS_READABLE').status, item.expectedCors, item.name);
  }

  const insecure = await validateCompressedResponse({
    exchange: exchange({
      url: 'http://example.com/assets/app.js',
      responseHeaders: compressedHeaders(),
    }),
    dictionary: metadata(),
  });
  assert.equal(status(insecure, 'RESPONSE_SECURE_CONTEXT').status, 'fail');
});

test('CORS_READABLE requires evidence for a cross-origin HTTP dictionary', async () => {
  const pageUrl = 'https://page.example/';
  const dictionaryUrl = 'https://dictionary.example/dictionary';
  const httpDictionary: DictionaryMetadata = {
    ...metadata({ url: dictionaryUrl }),
    source: { kind: 'http', url: dictionaryUrl },
  };
  const resource = exchange({
    url: 'https://resource.example/app.js',
    responseHeaders: compressedHeaders([
      { name: 'Access-Control-Allow-Origin', value: 'https://page.example' },
    ]),
  });
  const baseContext = {
    pageUrl,
    credentialsMode: 'omit' as const,
  };

  const missing = await validateCompressedResponse({
    exchange: resource,
    dictionary: httpDictionary,
    context: baseContext,
  });
  assert.equal(status(missing, 'CORS_READABLE').status, 'skip');
  assert.match(
    status(missing, 'CORS_READABLE').skipReason ?? '',
    /dictionary response was not supplied/,
  );

  const unreadable = await validateCompressedResponse({
    exchange: resource,
    dictionary: httpDictionary,
    context: {
      ...baseContext,
      dictionaryExchange: exchange({ url: dictionaryUrl }),
    },
  });
  assert.equal(status(unreadable, 'CORS_READABLE').status, 'fail');
  assert.match(unreadable.findings[0]?.message ?? '', /Dictionary/);

  const readable = await validateCompressedResponse({
    exchange: resource,
    dictionary: httpDictionary,
    context: {
      ...baseContext,
      dictionaryExchange: exchange({
        url: dictionaryUrl,
        responseHeaders: [
          {
            name: 'Access-Control-Allow-Origin',
            value: 'https://page.example',
          },
        ],
      }),
    },
  });
  assert.equal(status(readable, 'CORS_READABLE').status, 'pass');
});

function crossInput(overrides: Partial<Parameters<typeof validateCrossRequest>[0]> = {}) {
  const positive = exchange({
    responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
    body: framedBody('dcb'),
  });
  const negative = exchange({
    requestHeaders: [{ name: 'Accept-Encoding', value: 'gzip, br' }],
    body: new Uint8Array(1000),
  });
  const forgedHash = exchange({
    requestHeaders: [
      { name: 'Dictionary-ID', value: '"dict-1"' },
      { name: 'Available-Dictionary', value: ':AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=:' },
    ],
  });
  const selfDictionary = exchange({
    responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
    body: framedBody('dcb'),
  });
  const safeProbe = exchange({
    requestHeaders: [
      { name: 'Sec-Fetch-Site', value: 'cross-site' },
      { name: 'Sec-Fetch-Mode', value: 'cors' },
      { name: 'Origin', value: 'https://page.example' },
    ],
    responseHeaders: [{ name: 'Access-Control-Allow-Origin', value: '*' }],
  });
  const protocolRuns = [
    exchange({
      protocol: 'http/1.1',
      responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
    }),
    exchange({
      protocol: 'h2',
      responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
    }),
  ];
  const repeats = [
    exchange({
      responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
      body: framedBody('dcb'),
    }),
    exchange({
      responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
      body: framedBody('dcb'),
    }),
  ];

  return {
    positive,
    negative,
    forgedHash,
    selfDictionary,
    destinationProbes: [safeProbe],
    protocolRuns,
    repeats,
    dictionary: metadata({ byteLength: 1000 }),
    ...overrides,
  };
}

test('validateCrossRequest passes a complete consistent request matrix', async () => {
  const result = await validateCrossRequest(crossInput());
  assert.deepEqual(result.findings, []);
  assert.ok(result.checks.every((check) => check.status === 'pass'));
});

test('validateCrossRequest skips every optional check when evidence is absent', async () => {
  const base = crossInput();
  const result = await validateCrossRequest({
    positive: base.positive,
    dictionary: base.dictionary,
  });

  assert.ok(result.checks.every((check) => check.status === 'skip'));
  assert.ok(result.checks.every((check) => check.skipReason));
});

test('validateCrossRequest catches a dictionary encoding not offered by the negative request', async () => {
  const result = await validateCrossRequest(
    crossInput({
      negative: exchange({
        requestHeaders: [{ name: 'Accept-Encoding', value: 'gzip, br' }],
        responseHeaders: [{ name: 'Content-Encoding', value: 'dcz' }],
        body: new Uint8Array(1000),
      }),
    }),
  );
  assert.equal(status(result, 'CE_ONLY_IF_OFFERED').status, 'fail');
  assert.deepEqual(findingCodes(result), ['CE_ONLY_IF_OFFERED']);
});

test('negative Accept-Encoding honours quality parameters and wildcard exclusions', async () => {
  const offered = await validateCrossRequest(
    crossInput({
      negative: exchange({
        requestHeaders: [{ name: 'Accept-Encoding', value: 'dcb;q=0.5' }],
      }),
    }),
  );
  assert.equal(status(offered, 'CE_ONLY_IF_OFFERED').status, 'skip');

  const excluded = await validateCrossRequest(
    crossInput({
      negative: exchange({
        requestHeaders: [
          { name: 'Accept-Encoding', value: '*;q=1, dcb;q=0, dcz;q=0' },
        ],
        responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
      }),
    }),
  );
  assert.equal(status(excluded, 'CE_ONLY_IF_OFFERED').status, 'fail');
});

test('negative Accept-Encoding evaluates the returned dictionary coding', async () => {
  for (const item of [
    {
      name: 'other dictionary coding remains offered',
      acceptEncoding: 'dcb;q=1, dcz;q=0',
      contentEncoding: 'dcz',
    },
    {
      name: 'explicit exclusion overrides wildcard',
      acceptEncoding: '*;q=1, dcb;q=0',
      contentEncoding: 'dcb',
    },
  ] as const) {
    const result = await validateCrossRequest(
      crossInput({
        negative: exchange({
          requestHeaders: [
            { name: 'Accept-Encoding', value: item.acceptEncoding },
          ],
          responseHeaders: [
            { name: 'Content-Encoding', value: item.contentEncoding },
          ],
        }),
      }),
    );
    assert.equal(
      status(result, 'CE_ONLY_IF_OFFERED').status,
      'fail',
      item.name,
    );
  }
});

test('validateCrossRequest catches a forged Dictionary-ID accepted in place of its hash', async () => {
  const result = await validateCrossRequest(
    crossInput({
      forgedHash: exchange({
        requestHeaders: [
          { name: 'Dictionary-ID', value: '"dict-1"' },
          {
            name: 'Available-Dictionary',
            value: ':AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=:',
          },
        ],
        responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
      }),
    }),
  );
  assert.equal(status(result, 'ID_TRUST_REQUIRES_HASH').status, 'fail');
  assert.deepEqual(findingCodes(result), ['ID_TRUST_REQUIRES_HASH']);
});

test('validateCrossRequest skips forged-hash conclusions for invalid probe evidence', async () => {
  const cases: readonly {
    readonly name: string;
    readonly requestHeaders: readonly HeaderField[];
  }[] = [
    { name: 'missing headers', requestHeaders: [] },
    {
      name: 'wrong id',
      requestHeaders: [
        { name: 'Dictionary-ID', value: '"other-id"' },
        {
          name: 'Available-Dictionary',
          value: ':AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=:',
        },
      ],
    },
    {
      name: 'malformed digest',
      requestHeaders: [
        { name: 'Dictionary-ID', value: '"dict-1"' },
        { name: 'Available-Dictionary', value: 'not-a-byte-sequence' },
      ],
    },
    {
      name: 'known digest',
      requestHeaders: [
        { name: 'Dictionary-ID', value: '"dict-1"' },
        {
          name: 'Available-Dictionary',
          value: `:${Buffer.from(sha256(dictionaryBytes)).toString('base64')}:`,
        },
      ],
    },
  ];

  for (const item of cases) {
    const result = await validateCrossRequest(
      crossInput({
        forgedHash: exchange({
          requestHeaders: item.requestHeaders,
          responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
        }),
      }),
    );
    assert.equal(
      status(result, 'ID_TRUST_REQUIRES_HASH').status,
      'skip',
      item.name,
    );
    assert.ok(status(result, 'ID_TRUST_REQUIRES_HASH').skipReason);
  }
});

test('validateCrossRequest warns when the self-dictionary response is not a strong delta', async () => {
  const result = await validateCrossRequest(
    crossInput({
      selfDictionary: exchange({
        responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
        body: new Uint8Array(900),
      }),
    }),
  );
  assert.equal(status(result, 'SELF_DICTIONARY_DELTA').status, 'warn');
  assert.deepEqual(findingCodes(result), ['SELF_DICTIONARY_DELTA']);
});

test('self-dictionary delta uses a clean baseline when the negative probe returns a dictionary coding', async () => {
  const result = await validateCrossRequest(
    crossInput({
      negative: exchange({
        requestHeaders: [{ name: 'Accept-Encoding', value: 'gzip, br' }],
        responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
        body: framedBody('dcb'),
      }),
      plainCompressed: exchange({
        requestHeaders: [{ name: 'Accept-Encoding', value: 'gzip, br, zstd' }],
        responseHeaders: [{ name: 'Content-Encoding', value: 'br' }],
        body: new Uint8Array(1000),
      }),
    }),
  );

  assert.equal(status(result, 'CE_ONLY_IF_OFFERED').status, 'fail');
  assert.equal(status(result, 'SELF_DICTIONARY_DELTA').status, 'pass');

  const withoutCleanBaseline = await validateCrossRequest(
    crossInput({
      negative: exchange({
        requestHeaders: [{ name: 'Accept-Encoding', value: 'gzip, br' }],
        responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
        body: framedBody('dcb'),
      }),
    }),
  );
  assert.equal(
    status(withoutCleanBaseline, 'SELF_DICTIONARY_DELTA').status,
    'skip',
  );
});

test('self-dictionary delta requires matching metadata and valid framing', async () => {
  const wrongHash = await validateCrossRequest(
    crossInput({
      selfDictionary: exchange({
        responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
        body: framedBody('dcb', sha256(Uint8Array.of(9))),
      }),
    }),
  );
  assert.equal(status(wrongHash, 'SELF_DICTIONARY_DELTA').status, 'warn');

  const invalidFrame = await validateCrossRequest(
    crossInput({
      selfDictionary: exchange({
        responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
        body: Uint8Array.of(1, 2, 3),
      }),
    }),
  );
  assert.equal(status(invalidFrame, 'SELF_DICTIONARY_DELTA').status, 'warn');

  const uncovered = await validateCrossRequest(
    crossInput({
      dictionary: {
        ...metadata({ byteLength: 1000 }),
        useAsDictionary: {
          match: '/other/*',
          matchDest: [],
          id: 'dict-1',
          type: 'raw',
          unknownMembers: [],
        },
      },
    }),
  );
  assert.equal(status(uncovered, 'SELF_DICTIONARY_DELTA').status, 'skip');
  assert.ok(status(uncovered, 'SELF_DICTIONARY_DELTA').skipReason);
});

test('validateCrossRequest applies the Sec-Fetch algorithm to cross-origin probes', async () => {
  const unsafe = exchange({
    requestHeaders: [
      { name: 'Sec-Fetch-Site', value: 'cross-site' },
      { name: 'Sec-Fetch-Mode', value: 'no-cors' },
    ],
    responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
  });
  const result = await validateCrossRequest(
    crossInput({ destinationProbes: [unsafe] }),
  );

  assert.equal(status(result, 'SEC_FETCH_CROSS_ORIGIN').status, 'warn');
  assert.deepEqual(findingCodes(result), ['SEC_FETCH_CROSS_ORIGIN']);

  const informational = await validateCrossRequest(
    crossInput({
      destinationProbes: [unsafe],
      crossOriginProbeSeverity: 'info',
    }),
  );
  assert.equal(
    status(informational, 'SEC_FETCH_CROSS_ORIGIN').status,
    'pass',
  );
  assert.equal(informational.findings[0]?.severity, 'info');
  assert.match(informational.findings[0]?.detail ?? '', /synthetic probe/u);
});

test('validateCrossRequest reports protocol negotiation mismatches', async () => {
  const result = await validateCrossRequest(
    crossInput({
      protocolRuns: [
        exchange({
          protocol: 'http/1.1',
          responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
        }),
        exchange({
          protocol: 'h2',
          responseHeaders: [{ name: 'Content-Encoding', value: 'gzip' }],
        }),
      ],
    }),
  );

  assert.equal(status(result, 'PROTOCOL_PARITY').status, 'warn');
  assert.deepEqual(findingCodes(result), ['PROTOCOL_PARITY']);
});

test('validateCrossRequest reports fleet dictionary digest mismatches', async () => {
  const otherHash = sha256(Uint8Array.of(9));
  const result = await validateCrossRequest(
    crossInput({
      repeats: [
        exchange({
          responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
          body: framedBody('dcb'),
        }),
        exchange({
          responseHeaders: [{ name: 'Content-Encoding', value: 'dcb' }],
          body: framedBody('dcb', otherHash),
        }),
      ],
    }),
  );

  assert.equal(status(result, 'FLEET_CONSISTENCY').status, 'warn');
  assert.deepEqual(findingCodes(result), ['FLEET_CONSISTENCY']);
});

test('every HTTP conformance finding carries its check id and RFC citation', async () => {
  const result = await validateCompressedResponse({
    exchange: exchange({
      url: 'http://example.com/app.js',
      responseHeaders: [
        { name: 'Content-Encoding', value: 'dcb, gzip' },
      ],
    }),
    dictionary: metadata(),
    context: {
      pageUrl: 'https://page.example',
      credentialsMode: 'include',
    },
  });

  for (const item of result.findings) {
    assert.equal(item.kind, 'conformance');
    if (item.kind !== 'conformance') continue;
    assert.equal(item.code, item.check);
    assert.equal(item.rfc.rfc, 'RFC 9842');
    assert.match(item.rfc.url, /rfc9842/);
  }
});
