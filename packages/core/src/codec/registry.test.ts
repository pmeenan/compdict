import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { codecVersions, loadDecoder, loadEncoder } from './registry.js';

interface VersionsFile {
  readonly sources: {
    readonly brotli: {
      readonly ref: string;
      readonly commit: string;
    };
    readonly zstd: {
      readonly ref: string;
      readonly commit: string;
    };
  };
}

test('codec registry routes both dictionary encodings', async () => {
  assert.equal((await loadDecoder('dcb')).info.name, 'brotli');
  assert.equal((await loadEncoder('dcb')).info.name, 'brotli');
  assert.equal((await loadDecoder('dcz')).info.name, 'zstd');
  assert.equal((await loadEncoder('dcz')).info.name, 'zstd');
});

test('codecVersions matches wasm/versions.json without loading wasm', async () => {
  const raw = await readFile(resolve('wasm/versions.json'), 'utf8');
  const versionsFile = JSON.parse(raw) as VersionsFile;

  assert.deepEqual(codecVersions(), [
    {
      name: 'brotli',
      version: versionsFile.sources.brotli.ref.replace(/^v/, ''),
      commit: versionsFile.sources.brotli.commit,
    },
    {
      name: 'zstd',
      version: versionsFile.sources.zstd.ref.replace(/^v/, ''),
      commit: versionsFile.sources.zstd.commit,
    },
  ]);
  assert.strictEqual(codecVersions(), codecVersions());
});
