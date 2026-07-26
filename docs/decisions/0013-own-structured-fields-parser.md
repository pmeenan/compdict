# 0013: A Structured Fields parser of our own

**Status:** Accepted · 2026-07-25

## Decision

`packages/core/src/headers/structured-fields.ts` implements the subset of
RFC 9651 that RFC 9842 uses: Dictionary, Item, Inner List, String, Token and Byte
Sequence. No third-party Structured Fields library.

## Rationale

Two reasons, and the second is the important one.

**Zero-dependency preference** (ADR [0009](0009-licence-policy.md)). The needed
subset is small and fully specified.

**Error reporting.** RFC 9842 §2.1 makes a Structured Fields parse failure
*total*: the entire `Use-As-Dictionary` header is ignored, not partially
honoured. So a parse failure is one of the most consequential things compdict can
report, and general-purpose libraries throw away the information needed to
report it usefully. They return null, or throw a generic error.

"`Use-As-Dictionary` was ignored" is not an actionable thing to tell someone
whose dictionary silently stopped working. "`Use-As-Dictionary` was ignored:
unexpected character at offset 23, expected DQUOTE, `match` is a String and must
be quoted" is, and it is the single most common mistake in this header.

Parsing is strict for the same reason. Being lenient would make compdict report a
pass for a header no browser will honour.

## Consequences

- A parser to maintain and test. The RFC 9651 test suite is the reference; the
  subset is narrow enough that this is bounded work.
- `SfParseError` carries `offset`, `expected` and `found`, which is the whole
  point.
- If RFC 9842 is ever extended to use a Structured Fields type outside the subset,
  this needs extending. `parseDictionary` must reject an unsupported construct
  explicitly rather than mis-parse it.
