# URLPattern divergences

compdict evaluates `match` patterns with a pinned `urlpattern-polyfill`
(ADR [0003](decisions/0003-pinned-urlpattern-polyfill.md)). The pin makes
verdicts independent of the host runtime.

Chrome uses a different URLPattern implementation. A difference could make
compdict report that a dictionary matches when Chrome will not use it, or the
reverse. The differential test measures that gap.

## Run the differential test

Build the core package, then opt in to the test:

```bash
npm run build --workspace=@compdict/core
COMPDICT_URLPATTERN_DIFFERENTIAL=1 \
  node --test packages/core/dist/matching/url-pattern-differential.test.js
```

Set `CHROME_BIN` if Chrome is not in a standard system location:

```bash
CHROME_BIN=/path/to/chrome COMPDICT_URLPATTERN_DIFFERENTIAL=1 \
  node --test packages/core/dist/matching/url-pattern-differential.test.js
```

The test runs every case in
[`fixtures/patterns/corpus.json`](../fixtures/patterns/corpus.json) through:

1. the pinned polyfill in Node;
2. Chrome's native implementation in a headless browser.

It compares pattern construction, the `hasRegExpGroups` result, each candidate
match, and the corpus expectation. The test is skipped during a normal test run
because contributors and CI are not required to install Chrome.

## Recorded result

Run on 2026-07-25 with:

- `urlpattern-polyfill` 10.1.0
- Google Chrome 150.0.7871.186
- all 18 corpus cases

The implementations agreed on every validity and candidate result. They also
agreed with the corrected corpus expectations. No divergence is known.

One corpus expectation was corrected during the run. The pattern `/../*`
serialises with pathname `//*` in both implementations, so it does not match
`https://example.com/anything`. URLPattern syntax is not URL path resolution.
The earlier expectation incorrectly assumed that the `..` segment would
collapse.

| Pattern | Base | Candidate | Polyfill | Chrome | RFC-correct | Issue |
| --- | --- | --- | --- | --- | --- | --- |
| None | | | | | | |

## Report a divergence

Do not add a silent compatibility workaround.

File an upstream issue against `urlpattern-polyfill` or Chromium as
appropriate. Add the pattern, base URL, candidate URL, both results, the
RFC-correct result, and the issue link to the table above.

If the difference can change a compdict verdict, add a warning that points to
this page. A user needs to know that Chrome handles the pattern differently.

## When the pin moves

Upgrading `urlpattern-polyfill` can change verdicts. Before merging a bump:

1. run the differential test;
2. compare the results with this page;
3. record any behaviour change in `CHANGELOG.md`.
