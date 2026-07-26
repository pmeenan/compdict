#!/usr/bin/env node
/**
 * Report changes to the frozen interface contracts.
 *
 *   npm run check:contracts [-- --base origin/main]
 *
 * The contracts are what let several agents work in parallel without
 * coordinating: if signatures hold still, nobody's work invalidates anyone
 * else's. Changing one is legitimate but it is a coordination event, not a
 * refactor — every task depending on it has to be told.
 *
 * This does not block. It prints a warning listing which contract files a branch
 * touched, so the fact shows up in review rather than being discovered by
 * whoever's build breaks next. See AGENTS.md, "Ground rules".
 */

import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Files whose exported shapes downstream tasks are building against. */
const FROZEN = [
  'packages/core/src/spec/constants.ts',
  'packages/core/src/spec/checks.ts',
  'packages/core/src/spec/rfc.ts',
  'packages/core/src/types/findings.ts',
  'packages/core/src/types/report.ts',
  'packages/core/src/types/dictionary.ts',
  'packages/core/src/types/http.ts',
  'packages/core/src/types/json.ts',
  'packages/core/src/types/result.ts',
  'packages/core/src/codec/types.ts',
  'packages/cli/src/transport/types.ts',
  'packages/cli/src/commands/types.ts',
  'schema/report-1.0.0.json',
  'schema/report-1.1.0.json',
  'fixtures/manifest.schema.json',
  'wasm/src/brotli_shim.c',
  'wasm/src/zstd_shim.c',
];

const baseIndex = process.argv.indexOf('--base');
const base = baseIndex === -1 ? 'origin/main' : process.argv[baseIndex + 1];

let changed;
try {
  changed = execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], {
    cwd: ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
} catch {
  console.log(`could not diff against ${base}; skipping the frozen-contract check`);
  process.exit(0);
}

const touched = changed.filter((file) => FROZEN.includes(file));

if (touched.length === 0) {
  console.log(`no frozen contract files changed against ${base}`);
  process.exit(0);
}

console.log(`\nFROZEN CONTRACT CHANGED (${touched.length} file(s) against ${base}):\n`);
for (const file of touched) console.log(`  ${file}`);
console.log(
  '\nThis is allowed, but it is a coordination event rather than a refactor.\n' +
    'Before merging:\n' +
    '  - say so explicitly in the pull request description;\n' +
    '  - check docs/BUILD-PLAN.md for tasks that depend on this contract and\n' +
    '    note the change on each of them;\n' +
    '  - if the report schema changed, bump REPORT_SCHEMA_VERSION, add the new\n' +
    '    versioned schema, and update documentation links;\n' +
    '  - append a line to the AGENTS.md session log.\n',
);
