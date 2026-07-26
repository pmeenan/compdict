import {
  CHECK_IDS,
  analyseContentEncoding,
  cite,
  destinationToSecFetchDest,
  digestsEqual,
  getAll,
  getCheck,
  parseAvailableDictionary,
  parseDictionaryId,
  parseLink,
  parseUseAsDictionary,
  requestMatchesDictionary,
  responseFreshnessIssue,
  sha256,
  splitListField,
  validateCompressedResponse,
  validateCrossRequest,
  validateDictionaryResponse,
  validateStream,
} from '@compdict/core';
import type {
  CheckId,
  ConformanceFinding,
  DictionaryMetadata,
  HeaderField,
  HttpExchange,
  LoadedDictionary,
  OperationalFinding,
  SavingsReport,
} from '@compdict/core';
import { loadZstdDecoder } from '@compdict/core/codec/zstd';
import {
  brotliDecompressSync,
  gunzipSync,
  inflateSync,
} from 'node:zlib';
import { openTransport } from '../transport/index.js';
import type { Transport } from '../transport/types.js';
import { buildRequestHeaders } from '../request/headers.js';
import type { CommandResult, ValidateOptions } from './types.js';
import {
  checkFragment,
  errorDetail,
  exchangeJson,
  finishCommand,
  fragmentForConformance,
  fragmentForOperational,
  localDictionaryMetadata,
  operationalFinding,
  readBytes,
} from './helpers.js';
import type { ReportFragment } from './helpers.js';

interface Discovery {
  readonly dictionary: LoadedDictionary;
  readonly exchange: HttpExchange | null;
  readonly linkedFromUrl?: string;
  readonly localBytes?: Uint8Array;
}

interface ProtocolRun {
  readonly protocol: 'http/1.1' | 'h2';
  readonly positives: readonly HttpExchange[];
  readonly negative: HttpExchange;
  readonly forgedHash?: HttpExchange;
  readonly unsafeDestination: HttpExchange;
}

const STREAM_CHECKS = CHECK_IDS.filter(
  (id) => getCheck(id).scope === 'stream',
);
const MAX_DECODED_DICTIONARY_BYTES = 512 * 1024 * 1024;
const DICTIONARY_RESPONSE_CHECKS = CHECK_IDS.filter(
  (id) => getCheck(id).scope === 'dictionary-response',
);
const COMPRESSED_RESPONSE_CHECKS = CHECK_IDS.filter(
  (id) => getCheck(id).scope === 'compressed-response',
);
const DOWNSTREAM_DICTIONARY_CHECKS = CHECK_IDS.filter((id) => {
  const scope = getCheck(id).scope;
  return scope === 'compressed-response' ||
    scope === 'cross-request' ||
    scope === 'stream';
});
const DEPENDENT_NO_DICTIONARY_CHECKS = CHECK_IDS.filter((id) => {
  const scope = getCheck(id).scope;
  return scope === 'dictionary-response' ||
    scope === 'compressed-response' ||
    scope === 'cross-request' ||
    scope === 'stream' ||
    scope === 'pipeline';
});

export async function runValidate(
  options: ValidateOptions,
): Promise<CommandResult> {
  const fragments: ReportFragment[] = [];
  const captured: HttpExchange[] = [];
  const negotiationExchanges: HttpExchange[] = [];
  let dictionaryUrl: string | null = options.dictionaryUrl ?? null;
  let requestCheckMetadata: DictionaryMetadata | null = null;
  let requestChecksAdded = false;
  let savings: SavingsReport | undefined;
  const addRequestChecks = (): void => {
    if (requestChecksAdded) return;
    fragments.push(
      requestSelfChecks(requestCheckMetadata, negotiationExchanges),
    );
    requestChecksAdded = true;
  };

  try {
    const resourceUrl = new URL(options.url).href;
    if (options.protocols.length === 0) {
      throw new RangeError('At least one protocol is required');
    }
    if (!Number.isSafeInteger(options.repeat) || options.repeat < 1) {
      throw new RangeError('repeat must be a positive safe integer');
    }
    const discovery = await discoverDictionaryAcrossProtocols(
      resourceUrl,
      options,
      captured,
    );
    if (discovery === null) {
      addRequestChecks();
      const reason =
        'No dictionary was supplied or discovered from the resource or its first compression-dictionary link';
      fragments.push(
        fragmentForOperational(
          operationalFinding(
            'NO_DICTIONARY',
            'input',
            'No dictionary was available to test',
            {
              detail: reason,
              remediation: 'Pass --dictionary or --dictionary-file',
              url: resourceUrl,
            },
          ),
        ),
        skipChecks(DEPENDENT_NO_DICTIONARY_CHECKS, reason),
      );
      return finishCommand({
        target: {
          kind: 'http',
          url: resourceUrl,
          dictionaryUrl: null,
          protocols: options.protocols,
        },
        fragments,
        options,
        ...(options.verbose
          ? { exchanges: captured.map(exchangeJson) }
          : {}),
      });
    }

    let dictionary = discovery.dictionary;
    let originDictionaryHash: Uint8Array | undefined;
    let dictionaryValidation:
      Awaited<ReturnType<typeof validateDictionaryResponse>> | undefined;
    dictionaryUrl = discovery.dictionary.metadata.url;
    if (discovery.exchange === null) {
      fragments.push(skipChecks(
        DICTIONARY_RESPONSE_CHECKS,
        'Local dictionary bytes were supplied; no origin dictionary response was fetched',
      ));
    } else {
      const validation = await validateDictionaryResponse({
        exchange: discovery.exchange,
        decodedBytes: discovery.dictionary.bytes,
        nowMs: Date.now(),
        ...(discovery.linkedFromUrl === undefined
          ? {}
          : { linkedFromUrl: discovery.linkedFromUrl }),
      });
      fragments.push({
        findings: validation.findings,
        checks: validation.checks,
      });
      dictionaryValidation = validation;
      originDictionaryHash = validation.metadata.hash;
      dictionary = {
        bytes: discovery.localBytes ?? discovery.dictionary.bytes,
        metadata:
          discovery.localBytes === undefined ||
          options.dictionaryFile === undefined
            ? validation.metadata
            : localMetadataWithOrigin(
                discovery.localBytes,
                validation.metadata,
              ),
      };
    }
    requestCheckMetadata = dictionary.metadata;

    fragments.push(
      pipelineDictionaryCheck(
        options.dictionaryFile,
        options.dictionaryUrl,
        discovery.localBytes,
        originDictionaryHash,
      ),
    );

    const pipelineIssue = pipelineDictionaryIssue(
      options.dictionaryFile,
      options.dictionaryUrl,
      discovery.localBytes,
      originDictionaryHash,
    );
    const unusableReason =
      pipelineIssue ??
      (discovery.exchange === null || dictionaryValidation === undefined
        ? null
        : dictionaryUsabilityIssue(
            dictionaryValidation,
            discovery.exchange,
            resourceUrl,
            options.dest ?? '',
          ));
    if (unusableReason !== null) {
      if (
        pipelineIssue === null &&
        dictionaryValidation?.findings.length === 0
      ) {
        fragments.push(
          fragmentForOperational(
            operationalFinding(
              'DICTIONARY_NOT_USABLE',
              'input',
              'The selected dictionary cannot be used for this request',
              {
                detail: unusableReason,
                remediation:
                  'Choose a fresh dictionary whose match and match-dest cover the resource',
                ...(dictionaryUrl === null ? {} : { url: dictionaryUrl }),
              },
            ),
          ),
        );
      }
      addRequestChecks();
      fragments.push(skipChecks(DOWNSTREAM_DICTIONARY_CHECKS, unusableReason));
      return finishCommand({
        target: {
          kind: 'http',
          url: resourceUrl,
          dictionaryUrl,
          protocols: options.protocols,
        },
        fragments,
        options,
        ...(options.verbose
          ? { exchanges: captured.map(exchangeJson) }
          : {}),
      });
    }
    if (options.insecure === true) {
      fragments.push(
        fragmentForOperational(
          operationalFinding(
            'TLS_VERIFICATION_DISABLED',
            'tls',
            'TLS certificate verification is disabled',
            {
              severity: 'warning',
              detail: 'The --insecure option was used',
              remediation:
                'Remove --insecure after installing the correct trust chain',
              url: resourceUrl,
            },
          ),
        ),
      );
    }

    const original =
      options.expectFile === undefined
        ? undefined
        : await readBytes(options.expectFile);
    const protocolRuns: ProtocolRun[] = [];
    for (const protocol of options.protocols) {
      try {
        const run = await runProtocolMatrix(
          protocol,
          resourceUrl,
          dictionary,
          options,
          captured,
          negotiationExchanges,
        );
        protocolRuns.push(run);
      } catch (error) {
        fragments.push(
          fragmentForOperational(
            operationalFinding(
              'REQUEST_FAILED',
              transportErrorCategory(error),
              `Could not complete the ${protocol} request matrix`,
              {
                detail: errorDetail(error),
                remediation:
                  'Check the origin, selected protocol, TLS settings, and timeout',
                url: resourceUrl,
              },
            ),
          ),
        );
      }
    }
    addRequestChecks();

    const parityRuns = protocolRuns
      .map((run) => run.positives[0])
      .filter((exchange): exchange is HttpExchange => exchange !== undefined);
    for (const [runIndex, run] of protocolRuns.entries()) {
      const positive = run.positives[0]!;
      const contentEncoding = analyseContentEncoding(
        positive.response.headers,
      );
      const encoding = contentEncoding.dictionaryEncoding;
      const containsDictionaryCoding = contentEncoding.codings.some(
        (coding) => coding === 'dcb' || coding === 'dcz',
      );
      if (!containsDictionaryCoding) {
        fragments.push(
          fragmentForOperational(
            operationalFinding(
              'DICTIONARY_ENCODING_NOT_OBSERVED',
              'input',
              `The ${run.protocol} positive probe returned no dictionary encoding`,
              {
                detail:
                  'RFC 9842 permits an origin to return an identity response, so this is not a conformance failure',
                remediation:
                  'Enable dcb or dcz on the origin to exercise the compressed-response and stream checks',
                url: resourceUrl,
              },
            ),
          ),
          skipChecks(
            COMPRESSED_RESPONSE_CHECKS,
            'The positive probe returned no dictionary-compressed response',
          ),
          skipChecks(
            STREAM_CHECKS,
            'The response did not contain exactly one dcb or dcz Content-Encoding',
          ),
        );
      } else {
        const compressed = await validateCompressedResponse({
          exchange: positive,
          dictionary: dictionary.metadata,
          ...(options.pageUrl === undefined
            ? {}
            : {
                context: {
                  pageUrl: options.pageUrl,
                  credentialsMode: options.credentialsMode ?? 'same-origin',
                  ...(discovery.exchange === null
                    ? {}
                    : { dictionaryExchange: discovery.exchange }),
                },
              }),
        });
        fragments.push({
          findings: compressed.findings,
          checks: compressed.checks,
        });
        if (encoding === null) {
          fragments.push(
            skipChecks(
              STREAM_CHECKS,
              'Stream checks require exactly one dcb or dcz Content-Encoding',
            ),
          );
        } else {
          const stream = await validateStream({
            stream: positive.response.body,
            dictionary: dictionary.bytes,
            expectedEncoding: encoding,
            ...(original === undefined ? {} : { original }),
          });
          fragments.push({ findings: stream.findings, checks: stream.checks });
        }
      }

      const cross = await validateCrossRequest({
        positive,
        negative: run.negative,
        ...(run.forgedHash === undefined
          ? {}
          : { forgedHash: run.forgedHash }),
        repeats: run.positives,
        ...(runIndex === 0 ? { protocolRuns: parityRuns } : {}),
        destinationProbes: [run.unsafeDestination],
        ...(encoding !== null &&
        isSelfDictionary(dictionary.metadata, resourceUrl)
          ? { selfDictionary: positive }
          : {}),
        dictionary: dictionary.metadata,
      });
      fragments.push({ findings: cross.findings, checks: cross.checks });
    }

    const firstRun = protocolRuns[0];
    if (firstRun !== undefined) {
      const positive = firstRun.positives[0]!;
      savings = observedSavings(positive, firstRun.negative, original);
    }

    return finishCommand({
      target: {
        kind: 'http',
        url: resourceUrl,
        dictionaryUrl,
        protocols: options.protocols,
      },
      fragments,
      options,
      ...(savings === undefined ? {} : { savings }),
      ...(options.verbose
        ? { exchanges: captured.map(exchangeJson) }
        : {}),
    });
  } catch (error) {
    addRequestChecks();
    fragments.push(
      fragmentForOperational(
        operationalFinding(
          'VALIDATION_FAILED',
          transportErrorCategory(error),
          'Could not complete validation',
          {
            detail: errorDetail(error),
            remediation:
              'Check the URL, files, protocol options, and network connectivity',
            url: options.url,
          },
        ),
      ),
    );
    return finishCommand({
      target: {
        kind: 'http',
        url: safeAbsoluteUrl(options.url),
        dictionaryUrl,
        protocols: options.protocols,
      },
      fragments,
      options,
      ...(options.verbose
        ? { exchanges: captured.map(exchangeJson) }
        : {}),
    });
  }
}

async function discoverDictionaryAcrossProtocols(
  resourceUrl: string,
  options: ValidateOptions,
  captured: HttpExchange[],
): Promise<Discovery | null> {
  const localBytes =
    options.dictionaryFile === undefined
      ? undefined
      : await readBytes(options.dictionaryFile);
  let lastError: unknown;
  for (const protocol of options.protocols) {
    try {
      const discovery = await discoverDictionary(
        resourceUrl,
        protocol,
        options,
        captured,
        localBytes,
      );
      if (discovery !== null) return discovery;
    } catch (error) {
      lastError = error;
    }
  }
  if (lastError instanceof Error) throw lastError;
  if (lastError !== undefined) {
    throw new Error('Dictionary discovery failed with a non-Error value');
  }
  return null;
}

async function discoverDictionary(
  resourceUrl: string,
  protocol: 'http/1.1' | 'h2',
  options: ValidateOptions,
  captured: HttpExchange[],
  localBytes: Uint8Array | undefined,
): Promise<Discovery | null> {
  if (options.dictionaryUrl === undefined && localBytes !== undefined) {
    return {
      dictionary: {
        bytes: localBytes,
        metadata: localDictionaryMetadata(localBytes, options.dictionaryFile!),
      },
      exchange: null,
      localBytes,
    };
  }

  if (options.dictionaryUrl !== undefined) {
    const dictionaryUrl = new URL(options.dictionaryUrl, resourceUrl).href;
    const exchange = await fetchPlain(protocol, dictionaryUrl, options);
    captured.push(exchange);
    const bytes = await decodeRepresentation(exchange);
    return {
      dictionary: {
        bytes,
        metadata: provisionalHttpMetadata(bytes, dictionaryUrl),
      },
      exchange,
      ...(localBytes === undefined ? {} : { localBytes }),
    };
  }

  const resource = await fetchPlain(protocol, resourceUrl, options);
  captured.push(resource);
  const resourceBytes = await decodeRepresentation(resource);
  const rawUseAsDictionary = getAll(
    resource.response.headers,
    'use-as-dictionary',
  );
  if (options.selfDictionary !== false && rawUseAsDictionary.length > 0) {
    const parsed = parseUseAsDictionary(rawUseAsDictionary.join(','));
    if (
      parsed.ok &&
      requestMatchesDictionary({
        dictionary: parsed.value,
        dictionaryUrl: resourceUrl,
        requestUrl: resourceUrl,
        requestDestination: options.dest ?? '',
      })
    ) {
      return {
        dictionary: {
          bytes: resourceBytes,
          metadata: provisionalHttpMetadata(resourceBytes, resourceUrl),
        },
        exchange: resource,
      };
    }
  }

  if (options.followDictionaryLink === false) return null;
  const link = parseLink(resource.response.headers)
    .find(({ rels }) => rels.includes('compression-dictionary'));
  if (link === undefined) return null;
  const dictionaryUrl = new URL(link.target, resourceUrl).href;
  const exchange = await fetchPlain(protocol, dictionaryUrl, options);
  captured.push(exchange);
  const bytes = await decodeRepresentation(exchange);
  return {
    dictionary: {
      bytes,
      metadata: provisionalHttpMetadata(bytes, dictionaryUrl),
    },
    exchange,
    linkedFromUrl: resourceUrl,
  };
}

async function runProtocolMatrix(
  protocol: 'http/1.1' | 'h2',
  resourceUrl: string,
  dictionary: LoadedDictionary,
  options: ValidateOptions,
  captured: HttpExchange[],
  negotiationExchanges: HttpExchange[],
): Promise<ProtocolRun> {
  const transport = await openTransport(
    protocol,
    new URL(resourceUrl).origin,
    {
      ...(options.insecure === undefined ? {} : { insecure: options.insecure }),
      ...(options.connectTo === undefined
        ? {}
        : { connectTo: options.connectTo }),
      ...(options.timeoutMs === undefined
        ? {}
        : { timeoutMs: options.timeoutMs }),
    },
  );
  try {
    const positiveHeaders = negotiationHeaders(
      resourceUrl,
      dictionary.metadata,
      options.encodings,
      options,
    );
    const positives: HttpExchange[] = [];
    for (let repetition = 0; repetition < options.repeat; repetition += 1) {
      const positive = await exchange(
        transport,
        resourceUrl,
        positiveHeaders,
        options.timeoutMs,
      );
      positives.push(positive);
      captured.push(positive);
      negotiationExchanges.push(positive);
    }
    const negative = await exchange(
      transport,
      resourceUrl,
      negotiationHeaders(resourceUrl, dictionary.metadata, [], options),
      options.timeoutMs,
    );
    captured.push(negative);
    negotiationExchanges.push(negative);
    const unsafeDestination = await exchange(
      transport,
      resourceUrl,
      buildRequestHeaders(resourceUrl, {
        offerEncodings: options.encodings,
        dictionaryHash: dictionary.metadata.hash,
        ...(dictionary.metadata.useAsDictionary?.id
          ? { dictionaryId: dictionary.metadata.useAsDictionary.id }
          : {}),
        secFetchDest: destinationToSecFetchDest(options.dest ?? ''),
        secFetchMode: 'no-cors',
        secFetchSite: 'cross-site',
        referer: 'https://cross-origin.invalid/',
      }),
      options.timeoutMs,
    );
    captured.push(unsafeDestination);
    negotiationExchanges.push(unsafeDestination);
    let forgedHash: HttpExchange | undefined;
    const dictionaryId = dictionary.metadata.useAsDictionary?.id ?? '';
    if (dictionaryId !== '') {
      const forged = dictionary.metadata.hash.slice();
      forged[0] = forged[0]! ^ 0xff;
      forgedHash = await exchange(
        transport,
        resourceUrl,
        buildRequestHeaders(resourceUrl, {
          offerEncodings: options.encodings,
          dictionaryHash: forged,
          dictionaryId,
          ...fetchContext(options, resourceUrl),
        }),
        options.timeoutMs,
      );
      captured.push(forgedHash);
      negotiationExchanges.push(forgedHash);
    }
    return {
      protocol,
      positives,
      negative,
      unsafeDestination,
      ...(forgedHash === undefined ? {} : { forgedHash }),
    };
  } finally {
    await transport.close();
  }
}

async function fetchPlain(
  protocol: 'http/1.1' | 'h2',
  url: string,
  options: ValidateOptions,
): Promise<HttpExchange> {
  const transport = await openTransport(protocol, new URL(url).origin, {
    ...(options.insecure === undefined ? {} : { insecure: options.insecure }),
    ...(options.connectTo === undefined ? {} : { connectTo: options.connectTo }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  });
  try {
    return await exchange(
      transport,
      url,
      buildRequestHeaders(url, {
        offerEncodings: [],
        ...fetchContext(options, url),
      }),
      options.timeoutMs,
    );
  } finally {
    await transport.close();
  }
}

async function exchange(
  transport: Transport,
  url: string,
  headers: readonly HeaderField[],
  timeoutMs: number | undefined,
): Promise<HttpExchange> {
  const request = { method: 'GET', url, headers } as const;
  const response = await transport.request(
    request,
    timeoutMs === undefined ? undefined : { timeoutMs },
  );
  return { request, response };
}

function negotiationHeaders(
  url: string,
  metadata: DictionaryMetadata,
  encodings: readonly ('dcb' | 'dcz')[],
  options: ValidateOptions,
): readonly HeaderField[] {
  const dictionaryId = metadata.useAsDictionary?.id ?? '';
  return buildRequestHeaders(url, {
    offerEncodings: encodings,
    dictionaryHash: metadata.hash,
    ...(dictionaryId === '' ? {} : { dictionaryId }),
    ...fetchContext(options, url),
  });
}

function fetchContext(options: ValidateOptions, targetUrl: string) {
  const pageUrl = options.pageUrl;
  const resourceOrigin = new URL(targetUrl).origin;
  const sameOrigin =
    pageUrl === undefined || new URL(pageUrl).origin === resourceOrigin;
  return {
    secFetchDest: destinationToSecFetchDest(options.dest ?? ''),
    secFetchMode: 'cors',
    secFetchSite: sameOrigin ? 'same-origin' : 'cross-site',
    ...(pageUrl === undefined
      ? {}
      : {
          origin: new URL(pageUrl).origin,
          referer: pageUrl,
        }),
  };
}

async function decodeRepresentation(exchange: HttpExchange): Promise<Uint8Array> {
  let bytes = exchange.response.body;
  const codings = splitListField(
    exchange.response.headers,
    'content-encoding',
  );
  for (const coding of [...codings].reverse()) {
    bytes = await decodeContentCoding(
      bytes,
      coding,
      MAX_DECODED_DICTIONARY_BYTES,
    );
  }
  return bytes;
}

/** @internal Exported for bounded-decoder regression tests. */
export async function decodeContentCoding(
  bytes: Uint8Array,
  coding: string,
  maxOutputBytes: number,
): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1) {
    throw new RangeError('maxOutputBytes must be a positive safe integer');
  }
  if (coding === 'identity') {
    if (bytes.byteLength > maxOutputBytes) {
      throw new RangeError('identity dictionary response exceeds the decoded size limit');
    }
    return bytes;
  }
  if (coding === 'gzip' || coding === 'x-gzip') {
    return new Uint8Array(gunzipSync(bytes, { maxOutputLength: maxOutputBytes }));
  }
  if (coding === 'deflate') {
    return new Uint8Array(inflateSync(bytes, { maxOutputLength: maxOutputBytes }));
  }
  if (coding === 'br') {
    return new Uint8Array(
      brotliDecompressSync(bytes, { maxOutputLength: maxOutputBytes }),
    );
  }
  if (coding === 'zstd') {
    const decoder = await loadZstdDecoder();
    const decoded = await decoder.decode(bytes, {
      dictionary: new Uint8Array(),
      maxOutputBytes,
    });
    if (decoded.bytesConsumed !== bytes.byteLength) {
      throw new Error('zstd dictionary response contains trailing bytes');
    }
    return decoded.output;
  }
  throw new Error(
    `Unsupported dictionary response Content-Encoding ${JSON.stringify(coding)}`,
  );
}

function dictionaryUsabilityIssue(
  validation: Awaited<ReturnType<typeof validateDictionaryResponse>>,
  exchange: HttpExchange,
  resourceUrl: string,
  requestDestination: string,
): string | null {
  const failedChecks = validation.checks
    .filter(({ status }) => status === 'fail')
    .map(({ id }) => id);
  if (failedChecks.length > 0) {
    return (
      'The dictionary failed checks required before a client can use it: ' +
      failedChecks.join(', ')
    );
  }

  const useAsDictionary = validation.metadata.useAsDictionary;
  const dictionaryUrl = validation.metadata.url;
  if (useAsDictionary === null || dictionaryUrl === null) {
    return 'The dictionary has no usable Use-As-Dictionary metadata';
  }
  if (useAsDictionary.type !== 'raw') {
    return (
      `Dictionary type ${JSON.stringify(useAsDictionary.type)} is not ` +
      'supported by compdict'
    );
  }
  if (
    !requestMatchesDictionary({
      dictionary: useAsDictionary,
      dictionaryUrl,
      requestUrl: resourceUrl,
      requestDestination,
    })
  ) {
    return 'The dictionary does not match the resource and destination under test';
  }

  return responseFreshnessIssue(exchange.response.headers, {
    nowMs: Date.now(),
  });
}

function provisionalHttpMetadata(
  bytes: Uint8Array,
  url: string,
): DictionaryMetadata {
  const hash = sha256(bytes);
  return {
    source: { kind: 'http', url },
    hash,
    hashBase64: Buffer.from(hash).toString('base64'),
    byteLength: bytes.byteLength,
    removedContentEncoding: null,
    useAsDictionary: null,
    url,
  };
}

function requestSelfChecks(
  metadata: DictionaryMetadata | null,
  exchanges: readonly HttpExchange[],
): ReportFragment {
  if (exchanges.length === 0) {
    return {
      findings: [],
      checks: [
        {
          id: 'AD_BYTE_SEQUENCE',
          status: 'skip',
          findings: [],
          skipReason: 'No dictionary negotiation request completed',
        },
        {
          id: 'AD_SINGLE_HEADER',
          status: 'skip',
          findings: [],
          skipReason: 'No dictionary negotiation request completed',
        },
        metadata?.useAsDictionary?.id
          ? {
              id: 'DID_ECHOED',
              status: 'skip',
              findings: [],
              skipReason: 'No dictionary negotiation request completed',
            }
          : {
              id: 'DID_ECHOED',
              status: 'not-applicable',
              findings: [],
              skipReason:
                'The selected dictionary has no valid non-empty stored id',
            },
      ],
    };
  }

  const availableDictionaryIssues: string[] = [];
  const singleHeaderIssues: string[] = [];
  const dictionaryIdIssues: string[] = [];
  const expectedId = metadata?.useAsDictionary?.id ?? '';
  for (const exchange of exchanges) {
    const label = `${exchange.response.protocol} ${exchange.request.url}`;
    const hashValues = getAll(
      exchange.request.headers,
      'available-dictionary',
    );
    if (hashValues.length !== 1) {
      singleHeaderIssues.push(
        `${label} sent ${String(hashValues.length)} Available-Dictionary fields`,
      );
    }
    for (const value of hashValues) {
      if (!parseAvailableDictionary(value).ok) {
        availableDictionaryIssues.push(
          `${label} sent an invalid Available-Dictionary value`,
        );
      }
    }
    if (hashValues.length === 0) {
      availableDictionaryIssues.push(
        `${label} sent no Available-Dictionary value`,
      );
    }

    if (expectedId !== '') {
      const idValues = getAll(exchange.request.headers, 'dictionary-id');
      if (idValues.length !== 1) {
        dictionaryIdIssues.push(
          `${label} sent ${String(idValues.length)} Dictionary-ID fields`,
        );
      } else {
        const parsed = parseDictionaryId(idValues[0]!);
        if (!parsed.ok || parsed.value !== expectedId) {
          dictionaryIdIssues.push(
            `${label} did not echo the dictionary's declared id`,
          );
        }
      }
    }
  }

  const findings: OperationalFinding[] = [];
  const checks: ReportFragment['checks'][number][] = [];
  addRequestCheckOutcome(
    findings,
    checks,
    'AD_BYTE_SEQUENCE',
    availableDictionaryIssues,
    'compdict emitted an invalid Available-Dictionary value',
    'Serialise the SHA-256 digest as one Structured Fields Byte Sequence',
    'available-dictionary',
  );
  addRequestCheckOutcome(
    findings,
    checks,
    'AD_SINGLE_HEADER',
    singleHeaderIssues,
    'compdict did not emit exactly one Available-Dictionary field',
    'Send exactly one Available-Dictionary field on each negotiation request',
    'available-dictionary',
  );
  if (expectedId === '') {
    checks.push({
      id: 'DID_ECHOED',
      status: 'not-applicable',
      findings: [],
      skipReason: 'The selected dictionary has no valid non-empty stored id',
    });
  } else {
    addRequestCheckOutcome(
      findings,
      checks,
      'DID_ECHOED',
      dictionaryIdIssues,
      'compdict did not echo the dictionary id',
      'Send the declared id as one Structured Fields String',
      'dictionary-id',
    );
  }
  return {
    findings,
    checks,
  };
}

function addRequestCheckOutcome(
  findings: OperationalFinding[],
  checks: ReportFragment['checks'][number][],
  id: 'AD_BYTE_SEQUENCE' | 'AD_SINGLE_HEADER' | 'DID_ECHOED',
  issues: readonly string[],
  message: string,
  remediation: string,
  header: string,
): void {
  if (issues.length === 0) {
    checks.push({ id, status: 'pass', findings: [] });
    return;
  }
  const findingIndex = findings.length;
  findings.push({
    kind: 'operational',
    code: id,
    category: 'internal',
    severity: 'error',
    message,
    detail: issues.join('; '),
    remediation,
    subject: { header },
  });
  checks.push({ id, status: 'fail', findings: [findingIndex] });
}

function pipelineDictionaryCheck(
  dictionaryFile: string | undefined,
  dictionaryUrl: string | undefined,
  localBytes: Uint8Array | undefined,
  originHash: Uint8Array | undefined,
): ReportFragment {
  if (dictionaryFile === undefined) {
    return checkFragment(
      'PIPELINE_DICTIONARY_UNMUTATED',
      'skip',
      'No local dictionary file was supplied for comparison',
    );
  }
  if (dictionaryUrl === undefined) {
    return checkFragment(
      'PIPELINE_DICTIONARY_UNMUTATED',
      'skip',
      'A local dictionary alone does not fetch origin bytes; combine --dictionary-file with --dictionary',
    );
  }
  if (
    localBytes !== undefined &&
    originHash !== undefined &&
    digestsEqual(originHash, sha256(localBytes))
  ) {
    return checkFragment('PIPELINE_DICTIONARY_UNMUTATED', 'pass');
  }
  return fragmentForConformance(pipelineMutationFinding(dictionaryFile, dictionaryUrl));
}

function pipelineDictionaryIssue(
  dictionaryFile: string | undefined,
  dictionaryUrl: string | undefined,
  localBytes: Uint8Array | undefined,
  originHash: Uint8Array | undefined,
): string | null {
  if (
    dictionaryFile === undefined ||
    dictionaryUrl === undefined ||
    localBytes === undefined ||
    originHash === undefined ||
    digestsEqual(originHash, sha256(localBytes))
  ) {
    return null;
  }
  return 'The local dictionary differs from the decoded origin dictionary';
}

function localMetadataWithOrigin(
  bytes: Uint8Array,
  origin: DictionaryMetadata,
): DictionaryMetadata {
  const hash = sha256(bytes);
  return {
    ...origin,
    hash,
    hashBase64: Buffer.from(hash).toString('base64'),
    byteLength: bytes.byteLength,
    removedContentEncoding: null,
  };
}

function pipelineMutationFinding(
  path: string,
  dictionaryUrl: string,
): ConformanceFinding {
  return {
    kind: 'conformance',
    check: 'PIPELINE_DICTIONARY_UNMUTATED',
    code: 'PIPELINE_DICTIONARY_UNMUTATED',
    severity: 'error',
    message: 'The origin dictionary differs from the local dictionary',
    detail: `Compared ${path} with decoded bytes from ${dictionaryUrl}`,
    remediation:
      'Deploy the exact dictionary bytes used by the build and compute the hash after all transforms',
    subject: { path, url: dictionaryUrl },
    rfc: cite('AVAILABLE_DICTIONARY'),
  };
}

function skipChecks(
  ids: readonly CheckId[],
  reason: string,
): ReportFragment {
  return {
    findings: [],
    checks: ids.map((id) => ({
      id,
      status: 'skip',
      skipReason: reason,
      findings: [],
    })),
  };
}

function isSelfDictionary(
  metadata: DictionaryMetadata,
  resourceUrl: string,
): boolean {
  return (
    metadata.url === resourceUrl &&
    metadata.useAsDictionary !== null &&
    requestMatchesDictionary({
      dictionary: metadata.useAsDictionary,
      dictionaryUrl: resourceUrl,
      requestUrl: resourceUrl,
      requestDestination: null,
    })
  );
}

function observedSavings(
  positive: HttpExchange,
  negative: HttpExchange,
  original: Uint8Array | undefined,
): SavingsReport {
  const positiveEncoding =
    analyseContentEncoding(positive.response.headers).dictionaryEncoding ??
    'identity';
  const negativeEncoding =
    splitListField(negative.response.headers, 'content-encoding').join(',') ||
    'identity';
  const identityByteLength = original?.byteLength ?? null;
  return {
    identityByteLength,
    measurements: [
      {
        encoding: positiveEncoding,
        byteLength: positive.response.body.byteLength,
        ratio:
          identityByteLength === null || identityByteLength === 0
            ? null
            : positive.response.body.byteLength / identityByteLength,
        encodeMs: null,
        origin: 'observed',
      },
      {
        encoding: negativeEncoding,
        byteLength: negative.response.body.byteLength,
        ratio:
          identityByteLength === null || identityByteLength === 0
            ? null
            : negative.response.body.byteLength / identityByteLength,
        encodeMs: null,
        origin: 'observed',
      },
    ],
    suspectedDictionaryIgnored:
      negative.response.body.byteLength > 0 &&
      positive.response.body.byteLength / negative.response.body.byteLength >= 0.9,
  };
}

function transportErrorCategory(
  error: unknown,
): 'network' | 'tls' | 'input' | 'codec' {
  const detail = errorDetail(error).toLowerCase();
  if (detail.includes('certificate') || detail.includes('tls')) return 'tls';
  if (
    detail.includes('decode') ||
    detail.includes('content-encoding') ||
    detail.includes('zstd')
  ) {
    return 'codec';
  }
  if (
    error instanceof TypeError ||
    error instanceof RangeError ||
    detail.includes('file')
  ) {
    return 'input';
  }
  return 'network';
}

function safeAbsoluteUrl(value: string): string {
  try {
    return new URL(value).href;
  } catch {
    return 'http://invalid.local/';
  }
}
