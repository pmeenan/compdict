#!/usr/bin/env node
/**
 * Generate packages/core/src/codec/versions.generated.ts from wasm/versions.json.
 *
 *   npm run gen:codec-versions
 *
 * `wasm/versions.json` lives at the repo root and is not part of the published
 * `@compdict/core` package, so `codecVersions()` cannot read it at runtime.
 * Baking the pins into a generated module ships them with the code that depends
 * on them, and keeps `codecVersions()` free of any file access, which is what
 * lets a report state which codecs it would have used without instantiating
 * them.
 *
 * CI regenerates this and fails if the committed file differs.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'packages/core/src/codec/versions.generated.ts');

const versions = JSON.parse(await readFile(join(ROOT, 'wasm/versions.json'), 'utf8'));
const { brotli, zstd } = versions.sources;

const content = `/**
 * GENERATED FILE. DO NOT EDIT.
 *
 * Source: wasm/versions.json
 * Regenerate: npm run gen:codec-versions
 *
 * The pins are baked in rather than read from disk so that \`codecVersions()\`
 * works from the published package and needs no file access. See
 * scripts/gen-codec-versions.mjs.
 */

import type { CodecInfo } from './types.js';

export const BROTLI_BUILD: CodecInfo = {
  name: 'brotli',
  version: ${JSON.stringify(brotli.ref.replace(/^v/, ''))},
  commit: ${JSON.stringify(brotli.commit)},
};

export const ZSTD_BUILD: CodecInfo = {
  name: 'zstd',
  version: ${JSON.stringify(zstd.ref.replace(/^v/, ''))},
  commit: ${JSON.stringify(zstd.commit)},
};

export const CODEC_BUILDS: readonly CodecInfo[] = [BROTLI_BUILD, ZSTD_BUILD];
`;

await writeFile(OUT, content, 'utf8');
console.log(`wrote ${OUT} (brotli ${brotli.ref}, zstd ${zstd.ref})`);
