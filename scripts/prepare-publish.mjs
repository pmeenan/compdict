#!/usr/bin/env node
/**
 * Copy the licence files into each publishable package.
 *
 *   node scripts/prepare-publish.mjs
 *
 * Apache-2.0 requires LICENSE and NOTICE to travel with the distribution, and
 * npm publishes each workspace package on its own — a file at the repo root does
 * not reach the tarball. THIRD-PARTY-LICENSES.md goes along too, because the
 * embedded Brotli and Zstandard sources ship inside @compdict/core and their
 * attribution has to be in the artifact a user actually receives.
 *
 * Run by the release workflow. The copies are gitignored.
 */

import { copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = ['core', 'cli', 'compdict'];
const FILES = ['LICENSE', 'NOTICE', 'THIRD-PARTY-LICENSES.md'];

for (const pkg of PACKAGES) {
  const dir = join(ROOT, 'packages', pkg);
  for (const file of FILES) {
    await copyFile(join(ROOT, file), join(dir, file));
  }
  const manifest = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  console.log(`${manifest.name}: copied ${FILES.join(', ')}`);
}
