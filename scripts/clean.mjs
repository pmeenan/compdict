#!/usr/bin/env node
/**
 * Remove build output.
 *
 *   npm run clean
 *
 * Does not touch packages/core/wasm/: those artifacts are committed on purpose
 * and rebuilding them needs Docker (see wasm/README.md). Deleting them here
 * would turn a routine clean into a twenty-minute detour.
 */

import { rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const targets = [
  'packages/core/dist',
  'packages/core/dist-test',
  'packages/cli/dist',
  'packages/cli/dist-test',
  'packages/compdict/dist',
  'packages/compdict/dist-test',
  'wasm/build',
];

for (const target of targets) {
  await rm(join(ROOT, target), { recursive: true, force: true });
  console.log(`removed ${target}`);
}
