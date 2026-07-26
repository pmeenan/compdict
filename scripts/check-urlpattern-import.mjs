#!/usr/bin/env node
/**
 * Enforce how `urlpattern-polyfill` may be imported.
 *
 * Two rules, both silent correctness regressions if broken:
 *
 *  1. The bare side-effect import is banned everywhere:
 *
 *       import { URLPattern } from 'urlpattern-polyfill';   // required
 *       import 'urlpattern-polyfill';                       // banned
 *
 *     The side-effect form deliberately defers to `globalThis.URLPattern` when
 *     the host provides one, which reintroduces exactly the host-dependence the
 *     pinned polyfill exists to remove.
 *
 *  2. The native `URLPattern` global is banned. Node's implementation is Ada's,
 *     Chrome's is liburlpattern, and Node's behaviour has shifted within the
 *     24.x line. A verdict must not change with the host's patch release.
 *
 * The import is confined to one file so the rule has exactly one place to hold.
 * See docs/decisions/0003-pinned-urlpattern-polyfill.md.
 */

import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { stripComments } from './lib/strip-comments.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The single file permitted to import the polyfill. */
const ALLOWED_IMPORT_SITE = 'packages/core/src/matching/url-pattern.ts';

const SEARCH_ROOTS = ['packages/core/src', 'packages/cli/src', 'packages/compdict/src', 'scripts'];

/** `import 'urlpattern-polyfill'` — the banned side-effect form. */
const BARE_IMPORT = /(?:^|[\s;])import\s*['"]urlpattern-polyfill['"]/;

/** Any real import or require of the package, in any form. */
const ANY_IMPORT =
  /(?:from\s*|import\s*\(?\s*|require\s*\(\s*)['"]urlpattern-polyfill['"]/;

/**
 * A reference to the native global.
 *
 * Excludes `URLPattern` preceded by `.` or a word character (property access,
 * `CompiledURLPattern`) and the named-import binding itself, which is checked
 * separately by the allowed-import-site rule.
 */
const NATIVE_GLOBAL = /(?<![.\w$])(?:globalThis\.)?URLPattern\b/;

async function* walk(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('dist')) continue;
      yield* walk(full);
    } else if (/\.(ts|mts|js|mjs)$/.test(entry.name)) {
      yield full;
    }
  }
}

const violations = [];
let scanned = 0;
let importSiteFound = false;

for (const root of SEARCH_ROOTS) {
  for await (const file of walk(join(ROOT, root))) {
    scanned += 1;
    const rel = relative(ROOT, file).split('\\').join('/');

    // This script necessarily contains every banned form as a pattern to match
    // against. Scanning itself proves nothing and reports only false positives.
    if (rel === 'scripts/check-urlpattern-import.mjs') continue;

    // Comments are blanked first: the rule is documented at length in prose,
    // and every such explanation names the form it bans.
    const source = stripComments(await readFile(file, 'utf8'));
    const lines = source.split('\n');

    lines.forEach((code, i) => {
      if (BARE_IMPORT.test(code)) {
        violations.push({
          file: rel,
          line: i + 1,
          what: "bare side-effect import `import 'urlpattern-polyfill'` — use the named export",
        });
      }
      if (ANY_IMPORT.test(code) && rel !== ALLOWED_IMPORT_SITE) {
        violations.push({
          file: rel,
          line: i + 1,
          what: `urlpattern-polyfill may only be imported from ${ALLOWED_IMPORT_SITE}`,
        });
      }
      if (NATIVE_GLOBAL.test(code) && !ANY_IMPORT.test(code)) {
        violations.push({
          file: rel,
          line: i + 1,
          what: 'references the native URLPattern global — use the pinned polyfill',
        });
      }
    });

    if (rel === ALLOWED_IMPORT_SITE) importSiteFound = true;
  }
}

console.log(`scanned ${scanned} source file(s) for URLPattern usage`);

if (!importSiteFound) {
  console.error(
    `expected ${ALLOWED_IMPORT_SITE} to exist — if the URLPattern boundary moved, ` +
      'update ALLOWED_IMPORT_SITE in this script and the ADR that documents it',
  );
  process.exit(1);
}

if (violations.length > 0) {
  for (const v of violations) {
    console.error(`URLPATTERN  ${v.file}:${v.line}  ${v.what}`);
  }
  console.error(
    `\n${violations.length} violation(s). See docs/decisions/0003-pinned-urlpattern-polyfill.md.`,
  );
  process.exit(1);
}
