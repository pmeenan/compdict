#!/usr/bin/env node
/**
 * Generate THIRD-PARTY-LICENSES.md.
 *
 *   npm run gen:third-party
 *
 * Covers both halves of the project's third-party surface, which are usually
 * handled by different tools and therefore usually get out of step:
 *
 *   1. npm dependencies, read from the installed tree;
 *   2. the vendored C sources compiled into the committed .wasm artifacts, read
 *      from wasm/versions.json. These ship inside the package but appear in no
 *      dependency graph, so nothing else would ever notice them.
 *
 * The generated file is committed and copied into every published package.
 */

import { readFile, readdir, writeFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'THIRD-PARTY-LICENSES.md');

const versions = JSON.parse(await readFile(join(ROOT, 'wasm/versions.json'), 'utf8'));
const policy = JSON.parse(await readFile(join(ROOT, 'license-allowlist.json'), 'utf8'));
const workspaceNames = new Set(['@compdict/core', '@compdict/cli', 'compdict']);

async function collect(dir, found = new Map()) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    if (entry.name.startsWith('@')) {
      await collect(full, found);
      continue;
    }
    if (entry.name === '.bin') continue;
    try {
      await stat(join(full, 'package.json'));
      const m = JSON.parse(await readFile(join(full, 'package.json'), 'utf8'));
      if (m.name && !workspaceNames.has(m.name)) {
        found.set(m.name, {
          version: m.version,
          license: typeof m.license === 'string' ? m.license : (m.license?.type ?? '(none)'),
          homepage: m.homepage ?? m.repository?.url ?? '',
          isDev: false,
        });
      }
    } catch {
      /* not a package */
    }
    await collect(join(full, 'node_modules'), found);
  }
  return found;
}

/** Runtime dependencies, transitively. Everything that reaches an end user. */
async function runtimeClosure() {
  const seen = new Set();
  const queue = [];
  for (const pkg of ['core', 'cli', 'compdict']) {
    const manifest = JSON.parse(
      await readFile(join(ROOT, 'packages', pkg, 'package.json'), 'utf8'),
    );
    queue.push(...Object.keys(manifest.dependencies ?? {}));
  }
  while (queue.length > 0) {
    const name = queue.shift();
    if (seen.has(name) || workspaceNames.has(name)) continue;
    seen.add(name);
    try {
      const m = JSON.parse(
        await readFile(join(ROOT, 'node_modules', name, 'package.json'), 'utf8'),
      );
      queue.push(...Object.keys(m.dependencies ?? {}));
    } catch {
      /* hoisting layout differs; the full-tree scan below still covers it */
    }
  }
  return seen;
}

const installed = await collect(join(ROOT, 'node_modules'));
const runtime = await runtimeClosure();

const runtimeRows = [...installed]
  .filter(([name]) => runtime.has(name))
  .sort(([a], [b]) => a.localeCompare(b));
const devRows = [...installed]
  .filter(([name]) => !runtime.has(name))
  .sort(([a], [b]) => a.localeCompare(b));

function table(rows) {
  if (rows.length === 0) return '_None._\n';
  let out = '| Package | Version | Licence |\n| --- | --- | --- |\n';
  for (const [name, info] of rows) {
    out += `| \`${name}\` | ${info.version} | ${info.license} |\n`;
  }
  return out;
}

const zstd = versions.sources.zstd;
const brotli = versions.sources.brotli;

// Links are absolute, not repo-relative. This file is copied verbatim into every
// published package by scripts/sync-package-assets.mjs, and a relative path to a
// repo-root file resolves to nothing from inside a package tarball.
const REPO = 'https://github.com/pmeenan/compdict/blob/main';

const content = `<!--
  GENERATED FILE. DO NOT EDIT.
  Regenerate: npm run gen:third-party
-->

# Third-party licences

compdict is licensed under Apache-2.0. This file records the licences of
everything else it depends on or embeds.

Every entry below is on the allowlist in
[\`license-allowlist.json\`](${REPO}/license-allowlist.json), which is enforced on
every pull request by \`npm run check:licenses\`. See
[CONTRIBUTING.md](${REPO}/CONTRIBUTING.md#licensing).

## Embedded sources

These are compiled into the WebAssembly artifacts committed under
\`packages/core/wasm/\` and are **distributed with the published packages**. They
appear in no npm dependency graph, so they are recorded here explicitly.

### google/brotli

- Upstream: ${brotli.repository}
- Version: \`${brotli.ref}\` (commit \`${brotli.commit}\`)
- Licence: **${brotli.license}**

### facebook/zstd

- Upstream: ${zstd.repository}
- Version: \`${zstd.ref}\` (commit \`${zstd.commit}\`)
- Offered under: **${zstd.license}**
- **Licence elected by this project: ${zstd.licenseElection}**

facebook/zstd is dual-licensed. This project elects the **BSD-3-Clause** option.
The GPL-2.0 option is *not* exercised and no GPL-licensed code is distributed
with compdict.

This election is recorded in three places so that it never has to be
re-litigated: here, in [\`NOTICE\`](${REPO}/NOTICE), and in
[\`license-allowlist.json\`](${REPO}/license-allowlist.json). A licence scanner reading
the vendored zstd tree may report "GPL-2.0 detected" because both licence texts
are present in the upstream repository; that is a known and expected reading of
a dual-licensed project, and this election is the answer to it.

## Build toolchain

Not distributed. Used only to produce the artifacts above.

| Component | Version | Licence |
| --- | --- | --- |
| Emscripten | \`${versions.toolchain.emscripten.image}\` | MIT / NCSA |

## npm runtime dependencies

Installed by end users.

${table(runtimeRows)}
## npm development dependencies

Not installed by end users. Held to the same allowlist regardless: for a
standards-adjacent reference tool, one policy with no carve-outs is easier to
defend than a correct-but-nuanced one.

${table(devRows)}
---

Allowlisted SPDX identifiers: ${policy.allowed.map((l) => `\`${l}\``).join(', ')}.
`;

await writeFile(OUT, content, 'utf8');
console.log(
  `wrote ${OUT} (${runtimeRows.length} runtime, ${devRows.length} dev, 2 embedded)`,
);
