import assert from 'node:assert/strict';
import test from 'node:test';
import { main } from './cli.js';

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
