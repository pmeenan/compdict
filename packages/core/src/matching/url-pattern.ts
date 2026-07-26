/**
 * The URLPattern boundary.
 *
 * FROZEN CONTRACT, and the **only** file in the repository permitted to import
 * `urlpattern-polyfill`. `scripts/check-urlpattern-import.mjs` enforces both
 * that rule and the named-import form, and CI runs it on every PR.
 *
 * Why the named import, always:
 *
 *   import { URLPattern } from 'urlpattern-polyfill';   // deterministic
 *   import 'urlpattern-polyfill';                       // NEVER
 *
 * The side-effect form deliberately defers to `globalThis.URLPattern` when the
 * host already provides one. That reintroduces precisely the host-dependence
 * this design exists to remove: Node's implementation is Ada's, Chrome's is
 * liburlpattern, and Node's URLPattern behaviour has moved *within* the 24.x
 * line. A conformance verdict that changes with the host's Node patch release is
 * not a conformance verdict. See
 * docs/decisions/0003-pinned-urlpattern-polyfill.md.
 *
 * Whether the polyfill agrees with Chrome on every pattern is a separate,
 * unresolved question — Chrome is the implementation that decides whether a real
 * dictionary gets used. The differential harness in
 * `docs/urlpattern-divergences.md` exists to answer it.
 */

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { URLPattern as PinnedUrlPattern } from 'urlpattern-polyfill';

import type { Result } from '../types/result.js';
import { err, ok } from '../types/result.js';

interface PolyfillPatternWithRegexpGroups extends PinnedUrlPattern {
  /**
   * Part of the URLPattern standard and implemented by the pinned polyfill.
   * urlpattern-polyfill 10.1.0 omits it from its TypeScript declaration.
   */
  readonly hasRegExpGroups: boolean;
}

interface PackageMetadata {
  readonly version?: unknown;
}

const require = createRequire(import.meta.url);
const packageMetadataPath = join(
  dirname(require.resolve('urlpattern-polyfill')),
  'package.json',
);

/** An opaque handle to a compiled pattern. Deliberately not the polyfill type. */
export interface CompiledPattern {
  /** The pattern string as supplied. */
  readonly source: string;
  /** The base URL it was compiled against. */
  readonly baseUrl: string;
  /** True when any component of the pattern uses a regexp group. */
  readonly hasRegexpGroups: boolean;
  /** Test a URL against the pattern. */
  test(url: string): boolean;
}

export interface PatternCompileError {
  readonly kind: 'invalid-pattern';
  readonly message: string;
}

/**
 * Compile `input` against `baseUrl` by running the URLPattern spec's
 * "create a URL pattern" steps.
 *
 * Callers always pass the **dictionary** URL as the base. The pattern is
 * relative to the dictionary's own URL as fetched over HTTP.
 *
 * Section 2.2.2 step 6 as printed says `baseURL=URL`, meaning the request URL,
 * but that is an editorial slip and following it literally makes relative
 * patterns match more broadly than intended. The base stays an explicit
 * parameter so the choice is visible at each call site rather than buried in a
 * default. See docs/decisions/0012-match-base-url-asymmetry.md.
 */
export function compilePattern(
  input: string,
  baseUrl: string,
): Result<CompiledPattern, PatternCompileError> {
  try {
    const pattern = new PinnedUrlPattern(input, baseUrl) as PolyfillPatternWithRegexpGroups;
    return ok({
      source: input,
      baseUrl,
      hasRegexpGroups: pattern.hasRegExpGroups,
      test(url: string): boolean {
        return pattern.test(url);
      },
    });
  } catch (cause) {
    return err({
      kind: 'invalid-pattern',
      message: cause instanceof Error ? cause.message : String(cause),
    });
  }
}

/**
 * Return whether a usable pattern is confined to the dictionary URL's origin.
 *
 * URLPattern exposes its normalised component patterns. A pattern can match
 * only one origin when its protocol, hostname and port components are the exact
 * corresponding components of the base URL. Wildcards in any of those
 * components can escape even when a small candidate corpus does not find a
 * witness.
 */
export function isPatternConfinedToOrigin(
  input: string,
  baseUrl: string,
): boolean {
  try {
    const base = new URL(baseUrl);
    if (base.origin === 'null') return false;
    const pattern = new PinnedUrlPattern(
      input,
      baseUrl,
    ) as PolyfillPatternWithRegexpGroups;
    const exactOrigin = new PinnedUrlPattern(
      '/*',
      baseUrl,
    ) as PolyfillPatternWithRegexpGroups;
    return (
      !pattern.hasRegExpGroups &&
      pattern.protocol === exactOrigin.protocol &&
      pattern.hostname === exactOrigin.hostname &&
      pattern.port === exactOrigin.port
    );
  } catch {
    return false;
  }
}

/** The pinned polyfill version, for the report's implementation block. */
export function urlPatternImplementationVersion(): string {
  const metadata = JSON.parse(readFileSync(packageMetadataPath, 'utf8')) as PackageMetadata;
  if (typeof metadata.version !== 'string') {
    throw new Error('urlpattern-polyfill package metadata has no string version');
  }
  return metadata.version;
}
