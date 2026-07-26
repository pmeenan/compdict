# 0010: Four verdicts; `inconclusive` distinct from `non-conformant`

**Status:** Accepted · 2026-07-25

This decision was not specified in the commissioning brief beyond "meaningful
exit codes"; the shape below is a judgement call, recorded here rather than
buried in code.

## Decision

Four verdicts and five exit codes:

| Verdict | Exit | Meaning |
| --- | --- | --- |
| `conformant` | 0 | No errors, no warnings. |
| `conformant-with-warnings` | 1 | SHOULD-level or latent-bug findings only. |
| `non-conformant` | 2 | At least one conformance error. |
| `inconclusive` | 3 | The run could not be completed. |
|. | 64 | Usage error (bad flags). |

`--allow-warnings` maps exit 1 to 0. It affects nothing else.

Verdict derivation, in order: any **operational** error → `inconclusive`;
otherwise any conformance error → `non-conformant`; otherwise any warning →
`conformant-with-warnings`; otherwise `conformant`.

## Rationale

**`inconclusive` outranks `non-conformant`.** If part of the run could not be
completed. DNS failure, TLS handshake error, no dictionary discoverable, then
compdict does not *know* the subject is non-conformant. Reporting a failure
because of a network blip is how a conformance checker loses its credibility, and
it only has to happen once.

This is why `Finding` is two shapes rather than one with an optional citation.
`ConformanceFinding` requires an `RfcCitation`; `OperationalFinding` cannot
produce a `non-conformant` verdict. The distinction is enforced by the type
system because it is too important to leave to discipline.

**Warnings get their own exit code** so a pipeline can choose. Failing CI on
warnings by default would be too aggressive for findings like "this dictionary's
max-age is short"; silently returning 0 would hide them. A distinct code lets the
consumer decide, and `--allow-warnings` makes the common choice one flag.

**64** for usage errors follows the `sysexits.h` convention (`EX_USAGE`) and
keeps 0–3 reserved for verdicts.

## Consequences

- Exit codes are part of the published contract. Changing one is a breaking
  change.
- Every check that cannot run must report `skip` with a reason. A partial run
  must never silently claim a pass it did not earn.
