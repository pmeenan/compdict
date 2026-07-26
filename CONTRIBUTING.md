# Contributing

Thanks for helping. compdict is a reference conformance checker for
[RFC 9842](https://www.rfc-editor.org/rfc/rfc9842.html), which shapes how changes
are reviewed: **correctness and precise citation matter more than features.** A
wrong verdict is worse than a missing check.

## Getting set up

```bash
git clone https://github.com/pmeenan/compdict
cd compdict
npm install
npm run verify
```

Requires Node.js 22 or newer. Nothing else. No compiler, no emscripten, no
native toolchain. `npm install` runs no install scripts anywhere in the tree.

```bash
npm run build          # compile
npm test               # unit tests (these never touch the network)
npm run lint
npm run typecheck
npm run verify         # everything CI runs, except the wasm rebuild
npm run wasm:verify    # check the committed wasm artifacts work
```

Run a single test:

```bash
npm run build:tests && node --test packages/core/dist-test/spec/constants.test.js
```

## Licensing

**This is the one policy that will fail your PR mechanically, so read it first.**

compdict is Apache-2.0. Every dependency, runtime **and** development, must be
under one of these licences, transitively:

```
Apache-2.0, MIT, BSD-2-Clause, BSD-3-Clause, ISC, MPL-2.0,
0BSD, Unlicense, CC0-1.0, Zlib, BlueOak-1.0.0, Python-2.0
```

Prohibited with no exceptions: GPL (any version), LGPL (any version), AGPL, SSPL,
BUSL, the Elastic License, Commons Clause, any CC-BY-NC or other non-commercial
term, any "source available" licence, and any package that publishes no licence
at all.

The allowlist lives in [`license-allowlist.json`](license-allowlist.json) and is
enforced by `npm run check:licenses`, a required check on every pull request. It
fails closed: a missing or ambiguous licence field is a failure, not a warning.

devDependencies are held to the same standard. Build-tooling licences do not
normally propagate, so a narrower policy would be defensible, but for a
standards-adjacent reference tool that organisations will want to vendor into
regulated environments, one rule with no carve-outs is far cheaper to defend.
See ADR [0009](docs/decisions/0009-licence-policy.md).

### Adding a dependency

**Prefer zero.** Every dependency is a licence surface *and* a supply-chain
surface, on a tool whose entire value is being trustworthy. There is currently
exactly one runtime dependency.

If you genuinely need one:

1. Check its licence, and its transitive licences, against the allowlist.
2. Pin an exact version. `.npmrc` sets `save-exact=true`.
3. **Argue for it in the PR description**: what it does, why the functionality
   cannot reasonably be written here, and its dependency count.
4. Run `npm run gen:third-party` and commit the result.

### Requesting an allowlist addition

Open an issue titled `licence: add <SPDX-ID>`, naming the licence, the package
that needs it, and why no allowlisted alternative works. Additions are rare and
the prohibited list is not negotiable.

## Project invariants

These are enforced in CI, not by review. Breaking one fails your PR.

1. **Never the native `URLPattern`.** Always the pinned `urlpattern-polyfill`,
   always the named export, only from
   `packages/core/src/matching/url-pattern.ts`. The bare side-effect import
   defers to the host implementation and reintroduces the host-dependence the pin
   exists to remove.

2. **Every conformance finding cites an RFC section.** Enforced by the type
   system. If you cannot cite a section, it is an `OperationalFinding` or it is
   not a finding.

3. **Generated files are generated.** `docs/conformance-matrix.md` and
   `THIRD-PARTY-LICENSES.md` are built from source. Edit the source and
   regenerate; CI diffs them.

## Adding a conformance check

1. Add it to `packages/core/src/spec/checks.ts`. The registry is the source of
   truth. Cite the RFC section.
2. Choose the requirement level honestly. `derived` means it is **not** a literal
   normative keyword in the RFC. Derived checks may be errors only where the
   thing checked makes dictionary compression demonstrably not work, never on the
   strength of the RFC alone. **The tool does not invent MUSTs.**
3. `npm run gen:conformance-matrix` and commit the result.
4. Implement the finding site. Include an actionable `remediation`, the observed
   value and the fix, not a restatement of the rule.
5. Add a fixture, and where it makes sense a `compdict serve --misconfigure`
   mode, so the check is proven to fire.

## Reporting a spec ambiguity

If RFC 9842 is genuinely unclear, **do not silently resolve it in code.** Write an
ADR recording both readings, which one compdict implements and why, and mark it as
an open question. [0011](docs/decisions/0011-window-limits-and-sizes.md)
and [0012](docs/decisions/0012-match-base-url-asymmetry.md) are the pattern.

## Pull requests

- One logical change. Small PRs get reviewed faster.
- Say what you verified and how. "Tests pass" is not that.
- If you touched a frozen contract (`npm run check:contracts` will tell you), say
  so explicitly. It is a coordination event, not a refactor.
- Unit tests must not touch the network. Use `compdict serve` for integration
  tests.

## Working with agents

If you are an AI agent, or directing one, read
[`AGENTS.md`](AGENTS.md) first. It is the operating manual and the shared working
memory: ground rules, repository map, gotchas, and a Dead ends section recording
what has already been tried and rejected. Keeping it accurate is part of every
task, not an afterthought.

## Code of conduct

Be decent to each other. Report problems to the maintainers via the contact in
[SECURITY.md](SECURITY.md).
