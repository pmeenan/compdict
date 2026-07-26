/**
 * Building the request header set.
 *
 * FROZEN CONTRACT.
 *
 * compdict sends a realistic browser header set by default rather than a minimal
 * one. Real CDN configurations branch on `User-Agent`, on the `Sec-Fetch-*`
 * family, and on `Accept`; a request that carries none of them can pass while
 * the browser it is standing in for fails.
 */

import type { DictionaryEncoding, HeaderField } from '@compdict/core';
import {
  buildAcceptEncoding,
  serialiseAvailableDictionary,
  serialiseDictionaryId,
} from '@compdict/core';

export interface RequestProfileOptions {
  /** Which dictionary encodings to offer. Empty runs the negative test. */
  readonly offerEncodings: readonly DictionaryEncoding[];
  /** Base codings offered alongside. Defaults to `['gzip', 'deflate', 'br', 'zstd']`. */
  readonly baselineEncodings?: readonly string[];
  /** 32-byte dictionary digest for `Available-Dictionary`. */
  readonly dictionaryHash?: Uint8Array;
  /** Value for `Dictionary-ID`, when the dictionary declared an id. */
  readonly dictionaryId?: string;
  /** `Sec-Fetch-Dest`. Defaults to `empty`; checked against `match-dest`. */
  readonly secFetchDest?: string;
  /** `Sec-Fetch-Mode`. Defaults to `cors`. */
  readonly secFetchMode?: string;
  /** `Sec-Fetch-Site`. Defaults to `same-origin`. */
  readonly secFetchSite?: string;
  /** `Origin`, for cross-origin and CORS scenarios. */
  readonly origin?: string;
  /** `Referer`, when a page context was supplied. */
  readonly referer?: string;
  /** Extra or overriding headers, applied last, in order. */
  readonly extraHeaders?: readonly HeaderField[];
  /** Drop a header entirely. Used by the negative tests. */
  readonly omitHeaders?: readonly string[];
}

/**
 * Build the ordered header list for a request.
 *
 * Order matters and is preserved: header order is observable over HTTP/1.1, some
 * middleboxes behave differently because of it, and reproducing a browser's
 * ordering is part of reproducing a browser.
 */
export function buildRequestHeaders(
  url: string,
  options: RequestProfileOptions,
): readonly HeaderField[] {
  if (
    options.offerEncodings.length > 0 &&
    options.dictionaryHash === undefined
  ) {
    throw new TypeError(
      'Offering dcb or dcz requires a dictionaryHash for Available-Dictionary',
    );
  }
  if (
    options.dictionaryId !== undefined &&
    options.dictionaryHash === undefined
  ) {
    throw new TypeError(
      'dictionaryId requires a dictionaryHash for Available-Dictionary',
    );
  }

  const headers = [...defaultBrowserHeaders(url)];
  const destination = options.secFetchDest ?? 'empty';
  replaceInPlace(headers, 'Accept', acceptForDestination(destination));
  replaceInPlace(headers, 'Sec-Fetch-Dest', destination);
  replaceInPlace(headers, 'Sec-Fetch-Mode', options.secFetchMode ?? 'cors');
  replaceInPlace(headers, 'Sec-Fetch-Site', options.secFetchSite ?? 'same-origin');

  if (options.origin !== undefined) {
    insertBefore(headers, 'Sec-Fetch-Site', { name: 'Origin', value: options.origin });
  }
  if (options.referer !== undefined) {
    insertBefore(headers, 'Accept-Language', {
      name: 'Referer',
      value: options.referer,
    });
  }

  const negotiation: HeaderField[] = [];
  if (options.dictionaryHash !== undefined) {
    negotiation.push({
      name: 'Available-Dictionary',
      value: serialiseAvailableDictionary(options.dictionaryHash),
    });
  }
  if (options.dictionaryId !== undefined) {
    negotiation.push({
      name: 'Dictionary-ID',
      value: serialiseDictionaryId(options.dictionaryId),
    });
  }
  negotiation.push({
    name: 'Accept-Encoding',
    value: buildAcceptEncoding(
      options.offerEncodings,
      options.baselineEncodings === undefined
        ? undefined
        : { baseline: options.baselineEncodings },
    ),
  });
  insertManyBefore(headers, 'Accept-Language', negotiation);

  for (const extra of options.extraHeaders ?? []) {
    validateHeader(extra);
    removeAll(headers, extra.name);
    headers.push({ name: extra.name, value: extra.value });
  }

  const omitted = new Set(
    (options.omitHeaders ?? []).map((name) => name.toLowerCase()),
  );
  return headers.filter(({ name }) => !omitted.has(name.toLowerCase()));
}

/**
 * The Chrome-like default header set, minus negotiation headers. Exposed so the
 * CLI can print exactly what it will send with `--dry-run`.
 */
export function defaultBrowserHeaders(url: string): readonly HeaderField[] {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new TypeError(`Unsupported request URL scheme ${parsed.protocol}`);
  }
  if (parsed.username.length > 0 || parsed.password.length > 0) {
    throw new TypeError('Request URLs must not contain credentials');
  }

  return [
    { name: 'Host', value: parsed.host },
    { name: 'Connection', value: 'keep-alive' },
    { name: 'Sec-CH-UA-Platform', value: '"Linux"' },
    {
      name: 'User-Agent',
      value:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
    },
    {
      name: 'Sec-CH-UA',
      value:
        '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"',
    },
    { name: 'Sec-CH-UA-Mobile', value: '?0' },
    { name: 'Accept', value: '*/*' },
    { name: 'Sec-Fetch-Site', value: 'same-origin' },
    { name: 'Sec-Fetch-Mode', value: 'cors' },
    { name: 'Sec-Fetch-Dest', value: 'empty' },
    { name: 'Accept-Language', value: 'en-US,en;q=0.9' },
  ];
}

function acceptForDestination(destination: string): string {
  switch (destination) {
    case 'document':
    case 'iframe':
    case 'frame':
      return 'text/html,application/xhtml+xml,application/xml;q=0.9,' +
        'image/avif,image/webp,image/apng,*/*;q=0.8,' +
        'application/signed-exchange;v=b3;q=0.7';
    case 'image':
      return 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';
    case 'style':
      return 'text/css,*/*;q=0.1';
    default:
      return '*/*';
  }
}

function replaceInPlace(headers: HeaderField[], name: string, value: string): void {
  validateHeader({ name, value });
  const index = findHeader(headers, name);
  if (index === -1) {
    headers.push({ name, value });
    return;
  }
  headers[index] = { name: headers[index]!.name, value };
}

function insertBefore(
  headers: HeaderField[],
  beforeName: string,
  field: HeaderField,
): void {
  validateHeader(field);
  const index = findHeader(headers, beforeName);
  headers.splice(index === -1 ? headers.length : index, 0, field);
}

function insertManyBefore(
  headers: HeaderField[],
  beforeName: string,
  fields: readonly HeaderField[],
): void {
  for (const field of fields) validateHeader(field);
  const index = findHeader(headers, beforeName);
  headers.splice(index === -1 ? headers.length : index, 0, ...fields);
}

function removeAll(headers: HeaderField[], name: string): void {
  const lowerName = name.toLowerCase();
  for (let index = headers.length - 1; index >= 0; index -= 1) {
    if (headers[index]!.name.toLowerCase() === lowerName) headers.splice(index, 1);
  }
}

function findHeader(headers: readonly HeaderField[], name: string): number {
  const lowerName = name.toLowerCase();
  return headers.findIndex((field) => field.name.toLowerCase() === lowerName);
}

function validateHeader(field: HeaderField): void {
  if (!/^[!#$%&'*+\-.^_`|~A-Za-z0-9]+$/.test(field.name)) {
    throw new TypeError(`Invalid HTTP header name ${JSON.stringify(field.name)}`);
  }
  if (/[\0\r\n]/.test(field.value)) {
    throw new TypeError(`Invalid value for HTTP header ${field.name}`);
  }
}
