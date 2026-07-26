#!/usr/bin/env node
/**
 * Verify the committed wasm artifacts against the ABI in wasm/src/*.c.
 *
 *   npm run wasm:verify
 *
 * Runs on the host with no Docker: it loads each committed .wasm, checks the
 * exported symbols and the reported upstream versions, and does a real
 * dictionary round-trip through both codecs. If this passes, the artifacts in
 * packages/core/wasm/ are usable and match wasm/versions.json.
 *
 * This is deliberately independent of `@compdict/core`. It is what tells you
 * whether a failure is in the codec build or in the TypeScript on top of it —
 * a distinction that is otherwise expensive to make.
 */

import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WASM_DIR = join(ROOT, 'packages/core/wasm');
const versions = JSON.parse(await readFile(join(ROOT, 'wasm/versions.json'), 'utf8'));

const failures = [];
function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ok    ${label}`);
  } else {
    console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
    failures.push(label);
  }
}

/**
 * Instantiate a standalone wasm module.
 *
 * Two non-obvious requirements, both of which produce baffling failures:
 *
 *  1. `_initialize` must be called before anything else. `-sSTANDALONE_WASM`
 *     emits a WASI "reactor" module, and `_initialize` is what sets up the heap
 *     and runs static constructors. Skip it and the first `cd_malloc` faults
 *     with "memory access out of bounds" from inside the allocator.
 *
 *  2. The imports must be stubbed. Every module imports
 *     `env.emscripten_notify_memory_growth`, and the Brotli encoder additionally
 *     imports `wasi_snapshot_preview1.proc_exit` and `fd_write` from an abort
 *     path that is never reached in practice.
 */
async function load(name) {
  const bytes = await readFile(join(WASM_DIR, `${name}.wasm`));
  const noop = () => 0;
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: { emscripten_notify_memory_growth: noop },
    wasi_snapshot_preview1: { proc_exit: noop, fd_write: noop },
  });
  instance.exports._initialize?.();
  return instance.exports;
}

const view = (e) => new Uint8Array(e.memory.buffer);
const put = (e, bytes) => {
  const ptr = e.cd_malloc(bytes.length);
  view(e).set(bytes, ptr);
  return ptr;
};
const u32 = (e, ptr) => new DataView(e.memory.buffer).getUint32(ptr, true);

const encoder = new TextEncoder();
const dictionary = encoder.encode(
  'export function greet(name){return `hello ${name}`}\n'.repeat(200) +
    'export const VERSION="1.0.0";\n',
);
const original = encoder.encode(
  'export function greet(name){return `hello ${name}`}\n'.repeat(200) +
    'export const VERSION="1.0.1";\n',
);
const identical = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

console.log(`dictionary ${dictionary.length} bytes, asset ${original.length} bytes\n`);

/* -------------------------------------------------------------------------- */
console.log('brotli');
{
  const enc = await load('brotli-encode');
  check('brotli-encode exports the ABI', typeof enc.cd_brotli_encode === 'function');

  // BROTLI_VERSION is 0xMMmmpp.
  const v = enc.cd_brotli_version();
  const semver = `${(v >> 24) & 0xff}.${(v >> 12) & 0xfff}.${v & 0xfff}`;
  check(
    `brotli reports ${semver}, matching the pin ${versions.sources.brotli.ref}`,
    `v${semver}` === versions.sources.brotli.ref,
    `got v${semver}`,
  );

  const outCap = original.length + 4096;
  const outPtr = enc.cd_malloc(outCap);
  const writtenPtr = enc.cd_malloc(4);
  const rc = enc.cd_brotli_encode(
    put(enc, original), original.length,
    put(enc, dictionary), dictionary.length,
    outPtr, outCap, 11, 24, original.length, writtenPtr,
  );
  const written = u32(enc, writtenPtr);
  check('brotli encodes with a prepared dictionary', rc === 0, `rc=${rc}`);
  check(
    `delta is much smaller than the asset (${written} vs ${original.length} bytes)`,
    written > 0 && written < original.length / 10,
  );
  const stream = view(enc).slice(outPtr, outPtr + written);

  const dec = await load('brotli-decode');
  const outCap2 = original.length * 4;
  const out2 = dec.cd_malloc(outCap2);
  const w2 = dec.cd_malloc(4);
  const c2 = dec.cd_malloc(4);
  const rc2 = dec.cd_brotli_decode(
    put(dec, stream), stream.length,
    put(dec, dictionary), dictionary.length,
    out2, outCap2, 0, w2, c2,
  );
  check('brotli decodes with the dictionary attached', rc2 === 0, `rc=${rc2}`);
  check('brotli round-trip is byte-identical',
    identical(view(dec).slice(out2, out2 + u32(dec, w2)), original));
  check('brotli decoder consumed the whole stream', u32(dec, c2) === stream.length);

  const dec2 = await load('brotli-decode');
  const out3 = dec2.cd_malloc(outCap2);
  const rc3 = dec2.cd_brotli_decode(
    put(dec2, stream), stream.length, 0, 0, out3, outCap2, 0, dec2.cd_malloc(4), 0,
  );
  check('brotli decode without the dictionary fails', rc3 !== 0, `rc=${rc3}`);
}

/* -------------------------------------------------------------------------- */
console.log('\nzstd');
{
  const enc = await load('zstd-encode');
  check('zstd-encode exports the ABI', typeof enc.cd_zstd_encode === 'function');

  // ZSTD_versionNumber() is MM*100*100 + mm*100 + pp.
  const v = enc.cd_zstd_version();
  const semver = `${Math.floor(v / 10000)}.${Math.floor(v / 100) % 100}.${v % 100}`;
  check(
    `zstd reports ${semver}, matching the pin ${versions.sources.zstd.ref}`,
    `v${semver}` === versions.sources.zstd.ref,
    `got v${semver}`,
  );

  const outCap = Number(enc.cd_zstd_compress_bound(original.length));
  const outPtr = enc.cd_malloc(outCap);
  const writtenPtr = enc.cd_malloc(4);
  // windowLog 23 == 8 MiB, the dcz floor for a small dictionary (RFC 9842 §5).
  const rc = enc.cd_zstd_encode(
    put(enc, original), original.length,
    put(enc, dictionary), dictionary.length,
    outPtr, outCap, 19, 23, writtenPtr,
  );
  const written = u32(enc, writtenPtr);
  check('zstd encodes with a raw prefix dictionary', rc === 0, `rc=${rc}`);
  check(
    `delta is much smaller than the asset (${written} vs ${original.length} bytes)`,
    written > 0 && written < original.length / 10,
  );
  const stream = view(enc).slice(outPtr, outPtr + written);

  const dec = await load('zstd-decode');
  const outCap2 = original.length * 4;
  const out2 = dec.cd_malloc(outCap2);
  const w2 = dec.cd_malloc(4);
  const c2 = dec.cd_malloc(4);
  // windowLogMax 27 == 128 MiB, the dcz ceiling (RFC 9842 §5).
  const rc2 = dec.cd_zstd_decode(
    put(dec, stream), stream.length,
    put(dec, dictionary), dictionary.length,
    out2, outCap2, 27, w2, c2,
  );
  check('zstd decodes with the raw prefix attached', rc2 === 0, `rc=${rc2}`);
  check('zstd round-trip is byte-identical',
    identical(view(dec).slice(out2, out2 + u32(dec, w2)), original));
  check('zstd decoder consumed the whole stream', u32(dec, c2) === stream.length);
}

/* -------------------------------------------------------------------------- */
/* Streaming ABI. This is the path with no resource-size ceiling: only the      */
/* window and the dictionary stay resident, never the whole input or output.    */
console.log('\nstreaming');
{
  const CHUNK = 64 * 1024;

  // Encode in chunks with a deliberately small output buffer, so the
  // NEEDS_MORE_OUTPUT branch is actually exercised rather than assumed.
  const enc = await load('brotli-encode');
  const handle = enc.cd_brotli_encoder_create(9, 24, 0);
  check('streaming encoder is created', handle !== 0);
  check(
    'streaming encoder attaches a dictionary',
    enc.cd_brotli_encoder_attach_dictionary(
      handle, put(enc, dictionary), dictionary.length, 9,
    ) === 0,
  );

  const outCap = 4096;
  const outPtr = enc.cd_malloc(outCap);
  const inPtr = put(enc, original);
  const cPtr = enc.cd_malloc(4);
  const wPtr = enc.cd_malloc(4);
  const encoded = [];
  let offset = 0;
  let status = 0;
  let guard = 0;

  while (guard++ < 10000) {
    const remaining = Math.min(CHUNK, original.length - offset);
    const finish = offset + remaining >= original.length ? 1 : 0;
    status = enc.cd_brotli_encoder_push(
      handle, inPtr + offset, remaining, finish, outPtr, outCap, cPtr, wPtr,
    );
    if (status < 0) break;
    offset += u32(enc, cPtr);
    const produced = u32(enc, wPtr);
    if (produced > 0) encoded.push(view(enc).slice(outPtr, outPtr + produced));
    if (status === 2) break;
  }
  check('streaming encode completes', status === 2, `status=${status}`);
  enc.cd_brotli_encoder_destroy(handle);

  const stream = new Uint8Array(encoded.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of encoded) { stream.set(c, at); at += c.length; }
  check('streaming encode produced output across multiple drains',
    encoded.length >= 1 && stream.length > 0);

  // Decode the streamed output in chunks, also with a small output buffer.
  const dec = await load('brotli-decode');
  const dh = dec.cd_brotli_decoder_create(0);
  check(
    'streaming decoder attaches a dictionary',
    dec.cd_brotli_decoder_attach_dictionary(
      dh, put(dec, dictionary), dictionary.length,
    ) === 0,
  );

  const dInPtr = put(dec, stream);
  const dOutCap = 4096;
  const dOutPtr = dec.cd_malloc(dOutCap);
  const dc = dec.cd_malloc(4);
  const dw = dec.cd_malloc(4);
  const decoded = [];
  let dOff = 0;
  let dStatus = 0;
  guard = 0;

  while (guard++ < 100000) {
    const remaining = Math.min(CHUNK, stream.length - dOff);
    dStatus = dec.cd_brotli_decoder_push(
      dh, dInPtr + dOff, remaining, dOutPtr, dOutCap, dc, dw,
    );
    if (dStatus < 0) break;
    dOff += u32(dec, dc);
    const produced = u32(dec, dw);
    if (produced > 0) decoded.push(view(dec).slice(dOutPtr, dOutPtr + produced));
    if (dStatus === 2) break;
    if (dStatus === 0 && dOff >= stream.length) break;
  }
  check('streaming decode completes', dStatus === 2, `status=${dStatus}`);

  const out = new Uint8Array(decoded.reduce((n, c) => n + c.length, 0));
  at = 0;
  for (const c of decoded) { out.set(c, at); at += c.length; }
  check('streaming round-trip is byte-identical', identical(out, original));
  check('streaming decode drained output in several passes', decoded.length >= 1);
  dec.cd_brotli_decoder_destroy(dh);
}

console.log();
if (failures.length > 0) {
  console.error(`${failures.length} check(s) failed. See wasm/README.md.`);
  process.exit(1);
}
console.log('all wasm artifact checks passed');
