#!/usr/bin/env node
/**
 * Generate the RFC 9842 stream fixture corpus.
 *
 * The generator uses the committed wasm codecs through @compdict/core's built
 * bindings. Run `npm run build` first.
 *
 *   node scripts/generate-fixtures.mjs
 *   node scripts/generate-fixtures.mjs --check
 *   node scripts/generate-fixtures.mjs --validate
 */

import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import {
  mkdir,
  readFile,
  readdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES_ROOT = join(ROOT, 'fixtures');
const MANIFEST_PATH = join(FIXTURES_ROOT, 'manifest.json');
const SCHEMA_PATH = join(FIXTURES_ROOT, 'manifest.schema.json');
const GENERATED_DIRECTORIES = [
  'dictionaries',
  'originals',
  'streams',
];
const mode = process.argv[2];

if (
  process.argv.length > 3 ||
  (mode !== undefined && mode !== '--check' && mode !== '--validate')
) {
  throw new Error(
    'usage: node scripts/generate-fixtures.mjs [--check|--validate]',
  );
}

const schema = JSON.parse(await readFile(SCHEMA_PATH, 'utf8'));

function schemaTarget(rootSchema, reference) {
  if (!reference.startsWith('#/')) {
    throw new Error(`unsupported schema reference ${reference}`);
  }
  return reference
    .slice(2)
    .split('/')
    .reduce((value, part) => value[part.replaceAll('~1', '/').replaceAll('~0', '~')], rootSchema);
}

function valueType(value) {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'null';
  return typeof value;
}

function validateAgainstSchema(value, node, path = '$') {
  if (node.$ref !== undefined) {
    validateAgainstSchema(value, schemaTarget(schema, node.$ref), path);
    return;
  }

  if (node.type !== undefined && valueType(value) !== node.type) {
    throw new Error(
      `${path}: expected ${node.type}, got ${valueType(value)}`,
    );
  }
  if (node.const !== undefined && value !== node.const) {
    throw new Error(`${path}: expected constant ${JSON.stringify(node.const)}`);
  }
  if (node.enum !== undefined && !node.enum.includes(value)) {
    throw new Error(
      `${path}: expected one of ${node.enum.map(JSON.stringify).join(', ')}`,
    );
  }
  if (node.pattern !== undefined && !new RegExp(node.pattern, 'u').test(value)) {
    throw new Error(`${path}: does not match ${node.pattern}`);
  }

  if (node.type === 'object') {
    for (const required of node.required ?? []) {
      if (!Object.hasOwn(value, required)) {
        throw new Error(`${path}: missing required property ${required}`);
      }
    }
    const properties = node.properties ?? {};
    if (node.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(properties, key)) {
          throw new Error(`${path}: unexpected property ${key}`);
        }
      }
    }
    for (const [key, childSchema] of Object.entries(properties)) {
      if (Object.hasOwn(value, key)) {
        validateAgainstSchema(value[key], childSchema, `${path}.${key}`);
      }
    }
  }

  if (node.type === 'array' && node.items !== undefined) {
    value.forEach((item, index) => {
      validateAgainstSchema(item, node.items, `${path}[${index}]`);
    });
  }
}

function fixturePath(relativePath) {
  const absolute = resolve(FIXTURES_ROOT, relativePath);
  const prefix = `${FIXTURES_ROOT}${sep}`;
  if (!absolute.startsWith(prefix)) {
    throw new Error(`fixture path escapes fixtures/: ${relativePath}`);
  }
  return absolute;
}

async function validateReferencedFiles(manifest) {
  const ids = new Set();
  for (const fixture of manifest.fixtures) {
    if (ids.has(fixture.id)) {
      throw new Error(`duplicate fixture id ${fixture.id}`);
    }
    ids.add(fixture.id);

    for (const [kind, path] of Object.entries(fixture.files)) {
      const info = await stat(fixturePath(path)).catch(() => null);
      if (info === null || !info.isFile()) {
        throw new Error(`${fixture.id}: ${kind} file does not exist: ${path}`);
      }
    }
  }
}

async function validateExistingManifest() {
  const manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
  validateAgainstSchema(manifest, schema);
  await validateReferencedFiles(manifest);
  return manifest;
}

if (mode === '--validate') {
  const manifest = await validateExistingManifest();
  console.log(
    `validated ${relative(ROOT, MANIFEST_PATH)} (${manifest.fixtures.length} fixtures)`,
  );
  process.exit(0);
}

function utf8(value) {
  return new TextEncoder().encode(value);
}

function concat(...parts) {
  const length = parts.reduce((total, part) => total + part.byteLength, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

function copy(bytes, mutate) {
  const result = bytes.slice();
  mutate(result);
  return result;
}

function sha256(bytes) {
  return new Uint8Array(createHash('sha256').update(bytes).digest());
}

function fixture({
  id,
  description,
  encoding,
  category,
  stream,
  dictionary,
  original,
  valid,
  checks = [],
  rfcSections,
  decodes,
  notes,
}) {
  const extension = encoding;
  return {
    manifest: {
      id,
      description,
      encoding,
      category,
      files: {
        stream: `streams/${id}.${extension}`,
        dictionary: 'dictionaries/shared-dictionary.txt',
        ...(original === undefined
          ? {}
          : { original: 'originals/updated-resource.txt' }),
      },
      expect: {
        valid,
        checks,
        rfcSections,
        decodes,
      },
      notes,
    },
    stream,
    dictionary,
    original,
  };
}

async function loadCore() {
  try {
    const registry = await import(
      new URL('../packages/core/dist/codec/registry.js', import.meta.url).href
    );
    const framing = await import(
      new URL('../packages/core/dist/framing/framed.js', import.meta.url).href
    );
    return { ...registry, ...framing };
  } catch (error) {
    throw new Error(
      'could not load built @compdict/core modules; run `npm run build` first',
      { cause: error },
    );
  }
}

const core = await loadCore();
const packageManifest = JSON.parse(
  await readFile(join(ROOT, 'packages/core/package.json'), 'utf8'),
);

const dictionary = utf8(
  [
    'export const API_VERSION = "2026-07";',
    'export function renderProduct(product) {',
    '  return `<article data-id="${product.id}"><h2>${product.name}</h2>` +',
    '    `<p>${product.description}</p><strong>${product.price}</strong></article>`;',
    '}',
    'export function productUrl(id) { return `/products/${id}`; }',
    '',
  ].join('\n').repeat(160),
);
const original = utf8(
  [
    'export const API_VERSION = "2026-08";',
    'export function renderProduct(product) {',
    '  return `<article data-id="${product.id}"><h2>${product.title}</h2>` +',
    '    `<p>${product.description}</p><strong>USD ${product.price}</strong></article>`;',
    '}',
    'export function productUrl(id) { return `/catalog/products/${id}`; }',
    '',
  ].join('\n').repeat(160),
);
const dictionaryHash = sha256(dictionary);
const wrongHash = copy(dictionaryHash, (bytes) => {
  bytes[0] ^= 0xff;
});

const dcbEncoder = await core.loadEncoder('dcb');
const dczEncoder = await core.loadEncoder('dcz');
const dcbDecoder = await core.loadDecoder('dcb');
const dczDecoder = await core.loadDecoder('dcz');

const dcbBare = (
  await dcbEncoder.encode(original, {
    dictionary,
    quality: 11,
    windowLog: 24,
  })
).output;
const dczBare = (
  await dczEncoder.encode(original, {
    dictionary,
    quality: 22,
    windowLog: 23,
  })
).output;
const dcbOversizedBare = (
  await dcbEncoder.encode(original, {
    dictionary,
    quality: 5,
    windowLog: 25,
  })
).output;
const dczOversizedBare = (
  await dczEncoder.encode(original, {
    dictionary,
    quality: 3,
    windowLog: 28,
  })
).output;

const dcbHeader = core.buildFramedHeader('dcb', dictionaryHash);
const dczHeader = core.buildFramedHeader('dcz', dictionaryHash);
const dcbValid = concat(dcbHeader, dcbBare);
const dczValid = concat(dczHeader, dczBare);
const trailingBytes = Uint8Array.of(0xde, 0xad, 0xbe, 0xef);

const generatedFixtures = [
  fixture({
    id: 'dcb-valid',
    description: 'Valid dcb stream using a Brotli prefix dictionary.',
    encoding: 'dcb',
    category: 'valid',
    stream: dcbValid,
    dictionary,
    original,
    valid: true,
    rfcSections: ['4'],
    decodes: true,
    notes: 'The decoded bytes must equal originals/updated-resource.txt exactly.',
  }),
  fixture({
    id: 'dcz-valid',
    description: 'Valid dcz stream using a Zstandard raw prefix.',
    encoding: 'dcz',
    category: 'valid',
    stream: dczValid,
    dictionary,
    original,
    valid: true,
    rfcSections: ['5'],
    decodes: true,
    notes: 'The 40-byte prefix is a Zstandard skippable frame containing the dictionary digest.',
  }),
  fixture({
    id: 'dcb-wrong-magic',
    description: 'dcb stream whose first magic byte is wrong.',
    encoding: 'dcb',
    category: 'framing',
    stream: copy(dcbValid, (bytes) => {
      bytes[0] = 0;
    }),
    dictionary,
    original,
    valid: false,
    checks: ['STREAM_MAGIC_VALID'],
    rfcSections: ['4'],
    decodes: true,
    notes: 'The outer magic is invalid, but the Brotli payload still round-trips.',
  }),
  fixture({
    id: 'dcz-wrong-magic',
    description: 'dcz stream whose skippable-frame tag is wrong.',
    encoding: 'dcz',
    category: 'framing',
    stream: copy(dczValid, (bytes) => {
      bytes[0] = 0;
    }),
    dictionary,
    original,
    valid: false,
    checks: ['STREAM_MAGIC_VALID'],
    rfcSections: ['5'],
    decodes: true,
    notes: 'The outer magic is invalid, but the Zstandard payload still round-trips.',
  }),
  fixture({
    id: 'dcb-cross-encoding-magic',
    description: 'dcz bytes labelled as dcb.',
    encoding: 'dcb',
    category: 'framing',
    stream: dczValid,
    dictionary,
    valid: false,
    checks: ['STREAM_MAGIC_VALID'],
    rfcSections: ['4', '5'],
    decodes: false,
    notes: 'An implementation must not accommodate the other dictionary encoding.',
  }),
  fixture({
    id: 'dcz-cross-encoding-magic',
    description: 'dcb bytes labelled as dcz.',
    encoding: 'dcz',
    category: 'framing',
    stream: dcbValid,
    dictionary,
    valid: false,
    checks: ['STREAM_MAGIC_VALID'],
    rfcSections: ['4', '5'],
    decodes: false,
    notes: 'An implementation must not accommodate the other dictionary encoding.',
  }),
  fixture({
    id: 'dcz-malformed-header',
    description: 'dcz skippable-frame header declares a 31-byte digest.',
    encoding: 'dcz',
    category: 'framing',
    stream: copy(dczValid, (bytes) => {
      bytes[4] = 31;
    }),
    dictionary,
    original,
    valid: false,
    checks: ['STREAM_MAGIC_VALID'],
    rfcSections: ['5'],
    decodes: true,
    notes: 'RFC 9842 fixes the skippable-frame content size at 32 bytes; the payload still round-trips.',
  }),
  fixture({
    id: 'dcb-truncated-header',
    description: 'dcb stream cut off one byte before its fixed header ends.',
    encoding: 'dcb',
    category: 'truncation',
    stream: dcbHeader.slice(0, dcbHeader.byteLength - 1),
    dictionary,
    valid: false,
    checks: ['STREAM_HEADER_COMPLETE'],
    rfcSections: ['4'],
    decodes: false,
    notes: 'The complete four-byte magic is present, but the digest is only 31 bytes.',
  }),
  fixture({
    id: 'dcz-truncated-header',
    description: 'dcz stream cut off one byte before its fixed header ends.',
    encoding: 'dcz',
    category: 'truncation',
    stream: dczHeader.slice(0, dczHeader.byteLength - 1),
    dictionary,
    valid: false,
    checks: ['STREAM_HEADER_COMPLETE'],
    rfcSections: ['5'],
    decodes: false,
    notes: 'The complete eight-byte magic is present, but the digest is only 31 bytes.',
  }),
  fixture({
    id: 'dcb-truncated-payload',
    description: 'dcb payload ends halfway through its Brotli stream.',
    encoding: 'dcb',
    category: 'truncation',
    stream: concat(dcbHeader, dcbBare.slice(0, Math.floor(dcbBare.byteLength / 2))),
    dictionary,
    valid: false,
    checks: ['STREAM_DECODES'],
    rfcSections: ['4'],
    decodes: false,
    notes: 'The fixed header is complete, so rejection must come from the compressed payload.',
  }),
  fixture({
    id: 'dcz-truncated-payload',
    description: 'dcz payload ends halfway through its Zstandard frame.',
    encoding: 'dcz',
    category: 'truncation',
    stream: concat(dczHeader, dczBare.slice(0, Math.floor(dczBare.byteLength / 2))),
    dictionary,
    valid: false,
    checks: ['STREAM_DECODES'],
    rfcSections: ['5'],
    decodes: false,
    notes: 'The fixed header is complete, so rejection must come from the compressed payload.',
  }),
  fixture({
    id: 'dcb-hash-mismatch',
    description: 'Valid Brotli payload with the wrong dictionary digest in its dcb header.',
    encoding: 'dcb',
    category: 'hash',
    stream: concat(core.buildFramedHeader('dcb', wrongHash), dcbBare),
    dictionary,
    original,
    valid: false,
    checks: ['STREAM_HASH_MATCHES_DICTIONARY'],
    rfcSections: ['2.2', '4'],
    decodes: true,
    notes: 'The payload still decodes with the supplied dictionary; digest validation is a separate requirement.',
  }),
  fixture({
    id: 'dcz-hash-mismatch',
    description: 'Valid Zstandard payload with the wrong dictionary digest in its dcz header.',
    encoding: 'dcz',
    category: 'hash',
    stream: concat(core.buildFramedHeader('dcz', wrongHash), dczBare),
    dictionary,
    original,
    valid: false,
    checks: ['STREAM_HASH_MATCHES_DICTIONARY'],
    rfcSections: ['2.2', '5'],
    decodes: true,
    notes: 'The payload still decodes with the supplied dictionary; digest validation is a separate requirement.',
  }),
  fixture({
    id: 'dcb-oversized-window',
    description: 'Decodable dcb stream using Brotli lgwin 25.',
    encoding: 'dcb',
    category: 'window',
    stream: concat(dcbHeader, dcbOversizedBare),
    dictionary,
    original,
    valid: false,
    checks: ['STREAM_WINDOW_WITHIN_LIMIT'],
    rfcSections: ['4'],
    decodes: true,
    notes: 'The 32 MiB large-window extension exceeds dcb support requirements but decodes in diagnostic mode.',
  }),
  fixture({
    id: 'dcz-oversized-window',
    description: 'Decodable dcz stream using Zstandard windowLog 28.',
    encoding: 'dcz',
    category: 'window',
    stream: concat(dczHeader, dczOversizedBare),
    dictionary,
    original,
    valid: false,
    checks: ['STREAM_WINDOW_WITHIN_LIMIT'],
    rfcSections: ['5'],
    decodes: true,
    notes: 'The 256 MiB window exceeds the 128 MiB ceiling but decodes in diagnostic mode.',
  }),
  fixture({
    id: 'dcb-trailing-garbage',
    description: 'Valid dcb stream followed by four unrelated bytes.',
    encoding: 'dcb',
    category: 'trailing',
    stream: concat(dcbValid, trailingBytes),
    dictionary,
    original,
    valid: false,
    checks: ['STREAM_NO_TRAILING_GARBAGE'],
    rfcSections: ['4'],
    decodes: true,
    notes: 'The Brotli stream completes before the final de ad be ef bytes.',
  }),
  fixture({
    id: 'dcz-trailing-garbage',
    description: 'Valid dcz stream followed by four unrelated bytes.',
    encoding: 'dcz',
    category: 'trailing',
    stream: concat(dczValid, trailingBytes),
    dictionary,
    original,
    valid: false,
    checks: ['STREAM_NO_TRAILING_GARBAGE'],
    rfcSections: ['5'],
    decodes: true,
    notes: 'The Zstandard frame completes before the final de ad be ef bytes.',
  }),
];

async function verifyDecodeExpectations() {
  for (const generated of generatedFixtures) {
    const { manifest, stream: bytes } = generated;
    const parsed = core.parseFramedHeader(bytes, manifest.encoding);
    let decoded = null;
    let decodeError = null;

    const decoder = manifest.encoding === 'dcb' ? dcbDecoder : dczDecoder;
    const payloadOffset = parsed.ok
      ? parsed.value.payloadOffset
      : manifest.encoding === 'dcb' ? 36 : 40;
    try {
      decoded = await decoder.decode(bytes.subarray(payloadOffset), {
        dictionary,
        allowOversizedWindow: true,
      });
    } catch (error) {
      decodeError = error;
    }

    const observedDecodes = decoded !== null;
    if (observedDecodes !== manifest.expect.decodes) {
      throw new Error(
        `${manifest.id}: expected decodes=${String(manifest.expect.decodes)}, observed ${String(observedDecodes)}`,
        decodeError === null ? undefined : { cause: decodeError },
      );
    }
    if (
      decoded !== null &&
      generated.original !== undefined &&
      !Buffer.from(decoded.output).equals(Buffer.from(generated.original))
    ) {
      throw new Error(`${manifest.id}: decoded output does not match its original`);
    }
    if (manifest.expect.valid && (
      !manifest.expect.decodes ||
      manifest.expect.checks.length !== 0
    )) {
      throw new Error(`${manifest.id}: a valid fixture has contradictory expectations`);
    }
    if (!manifest.expect.valid && manifest.expect.checks.length === 0) {
      throw new Error(`${manifest.id}: an invalid fixture names no failing check`);
    }
  }
}

await verifyDecodeExpectations();

const manifest = {
  $schema: './manifest.schema.json',
  $comment:
    'Generated by scripts/generate-fixtures.mjs. Paths are relative to this manifest. expect.decodes is independent of expect.valid.',
  formatVersion: '1.0.0',
  generator: {
    compdict: packageManifest.version,
    brotliCommit: dcbEncoder.info.commit,
    zstdCommit: dczEncoder.info.commit,
  },
  fixtures: generatedFixtures.map(({ manifest: entry }) => entry),
};
validateAgainstSchema(manifest, schema);

const outputs = new Map([
  ['dictionaries/shared-dictionary.txt', dictionary],
  ['originals/updated-resource.txt', original],
  ...generatedFixtures.map(({ manifest: entry, stream }) => [
    entry.files.stream,
    stream,
  ]),
  ['manifest.json', `${JSON.stringify(manifest, null, 2)}\n`],
]);

async function generatedFilesOnDisk() {
  const files = [];
  async function walk(directory) {
    const entries = await readdir(join(FIXTURES_ROOT, directory), {
      withFileTypes: true,
    }).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      const child = join(directory, entry.name);
      if (entry.isDirectory()) await walk(child);
      else if (entry.isFile()) files.push(child);
    }
  }
  for (const directory of GENERATED_DIRECTORIES) await walk(directory);
  return files.sort();
}

async function differingOutputs() {
  const differences = [];
  for (const [path, expected] of outputs) {
    const actual = await readFile(fixturePath(path)).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    const expectedBytes =
      typeof expected === 'string' ? Buffer.from(expected) : Buffer.from(expected);
    if (actual === null || !actual.equals(expectedBytes)) differences.push(path);
  }
  for (const path of await generatedFilesOnDisk()) {
    if (!outputs.has(path)) differences.push(path);
  }
  return differences.sort();
}

if (mode === '--check') {
  const differences = await differingOutputs();
  if (differences.length !== 0) {
    throw new Error(
      `fixture corpus is not reproducible; differing files:\n${differences.map((path) => `  ${path}`).join('\n')}`,
    );
  }
  await validateExistingManifest();
  console.log(`fixture corpus is byte-identical (${manifest.fixtures.length} fixtures)`);
  process.exit(0);
}

for (const [path, content] of outputs) {
  const absolute = fixturePath(path);
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, content);
}
for (const path of await generatedFilesOnDisk()) {
  if (!outputs.has(path)) await unlink(fixturePath(path));
}

await validateExistingManifest();
console.log(
  `wrote ${manifest.fixtures.length} fixtures with Brotli ${dcbEncoder.info.version} and Zstandard ${dczEncoder.info.version}`,
);
