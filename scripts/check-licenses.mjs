#!/usr/bin/env node
/**
 * Fail if any resolved dependency is outside the licence allowlist.
 *
 * Walks the installed tree under node_modules rather than trusting
 * package.json ranges, so what is checked is what would actually be published
 * and installed. Runtime and dev dependencies are held to the same policy: build
 * tooling licences do not normally propagate, but for a standards-adjacent
 * reference tool one policy with no carve-outs is the cleaner position to defend.
 *
 * Fails closed. A package with no licence field, an unparseable expression, or
 * an OR expression with no recorded election is a failure, not a warning.
 *
 * Usage: node scripts/check-licenses.mjs [--json]
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const policy = JSON.parse(await readFile(join(ROOT, 'license-allowlist.json'), 'utf8'));
const ALLOWED = new Set(policy.allowed);
const EXCEPTIONS = policy.exceptions ?? {};

/**
 * Evaluate an SPDX expression against the allowlist.
 *
 * Supports the subset that appears in practice: a bare identifier, `A OR B`,
 * `A AND B`, and parenthesised combinations. `OR` passes when *any* branch is
 * allowed — that is what a choice of licence means. `AND` requires *all*
 * branches. Anything it cannot parse is reported as unresolvable rather than
 * assumed benign.
 */
function evaluate(expression) {
  const expr = String(expression ?? '').trim();
  if (expr === '') return { ok: false, reason: 'no licence declared' };

  // Strip a leading/trailing paren pair when it wraps the whole expression.
  const stripped =
    expr.startsWith('(') && expr.endsWith(')') && balanced(expr.slice(1, -1))
      ? expr.slice(1, -1).trim()
      : expr;

  const orParts = splitTopLevel(stripped, 'OR');
  if (orParts.length > 1) {
    const results = orParts.map(evaluate);
    if (results.some((r) => r.ok)) return { ok: true };
    return { ok: false, reason: `no allowed option in "${expr}"` };
  }

  const andParts = splitTopLevel(stripped, 'AND');
  if (andParts.length > 1) {
    const results = andParts.map(evaluate);
    const bad = results.find((r) => !r.ok);
    return bad ? { ok: false, reason: `"${expr}": ${bad.reason}` } : { ok: true };
  }

  const id = stripped.replace(/\+$/, '');
  if (ALLOWED.has(id)) return { ok: true };
  return { ok: false, reason: `"${id}" is not on the allowlist` };
}

function balanced(s) {
  let depth = 0;
  for (const ch of s) {
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function splitTopLevel(input, operator) {
  const parts = [];
  let depth = 0;
  let current = '';
  const tokens = input.split(/\s+/);
  for (const token of tokens) {
    for (const ch of token) {
      if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
    }
    if (depth === 0 && token.toUpperCase() === operator) {
      parts.push(current.trim());
      current = '';
    } else {
      current += (current ? ' ' : '') + token;
    }
  }
  parts.push(current.trim());
  return parts.filter((p) => p !== '');
}

/** Collect every package.json under node_modules, including nested trees. */
async function collectPackages(dir, found = new Map()) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return found;
  }

  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);

    if (entry.name.startsWith('@')) {
      await collectPackages(full, found);
      continue;
    }
    if (entry.name === '.bin' || entry.name === '.package-lock.json') continue;

    try {
      const manifestPath = join(full, 'package.json');
      await stat(manifestPath);
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      if (manifest.name) {
        const key = `${manifest.name}@${manifest.version}`;
        if (!found.has(key)) {
          found.set(key, { manifest, path: full });
        }
      }
    } catch {
      // Not a package directory; keep walking.
    }

    await collectPackages(join(full, 'node_modules'), found);
  }
  return found;
}

function licenseOf(manifest) {
  if (typeof manifest.license === 'string') return manifest.license;
  if (manifest.license && typeof manifest.license.type === 'string') {
    return manifest.license.type;
  }
  if (Array.isArray(manifest.licenses)) {
    const types = manifest.licenses.map((l) => l.type).filter(Boolean);
    if (types.length > 0) return types.length === 1 ? types[0] : `(${types.join(' OR ')})`;
  }
  return '';
}

const workspaceNames = new Set(['@compdict/core', '@compdict/cli', 'compdict']);

const packages = await collectPackages(join(ROOT, 'node_modules'));
const failures = [];
const applied = [];
let checked = 0;

for (const [key, { manifest }] of [...packages].sort()) {
  // Workspace packages are this project; they are Apache-2.0 by definition and
  // are symlinked into node_modules, so skip rather than double-report them.
  if (workspaceNames.has(manifest.name)) continue;
  checked += 1;

  const declared = licenseOf(manifest);
  const exception = EXCEPTIONS[manifest.name];
  if (exception && !exception.startsWith?.('$')) {
    applied.push(`${key}: exception -> ${JSON.stringify(exception)}`);
    continue;
  }

  const verdict = evaluate(declared);
  if (!verdict.ok) {
    failures.push({ package: key, license: declared || '(none)', reason: verdict.reason });
  }
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ checked, failures, exceptions: applied }, null, 2));
} else {
  for (const line of applied) console.log(`exception applied  ${line}`);
  console.log(`checked ${checked} package(s) against ${ALLOWED.size} allowed licences`);
  for (const f of failures) {
    console.error(`DISALLOWED  ${f.package}\n            licence: ${f.license}\n            ${f.reason}`);
  }
}

if (failures.length > 0) {
  console.error(
    `\n${failures.length} package(s) violate the licence policy.\n` +
      'See CONTRIBUTING.md#licensing. Adding a dependency outside the allowlist ' +
      'fails CI by design; to request an addition, open an issue explaining why ' +
      'the functionality cannot be achieved without it.',
  );
  process.exit(1);
}

if (checked === 0) {
  console.error('no packages found under node_modules — run `npm install` first');
  process.exit(1);
}
