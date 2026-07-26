# 0012 - Which base URL `match` is compiled against

**Status:** Accepted, resolved 2026-07-25

## Context

RFC 9842 gives two algorithms that both compile the `match` pattern, and as
printed they pass different base URLs.

Section 2.1.1, validating that a `match` value is usable:

> 2. Let URL be the URL of the **dictionary request**.
> 3. Let PATTERN be a "URL pattern struct" created by [...] setting input=MATCH
>    and baseURL=URL

Section 2.2.2, deciding whether an outbound request matches:

> 2. Let BASEURL be the URL of the dictionary request.
> 3. Let URL represent the URL of the **outbound request** being checked.
> ...
> 6. Let PATTERN be a "URL pattern struct" created by [...] setting input=MATCH
>    and baseURL=**URL**

Section 2.2.2 defines `BASEURL` in step 2 and then never uses it. Step 6 as
printed builds the pattern against the request URL.

## Does it matter?

For absolute-path patterns such as `/app/*/main.js` or `/product/*`, which is
everything in the RFC's own examples, no. The base contributes only scheme, host
and port, and step 4 has already established those are equal.

For a relative pattern with no leading slash it matters. Given `match="app*.js"`
and a dictionary at `https://example.com/static/dict.dat`:

- With the dictionary URL as base, the pattern resolves against `/static/` and
  matches `/static/app.v2.js` only.
- With the request URL as base, it resolves against the directory of each
  candidate, so it would also match `/other/app.v2.js`.

## Decision

**The base URL is the dictionary URL, in both algorithms.** The pattern is
relative to the dictionary's own URL as fetched over HTTP.

This was confirmed by an author of RFC 9842. Step 6 of Section 2.2.2 should read
`baseURL=BASEURL`, which is consistent with step 2 defining `BASEURL` and then
appearing to go unused. The printed text is an editorial slip, not an intended
asymmetry.

So:

- `isValidMatchPattern()` compiles against the dictionary URL.
- `requestMatchesDictionary()` compiles against the dictionary URL.
- `compilePattern(input, baseUrl)` still takes the base explicitly. Both callers
  now pass the same thing, but making it a parameter keeps the choice visible
  rather than buried in a default.

A smaller point in the same area: Section 2.1.1's prose says the algorithm
validates that the pattern "is for the same Origin as the dictionary", but its
five printed steps never test origin. The same-origin guarantee comes from step 4
of Section 2.2.2. `findCrossOriginEscape()` provides the property the prose
describes by probing a candidate corpus.

## Erratum candidate

Section 2.2.2 step 6 says `baseURL=URL` where it means `baseURL=BASEURL`. Worth
filing against RFC 9842. An implementer following the printed steps literally
gets broader matching than intended for relative patterns.

## Related work

[whatwg/fetch#1854](https://github.com/whatwg/fetch/pull/1854), which adds
Compression Dictionary Transport to Fetch, **agrees**. It creates the pattern
with:

> the serialization of request's **current URL**

in the step that handles a response carrying `Use-As-Dictionary`, where `request`
is the request for the dictionary itself. The pattern is created once at storage
time and reused for later matching, so there is no second creation against the
outbound request URL and no asymmetry to reconcile.

The PR was written by an author of RFC 9842, who also wrote the Chromium
implementation, so this is as authoritative as the question gets. Everything it
says about the browser-side model is summarised in
[docs/fetch-integration.md](../fetch-integration.md).

## Consequences

- The corpus case `relative-pattern-no-leading-slash` in
  `fixtures/patterns/corpus.json` is now fully asserted: `app*.js` against a
  dictionary at `/static/dict.dat` matches `/static/app.js` and does not match
  `/other/app.js`.
- Task 1D no longer has to resolve this before the matcher is done. The URLPattern
  differential harness is still worth building, but for measuring polyfill versus
  Chrome divergence, not for answering this question.
- If Chrome turns out to implement the printed text rather than the intent, that
  is a Chrome bug and gets reported. It does not change what compdict checks.
