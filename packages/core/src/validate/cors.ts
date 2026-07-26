/**
 * Pure CORS and Fetch Metadata checks used by HTTP validation.
 */

import { getAll } from '../headers/field-list.js';
import type { HttpExchange } from '../types/http.js';

export type CredentialsMode = 'omit' | 'same-origin' | 'include';

/**
 * RFC 9842 Section 9.3.3, in the six steps printed by the RFC.
 */
export function applyServerResponsibilityAlgorithm(
  exchange: HttpExchange,
): boolean {
  const siteValues = getAll(exchange.request.headers, 'sec-fetch-site');

  // Step 1.
  if (siteValues.length === 0) return true;

  // Step 2.
  if (singleValue(siteValues) === 'same-origin') return true;

  const modeValues = getAll(exchange.request.headers, 'sec-fetch-mode');

  // Step 3.
  if (modeValues.length === 0) return true;

  const mode = singleValue(modeValues);

  // Step 4.
  if (mode === 'navigate' || mode === 'same-origin') return true;

  // Step 5.
  if (mode === 'cors') {
    const allowOriginValues = getAll(
      exchange.response.headers,
      'access-control-allow-origin',
    );

    // Step 5, first substep.
    if (allowOriginValues.length === 0) return false;

    const originValues = getAll(exchange.request.headers, 'origin');

    // Step 5, second substep.
    if (originValues.length === 0) return false;

    const allowOrigin = singleValue(allowOriginValues);
    const origin = singleValue(originValues);

    // Step 5, third substep.
    if (allowOrigin === '*') return true;

    // Step 5, fourth substep.
    if (
      allowOrigin !== null &&
      origin !== null &&
      allowOrigin === origin
    ) {
      return true;
    }
  }

  // Step 6.
  return false;
}

/**
 * Whether a captured response would pass the CORS response check for a page
 * context. Same-origin responses need no CORS headers.
 */
export function isCorsReadable(input: {
  readonly pageUrl: string;
  readonly resourceUrl: string;
  readonly responseHeaders: HttpExchange['response']['headers'];
  readonly credentialsMode: CredentialsMode;
}): boolean {
  if (sameOrigin(input.pageUrl, input.resourceUrl)) return true;

  const pageOrigin = parsedOrigin(input.pageUrl);
  if (pageOrigin === null || parsedOrigin(input.resourceUrl) === null) {
    return false;
  }

  const allowOrigin = singleValue(
    getAll(input.responseHeaders, 'access-control-allow-origin'),
  );
  if (allowOrigin === null) return false;

  if (input.credentialsMode === 'include') {
    const allowCredentials = singleValue(
      getAll(input.responseHeaders, 'access-control-allow-credentials'),
    );
    return allowOrigin === pageOrigin && allowCredentials === 'true';
  }

  return allowOrigin === '*' || allowOrigin === pageOrigin;
}

export function sameOrigin(left: string, right: string): boolean {
  const leftOrigin = parsedOrigin(left);
  return leftOrigin !== null && leftOrigin === parsedOrigin(right);
}

function parsedOrigin(value: string): string | null {
  try {
    const origin = new URL(value).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

function singleValue(values: readonly string[]): string | null {
  return values.length === 1 ? values[0]! : null;
}
