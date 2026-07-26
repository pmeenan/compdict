// @ts-check
/**
 * Lint configuration.
 *
 * One rule here is a project invariant rather than a style preference:
 * `urlpattern-polyfill` may only be imported from the one file that wraps it,
 * and never in its bare side-effect form.
 *
 * It is additionally checked by `scripts/check-urlpattern-import.mjs`, which is
 * what CI relies on. The duplication is deliberate: the lint rule gives the fast
 * in-editor signal, the script gives the one that cannot be disabled with an
 * inline comment.
 */

import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/dist-test/**',
      '**/node_modules/**',
      'wasm/upstream/**',
      'wasm/build/**',
      'docs/conformance-matrix.md',
    ],
  },

  js.configs.recommended,

  {
    name: 'compdict/typescript',
    files: ['packages/*/src/**/*.ts'],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        // Listed explicitly rather than via `projectService`. Test files live
        // in a second project (tsconfig.test.json) because they need node
        // types that production sources must not have; the service only
        // discovers the nearest tsconfig.json and so cannot see them.
        project: ['./packages/*/tsconfig.json', './packages/*/tsconfig.test.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Stub signatures deliberately accept parameters they do not yet use.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/no-confusing-void-expression': 'off',
      // Frozen-contract stubs are `async` because their eventual bodies will
      // be, and the signature is the contract. Re-enable once the stubs in
      // docs/BUILD-PLAN.md Phase 1 and 2 are filled in.
      '@typescript-eslint/require-await': 'off',
      'eqeqeq': ['error', 'always', { null: 'ignore' }],
      'no-console': 'off',
    },
  },

  {
    name: 'compdict/urlpattern-polyfill-only',
    files: ['packages/**/src/**/*.ts', 'scripts/**/*.mjs'],
    ignores: ['packages/core/src/matching/url-pattern.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'urlpattern-polyfill',
              message:
                'Import URLPattern from packages/core/src/matching/url-pattern.ts. ' +
                'Never use the bare side-effect import: it defers to the host ' +
                'implementation when one exists. See ' +
                'docs/decisions/0003-pinned-urlpattern-polyfill.md.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        {
          name: 'URLPattern',
          message:
            'The native URLPattern is host-dependent. Use the pinned polyfill via ' +
            'packages/core/src/matching/url-pattern.ts.',
        },
      ],
    },
  },

  {
    name: 'compdict/tests',
    files: ['**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      // node:test's `test()` returns a promise that the runner owns. Awaiting
      // each call at the top level is not how the API is meant to be used.
      '@typescript-eslint/no-floating-promises': 'off',
    },
  },

  {
    // Build and check scripts are plain ESM JavaScript and are not part of any
    // TypeScript project, so they get no type-aware rules.
    name: 'compdict/scripts',
    files: ['scripts/**/*.mjs', 'wasm/**/*.mjs', 'eslint.config.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: {
        process: 'readonly',
        console: 'readonly',
        URL: 'readonly',
        WebAssembly: 'readonly',
        TextEncoder: 'readonly',
        TextDecoder: 'readonly',
      },
    },
  },
);
