#!/usr/bin/env node
/**
 * Every check in the registry must be owned by exactly one build-plan task.
 *
 *   npm run check:check-ownership
 *
 * A check with no owner is a check that gets published in the conformance matrix
 * with nothing behind it. A check owned twice is two agents writing the same
 * finding. Both are cheap to prevent and expensive to discover late, so this is
 * a required CI check.
 *
 * Parses the "Check ownership" table in docs/BUILD-PLAN.md.
 */

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { CHECK_IDS } = await import(
  new URL('../packages/core/dist/spec/checks.js', import.meta.url).href
);

const plan = await readFile(join(ROOT, 'docs/BUILD-PLAN.md'), 'utf8');
const start = plan.indexOf('## Check ownership');
if (start === -1) {
  console.error('docs/BUILD-PLAN.md has no "## Check ownership" section');
  process.exit(1);
}
const section = plan.slice(start, plan.indexOf('\n## ', start + 10));

/** task id -> check ids */
const owners = new Map();
for (const line of section.split('\n')) {
  const row = /^\|\s*(\d[A-Z])\s*\|(.+)\|\s*$/.exec(line);
  if (!row) continue;
  const ids = [...row[2].matchAll(/`([A-Z][A-Z0-9_]*)`/g)].map((m) => m[1]);
  owners.set(row[1], ids);
}

const seen = new Map();
for (const [task, ids] of owners) {
  for (const id of ids) {
    if (seen.has(id)) seen.get(id).push(task);
    else seen.set(id, [task]);
  }
}

const registry = new Set(CHECK_IDS);
const unowned = CHECK_IDS.filter((id) => !seen.has(id));
const duplicated = [...seen].filter(([, tasks]) => tasks.length > 1);
const unknown = [...seen.keys()].filter((id) => !registry.has(id));

console.log(
  `${owners.size} task(s) own ${seen.size} of ${CHECK_IDS.length} check(s)`,
);

let failed = false;
for (const id of unowned) {
  console.error(`UNOWNED    ${id} is in the registry but no task claims it`);
  failed = true;
}
for (const [id, tasks] of duplicated) {
  console.error(`DUPLICATE  ${id} is claimed by ${tasks.join(' and ')}`);
  failed = true;
}
for (const id of unknown) {
  console.error(`UNKNOWN    ${id} is claimed but is not in the registry`);
  failed = true;
}

if (failed) {
  console.error(
    '\nEvery check needs exactly one owning task. Update the "Check ownership" ' +
      'table in docs/BUILD-PLAN.md.',
  );
  process.exit(1);
}
