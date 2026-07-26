import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NPM = process.env.npm_execpath ?? join(dirname(process.execPath), 'npm');
const PACKAGE_RULES = [
  {
    workspace: '@compdict/core',
    directory: 'core',
    dependency: null,
    required: [
      'LICENSE',
      'NOTICE',
      'THIRD-PARTY-LICENSES.md',
      'README.md',
      'dist/index.js',
      'dist/index.d.ts',
      'wasm/brotli-decode.wasm',
      'wasm/brotli-encode.wasm',
      'wasm/zstd-decode.wasm',
      'wasm/zstd-encode.wasm',
    ],
  },
  {
    workspace: '@compdict/cli',
    directory: 'cli',
    dependency: '@compdict/core',
    required: [
      'LICENSE',
      'NOTICE',
      'THIRD-PARTY-LICENSES.md',
      'README.md',
      'dist/index.js',
      'dist/index.d.ts',
      'dist/bin/compdict.js',
      'schema/report-1.0.0.json',
      'schema/report-1.1.0.json',
    ],
  },
  {
    workspace: 'compdict',
    directory: 'compdict',
    dependency: '@compdict/cli',
    required: [
      'LICENSE',
      'NOTICE',
      'THIRD-PARTY-LICENSES.md',
      'README.md',
      'dist/index.js',
      'dist/index.d.ts',
      'dist/bin/compdict.js',
    ],
  },
];

const rootVersion = JSON.parse(
  await readFile(join(ROOT, 'packages/core/package.json'), 'utf8'),
).version;

for (const rule of PACKAGE_RULES) {
  const packageJson = JSON.parse(
    await readFile(
      join(ROOT, 'packages', rule.directory, 'package.json'),
      'utf8',
    ),
  );
  if (packageJson.version !== rootVersion) {
    throw new Error(
      `${rule.workspace} version ${String(packageJson.version)} does not match ${String(rootVersion)}`,
    );
  }
  if (
    rule.dependency !== null &&
    packageJson.dependencies?.[rule.dependency] !== rootVersion
  ) {
    throw new Error(
      `${rule.workspace} must depend on ${rule.dependency} at ${String(rootVersion)}`,
    );
  }

  const raw = execFileSync(
    process.execPath,
    [
      NPM,
      'pack',
      '--dry-run',
      '--json',
      '--workspace',
      rule.workspace,
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );
  const result = JSON.parse(raw)[0];
  if (result === undefined || !Array.isArray(result.files)) {
    throw new Error(`npm pack returned no file list for ${rule.workspace}`);
  }
  const paths = new Set(result.files.map(({ path }) => path));
  const missing = rule.required.filter((path) => !paths.has(path));
  if (missing.length > 0) {
    throw new Error(
      `${rule.workspace} package is missing: ${missing.join(', ')}`,
    );
  }
  const leakedTests = [...paths].filter((path) => path.includes('.test.'));
  if (leakedTests.length > 0) {
    throw new Error(
      `${rule.workspace} package contains test output: ${leakedTests.join(', ')}`,
    );
  }
  console.log(
    `${rule.workspace}: ${String(paths.size)} files, ` +
      `${String(result.size)} packed bytes`,
  );
}

for (const rule of PACKAGE_RULES) {
  for (const filename of ['LICENSE', 'NOTICE', 'THIRD-PARTY-LICENSES.md']) {
    await assertSameFile(
      join(ROOT, filename),
      join(ROOT, 'packages', rule.directory, filename),
    );
  }
}
for (const filename of ['report-1.0.0.json', 'report-1.1.0.json']) {
  await assertSameFile(
    join(ROOT, 'schema', filename),
    join(ROOT, 'packages', 'cli', 'schema', filename),
  );
}

async function assertSameFile(source, generated) {
  const [sourceBytes, generatedBytes] = await Promise.all([
    readFile(source),
    readFile(generated),
  ]);
  if (!sourceBytes.equals(generatedBytes)) {
    throw new Error(
      `${generated.slice(ROOT.length + 1)} is stale; run npm run gen:package-assets`,
    );
  }
}

const smokeDirectory = await mkdtemp(join(tmpdir(), 'compdict-pack-smoke-'));
try {
  const packed = execFileSync(
    process.execPath,
    [
      NPM,
      'pack',
      '--silent',
      '--pack-destination',
      smokeDirectory,
      '--workspace',
      '@compdict/core',
      '--workspace',
      '@compdict/cli',
      '--workspace',
      'compdict',
    ],
    { cwd: ROOT, encoding: 'utf8' },
  )
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.length > 0)
    .map((filename) => join(smokeDirectory, filename));
  if (packed.length !== 3) {
    throw new Error(`Expected three package tarballs, received ${String(packed.length)}`);
  }
  await writeFile(
    join(smokeDirectory, 'package.json'),
    '{"name":"compdict-package-smoke","private":true}',
  );
  execFileSync(
    process.execPath,
    [
      NPM,
      'install',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      ...packed,
    ],
    { cwd: smokeDirectory, stdio: 'pipe' },
  );
  const executable = join(
    smokeDirectory,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'compdict.cmd' : 'compdict',
  );
  const versionOutput = execFileSync(executable, ['--version'], {
    cwd: smokeDirectory,
    encoding: 'utf8',
  });
  if (!versionOutput.startsWith(`compdict ${String(rootVersion)}\n`)) {
    throw new Error('Installed compdict executable reported the wrong version');
  }
  const report = JSON.parse(
    execFileSync(
      executable,
      [
        'match',
        '/assets/*',
        '--dictionary-url',
        'https://example.test/dictionary',
        '--url',
        'https://example.test/assets/app.js',
        '--json',
      ],
      { cwd: smokeDirectory, encoding: 'utf8' },
    ),
  );
  if (report.schemaVersion !== '1.1.0' || report.verdict !== 'conformant') {
    throw new Error('Installed compdict executable failed its JSON smoke test');
  }
  const schemaPath = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      "import { createRequire } from 'node:module'; process.stdout.write(createRequire(import.meta.url).resolve('@compdict/cli/schema/report-1.1.0.json'));",
    ],
    { cwd: smokeDirectory, encoding: 'utf8' },
  );
  if (!schemaPath.endsWith(join('schema', 'report-1.1.0.json'))) {
    throw new Error('Installed CLI package does not export its current schema');
  }
  console.log('installed tarballs: version and JSON command smoke tests passed');
} finally {
  await rm(smokeDirectory, { recursive: true, force: true });
}
