import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NPM = process.env.npm_execpath ?? join(dirname(process.execPath), 'npm');
const PACKAGES = [
  {
    name: '@compdict/core',
    directory: 'core',
    dependency: null,
  },
  {
    name: '@compdict/cli',
    directory: 'cli',
    dependency: '@compdict/core',
  },
  {
    name: 'compdict',
    directory: 'compdict',
    dependency: '@compdict/cli',
  },
];
const GENERATED_COMMANDS = [
  ['run', 'gen:conformance-matrix'],
  ['run', 'gen:third-party'],
  ['run', 'gen:codec-versions'],
  ['run', 'gen:package-assets'],
  ['run', 'fixtures:generate', '--', '--check'],
];
const RELEASE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

try {
  await release();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`release:local: ${message}`);
  process.exitCode = 1;
}

async function release() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    printUsage();
    return;
  }

  process.chdir(ROOT);
  const version = await validateReleaseState(options.confirm);
  validatePublisher();

  console.log(`Preparing local publication of compdict ${version}.`);
  console.log('Local publication does not include an npm provenance attestation.');
  if (options.dryRun) {
    console.log('Dry-run mode is enabled. Nothing will be published.');
  }
  if (options.skipWasmRebuild) {
    console.log(
      'WARNING: Skipping the reproducible wasm rebuild; committed artifacts will still be verified.',
    );
  }

  runNpm(['ci', '--ignore-scripts']);
  runNpm(['run', 'clean']);
  runNpm(['run', 'verify']);

  for (const command of GENERATED_COMMANDS) {
    runNpm(command);
  }
  assertClean('A generator changed the checkout. Commit the generated files first.');

  runNpm(['run', 'wasm:verify']);
  if (!options.skipWasmRebuild) {
    runNpm(['run', 'wasm:build']);
    assertClean('The reproducible wasm build changed the checkout.');
    runNpm(['run', 'wasm:verify']);
  }

  runNpm(['ci', '--ignore-scripts']);
  runNpm(['run', 'clean']);
  runNpm(['run', 'verify']);
  runNpm(['run', 'check:packages']);

  const artifactDirectory = await mkdtemp(
    join(tmpdir(), `compdict-release-${version}-`),
  );
  const smokeDirectory = await mkdtemp(join(tmpdir(), 'compdict-release-smoke-'));

  try {
    const tarballs = packPackages(artifactDirectory);
    await writeChecksums(artifactDirectory, tarballs);
    await smokeTestTarballs(smokeDirectory, tarballs);

    console.log('\nChecked release tarballs:');
    for (const item of tarballs) {
      console.log(`  ${item.name}: ${item.integrity}`);
    }

    for (const item of tarballs) {
      await publishPackage(item, version, options.dryRun);
    }

    if (!options.dryRun) {
      for (const item of tarballs) {
        await waitForPublishedIntegrity(item, version);
      }
      console.log(`\nPublished all compdict ${version} packages successfully.`);
      console.log(`Verify with: npx --yes compdict@${version} --version`);
    }
  } finally {
    await Promise.all([
      rm(artifactDirectory, { recursive: true, force: true }),
      rm(smokeDirectory, { recursive: true, force: true }),
    ]);
  }
}

function parseArguments(arguments_) {
  const parsed = {
    confirm: null,
    dryRun: false,
    help: false,
    skipWasmRebuild: false,
  };

  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (argument === '--help' || argument === '-h') {
      parsed.help = true;
      continue;
    }
    if (argument === '--dry-run') {
      parsed.dryRun = true;
      continue;
    }
    if (argument === '--skip-wasm-rebuild') {
      parsed.skipWasmRebuild = true;
      continue;
    }
    if (argument === '--confirm') {
      const value = arguments_[index + 1];
      if (value === undefined || value.startsWith('-')) {
        throw new Error('--confirm requires the exact package version.');
      }
      parsed.confirm = value;
      index += 1;
      continue;
    }
    throw new Error(`Unknown release option: ${argument}`);
  }

  return parsed;
}

function printUsage() {
  console.log(`Usage:
  npm run release:local -- --confirm X.Y.Z
  npm run release:local -- --confirm X.Y.Z --dry-run
  npm run release:local -- --confirm X.Y.Z --skip-wasm-rebuild

The script requires a clean main branch and matching package versions. It
verifies, rebuilds, packs, smoke-tests and publishes all three packages in
dependency order. --dry-run performs npm publish dry runs instead. Use
--skip-wasm-rebuild only when Docker is unavailable; committed wasm artifacts
are still verified.`);
}

async function validateReleaseState(confirmedVersion) {
  if (confirmedVersion === null) {
    throw new Error(
      'Refusing to publish without --confirm followed by the exact version.',
    );
  }

  const root = capture('git', ['rev-parse', '--show-toplevel']).trim();
  if (resolve(root) !== ROOT) {
    throw new Error(`Run the release from ${ROOT}.`);
  }
  assertClean('The checkout must be clean before a local release.');

  const branch = capture('git', ['branch', '--show-current']).trim();
  if (branch !== 'main') {
    throw new Error(`Local releases must run from main, not ${branch || 'detached HEAD'}.`);
  }

  const manifests = new Map();
  for (const item of PACKAGES) {
    const manifest = await readJson(
      join(ROOT, 'packages', item.directory, 'package.json'),
    );
    manifests.set(item.name, manifest);
  }

  const version = manifests.get('@compdict/core').version;
  if (!RELEASE_VERSION.test(version)) {
    throw new Error(`Unsupported package release version: ${String(version)}`);
  }
  if (confirmedVersion !== version) {
    throw new Error(
      `Confirmed version ${confirmedVersion} does not match package version ${version}.`,
    );
  }

  for (const item of PACKAGES) {
    const manifest = manifests.get(item.name);
    if (manifest.version !== version) {
      throw new Error(
        `${item.name} has version ${String(manifest.version)}; expected ${version}.`,
      );
    }
    if (
      item.dependency !== null &&
      manifest.dependencies?.[item.dependency] !== version
    ) {
      throw new Error(
        `${item.name} must depend on ${item.dependency} at exactly ${version}.`,
      );
    }
  }

  const lock = await readJson(join(ROOT, 'package-lock.json'));
  for (const item of PACKAGES) {
    const path = `packages/${item.directory}`;
    if (lock.packages[path]?.version !== version) {
      throw new Error(`${path} is not version ${version} in package-lock.json.`);
    }
    if (
      item.dependency !== null &&
      lock.packages[path]?.dependencies?.[item.dependency] !== version
    ) {
      throw new Error(
        `${path} does not depend on ${item.dependency} ${version} in package-lock.json.`,
      );
    }
  }

  return version;
}

function validatePublisher() {
  const registry = captureNpm(['config', 'get', 'registry']).trim();
  if (registry !== 'https://registry.npmjs.org/') {
    throw new Error(
      `Refusing to publish to unexpected npm registry ${registry || '(empty)'}.`,
    );
  }

  const username = captureNpm(['whoami']).trim();
  const members = JSON.parse(captureNpm(['org', 'ls', 'compdict', '--json']));
  if (!Object.hasOwn(members, username)) {
    throw new Error(`${username} is not a member of the compdict npm organisation.`);
  }
  console.log(`npm publisher: ${username} (${String(members[username])})`);
}

function packPackages(directory) {
  return PACKAGES.map((item) => {
    const raw = captureNpm([
      'pack',
      '--json',
      '--ignore-scripts',
      '--pack-destination',
      directory,
      '--workspace',
      item.name,
    ]);
    const result = JSON.parse(raw)[0];
    if (typeof result?.filename !== 'string') {
      throw new Error(`npm pack did not return a tarball for ${item.name}.`);
    }
    const path = join(directory, result.filename);
    const integrity = sha512Integrity(path);
    return { ...item, path, integrity };
  });
}

async function writeChecksums(directory, tarballs) {
  const lines = tarballs.map(
    ({ path }) => `${sha512Hex(path)}  ${basename(path)}`,
  );
  await writeFile(join(directory, 'SHA512SUMS'), `${lines.join('\n')}\n`);
}

async function smokeTestTarballs(directory, tarballs) {
  await writeFile(
    join(directory, 'package.json'),
    '{"name":"compdict-local-release-smoke","private":true}\n',
  );
  runNpm(
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      ...tarballs.map(({ path }) => path),
    ],
    { cwd: directory },
  );

  run(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
        import { codecVersions } from '@compdict/core';
        import { runMatch } from '@compdict/cli';
        import * as publicPackage from 'compdict';
        if (codecVersions().length !== 2) {
          throw new Error('The packed core package does not report both codecs');
        }
        if (
          typeof runMatch !== 'function' ||
          typeof publicPackage.runValidate !== 'function'
        ) {
          throw new Error('A packed package is missing a public export');
        }
      `,
    ],
    { cwd: directory },
  );
  run(join(directory, 'node_modules', '.bin', 'compdict'), ['--version'], {
    cwd: directory,
  });
}

async function publishPackage(item, version, dryRun) {
  if (dryRun) {
    console.log(`\nDry-running ${item.name}@${version}`);
    runNpm([
      'publish',
      item.path,
      '--dry-run',
      '--ignore-scripts',
      '--provenance=false',
      '--access',
      'public',
    ]);
    return;
  }

  const existing = registryIntegrity(item.name, version);
  if (existing !== null) {
    if (existing !== item.integrity) {
      throw new Error(
        `${item.name}@${version} already exists with different bytes.`,
      );
    }
    console.log(`${item.name}@${version} already has the checked tarball. Skipping.`);
    return;
  }

  console.log(`\nPublishing ${item.name}@${version}`);
  runNpm([
    'publish',
    item.path,
    '--ignore-scripts',
    '--provenance=false',
    '--access',
    'public',
  ]);
}

async function waitForPublishedIntegrity(item, version) {
  for (let attempt = 0; attempt < 15; attempt += 1) {
    const integrity = registryIntegrity(item.name, version);
    if (integrity === item.integrity) {
      console.log(`Verified ${item.name}@${version}`);
      return;
    }
    if (integrity !== null) {
      throw new Error(
        `${item.name}@${version} was published with unexpected integrity ${integrity}.`,
      );
    }
    await delay(2_000);
  }
  throw new Error(`${item.name}@${version} did not become visible on npm in time.`);
}

function registryIntegrity(name, version) {
  const result = runResult(process.execPath, [
    NPM,
    'view',
    `${name}@${version}`,
    'dist.integrity',
    '--json',
  ]);
  if (result.status === 0) {
    const integrity = JSON.parse(result.stdout);
    if (typeof integrity !== 'string' || !integrity.startsWith('sha512-')) {
      throw new Error(`npm returned an invalid integrity for ${name}@${version}.`);
    }
    return integrity;
  }
  const error = `${result.stdout}\n${result.stderr}`;
  if (error.includes('E404')) {
    return null;
  }
  throw new Error(`npm view failed for ${name}@${version}:\n${error.trim()}`);
}

function assertClean(message) {
  const status = capture('git', ['status', '--short']);
  if (status.trim().length > 0) {
    throw new Error(`${message}\n${status.trimEnd()}`);
  }
}

function sha512Integrity(path) {
  return `sha512-${digestFile(path, 'base64')}`;
}

function sha512Hex(path) {
  return digestFile(path, 'hex');
}

function digestFile(path, encoding) {
  return createHash('sha512').update(readFileSync(path)).digest(encoding);
}

function captureNpm(arguments_, options_ = {}) {
  return capture(process.execPath, [NPM, ...arguments_], options_);
}

function runNpm(arguments_, options_ = {}) {
  run(process.execPath, [NPM, ...arguments_], options_);
}

function capture(command, arguments_, { cwd = ROOT } = {}) {
  const result = runResult(command, arguments_, { cwd });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${arguments_.join(' ')} failed:\n${result.stderr.trim()}`,
    );
  }
  return result.stdout;
}

function run(command, arguments_, { cwd = ROOT } = {}) {
  const result = spawnSync(command, arguments_, {
    cwd,
    env: process.env,
    stdio: 'inherit',
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `${command} ${arguments_.join(' ')} exited with ${String(result.status)}.`,
    );
  }
}

function runResult(command, arguments_, { cwd = ROOT } = {}) {
  const result = spawnSync(command, arguments_, {
    cwd,
    encoding: 'utf8',
    env: process.env,
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  return result;
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}
