# 0009: One licence allowlist, no carve-outs

**Status:** Accepted · 2026-07-25

## Decision

compdict is Apache-2.0. Every dependency, runtime **and** development,
transitively. Must be under one of:

```
Apache-2.0, MIT, BSD-2-Clause, BSD-3-Clause, ISC, MPL-2.0,
0BSD, Unlicense, CC0-1.0, Zlib, BlueOak-1.0.0, Python-2.0
```

Prohibited with no exceptions: GPL (any version), LGPL (any version), AGPL, SSPL,
BUSL, the Elastic License, Commons Clause, any CC-BY-NC or other non-commercial
term, any "source available" licence, and any package publishing no licence at
all.

**Zstandard is used under its BSD-3-Clause option.** The election is recorded in
`NOTICE`, `THIRD-PARTY-LICENSES.md` and `license-allowlist.json`.

## Rationale

**One policy, applied to devDependencies too.** Build-tooling licences do not
normally propagate, so a narrower policy would be defensible. It would also
require explaining the nuance every time someone runs a scanner over the repo.
For a standards-adjacent reference tool that organisations will want to vendor
into regulated environments, one rule with no carve-outs is cheaper to defend
than a correct-but-nuanced one.

**Fail closed.** A package with no licence field, an unparseable expression, or a
choice-of-licence expression with no recorded election is a failure, not a
warning. "We could not determine the licence" is not a passing state.

**The zstd election, stated three times.** `facebook/zstd` is offered under
BSD-3-Clause *or* GPL-2.0. Both licence texts are present in the upstream
repository, so scanners routinely report "GPL-2.0 detected" over the vendored
tree. That is the expected reading of a dual-licensed project. Recording the
election in three places means the question gets answered once and never comes up
again.

**Prefer zero dependencies.** Every dependency is a licence surface *and* a
supply-chain surface, on a tool whose entire value is being trustworthy. The
runtime dependency count is currently one (`urlpattern-polyfill`, MIT, no
dependencies of its own). Each addition must be argued for in the PR description.

## Enforcement

- `license-allowlist.json`: the policy, checked in.
- `npm run check:licenses`: walks the installed tree, not the declared ranges,
  so it checks what would actually ship. A required CI check on every PR.
- `THIRD-PARTY-LICENSES.md`: generated, covering npm dependencies *and* the
  vendored C sources compiled into the `.wasm` artifacts. Those ship inside the
  package but appear in no dependency graph, so nothing else would notice them.
- `CONTRIBUTING.md` explains how to request an addition.

## Consequences

- A useful tool under a prohibited licence cannot be adopted, however convenient.
- The exceptions mechanism exists for packages whose metadata is wrong but whose
  actual licence is allowed. Every applied exception is printed, and each must
  cite where the licence was verified.
