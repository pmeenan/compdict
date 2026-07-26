# 0001: Name `compdict`, three published packages

**Status:** Accepted · 2026-07-25

## Decision

The project is called **compdict**. Three packages are published:

| Package | Contents |
| --- | --- |
| `@compdict/core` | Framing, header parsing, matching, codecs. Browser-safe. |
| `@compdict/cli` | Argument parsing, transport, commands, reporting. |
| `compdict` | A thin re-export of `@compdict/cli`. |

## Rationale

`compdict` expands unambiguously to "compression dictionary" and is short enough
to type repeatedly, which matters for something meant to be run from a shell. All
three names were verified available on npm.

The unscoped `compdict` exists because `npx compdict` is what people type. It
must never grow logic of its own: two packages with behaviour are two packages
that can disagree about a verdict.

`@compdict/core` is separate from the CLI because the hosted tester at
use-as-dictionary.com consumes it in a browser. That is a real consumer, not a
hypothetical one, and it is what motivates ADR
[0004](0004-core-is-browser-safe.md).

## Consequences

- Three packages to version and publish, in dependency order.
- Anything Node-only that ends up in `core` is a bug, not an inconvenience.
- The re-export shim adds an install-time dependency hop for `npx` users. Small
  price for the name people actually reach for.
