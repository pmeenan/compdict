# The Fetch integration

[whatwg/fetch#1854](https://github.com/whatwg/fetch/pull/1854) adds Compression
Dictionary Transport to the Fetch standard. This page records what it says so
you do not have to re-read the diff.

It is not merged, but treat it as settled. It was written by an author of
RFC 9842, who also wrote the Chromium implementation, and the substance is not
expected to change. Only wording may still be cleaned up.

RFC 9842 defines the wire format and the negotiation. This PR defines what a
browser actually does with it, which is what determines whether a real dictionary
gets used.

Read alongside [the conformance matrix](conformance-matrix.md). compdict tests
servers, so most of this is context rather than something compdict checks
directly.

## Storing a dictionary

When a response carries `Use-As-Dictionary`, the browser stores it only if **all**
of these hold:

| Condition | Notes |
| --- | --- |
| Response tainting is not `opaque` | The response has to be readable |
| The client is a **secure context** | Matches RFC 9842 §8 |
| `match` exists | RFC §2.1.1 |
| `type`, if present, is a supported type | Unknown type drops the whole dictionary, RFC §2.1.4 |
| `id`, if present, is at most 1024 characters | Over-length drops the whole dictionary, RFC §2.1.3 |
| The URL pattern is not failure and has no regexp groups | RFC §2.1.1 |
| The response does not become stale immediately | Expiration must be in the future |
| There is a compression-dictionary cache partition | Partitioned by network partition key, RFC §10 |

The pattern is created **once, at storage time**, and kept. That matters for the
base-URL question below.

## Using a dictionary

Before the network fetch, the browser falls back to a normal fetch (no dictionary)
if any of these hold:

- request mode is `no-cors`
- the user agent is configured to **block cookies** for the request
- the client is not a secure context
- there is no cache partition, or no matching dictionary

Otherwise it adds `Available-Dictionary`, `Dictionary-ID` where applicable, and
appends **both** `dcb` and `dcz` to `Accept-Encoding` as separate values.

After the response comes back, if `Content-Encoding` contains `dcb` or `dcz`:

- if response tainting is `opaque`, the result is a **network error**;
- if `Available-Dictionary` is missing from the request, a **network error**;
- otherwise the body is transformed by a stream that verifies the embedded
  dictionary hash against the advertised one and decodes. **Verification or
  decode failure errors the stream.**

So a hash mismatch is fatal on the client, which is why
`STREAM_HASH_MATCHES_DICTIONARY` is an error-severity check rather than a warning.

## The `compression-dictionary` request destination

The PR adds `compression-dictionary` to `RequestDestination`. It is a
**subresource request**, its CSP directive is **`connect-src`**, and it is the
destination for `<link rel=compression-dictionary>`.

Note that Fetch's enum is smaller than Chromium's list in
`services/network/public/cpp/request_destination.cc`, which also carries
`fencedframe`, `webidentity`, `serviceworker`, `emailverification`,
`speculationrules`, `sharedstorageworklet` and `webbundle`. compdict's
`FETCH_REQUEST_DESTINATIONS` follows Chromium, because Chromium is the
implementation that decides whether a `match-dest` matches. An unrecognised
destination is a warning, never an error.

## Two things the PR clarifies

### 1. `match` base URL: the PR settles it

The PR creates the pattern with:

> the **serialization of request's current URL**

and it does so in the step that handles the response carrying `Use-As-Dictionary`,
so `request` there is the request **for the dictionary itself**. The base is the
dictionary's URL, and because the pattern is created once at storage time and
reused, there is no second creation against the outbound request URL.

This confirms [ADR 0012](decisions/0012-match-base-url-asymmetry.md): the base is
the dictionary URL in both of RFC 9842's algorithms, and §2.2.2 step 6's
`baseURL=URL` is an editorial slip.

### 2. `match-dest` has two different kinds of empty

Not a conflict. A deliberate distinction, and worth understanding because the two
empties mean opposite things.

| How the list became empty | Meaning |
| --- | --- |
| Absent, or written as `match-dest=()` | **Wildcard.** Matches all destinations, per RFC 9842 §2.1.2. |
| Non-empty as written, but empty after the client discards destinations it does not recognise | **Matches nothing.** |

The second case is the interesting one. A client filters `match-dest` down to the
destinations it supports:

> For each `dest` […] if `dest`'s bare item is not a destination supported by the
> user agent, then remove `dest` from `matchDestList`.
>
> If `matchDestList` is empty, then return `response`.

Returning there means the dictionary is not stored. That is on purpose: a list
that was authored with real intent but whose entries the client cannot understand
must **not** silently widen into a wildcard. Refusing to store it is how the
browser avoids turning "match only these destinations" into "match everything"
whenever it meets a destination it has not implemented yet.

So a server author who writes `match-dest=("scrpit")`, with a typo, gets a
dictionary that matches nothing rather than one that matches every request. That
is the safe failure, but it is silent, which is why compdict reports
`UAD_MATCH_DEST_ALL_UNRECOGNISED` as a warning.

#### One editorial wrinkle

The printed steps do not distinguish the two empties. A `match-dest=()` written
explicitly enters the same branch, is already empty before filtering, and hits
the same "return `response`", so read literally it would not be stored either,
even though it is meant to be a wildcard.

The intent is clear and the fix is small: only bail out when the list was
non-empty before filtering. Worth raising on the PR.

## Status

Substantively settled. The PR is unmerged and its language may still be tidied,
including the `match-dest` wrinkle above, but the behaviour it describes is what
Chromium implements. Build against it.

If something here ever disagrees with Chromium, Chromium wins for the purpose of
deciding whether a real dictionary gets used, and the disagreement is worth
reporting.
