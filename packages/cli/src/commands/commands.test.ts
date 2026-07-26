import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runServe } from './serve.js';
import { runEncode } from './encode.js';
import { runInspect } from './inspect.js';
import { runMatch } from './match.js';
import { runValidate } from './validate.js';

const GLOBAL = {
  json: false,
  allowWarnings: false,
  quiet: false,
  color: 'never' as const,
  verbose: false,
};

test('encode and inspect round-trip through files and typed command reports', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'compdict-commands-'));
  t.after(async () => {
    await rm(directory, { recursive: true });
  });
  const inputPath = join(directory, 'input.txt');
  const dictionaryPath = join(directory, 'dictionary.txt');
  const streamPath = join(directory, 'output.dcb');
  const decodedPath = join(directory, 'decoded.txt');
  const dictionary = Buffer.from('shared prefix and repeated application data\n'.repeat(64));
  const input = Buffer.from('shared prefix and repeated application data\n'.repeat(63) + 'new\n');
  await Promise.all([
    writeFile(inputPath, input),
    writeFile(dictionaryPath, dictionary),
  ]);

  const encoded = await runEncode({
    ...GLOBAL,
    inputPath,
    dictionaryPath,
    outputPath: streamPath,
    encoding: 'dcb',
    quality: 5,
    verify: true,
    compare: false,
  });
  assert.equal(encoded.report.verdict, 'conformant');
  assert.equal(encoded.report.command?.kind, 'encode');
  if (encoded.report.command?.kind === 'encode') {
    assert.equal(encoded.report.command.inputByteLength, input.byteLength);
    assert.equal(encoded.report.command.dictionaryByteLength, dictionary.byteLength);
    assert.ok(encoded.report.command.outputByteLength > 36);
    assert.equal(encoded.report.command.verified, true);
  }

  const inspected = await runInspect({
    ...GLOBAL,
    streamPath,
    dictionaryPath,
    expectPath: inputPath,
    outputPath: decodedPath,
  });
  assert.equal(inspected.report.verdict, 'conformant');
  assert.equal(inspected.report.command?.kind, 'inspect');
  assert.deepEqual(await readFile(decodedPath), input);
});

test('match accepts a bare pattern and rejects malformed full field syntax', async () => {
  const bare = await runMatch({
    ...GLOBAL,
    pattern: '/assets/*',
    dictionaryUrl: 'https://example.test/assets/v1.js',
    urls: [
      'https://example.test/assets/v2.js',
      'https://other.test/assets/v2.js',
    ],
  });
  assert.equal(bare.report.verdict, 'conformant');
  assert.equal(bare.report.command?.kind, 'match');
  if (bare.report.command?.kind === 'match') {
    assert.deepEqual(
      bare.report.command.candidates.map(({ matches, sameOrigin }) => ({
        matches,
        sameOrigin,
      })),
      [
        { matches: true, sameOrigin: true },
        { matches: false, sameOrigin: false },
      ],
    );
  }

  const malformed = await runMatch({
    ...GLOBAL,
    pattern: 'match=/assets/*',
    dictionaryUrl: 'https://example.test/assets/v1.js',
    urls: ['https://example.test/assets/v2.js'],
  });
  assert.equal(malformed.report.verdict, 'non-conformant');
  assert.equal(
    malformed.report.command?.kind === 'match'
      ? malformed.report.command.valid
      : true,
    false,
  );
  assert.ok(malformed.report.findings.some(({ code }) => code === 'UAD_PARSES'));

  const escaping = await runMatch({
    ...GLOBAL,
    pattern: 'https://other.test/assets/*',
    dictionaryUrl: 'https://example.test/assets/v1.js',
    urls: ['https://other.test/assets/v2.js'],
  });
  assert.equal(escaping.report.verdict, 'non-conformant');
  assert.ok(
    escaping.report.findings.some(
      ({ code }) => code === 'UAD_MATCH_SAME_ORIGIN',
    ),
  );
});

test('validate discovers the first compression-dictionary link and runs the matrix', async (t) => {
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: [],
    tls: false,
  });
  t.after(async () => {
    await serve.close();
  });

  const result = await runValidate({
    ...GLOBAL,
    url: `${serve.origins.http1}/resource`,
    encodings: ['dcb', 'dcz'],
    protocols: ['http/1.1'],
    repeat: 2,
  });

  assert.equal(result.report.verdict, 'conformant');
  assert.equal(result.report.target.kind, 'http');
  if (result.report.target.kind === 'http') {
    assert.equal(
      result.report.target.dictionaryUrl,
      `${serve.origins.http1}/dictionary`,
    );
  }
  assert.equal(
    result.report.checks.find(({ id }) => id === 'FLEET_CONSISTENCY')?.status,
    'pass',
  );
  assert.equal(
    result.report.checks.find(
      ({ id }) => id === 'LINK_DICTIONARY_COVERS_RESOURCE',
    )?.status,
    'pass',
  );
});

test('validate reports no discovery as inconclusive with reasoned skips', async (t) => {
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: [],
    tls: false,
  });
  t.after(async () => {
    await serve.close();
  });

  const result = await runValidate({
    ...GLOBAL,
    url: `${serve.origins.http1}/health`,
    encodings: ['dcb', 'dcz'],
    protocols: ['http/1.1'],
    repeat: 1,
  });

  assert.equal(result.report.verdict, 'inconclusive');
  assert.ok(result.report.findings.some(({ code }) => code === 'NO_DICTIONARY'));
  assert.ok(
    result.report.checks
      .filter(({ status }) => status === 'skip')
      .every(({ skipReason }) => typeof skipReason === 'string'),
  );
});

test('--skip-check removes its findings and safely restores the verdict', async (t) => {
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: ['missing-vary-available-dictionary'],
    tls: false,
  });
  t.after(async () => {
    await serve.close();
  });

  const result = await runValidate({
    ...GLOBAL,
    url: `${serve.origins.http1}/resource`,
    encodings: ['dcb'],
    protocols: ['http/1.1'],
    repeat: 1,
    skipChecks: ['VARY_AVAILABLE_DICTIONARY'],
  });

  assert.equal(result.report.verdict, 'conformant');
  assert.equal(
    result.report.checks.find(
      ({ id }) => id === 'VARY_AVAILABLE_DICTIONARY',
    )?.status,
    'skip',
  );
  assert.equal(
    result.report.findings.some(
      ({ kind, code }) =>
        kind === 'conformance' && code === 'VARY_AVAILABLE_DICTIONARY',
    ),
    false,
  );
});

test('validate does not advertise an unusable discovered dictionary', async (t) => {
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: ['unparseable-use-as-dictionary'],
    tls: false,
  });
  t.after(async () => {
    await serve.close();
  });

  const result = await runValidate({
    ...GLOBAL,
    verbose: true,
    url: `${serve.origins.http1}/resource`,
    dictionaryUrl: `${serve.origins.http1}/dictionary`,
    encodings: ['dcb'],
    protocols: ['http/1.1'],
    repeat: 1,
  });

  assert.equal(result.report.verdict, 'non-conformant');
  assert.equal(result.report.exchanges?.length, 1);
  assert.equal(
    (
      result.report.exchanges?.[0]?.request as
        | { readonly url?: unknown }
        | undefined
    )?.url,
    `${serve.origins.http1}/dictionary`,
  );
  assert.equal(
    result.report.checks.find(
      ({ id }) => id === 'CE_IS_DICTIONARY_ENCODING',
    )?.status,
    'skip',
  );
});
