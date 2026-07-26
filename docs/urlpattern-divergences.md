# URLPattern divergences

compdict evaluates `match` patterns with a pinned `urlpattern-polyfill`
(ADR [0003](decisions/0003-pinned-urlpattern-polyfill.md)). That gives
determinism: the verdict does not move with the host runtime.

It does **not** give agreement with Chrome, and Chrome is the implementation
that decides whether a real dictionary actually gets used.

Neither Ada (Node's implementation) nor the polyfill is guaranteed to agree with
liburlpattern (Chrome's) on every pattern. Where they disagree, compdict could
report a pattern as matching when Chrome will not use it, or the reverse. For a
reference conformance checker that gap has to be measured rather than assumed
away.

## The differential harness

> **Not yet built.** Owned by Task 1D in
> [BUILD-PLAN.md](BUILD-PLAN.md). This page specifies it and is where its results
> get recorded.

Runs every case in [`fixtures/patterns/corpus.json`](../fixtures/patterns/corpus.json)
through both implementations and diffs the results:

1. the pinned `urlpattern-polyfill`, in Node;
2. Chrome's native `URLPattern`, in a real browser.

```bash
npm run test:urlpattern-differential
```

**Opt-in, and never part of normal CI.** It needs a browser, which would make
every contributor's `npm test` depend on a Chrome install. It should run before a
release and whenever the polyfill pin moves.

### Method

For each case, evaluate `new URLPattern(pattern, baseUrl).test(candidate)` in
both implementations and compare. Report:

- **Agreements**: the expected outcome.
- **Divergences**: pattern, base, candidate, both results, and which one matches
  what RFC 9842's algorithm requires.
- **Errors**: a pattern one implementation rejects and the other accepts. These
  matter most: a pattern Chrome rejects makes the whole dictionary unusable
  (§2.1.1), so compdict reporting it as valid would be actively misleading.

### What to do with a divergence

**Report it upstream. Do not silently work around it.**

A workaround makes compdict agree with Chrome while hiding the fact that two
implementations of a normatively-referenced specification disagree, which is
exactly the kind of thing this tool exists to surface. File against
`urlpattern-polyfill` or Chromium as appropriate, record it in the table below,
and link the issue.

If a divergence would cause compdict to give a materially wrong verdict, add a
warning-severity finding that names the divergence and links here. A warning that
says "this pattern is handled differently by Chrome" is far more useful than a
silently corrected result.

## Known divergences

_None recorded yet. The harness has not been run._

| Pattern | Base | Candidate | Polyfill | Chrome | RFC-correct | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

## Open question: the base-URL asymmetry

RFC 9842 compiles `match` against the **dictionary** URL in §2.1.1 and against
the **request** URL in §2.2.2 step 6. For patterns without a leading slash the two
give different answers.

The corpus case `relative-pattern-no-leading-slash` is deliberately left
unasserted for that reason. **The harness is how it gets settled**: whatever
Chrome does is what determines whether a real dictionary is used, so run the case
and record the answer both here and in ADR
[0012](decisions/0012-match-base-url-asymmetry.md).

## When the pin moves

Upgrading `urlpattern-polyfill` can change verdicts. Before merging a bump:

1. run the harness;
2. diff the results against what is recorded here;
3. note any behaviour change in `CHANGELOG.md`.
