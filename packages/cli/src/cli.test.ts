import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { bytesToBase64, bytesToHex, sha256 } from '@compdict/core';
import { main } from './cli.js';
import { runServe } from './commands/serve.js';

const GLOBAL = {
  json: false,
  allowWarnings: false,
  quiet: false,
  color: 'never' as const,
  verbose: false,
};

test('main parses and renders a match command as schema-versioned JSON', async () => {
  const capture = captureOutput();
  try {
    const code = await main([
      'match',
      '/assets/*',
      '--dictionary-url',
      'https://example.test/assets/v1.js',
      '--url',
      'https://example.test/assets/v2.js',
      '--json',
    ]);
    assert.equal(code, 0);
    const report = JSON.parse(capture.stdout()) as {
      readonly schemaVersion: string;
      readonly verdict: string;
      readonly command: { readonly kind: string };
    };
    assert.equal(report.schemaVersion, '1.1.0');
    assert.equal(report.verdict, 'conformant');
    assert.equal(report.command.kind, 'match');
    assert.equal(capture.stderr(), '');
  } finally {
    capture.restore();
  }
});

test('validate defaults to h2 with HTTP/1.1 fallback', async (t) => {
  const serve = await runServe({
    ...GLOBAL,
    port: 0,
    misconfigure: [],
    tls: false,
  });
  t.after(async () => {
    await serve.close();
  });
  const capture = captureOutput();
  try {
    const code = await main([
      'validate',
      `${serve.origins.http1}/resource`,
      '--encoding',
      'dcb',
      '--json',
    ]);
    assert.equal(code, 0);
    const report = JSON.parse(capture.stdout()) as {
      readonly target: { readonly protocols: readonly string[] };
    };
    assert.deepEqual(report.target.protocols, ['http/1.1']);
  } finally {
    capture.restore();
  }
});

test('main returns usage without terminating the process', async () => {
  const capture = captureOutput();
  try {
    const code = await main(['encode', 'input.js']);
    assert.equal(code, 64);
    assert.match(capture.stderr(), /--dictionary is required/);
  } finally {
    capture.restore();
  }
});

test('main rejects options belonging to another command', async () => {
  const capture = captureOutput();
  try {
    const code = await main([
      'match',
      '/assets/*',
      '--dictionary-url',
      'https://example.test/dictionary',
      '--url',
      'https://example.test/assets/app.js',
      '--insecure',
    ]);
    assert.equal(code, 64);
    assert.match(capture.stderr(), /--insecure is not valid for match/);
  } finally {
    capture.restore();
  }
});

test('command help lists its actual options', async () => {
  const capture = captureOutput();
  try {
    const code = await main(['encode', '--help']);
    assert.equal(code, 0);
    assert.match(capture.stdout(), /--window-log <n>/);
    assert.match(capture.stdout(), /--hash-hex/);
    assert.doesNotMatch(capture.stdout(), /--page-url/);
  } finally {
    capture.restore();
  }
});

test('encode rejects windows above the RFC limits as usage errors', async () => {
  const capture = captureOutput();
  try {
    const code = await main([
      'encode',
      'input.js',
      '--dictionary',
      'dictionary.js',
      '--encoding',
      'dcb',
      '--out',
      'output.dcb',
      '--window-log',
      '25',
    ]);
    assert.equal(code, 64);
    assert.match(capture.stderr(), /--window-log must be from 10 to 24/);
  } finally {
    capture.restore();
  }
});

test('encode hash flags append the dictionary digest to the output path', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'compdict-cli-hash-'));
  t.after(async () => {
    await rm(directory, { recursive: true });
  });
  const inputPath = join(directory, 'input.js');
  const dictionaryPath = join(directory, 'dictionary.js');
  const dictionary = Buffer.from('shared dictionary data\n'.repeat(64));
  const input = Buffer.from('shared dictionary data\n'.repeat(63) + 'new\n');
  await Promise.all([
    writeFile(inputPath, input),
    writeFile(dictionaryPath, dictionary),
  ]);
  const digest = sha256(dictionary);
  const base64url = bytesToBase64(digest)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/u, '');

  for (const item of [
    {
      flag: '--hash',
      suffix: base64url,
      outputPath: join(directory, 'output-base64.dcb'),
    },
    {
      flag: '--hash-hex',
      suffix: bytesToHex(digest),
      outputPath: join(directory, 'output-hex.dcb'),
    },
  ] as const) {
    const capture = captureOutput();
    try {
      const code = await main([
        'encode',
        inputPath,
        '--dictionary',
        dictionaryPath,
        '--encoding',
        'dcb',
        '--quality',
        '1',
        '--out',
        item.outputPath,
        item.flag,
        '--quiet',
      ]);
      assert.equal(code, 0, item.flag);
      assert.ok(
        (await readFile(`${item.outputPath}.${item.suffix}`)).byteLength > 36,
        item.flag,
      );
      await assert.rejects(readFile(item.outputPath), item.flag);
    } finally {
      capture.restore();
    }
  }
});

test('encode hash flags are mutually exclusive', async () => {
  const capture = captureOutput();
  try {
    const code = await main([
      'encode',
      'input.js',
      '--dictionary',
      'dictionary.js',
      '--encoding',
      'dcb',
      '--out',
      'output.dcb',
      '--hash',
      '--hash-hex',
    ]);
    assert.equal(code, 64);
    assert.match(capture.stderr(), /--hash and --hash-hex cannot be used together/);
  } finally {
    capture.restore();
  }
});

test('quiet conformant output emits no blank line', async () => {
  const capture = captureOutput();
  try {
    const code = await main([
      'match',
      '/assets/*',
      '--dictionary-url',
      'https://example.test/dictionary',
      '--url',
      'https://example.test/assets/app.js',
      '--quiet',
    ]);
    assert.equal(code, 0);
    assert.equal(capture.stdout(), '');
  } finally {
    capture.restore();
  }
});

test('--allow-warnings changes only the warning exit code', async () => {
  const argv = [
    'match',
    'match="/assets/*", match-dest=("unknown-destination")',
    '--dictionary-url',
    'https://example.test/assets/v1.js',
    '--url',
    'https://example.test/assets/v2.js',
    '--json',
  ];
  const first = captureOutput();
  let warningCode: number;
  try {
    warningCode = await main(argv);
  } finally {
    first.restore();
  }
  const second = captureOutput();
  let allowedCode: number;
  try {
    allowedCode = await main([...argv, '--allow-warnings']);
  } finally {
    second.restore();
  }

  assert.equal(warningCode, 1);
  assert.equal(allowedCode, 0);
});

function captureOutput(): {
  readonly stdout: () => string;
  readonly stderr: () => string;
  readonly restore: () => void;
} {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const stdoutWrite = process.stdout.write.bind(process.stdout);
  const stderrWrite = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    stdoutChunks.push(String(chunk));
    return true;
  });
  process.stderr.write = ((chunk: string | Uint8Array) => {
    stderrChunks.push(String(chunk));
    return true;
  });
  return {
    stdout: () => stdoutChunks.join(''),
    stderr: () => stderrChunks.join(''),
    restore: () => {
      process.stdout.write = stdoutWrite;
      process.stderr.write = stderrWrite;
    },
  };
}
