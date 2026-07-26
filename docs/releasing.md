# Releasing compdict

All three npm packages use one version and are released together:
`@compdict/core`, `@compdict/cli` and `compdict`. The JSON report schema has its
own version.

The root `compdict-monorepo` manifest is private because it is only the workspace
coordinator. Each manifest under `packages/` explicitly sets `private: false`
and `publishConfig.access: "public"`. Run publication against those workspaces
or their checked tarballs, not from the repository root.

The release workflow publishes only from a tag named `vX.Y.Z` that matches the
package version. A manual workflow run verifies and packs the selected commit,
but cannot publish it.

## One-time setup

Create the `compdict` organisation on npm and add every release maintainer who
needs publish access. This creates the `@compdict` scope used by
`@compdict/core` and `@compdict/cli`. Confirm the intended account can see it:

```bash
npm whoami
npm org ls compdict
```

Create a protected GitHub environment named `npm-publish`. Require a maintainer
to approve deployments and limit deployment branches and tags to protected
release tags.

Protect tags matching `v*` so only release maintainers can create them. Enable
[immutable GitHub releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases)
so a published release locks its tag and assets.

For each npm package, configure this trusted publisher:

| Setting | Value |
| --- | --- |
| Provider | GitHub Actions |
| Owner | `pmeenan` |
| Repository | `compdict` |
| Workflow | `release.yml` |
| Environment | `npm-publish` |
| Allowed action | Publish |

[npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) uses a
short-lived OpenID Connect credential. The publish job has `id-token: write`;
the build and pack job does not. Provenance is attached to each public package.

npm can configure a trusted publisher only after a package exists. For the first
release, create a short-lived granular npm token that can publish the three
packages, store it as the `NPM_TOKEN` secret on the `npm-publish` environment,
and run the normal tag workflow. Configure the trusted publishers immediately
afterward, remove the secret, revoke the token and disallow token-based
publishing for each package. Later releases need no npm secret.

## Version policy

SemVer covers the CLI, the `@compdict/core` API and exit codes.
The release workflow accepts stable `X.Y.Z` versions only. It rejects
prerelease and build metadata so they cannot be published under npm's default
`latest` tag by mistake.

- Add a check that can produce an error: minor release.
- Remove or rename a check id: major release.
- Change an exit code incompatibly: major release.
- Fix behaviour without changing the public contract: patch release.

Record every new error-producing check and verdict change in `CHANGELOG.md`.
Also record changes to the Brotli, Zstandard and `urlpattern-polyfill` pins
because they can change a verdict.

## Prepare a release

1. Start from a clean clone of `main`.
2. Choose the version from the policy above.
3. Set the same version in all three package manifests.
4. Set `@compdict/cli`'s `@compdict/core` dependency and `compdict`'s
   `@compdict/cli` dependency to that exact version.
5. Refresh `package-lock.json` with `npm install --package-lock-only
   --ignore-scripts`.
6. Move the release notes from `Unreleased` to a dated version in
   `CHANGELOG.md`.
7. Regenerate and review the committed outputs:

   ```bash
   npm ci --ignore-scripts
   npm run gen:conformance-matrix
   npm run gen:third-party
   npm run gen:codec-versions
   npm run gen:package-assets
   npm run fixtures:generate -- --check
   git diff
   ```

8. Run the release checks locally:

   ```bash
   npm run clean
   npm run verify
   npm run wasm:verify
   npm run check:packages
   ```

9. Rebuild the wasm artifacts with Docker when the release checklist requires
   it:

   ```bash
   npm run wasm:build
   git diff --exit-code
   test -z "$(git status --short)"
   ```

   The build wrapper copies the wasm inputs into an isolated temporary
   directory. The container cannot read or write the checkout. The wrapper
   copies back only the four expected wasm files. The container image is pinned
   by digest.

10. Confirm the README examples match current output and `AGENTS.md` Current
    state is accurate.
11. Commit the release preparation.
12. Run the Release workflow manually against that commit. Download the
    `npm-packages-X.Y.Z` artifact and inspect its `SHA512SUMS` and tarballs. A
    manual run never publishes.

The workflow repeats all checks from a clean install. After the isolated wasm
rebuild it checks the whole checkout for changes, performs another clean install
and verification, checks the package contents, installs the three packed
tarballs together and runs a public API and CLI smoke test.

## Publish

Create an annotated tag on the reviewed release commit:

```bash
git tag -a vX.Y.Z -m "compdict vX.Y.Z"
git push origin vX.Y.Z
```

The tag starts the workflow. It refuses a tag that differs from the shared
package version or does not point to a commit on `main`. The protected
`npm-publish` environment gates the publish job.

The workflow downloads the tarballs produced by the verified job, checks their
SHA-512 digests, then publishes in this order:

1. `@compdict/core`
2. `@compdict/cli`
3. `compdict`

If a job stops after publishing only some packages, rerun the same workflow. It
skips a package only when npm has the same version with the same tarball digest.
It stops if an existing package has different bytes.

## Publish locally

You can run the complete release from a local checkout instead of pushing a
release tag. Use the exact version as an explicit publication confirmation:

```bash
npm run release:local -- --confirm X.Y.Z
```

The script requires a clean `main` checkout, the public npm registry and an npm
account that belongs to the `compdict` organisation. It performs the shared
version and lockfile checks, installs from the lockfile, runs all verification
and generated-file checks, rebuilds and verifies the wasm artifacts, packs and
smoke-tests the exact tarballs, then publishes them in dependency order. It
verifies each published tarball's registry integrity. A rerun skips a version
only when npm already has the same bytes.

Test the complete local path without changing the registry:

```bash
npm run release:local -- --confirm X.Y.Z --dry-run
```

Local npm publication cannot use the GitHub Actions OpenID Connect identity, so
the script disables provenance. Use the tag workflow when an npm provenance
attestation is required.

The complete path requires Docker for the reproducible wasm rebuild. If Docker
is unavailable, explicitly skip that rebuild:

```bash
npm run release:local -- --confirm X.Y.Z --skip-wasm-rebuild
```

This still verifies every committed wasm artifact before packing. The script
prints a warning because it does not reproduce the artifacts from their pinned
sources.

## Verify

Check all three registry entries:

```bash
npm view @compdict/core@X.Y.Z version dist.integrity
npm view @compdict/cli@X.Y.Z version dist.integrity
npm view compdict@X.Y.Z version dist.integrity
```

For a tag-workflow release, confirm that npm shows provenance for each package.
Then test the unscoped CLI from an empty directory:

```bash
release_smoke="$(mktemp -d)"
cd "$release_smoke"
npx --yes compdict@X.Y.Z --version
```

Create a GitHub release from the tag and use the matching changelog entry as its
notes. Publish it only after adding any release assets, since immutable releases
cannot be edited afterward.

## Correct a bad release

npm package versions are immutable. Do not move or reuse the tag. Deprecate the
bad version, fix the problem and publish a new patch version:

```bash
npm deprecate '@compdict/core@X.Y.Z' 'Use A.B.C'
npm deprecate '@compdict/cli@X.Y.Z' 'Use A.B.C'
npm deprecate 'compdict@X.Y.Z' 'Use A.B.C'
```

Replace `A.B.C` with the actual replacement patch version. Record the failure
and its effect on verdicts in the new changelog entry.
