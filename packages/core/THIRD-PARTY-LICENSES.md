<!--
  GENERATED FILE. DO NOT EDIT.
  Regenerate: npm run gen:third-party
-->

# Third-party licences

compdict is licensed under Apache-2.0. This file records the licences of
everything else it depends on or embeds.

Every entry below is on the allowlist in
[`license-allowlist.json`](https://github.com/pmeenan/compdict/blob/main/license-allowlist.json), which is enforced on
every pull request by `npm run check:licenses`. See
[CONTRIBUTING.md](https://github.com/pmeenan/compdict/blob/main/CONTRIBUTING.md#licensing).

## Embedded sources

These are compiled into the WebAssembly artifacts committed under
`packages/core/wasm/` and are **distributed with the published packages**. They
appear in no npm dependency graph, so they are recorded here explicitly.

### google/brotli

- Upstream: https://github.com/google/brotli
- Version: `v1.2.0` (commit `028fb5a23661f123017c060daa546b55cf4bde29`)
- Licence: **MIT**

### facebook/zstd

- Upstream: https://github.com/facebook/zstd
- Version: `v1.5.7` (commit `f8745da6ff1ad1e7bab384bd1f9d742439278e99`)
- Offered under: **BSD-3-Clause OR GPL-2.0-only**
- **Licence elected by this project: BSD-3-Clause**

facebook/zstd is dual-licensed. This project elects the **BSD-3-Clause** option.
The GPL-2.0 option is *not* exercised and no GPL-licensed code is distributed
with compdict.

This election is recorded in three places so that it never has to be
re-litigated: here, in [`NOTICE`](https://github.com/pmeenan/compdict/blob/main/NOTICE), and in
[`license-allowlist.json`](https://github.com/pmeenan/compdict/blob/main/license-allowlist.json). A licence scanner reading
the vendored zstd tree may report "GPL-2.0 detected" because both licence texts
are present in the upstream repository; that is a known and expected reading of
a dual-licensed project, and this election is the answer to it.

## Build toolchain

Not distributed. Used only to produce the artifacts above.

| Component | Version | Licence |
| --- | --- | --- |
| Emscripten | `emscripten/emsdk:4.0.7` | MIT / NCSA |

## npm runtime dependencies

Installed by end users.

| Package | Version | Licence |
| --- | --- | --- |
| `urlpattern-polyfill` | 10.1.0 | MIT |

## npm development dependencies

Not installed by end users. Held to the same allowlist regardless: for a
standards-adjacent reference tool, one policy with no carve-outs is easier to
defend than a correct-but-nuanced one.

| Package | Version | Licence |
| --- | --- | --- |
| `@eslint-community/eslint-utils` | 4.10.1 | MIT |
| `@eslint-community/regexpp` | 4.12.2 | MIT |
| `@eslint/config-array` | 0.23.5 | Apache-2.0 |
| `@eslint/config-helpers` | 0.7.0 | Apache-2.0 |
| `@eslint/core` | 1.2.1 | Apache-2.0 |
| `@eslint/js` | 10.0.1 | MIT |
| `@eslint/object-schema` | 3.0.5 | Apache-2.0 |
| `@eslint/plugin-kit` | 0.7.2 | Apache-2.0 |
| `@humanfs/core` | 0.19.2 | Apache-2.0 |
| `@humanfs/node` | 0.16.8 | Apache-2.0 |
| `@humanfs/types` | 0.15.0 | Apache-2.0 |
| `@humanwhocodes/module-importer` | 1.0.1 | Apache-2.0 |
| `@humanwhocodes/retry` | 0.4.3 | Apache-2.0 |
| `@types/esrecurse` | 4.3.1 | MIT |
| `@types/estree` | 1.0.9 | MIT |
| `@types/json-schema` | 7.0.15 | MIT |
| `@types/node` | 26.1.1 | MIT |
| `@typescript-eslint/eslint-plugin` | 8.65.0 | MIT |
| `@typescript-eslint/parser` | 8.65.0 | MIT |
| `@typescript-eslint/project-service` | 8.65.0 | MIT |
| `@typescript-eslint/scope-manager` | 8.65.0 | MIT |
| `@typescript-eslint/tsconfig-utils` | 8.65.0 | MIT |
| `@typescript-eslint/type-utils` | 8.65.0 | MIT |
| `@typescript-eslint/types` | 8.65.0 | MIT |
| `@typescript-eslint/typescript-estree` | 8.65.0 | MIT |
| `@typescript-eslint/utils` | 8.65.0 | MIT |
| `@typescript-eslint/visitor-keys` | 8.65.0 | MIT |
| `acorn` | 8.17.0 | MIT |
| `acorn-jsx` | 5.3.2 | MIT |
| `ajv` | 6.15.0 | MIT |
| `balanced-match` | 4.0.4 | MIT |
| `brace-expansion` | 5.0.8 | MIT |
| `cross-spawn` | 7.0.6 | MIT |
| `debug` | 4.4.3 | MIT |
| `deep-is` | 0.1.4 | MIT |
| `escape-string-regexp` | 4.0.0 | MIT |
| `eslint` | 10.8.0 | MIT |
| `eslint-scope` | 9.1.2 | BSD-2-Clause |
| `eslint-visitor-keys` | 5.0.1 | Apache-2.0 |
| `espree` | 11.2.0 | BSD-2-Clause |
| `esquery` | 1.7.0 | BSD-3-Clause |
| `esrecurse` | 4.3.0 | BSD-2-Clause |
| `estraverse` | 5.3.0 | BSD-2-Clause |
| `esutils` | 2.0.3 | BSD-2-Clause |
| `fast-deep-equal` | 3.1.3 | MIT |
| `fast-json-stable-stringify` | 2.1.0 | MIT |
| `fast-levenshtein` | 2.0.6 | MIT |
| `fdir` | 6.5.0 | MIT |
| `file-entry-cache` | 8.0.0 | MIT |
| `find-up` | 5.0.0 | MIT |
| `flat-cache` | 4.0.1 | MIT |
| `flatted` | 3.4.3 | ISC |
| `glob-parent` | 6.0.2 | ISC |
| `ignore` | 5.3.2 | MIT |
| `imurmurhash` | 0.1.4 | MIT |
| `is-extglob` | 2.1.1 | MIT |
| `is-glob` | 4.0.3 | MIT |
| `isexe` | 2.0.0 | ISC |
| `json-buffer` | 3.0.1 | MIT |
| `json-schema-traverse` | 0.4.1 | MIT |
| `json-stable-stringify-without-jsonify` | 1.0.1 | MIT |
| `keyv` | 4.5.4 | MIT |
| `levn` | 0.4.1 | MIT |
| `locate-path` | 6.0.0 | MIT |
| `minimatch` | 10.2.5 | BlueOak-1.0.0 |
| `ms` | 2.1.3 | MIT |
| `natural-compare` | 1.4.0 | MIT |
| `optionator` | 0.9.4 | MIT |
| `p-limit` | 3.1.0 | MIT |
| `p-locate` | 5.0.0 | MIT |
| `path-exists` | 4.0.0 | MIT |
| `path-key` | 3.1.1 | MIT |
| `picomatch` | 4.0.5 | MIT |
| `prelude-ls` | 1.2.1 | MIT |
| `punycode` | 2.3.1 | MIT |
| `semver` | 7.8.5 | ISC |
| `shebang-command` | 2.0.0 | MIT |
| `shebang-regex` | 3.0.0 | MIT |
| `tinyglobby` | 0.2.17 | MIT |
| `ts-api-utils` | 2.5.0 | MIT |
| `type-check` | 0.4.0 | MIT |
| `typescript` | 6.0.3 | Apache-2.0 |
| `typescript-eslint` | 8.65.0 | MIT |
| `undici-types` | 8.3.0 | MIT |
| `uri-js` | 4.4.1 | BSD-2-Clause |
| `which` | 2.0.2 | ISC |
| `word-wrap` | 1.2.5 | MIT |
| `yocto-queue` | 0.1.0 | MIT |

---

Allowlisted SPDX identifiers: `Apache-2.0`, `MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `MPL-2.0`, `0BSD`, `Unlicense`, `CC0-1.0`, `Zlib`, `BlueOak-1.0.0`, `Python-2.0`.
